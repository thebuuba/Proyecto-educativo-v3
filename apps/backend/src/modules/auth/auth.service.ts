/**
 * Servicio de autenticación.
 * Provee la lógica de negocio para registro, inicio de sesión,
 * recuperación de contraseña y consulta de perfil del usuario autenticado.
 */
import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  InternalServerErrorException,
  ServiceUnavailableException,
  BadRequestException,
} from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { resolveSchoolYearDates as inferSchoolYearDates } from '../../common/school-year-defaults'
import { prisma } from '@aula/database'
import { splitFullName } from '@aula/shared'
import { RegisterDto } from './dto/register.dto'
import { LoginDto } from './dto/login.dto'
import { CompleteOnboardingDto } from './dto/complete-onboarding.dto'

import { getSupabaseUserFromToken, type SupabaseAuthUser } from './supabase-user'

type AppUserWithSession = NonNullable<Awaited<ReturnType<typeof prisma.appUser.findUnique>>>

/**
 * Convierte un texto en un slug URL-friendly.
 * Elimina acentos, caracteres especiales y espacios.
 *
 * @param value - Texto a convertir.
 * @returns Slug generado.
 */
function createSlug(value: string) {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

/**
 * Obtiene un slug único para una escuela, agregando un sufijo numérico
 * si el slug base ya está ocupado.
 *
 * @param input - Texto base para el slug.
 * @returns Slug único disponible.
 */
async function getAvailableSchoolSlug(input: string) {
  const baseSlug = createSlug(input) || 'escuela'
  let slug = baseSlug
  let suffix = 1

  while (await prisma.school.findUnique({ where: { slug } })) {
    slug = `${baseSlug}-${suffix}`
    suffix += 1
  }

  return slug
}

function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '')
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const authKey = process.env.SUPABASE_ANON_KEY ?? serviceKey

  if (!url || !serviceKey || !authKey) {
    throw new InternalServerErrorException(
      'Supabase Auth is not configured on the server',
    )
  }

  return { url, serviceKey, authKey }
}

function isPlaceholderValue(value: string | undefined) {
  return !value || /PROJECT_REF|POOLER_HOST|xxxxx|replace|change-me|password@db\.xxxxx/i.test(value)
}

function assertAuthEnvironment() {
  if (
    isPlaceholderValue(process.env.DATABASE_URL) ||
    isPlaceholderValue(process.env.SUPABASE_URL) ||
    isPlaceholderValue(process.env.SUPABASE_SERVICE_ROLE_KEY) ||
    isPlaceholderValue(process.env.SUPABASE_ANON_KEY)
  ) {
    throw new ServiceUnavailableException(
      'El registro no esta configurado. Revisa apps/backend/.env con DATABASE_URL y claves de Supabase reales.',
    )
  }
}

async function readSupabaseError(response: Response) {
  const body = await response.json().catch(() => ({}))
  return body?.msg || body?.message || body?.error_description || response.statusText
}

async function createSupabaseAuthUser(dto: RegisterDto): Promise<SupabaseAuthUser> {
  const { url, serviceKey } = getSupabaseConfig()
  const response = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: dto.email,
      password: dto.password,
      email_confirm: true,
      user_metadata: {
        full_name: dto.fullName,
        school_name: dto.schoolName,
      },
    }),
  })

  if (!response.ok) {
    throw new ConflictException(await readSupabaseError(response))
  }

  const body = await response.json() as SupabaseAuthUser
  return body
}

async function deleteSupabaseAuthUser(id: string) {
  const { url, serviceKey } = getSupabaseConfig()
  await fetch(`${url}/auth/v1/admin/users/${id}`, {
    method: 'DELETE',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    },
  })
}

async function signInSupabaseUser(dto: LoginDto): Promise<{ user: SupabaseAuthUser; accessToken: string; refreshToken: string }> {
  const { url, authKey } = getSupabaseConfig()
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: authKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: dto.email,
      password: dto.password,
    }),
  })

  if (!response.ok) {
    throw new UnauthorizedException('Invalid credentials')
  }

  const body = await response.json() as { user?: SupabaseAuthUser; access_token?: string; refresh_token?: string }
  if (!body.user?.id) throw new UnauthorizedException('Invalid credentials')

  return { user: body.user, accessToken: body.access_token ?? '', refreshToken: body.refresh_token ?? '' }
}

