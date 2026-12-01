/**
 * Servicio de estudiantes.
 *
 * Implementa la lógica de negocio para la gestión de estudiantes,
 * incluyendo operaciones CRUD, matrículas, apoderados,
 * notificaciones e importación masiva de datos desde archivos externos.
 */
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { prisma, Prisma, EnrollmentStatus, RecordStatus } from '@aula/database'
import { splitFullName } from '@aula/shared'
import {
  invalidateEnrollmentOptions,
  optionCache,
  optionCacheKeys,
} from '../../common/cache/option-cache'
import { CreateStudentDto } from './dto/create-student.dto'
import { UpdateStudentDto } from './dto/update-student.dto'
import { CreateEnrollmentDto } from './dto/create-enrollment.dto'
import {
  CreateCourseStudentDto,
  ImportCourseStudentRowDto,
} from './dto/course-enrollment.dto'
import { ImportStudentRowDto } from './dto/import-students.dto'
import { NotifyGuardiansDto } from './dto/notify-guardians.dto'

type CourseForEnrollment = {
  id: string
  schoolYearId: string
  gradeId: string
  sectionId: string
  subjectId?: string
}

type ImportPreviewRow = {
  rowNumber: number
  studentCode: string
  fullName: string
  duplicate: boolean
  errors: string[]
}

type EnrollmentCourseSummary = {
  gradeName: string
  gradeSequence: number | null
  academicLevelName: string
  sectionName: string
  subjectName: string
}

/**
 * Representa un error encontrado durante la importación de estudiantes.
 */
type ImportStudentError = {
  row: number
  reason: string
}

/** Fecha de nacimiento por defecto usada cuando no se puede parsear la fecha en una importación. */
const IMPORT_FALLBACK_BIRTH_DATE = new Date('2000-01-01T00:00:00')
const FAST_ENROLLMENT_BIRTH_DATE = new Date('2000-01-01T00:00:00')

function normalizeStudentName(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').replace(/\s+/g, ' ').trim().split(' ').sort().join(' ')
}

/**
 * Limpia un valor desconocido retornando su representación como texto
 * sin espacios al inicio o final, o una cadena vacía si no es texto.
 *
 * @param value - Valor a limpiar.
 * @returns Cadena de texto limpia o cadena vacía.
 */
function cleanText(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Verifica si los componentes año, mes y día forman una fecha válida.
 *
 * @param year - Año de la fecha.
 * @param month - Mes de la fecha (1-12).
 * @param day - Día de la fecha.
 * @returns true si la fecha es válida, false en caso contrario.
 */
function isValidDateParts(year: number, month: number, day: number) {
  const date = new Date(year, month - 1, day)
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  )
}

/**
 * Parsea una fecha de nacimiento desde un valor desconocido.
 *
 * Soporta formatos con separadores '/' o '-', tanto en orden
 * año-mes-día como día-mes-año. Si no se puede interpretar,
 * retorna una fecha por defecto.
 *
 * @param value - Valor a parsear como fecha de nacimiento.
 * @returns Objeto Date con la fecha parseada o la fecha por defecto.
 */
function parseBirthDate(value: unknown) {
  const raw = cleanText(value)
  if (!raw) return IMPORT_FALLBACK_BIRTH_DATE

  const parts = raw.split(/[/-]/)
  if (parts.length === 3) {
    const [first, second, third] = parts.map((part) => Number(part))

    if (parts[0].length === 4 && isValidDateParts(first, second, third)) {
      return new Date(first, second - 1, third)
    }

    if (isValidDateParts(third, second, first)) {
      return new Date(third, second - 1, first)
    }
  }

  const date = new Date(`${raw}T00:00:00`)
  if (!Number.isFinite(date.getTime())) return IMPORT_FALLBACK_BIRTH_DATE

  return date
}

function toRecordStatus(status?: string) {
  if (status === 'retired' || status === 'withdrawn') return 'INACTIVE'
  if (status === 'transferred') return 'INACTIVE'
  return 'ACTIVE'
}

/**
 * Servicio de estudiantes.
 *
 * Implementa la lógica de negocio para la gestión de estudiantes,
 * incluyendo operaciones CRUD, matrículas, apoderados,
 * notificaciones e importación masiva de datos.
 */
export function __test__clearCache() {
  optionCache.clear()
}

function compareEnrollmentCourses(first: EnrollmentCourseSummary, second: EnrollmentCourseSummary) {
  const levelDiff = getEnrollmentCourseLevelOrder(first) - getEnrollmentCourseLevelOrder(second)
  if (levelDiff !== 0) return levelDiff

  const gradeDiff = getEnrollmentCourseGradeOrder(first) - getEnrollmentCourseGradeOrder(second)
  if (gradeDiff !== 0) return gradeDiff

  const sectionDiff = first.sectionName.localeCompare(second.sectionName, 'es', { numeric: true })
  if (sectionDiff !== 0) return sectionDiff

  return first.subjectName.localeCompare(second.subjectName, 'es', { numeric: true })
}

