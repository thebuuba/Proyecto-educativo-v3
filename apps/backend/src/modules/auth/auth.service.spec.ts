import { BadRequestException, ConflictException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthService } from './auth.service'
import { RegisterDto } from './dto/register.dto'

const mocks = vi.hoisted(() => ({
  prisma: {
    appUser: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
    userRole: {
      findMany: vi.fn(),
    },
    role: {
      findMany: vi.fn(),
    },
    rolePermission: {
      findMany: vi.fn(),
    },
    permission: {
      findMany: vi.fn(),
    },
    school: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
    schoolYear: {
      findFirst: vi.fn(),
    },
    academicPeriod: {
      findFirst: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}))

vi.mock('@aula/database', () => ({
  prisma: mocks.prisma,
}))

describe('AuthService.register', () => {
  const jwtService = {
    sign: vi.fn(),
  }

  const registerDto: RegisterDto = {
    schoolName: 'Colegio Alfa',
    slug: 'colegio-alfa',
    email: 'admin@colegio.test',
    password: 'secret123',
    fullName: 'Admin User',
  }

  const createdAt = new Date('2026-01-01T00:00:00.000Z')
  const updatedAt = new Date('2026-01-02T00:00:00.000Z')

  beforeEach(() => {
    vi.clearAllMocks()
    process.env.SUPABASE_URL = 'https://example.supabase.co'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key'
    process.env.SUPABASE_ANON_KEY = 'anon-key'
    process.env.DATABASE_URL = 'postgresql://postgres:secret@db.valid.supabase.co:5432/postgres'
    delete process.env.FRONTEND_URL
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          id: 'auth-created-user',
          email: registerDto.email,
        }),
      }),
    )
    mocks.prisma.appUser.findUnique.mockResolvedValue(null)
    mocks.prisma.appUser.findFirst.mockResolvedValue(null)
    mocks.prisma.userRole.findMany.mockResolvedValue([])
    mocks.prisma.role.findMany.mockResolvedValue([])
    mocks.prisma.rolePermission.findMany.mockResolvedValue([])
    mocks.prisma.permission.findMany.mockResolvedValue([])
    mocks.prisma.school.findUnique.mockResolvedValue(null)
    mocks.prisma.school.findFirst.mockResolvedValue(null)
    mocks.prisma.schoolYear.findFirst.mockResolvedValue(null)
    mocks.prisma.academicPeriod.findFirst.mockResolvedValue(null)
    jwtService.sign.mockReturnValue('signed-token')
  })

  function createService() {
    return new AuthService(jwtService as never)
  }

  function mockRegisterTransaction() {
    const school = {
      id: 'school-1',
      name: registerDto.schoolName,
      slug: registerDto.slug,
    }
    const adminRole = {
      id: 'role-admin',
      key: 'admin',
      name: 'Administrador',
    }
    const user = {
      id: 'user-1',
      authUserId: 'auth-user-1',
      schoolId: school.id,
      fullName: registerDto.fullName,
      email: registerDto.email,
      phone: null,
      avatarUrl: null,
      lastLoginAt: null,
      status: 'ACTIVE',
      createdAt,
      updatedAt,
    }

    const tx = {
      school: {
        create: vi.fn().mockResolvedValue(school),
      },
      role: {
        upsert: vi.fn().mockResolvedValue(adminRole),
      },
      appUser: {
        create: vi.fn().mockResolvedValue(user),
      },
      userRole: {
        create: vi.fn().mockResolvedValue({
          id: 'user-role-1',
          userId: user.id,
          roleId: adminRole.id,
          schoolId: school.id,
        }),
      },
    }

    mocks.prisma.$transaction.mockImplementation(async (callback) => callback(tx))

    return { adminRole, school, tx, user }
  }

  it('creates a Supabase Auth user, school, admin role, app user, user role, signs a token, and returns the auth payload', async () => {
    const { adminRole, tx, user } = mockRegisterTransaction()

    const result = await createService().register(registerDto)

    expect(mocks.prisma.appUser.findUnique).toHaveBeenCalledWith({
      where: { email: registerDto.email },
    })
    expect(fetch).toHaveBeenCalledWith(
      'https://example.supabase.co/auth/v1/admin/users',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining(registerDto.email),
      }),
    )
    expect(tx.school.create).toHaveBeenCalledWith({
      data: {
        name: registerDto.schoolName,
        slug: registerDto.slug,
      },
    })
    expect(tx.role.upsert).toHaveBeenCalledWith({
      where: { key: 'admin' },
      update: {},
      create: { key: 'admin', name: 'Administrador' },
    })
    expect(tx.appUser.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        email: registerDto.email,
        fullName: registerDto.fullName,
        authUserId: 'auth-created-user',
        schoolId: 'school-1',
      }),
    })
    expect(tx.userRole.create).toHaveBeenCalledWith({
      data: {
        userId: user.id,
        roleId: adminRole.id,
        schoolId: 'school-1',
      },
    })
    expect(mocks.prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      { timeout: 20_000 },
    )
    expect(jwtService.sign).toHaveBeenCalledWith({
      sub: user.id,
      email: user.email,
      tokenVersion: undefined,
    })
    expect(result).toEqual({
      user: { id: user.id, email: user.email },
      token: 'signed-token',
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
        createdAt,
        updatedAt,
      },
      roles: [adminRole],
      permissions: [],
    })
  })

  it('throws ConflictException when the email already exists', async () => {
    mocks.prisma.appUser.findUnique.mockResolvedValue({ id: 'existing-user' })

    await expect(createService().register(registerDto)).rejects.toBeInstanceOf(
      ConflictException,
    )
    expect(fetch).not.toHaveBeenCalled()
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
    expect(jwtService.sign).not.toHaveBeenCalled()
  })

  it('rejects registration when server auth configuration still uses placeholders', async () => {
    process.env.DATABASE_URL = 'postgresql://postgres:password@db.xxxxx.supabase.co:5432/postgres'

    await expect(createService().register(registerDto)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    )
    expect(mocks.prisma.appUser.findUnique).not.toHaveBeenCalled()
  })

  it('uses the first suffixed slug when the base slug already exists', async () => {
    const { tx } = mockRegisterTransaction()
    mocks.prisma.school.findUnique
      .mockResolvedValueOnce({ id: 'existing-school', slug: registerDto.slug })
      .mockResolvedValueOnce(null)

    await createService().register(registerDto)

    expect(mocks.prisma.school.findUnique).toHaveBeenNthCalledWith(1, {
      where: { slug: 'colegio-alfa' },
    })
    expect(mocks.prisma.school.findUnique).toHaveBeenNthCalledWith(2, {
      where: { slug: 'colegio-alfa-1' },
    })
    expect(tx.school.create).toHaveBeenCalledWith({
      data: {
        name: registerDto.schoolName,
        slug: 'colegio-alfa-1',
      },
    })
  })

  it('returns a conflict when Supabase Auth rejects the email', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      statusText: 'Unprocessable Entity',
      json: vi.fn().mockResolvedValue({ message: 'User already registered' }),
    } as never)

    await expect(createService().register(registerDto)).rejects.toBeInstanceOf(
      ConflictException,
    )
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
  })

  it('validates login against Supabase Auth and loads the linked app profile', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({
        user: {
          id: 'auth-created-user',
          email: registerDto.email,
        },
      }),
    } as never)

    const appUser = {
      id: 'user-1',
      authUserId: 'auth-created-user',
      schoolId: 'school-1',
      fullName: registerDto.fullName,
      email: registerDto.email,
      phone: null,
      avatarUrl: null,
      lastLoginAt: null,
      status: 'ACTIVE',
      createdAt,
      updatedAt,
    }

    mocks.prisma.appUser.findUnique.mockResolvedValue(appUser)

    const result = await createService().login({
      email: registerDto.email,
      password: registerDto.password,
    })

    expect(fetch).toHaveBeenCalledWith(
      'https://example.supabase.co/auth/v1/token?grant_type=password',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining(registerDto.password),
      }),
    )
    expect(mocks.prisma.appUser.findUnique).toHaveBeenCalledWith({
      where: { authUserId: 'auth-created-user' },
    })
    expect(result.user).toEqual({ id: appUser.id, email: appUser.email })
    expect(result.token).toBe('signed-token')
  })

  it('rejects Supabase Auth users without an Aula Base profile', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({
        user: {
          id: 'auth-created-user',
          email: registerDto.email,
        },
      }),
    } as never)

    mocks.prisma.appUser.findUnique.mockResolvedValue(null)

    await expect(
      createService().login({
        email: registerDto.email,
        password: registerDto.password,
      }),
    ).rejects.toThrow(
      'Tu cuenta existe en Supabase Auth, pero no tiene un perfil en Aula Base.',
    )
  })

  it('returns profile required when a Supabase token belongs to a user without Aula Base profile', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({
        id: 'auth-created-user',
        email: registerDto.email,
      }),
    } as never)

    mocks.prisma.appUser.findUnique.mockResolvedValue(null)

    await expect(createService().createSessionFromSupabaseToken('supabase-token')).rejects.toThrow(
      'PROFILE_REQUIRED',
    )
    expect(fetch).toHaveBeenCalledWith(
      'https://example.supabase.co/auth/v1/user',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer supabase-token',
        }),
      }),
    )
  })

  it('creates a session for a social auth user when the Aula Base profile already exists by email', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({
        id: 'google-auth-user',
        email: registerDto.email,
      }),
    } as never)

    const appUser = {
      id: 'user-1',
      authUserId: 'password-auth-user',
      schoolId: 'school-1',
      fullName: registerDto.fullName,
      email: registerDto.email,
      phone: null,
      avatarUrl: null,
      lastLoginAt: null,
      status: 'ACTIVE',
      createdAt,
      updatedAt,
    }
    mocks.prisma.appUser.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(appUser)

    const result = await createService().createSessionFromSupabaseToken('supabase-token')

    expect(mocks.prisma.appUser.findUnique).toHaveBeenNthCalledWith(1, {
      where: { authUserId: 'google-auth-user' },
    })
    expect(mocks.prisma.appUser.findUnique).toHaveBeenNthCalledWith(2, {
      where: { email: registerDto.email },
    })
    expect(result.user).toEqual({ id: appUser.id, email: appUser.email })
  })

  it('does not repeat onboarding when the Supabase token email already has an Aula Base profile', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({
        id: 'google-auth-user',
        email: registerDto.email,
      }),
    } as never)

    const appUser = {
      id: 'user-1',
      authUserId: 'password-auth-user',
      schoolId: 'school-1',
      fullName: registerDto.fullName,
      email: registerDto.email,
      phone: null,
      avatarUrl: null,
      lastLoginAt: null,
      status: 'ACTIVE',
      createdAt,
      updatedAt,
    }
    mocks.prisma.appUser.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(appUser)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(appUser)

    const result = await createService().completeOnboarding('supabase-token', {
      fullName: registerDto.fullName,
      school: {
        name: registerDto.schoolName,
        primaryModality: 'general',
        schoolShift: 'morning',
        enabledSubsystems: ['regular'],
      },
      schoolYear: {
        name: '2026-2027',
      },
    } as never)

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
    expect(result.user).toEqual({ id: appUser.id, email: appUser.email })
  })

  it('rejects an onboarding email different from the authenticated email', async () => {
    await expect(createService().completeOnboarding('supabase-token', {
      fullName: 'Docente',
      email: 'another@example.test',
      school: { id: 'school-1', name: 'Colegio Alfa' },
      schoolYear: { name: '2026-2027' },
      teacherContext: { levels: ['primary'], shifts: ['morning'], modalities: [] },
    })).rejects.toThrow('El correo no coincide con tu sesión.')
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
  })

  it('completes initial onboarding without creating periods or courses', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({
        id: 'auth-created-user',
        email: registerDto.email,
      }),
    } as never)

    const user = {
      id: 'user-1',
      authUserId: 'auth-created-user',
      schoolId: 'school-1',
      fullName: registerDto.fullName,
      email: registerDto.email,
      phone: null,
      avatarUrl: null,
      lastLoginAt: null,
      status: 'ACTIVE',
      createdAt,
      updatedAt,
    }
    const teacherRole = { id: 'role-teacher', key: 'teacher', name: 'Docente' }
    const adminRole = { id: 'role-admin', key: 'admin', name: 'Administrador' }
    mocks.prisma.school.findFirst.mockResolvedValue({
      id: 'school-1',
      name: registerDto.schoolName,
      niveles: ['primary', 'secondary'],
      tandas: ['morning', 'afternoon'],
      modalidades: ['regular'],
      status: 'ACTIVE',
    })
    const tx = {
      role: { upsert: vi.fn().mockImplementation(({ where }: { where: { key: string } }) => where.key === 'admin' ? adminRole : teacherRole) },
      school: { create: vi.fn().mockResolvedValue({ id: 'personal-school-1' }) },
      appUser: { create: vi.fn().mockResolvedValue(user) },
      userRole: { create: vi.fn() },
      teacher: { create: vi.fn().mockResolvedValue({ id: 'teacher-1' }) },
      schoolYear: { updateMany: vi.fn(), upsert: vi.fn().mockResolvedValue({ id: 'year-1' }) },
      academicPeriod: { create: vi.fn() },
      grade: { create: vi.fn().mockResolvedValue({ id: 'grade-1' }) },
      section: { create: vi.fn().mockResolvedValue({ id: 'section-1' }) },
      subject: { create: vi.fn().mockResolvedValue({ id: 'subject-1' }) },
      sectionSubject: { create: vi.fn() },
    }
    mocks.prisma.$transaction.mockImplementation(async (callback) => callback(tx))

    const result = await createService().completeOnboarding('supabase-token', {
      fullName: registerDto.fullName,
      school: {
        id: 'school-1',
        name: registerDto.schoolName,
        primaryModality: 'general',
        schoolShift: 'morning,afternoon',
        enabledSubsystems: ['regular'],
      },
      schoolYear: {
        name: '2026-2027',
      },
      teacherContext: {
        levels: ['secondary'],
        shifts: ['morning'],
        modalities: ['regular'],
      },
    } as never)

    expect(tx.teacher.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: user.id,
        schoolId: 'personal-school-1',
        email: registerDto.email,
        preferredLevels: ['secondary'],
        preferredShifts: ['morning'],
        preferredModalities: ['regular'],
      }),
    })
    expect(mocks.prisma.school.findFirst).toHaveBeenCalledWith({ where: {
      id: 'school-1', status: 'ACTIVE', slug: { not: { startsWith: 'aulabase-cuenta-' } },
    } })
    expect(tx.role.upsert).toHaveBeenCalledWith({
      where: { key: 'teacher' },
      update: {},
      create: { key: 'teacher', name: 'Docente' },
    })
    expect(tx.school.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      name: registerDto.schoolName,
      slug: 'aulabase-cuenta-auth-created-user',
    }) })
    expect(tx.appUser.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      schoolId: 'personal-school-1',
    }) })
    expect(tx.userRole.create).toHaveBeenCalledWith({
      data: { userId: user.id, roleId: teacherRole.id, schoolId: 'personal-school-1' },
    })
    expect(tx.userRole.create).toHaveBeenCalledWith({
      data: { userId: user.id, roleId: adminRole.id, schoolId: 'personal-school-1' },
    })
    expect(tx.schoolYear.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { schoolId_name: { schoolId: 'personal-school-1', name: '2026-2027' } },
    }))
    expect(tx.academicPeriod.create).not.toHaveBeenCalled()
    expect(tx.grade.create).not.toHaveBeenCalled()
    expect(tx.section.create).not.toHaveBeenCalled()
    expect(tx.subject.create).not.toHaveBeenCalled()
    expect(tx.sectionSubject.create).not.toHaveBeenCalled()
    expect(result.user).toEqual({ id: user.id, email: user.email })
    expect(result.token).toBe('signed-token')
    expect(result.roles).toEqual([teacherRole, adminRole])
  })

  it('rejects login with wrong password', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      statusText: 'Unauthorized',
      json: vi.fn().mockResolvedValue({}),
    } as never)

    await expect(
      createService().login({ email: 'test@test.com', password: 'wrong' }),
    ).rejects.toBeInstanceOf(UnauthorizedException)

    expect(mocks.prisma.appUser.findUnique).not.toHaveBeenCalled()
  })

  it('rejects register with weak password (delegated to Supabase)', async () => {
    mocks.prisma.appUser.findUnique.mockResolvedValue(null)

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      statusText: 'Unprocessable Entity',
      json: vi.fn().mockResolvedValue({ message: 'Password should be at least 6 characters' }),
    } as never)

    await expect(
      createService().register({ ...registerDto, password: '123' }),
    ).rejects.toThrow('Password should be at least 6 characters')
  })

  it('rejects createSessionFromSupabaseToken with invalid token', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      statusText: 'Unauthorized',
      json: vi.fn().mockResolvedValue({}),
    } as never)

    await expect(
      createService().createSessionFromSupabaseToken('bad-token'),
    ).rejects.toBeInstanceOf(UnauthorizedException)
  })

  it('rejects onboarding when endDate precedes startDate', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({
        id: 'auth-created-user',
        email: registerDto.email,
      }),
    } as never)

    mocks.prisma.appUser.findUnique.mockResolvedValue(null)

    await expect(
      createService().completeOnboarding('good-token', {
        fullName: 'Test User',
        email: registerDto.email,
        school: {
          name: 'Escuela',
          primaryModality: 'general',
          schoolShift: 'morning',
          enabledSubsystems: ['regular'],
        },
        schoolYear: {
          name: '2025-2026',
          startDate: '2026-06-01',
          endDate: '2025-08-01',
        },
      } as never),
    ).rejects.toThrow(BadRequestException)
  })

  it('returns same message for forgotPassword regardless of email existence', async () => {
    const result = await createService().forgotPassword('nadie@test.com')

    expect(result).toEqual({ message: 'If the email exists, a reset link has been sent' })
    expect(fetch).toHaveBeenCalledWith(
      'https://example.supabase.co/auth/v1/recover',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ email: 'nadie@test.com' }),
      }),
    )
  })

  it('rejects inactive users before issuing a session', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({ user: { id: 'auth-created-user' } }),
    } as never)
    mocks.prisma.appUser.findUnique.mockResolvedValue({
      id: 'user-1',
      authUserId: 'auth-created-user',
      schoolId: 'school-1',
      status: 'INACTIVE',
    })

    await expect(createService().login(registerDto)).rejects.toThrow('Account is inactive')
    expect(jwtService.sign).not.toHaveBeenCalled()
  })

  it('returns a complete bootstrap and deduplicates permissions', async () => {
    const appUser = {
      id: 'user-1', authUserId: 'auth-user-1', schoolId: 'school-1',
      fullName: 'Admin User', email: 'admin@test.local', phone: null,
      avatarUrl: null, lastLoginAt: null, status: 'ACTIVE',
      createdAt, updatedAt,
    }
    const permission = {
      id: 'permission-1', key: 'courses.read', name: 'Leer cursos',
      description: null, status: 'ACTIVE', createdAt, updatedAt,
    }
    mocks.prisma.appUser.findUnique.mockResolvedValue(appUser)
    mocks.prisma.schoolYear.findFirst.mockResolvedValue({ id: 'year-1' })
    mocks.prisma.userRole.findMany.mockResolvedValue([
      {
        role: {
          id: 'role-1', key: 'admin', name: 'Administrador', description: null,
          status: 'ACTIVE', createdAt, updatedAt,
          rolePermissions: [{ permission }],
        },
      },
      {
        role: {
          id: 'role-2', key: 'director', name: 'Director', description: null,
          status: 'ACTIVE', createdAt, updatedAt,
          rolePermissions: [{ permission }],
        },
      },
    ])

    const result = await createService().getBootstrap('user-1', 'school-1')

    expect(result).toMatchObject({
      appUser: { id: 'user-1' },
      roles: [{ key: 'admin' }, { key: 'director' }],
      permissions: [{ key: 'courses.read' }],
      onboardingComplete: true,
    })
    expect(result?.permissions).toHaveLength(1)
  })
})