async function requestSupabasePasswordReset(email: string) {
  const { url, authKey } = getSupabaseConfig()
  const frontendUrl = process.env.FRONTEND_URL?.replace(/\/$/, '')
  const response = await fetch(`${url}/auth/v1/recover`, {
    method: 'POST',
    headers: {
      apikey: authKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
      ...(frontendUrl ? { redirect_to: `${frontendUrl}/restablecer-contrasena` } : {}),
    }),
  })

  if (!response.ok && response.status >= 500) {
    throw new ServiceUnavailableException('Password recovery is temporarily unavailable')
  }
}

async function findAppUserForAuthUser(authUser: SupabaseAuthUser) {
  const byAuthId = await prisma.appUser.findUnique({ where: { authUserId: authUser.id } })
  if (byAuthId) return byAuthId

  const email = authUser.email?.trim().toLowerCase()
  return email ? prisma.appUser.findUnique({ where: { email } }) : null
}

@Injectable()
export class AuthService {
  constructor(private jwtService: JwtService) {}

  private buildSession(user: AppUserWithSession, roles: any[] = [], permissions: any[] = []) {
    const token = this.jwtService.sign({ sub: user.id, email: user.email, tokenVersion: user.tokenVersion })

    return {
      user: { id: user.id, email: user.email },
      token,
      appUser: {
        id: user.id,
        authUserId: user.authUserId,
        schoolId: user.schoolId,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone,
        avatarUrl: user.avatarUrl,
        lastLoginAt: user.lastLoginAt,
        status: user.status,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
      roles,
      permissions,
    }
  }

  /**
   * Registra un nuevo usuario y su escuela en una transacción.
   * Crea la escuela, el rol de administrador, el usuario y la asignación de rol.
   * Retorna un token JWT junto con los datos del usuario creado.
   *
   * @param dto - Datos de registro.
   * @returns Objeto con usuario, token, roles y permisos.
   * @throws ConflictException si el email ya está registrado.
   */
  async register(dto: RegisterDto) {
    assertAuthEnvironment()

    const existing = await prisma.appUser.findUnique({
      where: { email: dto.email },
    })
    if (existing) throw new ConflictException('Email already registered')

    const slug = await getAvailableSchoolSlug(dto.slug || dto.schoolName)
    const authUser = await createSupabaseAuthUser(dto)

    try {
      const { user, roles } = await prisma.$transaction(
        async (tx) => {
          const school = await tx.school.create({
            data: {
              name: dto.schoolName,
              slug,
            },
          })

          const adminRole = await tx.role.upsert({
            where: { key: 'admin' },
            update: {},
            create: { key: 'admin', name: 'Administrador' },
          })

          const user = await tx.appUser.create({
            data: {
              authUserId: authUser.id,
              email: dto.email,
              fullName: dto.fullName,
              schoolId: school.id,
            },
          })

          await tx.userRole.create({
            data: {
              userId: user.id,
              roleId: adminRole.id,
              schoolId: school.id,
            },
          })

          return { user, roles: [adminRole] }
        },
        { timeout: 20_000 },
      )

      return this.buildSession(user, roles, [])
    } catch (error) {
      await deleteSupabaseAuthUser(authUser.id)
      throw error
    }
  }

  /**
   * Inicia sesión con email y contraseña.
   * Verifica las credenciales, consulta roles y permisos activos,
   * y retorna un token JWT junto con los datos del usuario.
   *
   * @param dto - Credenciales de inicio de sesión.
   * @returns Objeto con usuario, token, roles y permisos únicos.
   * @throws UnauthorizedException si las credenciales son inválidas.
   */
  async login(dto: LoginDto) {
    assertAuthEnvironment()

    const { user: authUser } = await signInSupabaseUser(dto)
    const user = await findAppUserForAuthUser(authUser)
    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException(
        user ? 'Account is inactive' : 'Tu cuenta existe en Supabase Auth, pero no tiene un perfil en Aula Base.',
      )
    }

    const userRoles = await prisma.userRole.findMany({
      where: { userId: user.id, schoolId: user.schoolId, status: 'ACTIVE' },
    })
    const roleIds = userRoles.map((ur) => ur.roleId)

    const roles = roleIds.length
      ? await prisma.role.findMany({
          where: { id: { in: roleIds }, status: 'ACTIVE' },
        })
      : []

    const rolePermissions = roleIds.length
      ? await prisma.rolePermission.findMany({
          where: { roleId: { in: roleIds }, status: 'ACTIVE' },
        })
      : []

    const permissionIds = rolePermissions.map((rp) => rp.permissionId)
    const permissions = permissionIds.length
      ? await prisma.permission.findMany({
          where: { id: { in: permissionIds }, status: 'ACTIVE' },
        })
      : []

    const uniquePermissions = Array.from(
      new Map(permissions.map((p) => [p.key, p])).values(),
    )

    return this.buildSession(user, roles, uniquePermissions)
  }