function getEnrollmentCourseLevelOrder(course: EnrollmentCourseSummary) {
  const label = `${course.academicLevelName} ${course.gradeName}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

  if (label.includes('prim')) return 1
  if (label.includes('sec')) return 2
  return 3
}

function getEnrollmentCourseGradeOrder(course: EnrollmentCourseSummary) {
  if (typeof course.gradeSequence === 'number') return course.gradeSequence
  const match = course.gradeName.match(/\d+/)
  return match ? Number(match[0]) : Number.MAX_SAFE_INTEGER
}

@Injectable()
export class StudentsService {
  private async getCourseOrThrow(schoolId: string, courseId: string) {
    const assignment = await prisma.sectionSubject.findFirst({
      where: { id: courseId, schoolId, status: 'ACTIVE' },
    })
    if (assignment) return assignment

    const section = await prisma.section.findFirst({
      where: { id: courseId, schoolId, status: 'ACTIVE' },
    })
    if (!section) throw new NotFoundException('Course not found')

    const schoolYear = await prisma.schoolYear.findFirst({
      where: { schoolId, status: 'ACTIVE' },
      orderBy: { startDate: 'desc' },
    })
    if (!schoolYear) throw new NotFoundException('Active school year not found')

    return {
      id: section.id,
      schoolYearId: schoolYear.id,
      gradeId: section.gradeId,
      sectionId: section.id,
    }
  }

  async getEnrollmentCourses(schoolId: string) {
    return optionCache.withCache(
      optionCacheKeys.students.enrollmentCourses(schoolId),
      () => this._getEnrollmentCourses(schoolId),
    )
  }

  private async _getEnrollmentCourses(schoolId: string) {
    const courses = await prisma.sectionSubject.findMany({
      where: { schoolId, status: 'ACTIVE' },
      orderBy: { createdAt: 'desc' },
    })

    if (courses.length === 0) return []

    const gradeIds = [...new Set(courses.map((course) => course.gradeId))]
    const sectionIds = [...new Set(courses.map((course) => course.sectionId))]
    const subjectIds = [...new Set(courses.map((course) => course.subjectId))]
    const schoolYearIds = [
      ...new Set(courses.map((course) => course.schoolYearId)),
    ]

    const [grades, sections, subjects, schoolYears, enrollmentCounts] = await Promise.all([
      prisma.grade.findMany({
        where: {
          schoolId,
          id: { in: gradeIds },
        },
      }),
      prisma.section.findMany({
        where: {
          schoolId,
          id: { in: sectionIds },
        },
      }),
      prisma.subject.findMany({
        where: {
          schoolId,
          id: { in: subjectIds },
        },
      }),
      prisma.schoolYear.findMany({
        where: {
          schoolId,
          id: { in: schoolYearIds },
        },
      }),
      prisma.enrollment.groupBy({
        by: ['schoolYearId', 'gradeId', 'sectionId'],
        where: { schoolId, status: 'ACTIVE' },
        _count: { id: true },
      }),
    ])

    const gradeById = new Map(grades.map((item) => [item.id, item]))
    const sectionById = new Map(sections.map((item) => [item.id, item]))
    const subjectById = new Map(subjects.map((item) => [item.id, item]))
    const schoolYearById = new Map(schoolYears.map((item) => [item.id, item]))

    const countByKey = new Map(
      enrollmentCounts.map((e) => [`${e.schoolYearId}:${e.gradeId}:${e.sectionId}`, e._count.id]),
    )

    const groupedCourses = new Map<string, typeof courses>()
    for (const course of courses) {
      const key = `${course.schoolYearId}:${course.gradeId}:${course.sectionId}`
      const group = groupedCourses.get(key) ?? []
      group.push(course)
      groupedCourses.set(key, group)
    }

    return Array.from(groupedCourses.values()).map((courseGroup) => {
      const course = courseGroup[0]
      const courseMeta = course as { grade?: { name: string }; section?: { name: string }; subject?: { name: string }; schoolYear?: { name: string }; area?: string; shift?: string }
      const gradeName =
        gradeById.get(course.gradeId)?.name ?? courseMeta.grade?.name ?? ''
      const grade = gradeById.get(course.gradeId)
      const sectionName =
        sectionById.get(course.sectionId)?.name ??
        courseMeta.section?.name ??
        ''
      const schoolYearName =
        schoolYearById.get(course.schoolYearId)?.name ??
        courseMeta.schoolYear?.name ??
        ''
      const subjects = courseGroup.map((item) => {
        const subjectMeta = item as { subject?: { name: string; code?: string | null }; area?: string }
        const subject = subjectById.get(item.subjectId)
        const name = subject?.name ?? subjectMeta.subject?.name ?? ''
        const code = subject?.code ?? subjectMeta.subject?.code ?? ''
        return {
          id: item.subjectId,
          name,
          code,
          area: typeof subjectMeta.area === 'string' ? subjectMeta.area : name,
        }
      })
      const studentCount =
        countByKey.get(`${course.schoolYearId}:${course.gradeId}:${course.sectionId}`) ?? 0
      const subjectName =
        subjects.length === 1 ? subjects[0].name : `${subjects.length} asignaturas`

      return {
        id: course.sectionId,
        gradeId: course.gradeId,
        sectionId: course.sectionId,
        subjectId: course.subjectId,
        schoolYearId: course.schoolYearId,
        gradeName,
        gradeSequence: grade?.sequence ?? null,
        academicLevelName: grade?.level ?? '',
        sectionName,
        area:
          typeof courseMeta.area === 'string' ? courseMeta.area : subjects[0]?.area ?? '',
        subjectName,
        subjects,
        subjectCount: subjects.length,
        shift: typeof courseMeta.shift === 'string' ? courseMeta.shift : '',
        schoolYearName,
        studentCount,
        label:
          `${gradeName} ${sectionName} - ${subjectName} - ${schoolYearName}`.trim(),
      }
    }).sort(compareEnrollmentCourses)
  }

  async getStudentsByCourse(schoolId: string, courseId: string, status: 'active' | 'withdrawn' = 'active') {
    const course = await this.getCourseOrThrow(schoolId, courseId)
    const enrollments = await prisma.enrollment.findMany({
      where: {
        schoolId,
        schoolYearId: course.schoolYearId,
        gradeId: course.gradeId,
        sectionId: course.sectionId,
        status: status === 'withdrawn' ? 'WITHDRAWN' : 'ACTIVE',
      },
      include: { _count: { select: { attendanceDailies: true, attendanceClasses: true, gradesRecords: true, evaluationActivityGroupMembers: true, courseTeamMembers: true } } },
    })
    const studentIds = enrollments.map((item) => item.studentId)
    if (studentIds.length === 0) return []

    const journalStudents = await prisma.teacherJournalStudent.findMany({
      where: { schoolId, studentId: { in: studentIds } },
      select: { studentId: true },
    })
    const studentsWithJournal = new Set((journalStudents ?? []).map((item) => item.studentId))

    const students = await prisma.student.findMany({
      where: { schoolId, id: { in: studentIds } },
      orderBy: { lastName: 'asc' },
    })
    const enrollmentByStudentId = new Map(
      enrollments.map((item) => [item.studentId, item]),
    )

    return students
      .map((student) => ({
        ...student,
        status: String(student.status).toLowerCase(),
        fullName: `${student.firstName} ${student.lastName}`.trim(),
        enrollmentId: enrollmentByStudentId.get(student.id)?.id ?? null,
        listNumber: enrollmentByStudentId.get(student.id)?.listNumber ?? null,
        canDeletePermanently: !studentsWithJournal.has(student.id)
          && Object.values(enrollmentByStudentId.get(student.id)?._count ?? {}).every((count) => count === 0),
      }))
      .sort((first, second) => (first.listNumber ?? Number.MAX_SAFE_INTEGER) - (second.listNumber ?? Number.MAX_SAFE_INTEGER)
        || first.fullName.localeCompare(second.fullName, 'es'))
  }

  private async getNextListNumber(schoolId: string, course: CourseForEnrollment) {
    const enrollments = await prisma.enrollment.findMany({
      where: { schoolId, schoolYearId: course.schoolYearId, gradeId: course.gradeId, sectionId: course.sectionId, status: 'ACTIVE' },
      select: { listNumber: true },
    })
    return Math.max(0, ...((enrollments ?? []).map((item) => item.listNumber ?? 0))) + 1
  }

  private async findReusableStudentByCode(
    schoolId: string,
    course: CourseForEnrollment,
    studentCode: string,
  ) {
    const existingStudent = await prisma.student.findFirst({
      where: { schoolId, studentCode },
    })
    if (!existingStudent) return null

    const existingEnrollment = await prisma.enrollment.findFirst({
      where: {
        schoolId,
        studentId: existingStudent.id,
        schoolYearId: course.schoolYearId,
        gradeId: course.gradeId,
        sectionId: course.sectionId,
        status: 'ACTIVE',
      },
    })

    if (existingEnrollment) {
      throw new BadRequestException(
        'Ya existe un estudiante con esta matrícula en este curso.',
      )
    }
    const existingYearEnrollment = await prisma.enrollment.findFirst({
      where: {
        schoolId,
        studentId: existingStudent.id,
        schoolYearId: course.schoolYearId,
        status: 'ACTIVE',
      },
    })

    if (existingYearEnrollment) {
      throw new BadRequestException(
        'Este estudiante ya tiene matrícula activa en este año escolar.',
      )
    }

    return existingStudent
  }

  async createStudentInCourse(
    schoolId: string,
    courseId: string,
    dto: CreateCourseStudentDto,
  ) {
    const course = await this.getCourseOrThrow(schoolId, courseId)
    const studentCode = dto.studentCode?.trim() || `TEMP-${crypto.randomUUID()}`
    const reusableStudent = await this.findReusableStudentByCode(
      schoolId,
      course,
      studentCode,
    )
    const listNumber = await this.getNextListNumber(schoolId, course)
    const { firstName, lastName } = splitFullName(dto.fullName)

    const student = await prisma.$transaction(async (tx) => {
      const created =
        reusableStudent ??
        (await tx.student.create({
          data: {
            schoolId,
            studentCode,
            firstName,
            lastName,
            documentId: dto.documentId || null,
            birthDate: dto.birthDate
              ? new Date(dto.birthDate)
              : FAST_ENROLLMENT_BIRTH_DATE,
            gender: dto.gender || null,
            address: dto.address || null,
            status: toRecordStatus(dto.status) as RecordStatus,
          },
        }))
      const enrollment = await tx.enrollment.upsert({
        where: {
          studentId_schoolYearId: {
            studentId: created.id,
            schoolYearId: course.schoolYearId,
          },
        },
        update: {
          gradeId: course.gradeId,
          sectionId: course.sectionId,
          status: 'ACTIVE',
          academicStatus: 'active',
          transferNotes: null,
          listNumber,
        },
        create: {
          schoolId,
          studentId: created.id,
          schoolYearId: course.schoolYearId,
          gradeId: course.gradeId,
          sectionId: course.sectionId,
          status: 'ACTIVE',
          listNumber,
        },
      })
      return { student: created, enrollment }
    })
    invalidateEnrollmentOptions(schoolId)

    return {
      ...student.student,
      enrollmentId: student.enrollment.id,
      listNumber: student.enrollment.listNumber ?? listNumber,
      fullName: `${student.student.firstName} ${student.student.lastName}`.trim(),
    }
  }

  async previewCourseImport(
    schoolId: string,
    courseId: string,
    rows: ImportCourseStudentRowDto[],
  ) {
    const course = await this.getCourseOrThrow(schoolId, courseId)
    const seenCodes = new Set<string>()
    const seenNames = new Set<string>()
    const hasRowsWithoutCode = rows.some((row) => !cleanText(row.studentCode))
    const existingNames = hasRowsWithoutCode
      ? new Set(((await prisma.student.findMany({
          where: {
            schoolId,
            enrollments: { some: { schoolYearId: course.schoolYearId, gradeId: course.gradeId, sectionId: course.sectionId, status: 'ACTIVE' } },
          },
          select: { firstName: true, lastName: true },
        })) ?? []).map((student) => normalizeStudentName(`${student.firstName} ${student.lastName}`)))
      : new Set<string>()
    const preview: ImportPreviewRow[] = []

    for (const [index, row] of rows.entries()) {
      const studentCode = cleanText(row.studentCode)
      const fullName = cleanText(row.fullName)
      const errors: string[] = []
      const normalizedName = normalizeStudentName(fullName)
      const duplicate = studentCode
        ? seenCodes.has(studentCode)
        : Boolean(normalizedName && (seenNames.has(normalizedName) || existingNames.has(normalizedName)))
      if (!fullName) errors.push('Nombre requerido.')
      if (studentCode) seenCodes.add(studentCode)
      if (normalizedName) seenNames.add(normalizedName)
      if (studentCode) {
        const existingStudent = await prisma.student.findFirst({
          where: { schoolId, studentCode },
        })
        if (existingStudent) {
          const existingCourseEnrollment = await prisma.enrollment.findFirst({
            where: {
              schoolId,
              studentId: existingStudent.id,
              schoolYearId: course.schoolYearId,
              gradeId: course.gradeId,
              sectionId: course.sectionId,
              status: 'ACTIVE',
            },
          })
          if (existingCourseEnrollment) errors.push('Ya existe en este curso.')

          const existingYearEnrollment = await prisma.enrollment.findFirst({
            where: {
              schoolId,
              studentId: existingStudent.id,
              schoolYearId: course.schoolYearId,
              status: 'ACTIVE',
            },
          })
          if (existingYearEnrollment && !existingCourseEnrollment) {
            errors.push('Ya tiene matrícula activa en este año escolar.')
          }
        }
      }
      preview.push({
        rowNumber: index + 1,
        studentCode,
        fullName,
        duplicate,
        errors,
      })
    }

    return {
      rows: preview,
      detectedStudents: preview.filter((row) => row.fullName).length,
      detectedCodes: preview.filter((row) => row.studentCode).length,
      duplicates: preview.filter(
        (row) =>
          row.duplicate || row.errors.some((error) => error.includes('existe')),
      ).length,
      errors: preview.reduce((count, row) => count + row.errors.length, 0),
    }
  }

  async importStudentsInCourse(
    schoolId: string,
    courseId: string,
    rows: ImportCourseStudentRowDto[],
  ) {
    const preview = await this.previewCourseImport(schoolId, courseId, rows)
    const validRows = preview.rows.filter(
      (row) => row.fullName && !row.duplicate && row.errors.length === 0,
    )
    if (validRows.length === 0) return { imported: 0, errors: [] }

    const course = await this.getCourseOrThrow(schoolId, courseId)
    let nextListNumber = await this.getNextListNumber(schoolId, course)
    const codes = validRows.map((r) => r.studentCode).filter(Boolean) as string[]
    const existingByCode = codes.length > 0
      ? new Map((await prisma.student.findMany({
          where: { schoolId, studentCode: { in: codes } },
          select: { id: true, studentCode: true, firstName: true, lastName: true },
        })).map((s) => [s.studentCode, s]))
      : new Map()

    const newStudents: { schoolId: string; studentCode: string; firstName: string; lastName: string; birthDate: Date; status: RecordStatus }[] = []
    const enrollments: { schoolId: string; studentId: string; schoolYearId: string; gradeId: string; sectionId: string; status: EnrollmentStatus; listNumber: number }[] = []
    let imported = 0
    const reusableStudentIds: string[] = []
    const errors: ImportStudentError[] = []

    for (const row of validRows) {
      const studentCode = row.studentCode || `TEMP-${Date.now()}-${row.rowNumber}`
      const existing = existingByCode.get(studentCode)
      const { firstName, lastName } = splitFullName(row.fullName)

      if (existing) {
        reusableStudentIds.push(existing.id)
      } else {
        newStudents.push({
          schoolId,
          studentCode,
          firstName,
          lastName,
          birthDate: FAST_ENROLLMENT_BIRTH_DATE,
          status: RecordStatus.ACTIVE,
        })
      }
    }

    if (newStudents.length > 0) {
      await prisma.student.createMany({ data: newStudents })
      const created = await prisma.student.findMany({
        where: { schoolId, studentCode: { in: newStudents.map((s) => s.studentCode) } },
        select: { id: true, studentCode: true },
      })
      for (const s of created) {
        enrollments.push({
          schoolId,
          studentId: s.id,
          schoolYearId: course.schoolYearId,
          gradeId: course.gradeId,
          sectionId: course.sectionId,
          status: EnrollmentStatus.ACTIVE,
          listNumber: nextListNumber++,
        })
      }
    }

    if (reusableStudentIds.length > 0) {
      const reactivated = await Promise.all(reusableStudentIds.map((studentId) => prisma.enrollment.updateMany({
        where: { schoolId, studentId, schoolYearId: course.schoolYearId, status: { not: 'ACTIVE' } },
        data: { gradeId: course.gradeId, sectionId: course.sectionId, status: 'ACTIVE', listNumber: nextListNumber++, academicStatus: 'active', transferNotes: null },
      })))
      imported += reactivated.reduce((total, result) => total + result.count, 0)
    }

    if (enrollments.length > 0) {
      const created = await prisma.enrollment.createMany({ data: enrollments, skipDuplicates: true })
      imported += created.count
      invalidateEnrollmentOptions(schoolId)
    }

    return { imported, errors }
  }

  async withdrawStudentFromCourse(
    schoolId: string,
    courseId: string,
    studentId: string,
  ) {
    const course = await this.getCourseOrThrow(schoolId, courseId)
    const enrollment = await prisma.enrollment.findFirst({
      where: {
        schoolId,
        studentId,
        schoolYearId: course.schoolYearId,
        gradeId: course.gradeId,
        sectionId: course.sectionId,
        status: 'ACTIVE',
      },
    })

    if (!enrollment) throw new NotFoundException('Enrollment not found')

    const updated = await prisma.enrollment.update({
      where: { id: enrollment.id },
      data: {
        status: 'WITHDRAWN',
        academicStatus: 'withdrawn',
      },
    })
    invalidateEnrollmentOptions(schoolId)
    return updated
  }

  async restoreStudentToCourse(schoolId: string, courseId: string, studentId: string) {
    const course = await this.getCourseOrThrow(schoolId, courseId)
    const enrollment = await prisma.enrollment.findFirst({
      where: { schoolId, studentId, schoolYearId: course.schoolYearId, gradeId: course.gradeId, sectionId: course.sectionId, status: 'WITHDRAWN' },
    })
    if (!enrollment) throw new NotFoundException('Enrollment not found')
    const updated = await prisma.enrollment.update({
      where: { id: enrollment.id },
      data: { status: 'ACTIVE', academicStatus: 'active', listNumber: await this.getNextListNumber(schoolId, course) },
    })
    invalidateEnrollmentOptions(schoolId)
    return updated
  }

  async updateCourseStudentListNumber(schoolId: string, courseId: string, studentId: string, listNumber: number) {
    const course = await this.getCourseOrThrow(schoolId, courseId)
    const enrollments = await prisma.enrollment.findMany({
      where: { schoolId, schoolYearId: course.schoolYearId, gradeId: course.gradeId, sectionId: course.sectionId, status: 'ACTIVE' },
    })
    const current = (enrollments ?? []).find((item) => item.studentId === studentId)
    if (!current) throw new NotFoundException('Enrollment not found')
    const occupied = (enrollments ?? []).find((item) => item.listNumber === listNumber)
    await prisma.$transaction(async (tx) => {
      await tx.enrollment.update({ where: { id: current.id }, data: { listNumber: null } })
      if (occupied && occupied.id !== current.id) await tx.enrollment.update({ where: { id: occupied.id }, data: { listNumber: current.listNumber } })
      await tx.enrollment.update({ where: { id: current.id }, data: { listNumber } })
    })
    return { listNumber }
  }

  async reorderCourseStudents(schoolId: string, courseId: string, studentIds: string[]) {
    const course = await this.getCourseOrThrow(schoolId, courseId)
    const enrollments = await prisma.enrollment.findMany({
      where: { schoolId, schoolYearId: course.schoolYearId, gradeId: course.gradeId, sectionId: course.sectionId, status: 'ACTIVE' },
      select: { id: true, studentId: true },
    })
    if ((enrollments ?? []).length !== studentIds.length || new Set(studentIds).size !== studentIds.length) {
      throw new BadRequestException('La lista debe incluir una sola vez a todos los estudiantes activos.')
    }
    const byStudent = new Map((enrollments ?? []).map((item) => [item.studentId, item.id]))
    if (studentIds.some((id) => !byStudent.has(id))) throw new BadRequestException('La lista contiene estudiantes que no pertenecen al curso.')
    await prisma.$transaction(async (tx) => {
      await Promise.all((enrollments ?? []).map((item) => tx.enrollment.update({ where: { id: item.id }, data: { listNumber: null } })))
      await Promise.all(studentIds.map((id, index) => tx.enrollment.update({ where: { id: byStudent.get(id)! }, data: { listNumber: index + 1 } })))
    })
    return { updated: studentIds.length }
  }

  async deleteCourseStudentPermanently(schoolId: string, courseId: string, studentId: string) {
    const course = await this.getCourseOrThrow(schoolId, courseId)
    const enrollment = await prisma.enrollment.findFirst({
      where: { schoolId, studentId, schoolYearId: course.schoolYearId, gradeId: course.gradeId, sectionId: course.sectionId },
      include: { _count: { select: { attendanceDailies: true, attendanceClasses: true, gradesRecords: true, evaluationActivityGroupMembers: true, courseTeamMembers: true } } },
    })
    if (!enrollment) throw new NotFoundException('Enrollment not found')
    const journalCount = await prisma.teacherJournalStudent.count({ where: { schoolId, studentId } })
    const hasHistory = journalCount > 0 || Object.values(enrollment._count).some((count) => count > 0)
    if (hasHistory) throw new BadRequestException('El estudiante tiene historial académico y solo puede retirarse del curso.')
    await prisma.enrollment.delete({ where: { id: enrollment.id } })
    invalidateEnrollmentOptions(schoolId)
    return { deleted: true }
  }

  async transferStudentToCourse(
    schoolId: string,
    courseId: string,
    studentId: string,
    targetCourseId: string,
  ) {
    if (courseId === targetCourseId) {
      throw new BadRequestException('Selecciona un curso destino diferente.')
    }

    const sourceCourse = await this.getCourseOrThrow(schoolId, courseId)
    const targetCourse = await this.getCourseOrThrow(schoolId, targetCourseId)

    const enrollment = await prisma.enrollment.findFirst({
      where: {
        schoolId,
        studentId,
        schoolYearId: sourceCourse.schoolYearId,
        gradeId: sourceCourse.gradeId,
        sectionId: sourceCourse.sectionId,
        status: 'ACTIVE',
      },
    })

    if (!enrollment) throw new NotFoundException('Enrollment not found')

    const existingTargetEnrollment = await prisma.enrollment.findFirst({
      where: {
        schoolId,
        studentId,
        schoolYearId: targetCourse.schoolYearId,
        gradeId: targetCourse.gradeId,
        sectionId: targetCourse.sectionId,
        status: 'ACTIVE',
      },
    })

    if (existingTargetEnrollment) {
      throw new BadRequestException(
        'El estudiante ya está matriculado en el curso destino.',
      )
    }

    const updated = await prisma.enrollment.update({
      where: { id: enrollment.id },
      data: {
        schoolYearId: targetCourse.schoolYearId,
        gradeId: targetCourse.gradeId,
        sectionId: targetCourse.sectionId,
        status: 'ACTIVE',
        academicStatus: 'transferred',
        transferNotes: `Trasladado desde curso ${sourceCourse.id}`,
      },
    })
    invalidateEnrollmentOptions(schoolId)
    return updated
  }

  /**
   * Obtiene una lista paginada de estudiantes con filtros opcionales.
   *
   * @param schoolId - Identificador del colegio.
   * @param search - Término de búsqueda para filtrar por nombre, apellido o código.
   * @param status - Estado del estudiante para filtrar (ej. ACTIVE, INACTIVE, all).
   * @param page - Número de página (por defecto 1).
   * @param pageSize - Tamaño de página (por defecto 50).
   * @returns Objeto con la lista de estudiantes, total, página y tamaño de página.
   */
  async findAll(
    schoolId: string,
    search?: string,
    status?: string,
    page = 1,
    pageSize = 50,
  ) {
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100 || !Number.isSafeInteger((page - 1) * pageSize)) {
      throw new BadRequestException('La página debe ser positiva y el tamaño estar entre 1 y 100.')
    }
    const where: Prisma.StudentWhereInput = { schoolId }

    if (status && status !== 'all') {
      where.status = status.toUpperCase() as RecordStatus
    }

    if (search) {
      const term = search.trim()
      where.OR = [
        { firstName: { contains: term, mode: 'insensitive' } },
        { lastName: { contains: term, mode: 'insensitive' } },
        { studentCode: { contains: term, mode: 'insensitive' } },
      ]
    }

    const skip = (page - 1) * pageSize

    const data = await prisma.student.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: 'desc' },
    })
    const total = await prisma.student.count({ where })

    return { data, total, page, pageSize }
  }

  /**
   * Busca un estudiante por su identificador dentro de un colegio.
   *
   * @param schoolId - Identificador del colegio.
   * @param id - Identificador del estudiante.
   * @returns El estudiante encontrado.
   * @throws NotFoundException si el estudiante no existe.
   */
  async findOne(schoolId: string, id: string) {
    const student = await prisma.student.findFirst({ where: { id, schoolId } })
    if (!student) throw new NotFoundException('Student not found')
    return student
  }

  /**
   * Crea un nuevo estudiante en el sistema.
   *
   * @param schoolId - Identificador del colegio.
   * @param dto - Datos del estudiante a crear.
   * @returns El estudiante creado.
   */
  create(schoolId: string, dto: CreateStudentDto) {
    return prisma.student.create({
      data: {
        schoolId,
        studentCode: dto.studentCode,
        firstName: dto.firstName,
        lastName: dto.lastName,
        documentId: dto.documentId ?? null,
        birthDate: dto.birthDate
          ? new Date(dto.birthDate)
          : FAST_ENROLLMENT_BIRTH_DATE,
        gender: dto.gender ?? null,
        address: dto.address ?? null,
      },
    })
  }

  /**
   * Actualiza los datos de un estudiante existente.
   *
   * Solo actualiza los campos proporcionados en el DTO.
   *
   * @param schoolId - Identificador del colegio.
   * @param id - Identificador del estudiante a actualizar.
   * @param dto - Datos parciales a modificar del estudiante.
   * @returns El estudiante actualizado.
   * @throws NotFoundException si el estudiante no existe.
   */
  async update(schoolId: string, id: string, dto: UpdateStudentDto) {
    const student = await prisma.student.findFirst({ where: { id, schoolId } })
    if (!student) throw new NotFoundException('Student not found')

    return prisma.student.update({
      where: { id },
      data: {
        ...(dto.firstName && { firstName: dto.firstName }),
        ...(dto.lastName && { lastName: dto.lastName }),
        ...(dto.documentId !== undefined && { documentId: dto.documentId }),
        ...(dto.birthDate && { birthDate: new Date(dto.birthDate) }),
        ...(dto.gender !== undefined && { gender: dto.gender }),
        ...(dto.address !== undefined && { address: dto.address }),
        ...(dto.studentCode && { studentCode: dto.studentCode }),
      },
    })
  }

  /**
   * Desactiva un estudiante cambiando su estado a INACTIVE.
   *
   * @param schoolId - Identificador del colegio.
   * @param id - Identificador del estudiante a desactivar.
   * @returns El estudiante con el estado actualizado.
   * @throws NotFoundException si el estudiante no existe.
   */
  async deactivate(schoolId: string, id: string) {
    const student = await prisma.student.findFirst({ where: { id, schoolId } })
    if (!student) throw new NotFoundException('Student not found')

    return prisma.student.update({
      where: { id },
      data: { status: 'INACTIVE' },
    })
  }

  /**
   * Obtiene todas las matrículas de un estudiante.
   *
   * @param schoolId - Identificador del colegio.
   * @param studentId - Identificador del estudiante.
   * @returns Lista de matrículas del estudiante.
   */
  async getEnrollments(schoolId: string, studentId: string) {
    await this.findOne(schoolId, studentId)
    return prisma.enrollment.findMany({
      where: { schoolId, studentId },
    })
  }

  /**
   * Crea una nueva matrícula para un estudiante en un grado, sección y año escolar.
   *
   * Valida que el estudiante, grado, sección y año escolar existan
   * y pertenezcan al colegio especificado.
   *
   * @param schoolId - Identificador del colegio.
   * @param dto - Datos de la matrícula a crear.
   * @returns La matrícula creada.
   * @throws NotFoundException si alguna entidad relacionada no existe.
   */
  async createEnrollment(schoolId: string, dto: CreateEnrollmentDto) {
    const student = await prisma.student.findFirst({ where: { id: dto.studentId, schoolId } })
    const grade = await prisma.grade.findFirst({ where: { id: dto.gradeId, schoolId } })
    const section = await prisma.section.findFirst({
      where: { id: dto.sectionId, schoolId, gradeId: dto.gradeId },
    })
    const schoolYear = await prisma.schoolYear.findFirst({
      where: { id: dto.schoolYearId, schoolId },
    })
    if (!student) throw new NotFoundException('Student not found')
    if (!grade) throw new NotFoundException('Grade not found')
    if (!section) throw new NotFoundException('Section not found')
    if (!schoolYear) throw new NotFoundException('School year not found')

    const enrollment = await prisma.enrollment.create({
      data: {
        studentId: dto.studentId,
        gradeId: dto.gradeId,
        sectionId: dto.sectionId,
        schoolYearId: dto.schoolYearId,
        schoolId,
        enrollmentDate: dto.enrollmentDate
          ? new Date(dto.enrollmentDate)
          : new Date(),
        academicStatus: dto.academicStatus ?? 'active',
        isRepeating: dto.isRepeating ?? false,
      },
    })
    invalidateEnrollmentOptions(schoolId)
    return enrollment
  }

  /**
   * Elimina una matrícula junto con sus registros de asistencia y calificaciones.
   *
   * @param schoolId - Identificador del colegio.
   * @param id - Identificador de la matrícula a eliminar.
   * @returns La matrícula eliminada.
   * @throws NotFoundException si la matrícula no existe.
   */
  async deleteEnrollment(schoolId: string, id: string) {
    const enrollment = await prisma.enrollment.findFirst({
      where: { id, schoolId },
    })
    if (!enrollment) throw new NotFoundException('Enrollment not found')

    const deleted = await prisma.$transaction(async (tx) => {
      await tx.attendanceClass.deleteMany({ where: { enrollmentId: id } })
      await tx.attendanceDaily.deleteMany({ where: { enrollmentId: id } })
      await tx.gradesRecord.deleteMany({ where: { enrollmentId: id } })
      return tx.enrollment.delete({ where: { id } })
    })
    invalidateEnrollmentOptions(schoolId)
    return deleted
  }

  /**
   * Obtiene los grados activos con sus secciones correspondientes.
   *
   * @param schoolId - Identificador del colegio.
   * @returns Lista de grados ordenados por secuencia, cada uno con sus secciones.
   */
  async getGradesWithSections(schoolId: string) {
    const grades = await prisma.grade.findMany({
      where: { schoolId, status: 'ACTIVE' },
      orderBy: { sequence: 'asc' },
    })

    const sections = await prisma.section.findMany({
      where: { schoolId, status: 'ACTIVE' },
      orderBy: { name: 'asc' },
    })

    return grades.map((grade) => ({
      id: grade.id,
      name: grade.name,
      sections: sections
        .filter((s) => s.gradeId === grade.id)
        .map((s) => ({ id: s.id, name: s.name })),
    }))
  }

  /**
   * Obtiene los apoderados asociados a un estudiante.
   *
   * @param schoolId - Identificador del colegio.
   * @param studentId - Identificador del estudiante.
   * @returns Lista de vínculos entre el estudiante y sus apoderados.
   */
  async getGuardians(schoolId: string, studentId: string) {
    await this.findOne(schoolId, studentId)
    const links = await prisma.studentGuardian.findMany({
      where: { schoolId, studentId },
    })
    return links
  }

  /**
   * Importa estudiantes de forma masiva desde un arreglo de datos.
   *
   * Valida cada fila, detecta duplicados por código y documento,
   * y crea los estudiantes en la base de datos. Retorna los
   * resultados exitosos y los errores encontrados.
   *
   * @param schoolId - Identificador del colegio.
   * @param students - Arreglo de datos de estudiantes a importar.
   * @returns Objeto con los estudiantes importados y la lista de errores.
   * @throws BadRequestException si el cuerpo no es un arreglo.
   */
  async importStudents(schoolId: string, students: ImportStudentRowDto[]) {
    if (!Array.isArray(students)) {
      throw new BadRequestException(
        'El cuerpo debe incluir un arreglo de estudiantes.',
      )
    }

    const results = []
    const errors: ImportStudentError[] = []
    const seenCodes = new Set<string>()
    const seenDocuments = new Set<string>()

    for (const [index, s] of students.entries()) {
      const row = index + 1
      const firstName = cleanText(s.firstName)
      const lastName = cleanText(s.lastName)
      const documentId = cleanText(s.documentId)
      const birthDate = parseBirthDate(s.birthDate)
      const generatedCode = `IMP-${Date.now()}-${index + 1}`
      const studentCode = cleanText(s.studentCode) || generatedCode

      if (!firstName || !lastName) {
        errors.push({ row, reason: 'Falta nombre o apellido' })
        continue
      }

      if (seenCodes.has(studentCode)) {
        errors.push({
          row,
          reason: `Codigo duplicado en el archivo: ${studentCode}`,
        })
        continue
      }

      if (documentId && seenDocuments.has(documentId)) {
        errors.push({
          row,
          reason: `Documento duplicado en el archivo: ${documentId}`,
        })
        continue
      }

      seenCodes.add(studentCode)
      if (documentId) seenDocuments.add(documentId)

      const data: Prisma.StudentUncheckedCreateInput = {
        schoolId,
        studentCode,
        firstName,
        lastName,
        birthDate,
        documentId: documentId || null,
        gender: cleanText(s.gender) || null,
        address: cleanText(s.address) || null,
      }

      try {
        const created = await prisma.student.create({ data })
        results.push(created)
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          const target = Array.isArray(error.meta?.target)
            ? error.meta.target.join(', ')
            : String(error.meta?.target ?? 'campo unico')

          errors.push({
            row,
            reason: target.includes('document')
              ? 'Ya existe un estudiante con ese documento'
              : 'Ya existe un estudiante con ese codigo',
          })
          continue
        }

        throw error
      }
    }

    return { imported: results.length, students: results, errors }
  }

  /**
   * Envía una notificación simulada a los apoderados de un estudiante.
   *
   * @param schoolId - Identificador del colegio.
   * @param studentId - Identificador del estudiante.
   * @param body - Objeto con el mensaje y asunto de la notificación.
   * @returns Resultado de la operación con el número de apoderados notificados.
   */
  async notifyGuardians(
    schoolId: string,
    studentId: string,
    createdBy: string,
    dto: NotifyGuardiansDto,
  ) {
    await this.findOne(schoolId, studentId)
    const links = await prisma.studentGuardian.findMany({
      where: { schoolId, studentId },
    })
    const subject = dto.subject ?? 'Notificación del colegio'
    const message = dto.message ?? ''

    if (links.length) {
      await prisma.guardianNotification.createMany({
        data: links.map((link) => ({
          schoolId,
          studentId,
          guardianId: link.guardianId,
          createdBy,
          subject,
          message,
          status: 'queued',
        })),
      })
    }

    return {
      notified: links.length,
      message,
      subject,
      guardians: links,
    }
  }
}