  /** Variante de login usada por el endpoint alternativo; conserva los tokens renovables. */
  async loginWithToken(dto: LoginDto) {
    const { accessToken, refreshToken } = await signInSupabaseUser(dto)
    if (!accessToken || !refreshToken) throw new UnauthorizedException('Invalid credentials')
    return {
      session: await this.createSessionFromSupabaseToken(accessToken),
      accessToken,
      refreshToken,
    }
  }

  async createSessionFromSupabaseToken(supabaseAccessToken: string) {
    assertAuthEnvironment()

    const authUser = await getSupabaseUserFromToken(supabaseAccessToken)
    const user = await findAppUserForAuthUser(authUser)

    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('PROFILE_REQUIRED')
    }

    const userRoles = await prisma.userRole.findMany({
      where: { userId: user.id, schoolId: user.schoolId, status: 'ACTIVE' },
    })
    const roleIds = userRoles.map((ur) => ur.roleId)
    const roles = roleIds.length
      ? await prisma.role.findMany({
          where: { id: { in: roleIds }, status: 'ACTIVE' },
        })
      : []

    return this.buildSession(user, roles, [])
  }

  async completeOnboarding(supabaseAccessToken: string, dto: CompleteOnboardingDto) {
    assertAuthEnvironment()

    const authUser = await getSupabaseUserFromToken(supabaseAccessToken)
    const existing = await findAppUserForAuthUser(authUser)
    if (existing) return this.createSessionFromSupabaseToken(supabaseAccessToken)

    const email = (authUser.email || '').trim().toLowerCase()
    if (!email) throw new BadRequestException('El correo es obligatorio.')
    if (dto.email && dto.email.trim().toLowerCase() !== email) {
      throw new BadRequestException('El correo no coincide con tu sesión.')
    }

    const { startDate, endDate } = inferSchoolYearDates(
      dto.schoolYear.name,
      dto.schoolYear.startDate,
      dto.schoolYear.endDate,
    )
    if (endDate < startDate) {
      throw new BadRequestException('El año escolar debe terminar después de iniciar.')
    }


    const selectedSchool = await prisma.school.findFirst({
      where: { id: dto.school.id, status: 'ACTIVE', slug: { not: { startsWith: 'aulabase-cuenta-' } } },
    })
    if (!selectedSchool) throw new BadRequestException('Selecciona un centro educativo válido.')

    const allowedLevels = new Set(['primary', 'secondary'])
    const allowedShifts = new Set(['morning', 'afternoon', 'night', 'extended'])
    const allowedModalities = new Set(['regular', 'adultos', 'other'])
    const invalidContext =
      !dto.teacherContext.levels.length ||
      !dto.teacherContext.shifts.length ||
      dto.teacherContext.levels.some((value) => !allowedLevels.has(value)) ||
      dto.teacherContext.shifts.some((value) => !allowedShifts.has(value)) ||
      dto.teacherContext.modalities.some((value) => !allowedModalities.has(value))
    if (invalidContext) throw new BadRequestException('El contexto docente no coincide con la oferta del centro.')

    const { firstName, lastName } = splitFullName(dto.fullName, 'Docente')
    const { user, roles } = await prisma.$transaction(
      async (tx) => {
        const teacherRole = await tx.role.upsert({
          where: { key: 'teacher' },
          update: {},
          create: { key: 'teacher', name: 'Docente' },
        })
        const adminRole = await tx.role.upsert({
          where: { key: 'admin' },
          update: {},
          create: { key: 'admin', name: 'Administrador' },
        })
        const accountSchool = await tx.school.create({
          data: {
            name: selectedSchool.name,
            slug: `aulabase-cuenta-${authUser.id}`,
            logoUrl: selectedSchool.logoUrl,
            sector: selectedSchool.sector,
            centerCode: selectedSchool.centerCode,
            district: selectedSchool.district,
            regionalCode: selectedSchool.regionalCode,
            regionalName: selectedSchool.regionalName,
            districtCode: selectedSchool.districtCode,
            districtName: selectedSchool.districtName,
            lat: selectedSchool.lat,
            lng: selectedSchool.lng,
            niveles: selectedSchool.niveles,
            tandas: selectedSchool.tandas,
            modalidades: selectedSchool.modalidades,
            schoolShift: selectedSchool.schoolShift,
            primaryModality: selectedSchool.primaryModality,
            enabledSubsystems: selectedSchool.enabledSubsystems,
            officialExportsEnabled: selectedSchool.officialExportsEnabled,
          },
        })

        const user = await tx.appUser.create({
          data: {
            authUserId: authUser.id,
            email,
            fullName: dto.fullName,
            schoolId: accountSchool.id,
            provider: authUser.app_metadata?.provider,
          },
        })

        await tx.userRole.create({
          data: {
            userId: user.id,
            roleId: teacherRole.id,
            schoolId: accountSchool.id,
          },
        })
        await tx.userRole.create({
          data: {
            userId: user.id,
            roleId: adminRole.id,
            schoolId: accountSchool.id,
          },
        })

        const _teacher = await tx.teacher.create({
          data: {
            userId: user.id,
            schoolId: accountSchool.id,
            employeeCode: `DOC-${Date.now()}`,
            firstName,
            lastName,
            email,
            hireDate: startDate,
            preferredLevels: dto.teacherContext.levels,
            preferredShifts: dto.teacherContext.shifts,
            preferredModalities: dto.teacherContext.modalities,
          },
        })

        await tx.schoolYear.updateMany({
          where: { schoolId: accountSchool.id, name: { not: dto.schoolYear.name }, isCurrent: true },
          data: { isCurrent: false },
        })

        await tx.schoolYear.upsert({
          where: { schoolId_name: { schoolId: accountSchool.id, name: dto.schoolYear.name } },
          update: { isCurrent: true, status: 'ACTIVE' },
          create: {
            schoolId: accountSchool.id,
            name: dto.schoolYear.name,
            startDate,
            endDate,
            isCurrent: true,
          },
        })

        return { user, roles: [teacherRole, adminRole] }
      },
      { timeout: 20_000 },
    )

    return this.buildSession(user, roles, [])
  }

  async getOnboardingStatus(schoolId: string) {
    const schoolYear = await prisma.schoolYear.findFirst({ where: { schoolId, isCurrent: true, status: 'ACTIVE' } })

    return {
      complete: Boolean(schoolYear),
      missing: {
        schoolYear: !schoolYear,
        periods: false,
        grades: false,
        sections: false,
        subjects: false,
        assignments: false,
      },
    }
  }

  /** Devuelve todo el estado necesario para restaurar la sesión en una sola petición. */
  async getBootstrap(userId: string, schoolId: string) {
    const [appUser, userRoles, onboarding] = await Promise.all([
      this.getProfile(userId),
      prisma.userRole.findMany({
        where: { userId, schoolId, status: 'ACTIVE' },
        include: {
          role: {
            include: {
              rolePermissions: {
                where: { status: 'ACTIVE' },
                include: { permission: true },
              },
            },
          },
        },
      }),
      this.getOnboardingStatus(schoolId),
    ])

    if (!appUser) return null
    const roles = userRoles
      .map(({ role }) => role)
      .filter((role) => role.status === 'ACTIVE')
      .map(({ rolePermissions: _rolePermissions, ...role }) => role)
    const permissions = Array.from(new Map(
      userRoles.flatMap(({ role }) => role.rolePermissions)
        .map(({ permission }) => permission)
        .filter((permission) => permission.status === 'ACTIVE')
        .map((permission) => [permission.key, permission]),
    ).values())

    return { appUser, roles, permissions, onboardingComplete: onboarding.complete }
  }

  /**
   * Solicita recuperación de contraseña.
   * Por seguridad siempre retorna el mismo mensaje
   * independientemente de si el email existe o no.
   *
   * @param email - Correo electrónico del usuario.
   * @returns Mensaje informativo.
   */
  async forgotPassword(email: string) {
    assertAuthEnvironment()
    await requestSupabasePasswordReset(email)
    return { message: 'If the email exists, a reset link has been sent' }
  }

  /**
   * Obtiene el perfil completo del usuario autenticado.
   *
   * @param userId - ID del usuario.
   * @returns Datos del perfil o null si no existe.
   */
  async getProfile(userId: string) {
    const user = await prisma.appUser.findUnique({
      where: { id: userId },
    })
    if (!user) return null
    return {
      id: user.id,
      authUserId: user.authUserId,
      schoolId: user.schoolId,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      avatarUrl: user.avatarUrl,
      lastLoginAt: user.lastLoginAt,
      status: user.status,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    }
  }
}
