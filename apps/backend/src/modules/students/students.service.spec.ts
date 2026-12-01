import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BadRequestException } from '@nestjs/common'
import { optionCache, optionCacheKeys } from '../../common/cache/option-cache'
import { StudentsService, __test__clearCache } from './students.service'

const mocks = vi.hoisted(() => ({
  prisma: {
    $transaction: vi.fn(),
    sectionSubject: { findFirst: vi.fn(), findMany: vi.fn() },
    grade: { findMany: vi.fn() },
    section: { findFirst: vi.fn(), findMany: vi.fn() },
    subject: { findMany: vi.fn() },
    schoolYear: { findFirst: vi.fn(), findMany: vi.fn() },
    enrollment: {
      groupBy: vi.fn(),
      create: vi.fn(),
      createMany: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      upsert: vi.fn(),
    },
    student: { create: vi.fn(), createMany: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() },
    teacherJournalStudent: { findMany: vi.fn(), count: vi.fn() },
    studentGuardian: { findMany: vi.fn() },
    guardianNotification: { createMany: vi.fn() },
  },
}))

vi.mock('@aula/database', () => ({
  prisma: mocks.prisma,
  Prisma: { PrismaClientKnownRequestError: class {} },
  RecordStatus: { ACTIVE: 'active', INACTIVE: 'inactive', ARCHIVED: 'archived' },
  EnrollmentStatus: { ACTIVE: 'ACTIVE', TRANSFERRED: 'TRANSFERRED', WITHDRAWN: 'WITHDRAWN', COMPLETED: 'COMPLETED' },
}))

function createService() {
  return new StudentsService()
}

describe('StudentsService pagination', () => {
  it.each([0, -1, NaN, 101, 1.5])('rejects invalid page size %s', async (pageSize) => {
    await expect(createService().findAll('school-1', undefined, undefined, 1, pageSize))
      .rejects.toBeInstanceOf(BadRequestException)
  })

  it('rejects a page whose offset exceeds safe integer range', async () => {
    await expect(createService().findAll('school-1', undefined, undefined, Number.MAX_SAFE_INTEGER, 100))
      .rejects.toBeInstanceOf(BadRequestException)
  })
})

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function mockCourse() {
  mocks.prisma.sectionSubject.findFirst.mockResolvedValue({
    id: 'course-1',
    schoolId: 'school-1',
    schoolYearId: 'year-1',
    gradeId: 'grade-1',
    sectionId: 'section-1',
    subjectId: 'subject-1',
    status: 'ACTIVE',
  })
}

describe('StudentsService course enrollment', () => {
  beforeEach(() => {
    __test__clearCache()
    vi.resetAllMocks()
    mocks.prisma.$transaction.mockImplementation((callback) =>
      callback({
        student: { create: mocks.prisma.student.create },
        enrollment: { upsert: mocks.prisma.enrollment.upsert },
      }),
    )
    mocks.prisma.teacherJournalStudent.findMany.mockResolvedValue([])
    mocks.prisma.teacherJournalStudent.count.mockResolvedValue(0)
    mocks.prisma.grade.findMany.mockResolvedValue([
      { id: 'grade-1', name: '3ro Secundaria', level: 'Nivel Secundario' },
    ])
    mocks.prisma.section.findMany.mockResolvedValue([
      { id: 'section-1', name: 'A' },
    ])
    mocks.prisma.subject.findMany.mockResolvedValue([
      { id: 'subject-1', name: 'Lengua Española', code: 'LEN' },
    ])
    mocks.prisma.schoolYear.findMany.mockResolvedValue([
      { id: 'year-1', name: '2026-2027' },
    ])
  })

  it('lists courses available for enrollment with student counts', async () => {
    mocks.prisma.sectionSubject.findMany.mockResolvedValue([
      {
        id: 'section-1',
        schoolYearId: 'year-1',
        gradeId: 'grade-1',
        sectionId: 'section-1',
        subjectId: 'subject-1',
        status: 'ACTIVE',
        grade: {
          id: 'grade-1',
          name: '3ro Secundaria',
          level: 'Nivel Secundario',
        },
        section: { id: 'section-1', name: 'A' },
        subject: { id: 'subject-1', name: 'Lengua Española', code: 'LEN' },
        schoolYear: { id: 'year-1', name: '2026-2027' },
      },
    ])
    mocks.prisma.enrollment.groupBy.mockResolvedValue([
      { schoolYearId: 'year-1', gradeId: 'grade-1', sectionId: 'section-1', _count: { id: 2 } },
    ])

    const result = await createService().getEnrollmentCourses('school-1')

    expect(result).toEqual([
      expect.objectContaining({
        id: 'section-1',
        label: '3ro Secundaria A - Lengua Española - 2026-2027',
        studentCount: 2,
      }),
    ])
  })

  it('groups multiple subjects from the same section into one enrollment course', async () => {
    mocks.prisma.sectionSubject.findMany.mockResolvedValue([
      {
        id: 'section-1',
        schoolYearId: 'year-1',
        gradeId: 'grade-1',
        sectionId: 'section-1',
        subjectId: 'subject-1',
        status: 'ACTIVE',
      },
      {
        id: 'course-2',
        schoolYearId: 'year-1',
        gradeId: 'grade-1',
        sectionId: 'section-1',
        subjectId: 'subject-2',
        status: 'ACTIVE',
      },
    ])
    mocks.prisma.subject.findMany.mockResolvedValue([
      { id: 'subject-1', name: 'Lengua Espanola', code: 'LEN' },
      { id: 'subject-2', name: 'Educacion Fisica', code: 'EFI' },
    ])
    mocks.prisma.enrollment.groupBy.mockResolvedValue([
      { schoolYearId: 'year-1', gradeId: 'grade-1', sectionId: 'section-1', _count: { id: 2 } },
    ])

    const result = await createService().getEnrollmentCourses('school-1')

    expect(result).toHaveLength(1)
    expect(result[0]).toEqual(expect.objectContaining({
      id: 'section-1',
      label: '3ro Secundaria A - 2 asignaturas - 2026-2027',
      subjectName: '2 asignaturas',
      subjectCount: 2,
      studentCount: 2,
      subjects: [
        expect.objectContaining({ id: 'subject-1', name: 'Lengua Espanola' }),
        expect.objectContaining({ id: 'subject-2', name: 'Educacion Fisica' }),
      ],
    }))
  })

  it('starts all enrollment course lookups before waiting for any result', async () => {
    mocks.prisma.sectionSubject.findMany.mockResolvedValue([
      {
        id: 'section-1',
        schoolYearId: 'year-1',
        gradeId: 'grade-1',
        sectionId: 'section-1',
        subjectId: 'subject-1',
        status: 'ACTIVE',
      },
    ])
    const grades = deferred<unknown[]>()
    const sections = deferred<unknown[]>()
    const subjects = deferred<unknown[]>()
    const schoolYears = deferred<unknown[]>()
    const enrollmentCounts = deferred<unknown[]>()
    mocks.prisma.grade.findMany.mockReturnValue(grades.promise)
    mocks.prisma.section.findMany.mockReturnValue(sections.promise)
    mocks.prisma.subject.findMany.mockReturnValue(subjects.promise)
    mocks.prisma.schoolYear.findMany.mockReturnValue(schoolYears.promise)
    mocks.prisma.enrollment.groupBy.mockReturnValue(enrollmentCounts.promise)

    const resultPromise = createService().getEnrollmentCourses('school-1')
    await Promise.resolve()

    expect(mocks.prisma.grade.findMany).toHaveBeenCalledTimes(1)
    expect(mocks.prisma.section.findMany).toHaveBeenCalledTimes(1)
    expect(mocks.prisma.subject.findMany).toHaveBeenCalledTimes(1)
    expect(mocks.prisma.schoolYear.findMany).toHaveBeenCalledTimes(1)
    expect(mocks.prisma.enrollment.groupBy).toHaveBeenCalledTimes(1)

    grades.resolve([
      { id: 'grade-1', name: '3ro Secundaria', level: 'Nivel Secundario' },
    ])
    sections.resolve([{ id: 'section-1', name: 'A' }])
    subjects.resolve([
      { id: 'subject-1', name: 'Lengua Española', code: 'LEN' },
    ])
    schoolYears.resolve([{ id: 'year-1', name: '2026-2027' }])
    enrollmentCounts.resolve([
      { schoolYearId: 'year-1', gradeId: 'grade-1', sectionId: 'section-1', _count: { id: 2 } },
    ])

    await expect(resultPromise).resolves.toEqual([
      expect.objectContaining({
        id: 'section-1',
        label: '3ro Secundaria A - Lengua Española - 2026-2027',
        studentCount: 2,
      }),
    ])
  })

  it('reuses an in-flight enrollment course query for concurrent requests', async () => {
    mocks.prisma.sectionSubject.findMany.mockResolvedValue([
      {
        id: 'course-1',
        schoolYearId: 'year-1',
        gradeId: 'grade-1',
        sectionId: 'section-1',
        subjectId: 'subject-1',
        status: 'ACTIVE',
      },
    ])
    mocks.prisma.enrollment.groupBy.mockResolvedValue([
      { schoolYearId: 'year-1', gradeId: 'grade-1', sectionId: 'section-1', _count: { id: 2 } },
    ])

    const service = createService()
    const [firstResult, secondResult] = await Promise.all([
      service.getEnrollmentCourses('school-1'),
      service.getEnrollmentCourses('school-1'),
    ])

    expect(firstResult).toEqual(secondResult)
    expect(mocks.prisma.sectionSubject.findMany).toHaveBeenCalledTimes(1)
    expect(mocks.prisma.grade.findMany).toHaveBeenCalledTimes(1)
    expect(mocks.prisma.section.findMany).toHaveBeenCalledTimes(1)
    expect(mocks.prisma.subject.findMany).toHaveBeenCalledTimes(1)
    expect(mocks.prisma.schoolYear.findMany).toHaveBeenCalledTimes(1)
    expect(mocks.prisma.enrollment.groupBy).toHaveBeenCalledTimes(1)
  })

  it('lists students by course with enrollment ids', async () => {
    mockCourse()
    mocks.prisma.enrollment.findMany.mockResolvedValue([
      { id: 'enrollment-1', studentId: 'student-1' },
    ])
    mocks.prisma.student.findMany.mockResolvedValue([
      {
        id: 'student-1',
        studentCode: '2026001',
        firstName: 'Juan',
        lastName: 'Pérez',
        status: 'ACTIVE',
      },
    ])

    const result = await createService().getStudentsByCourse(
      'school-1',
      'course-1',
    )

    expect(result).toEqual([
      expect.objectContaining({
        id: 'student-1',
        enrollmentId: 'enrollment-1',
        fullName: 'Juan Pérez',
        status: 'active',
      }),
    ])
  })

  it('rejects duplicate student code inside the same course', async () => {
    mockCourse()
    mocks.prisma.student.findFirst.mockResolvedValue({
      id: 'student-1',
      studentCode: '2026001',
    })
    mocks.prisma.enrollment.findFirst.mockResolvedValue({ id: 'enrollment-1' })

    await expect(
      createService().createStudentInCourse('school-1', 'course-1', {
        studentCode: '2026001',
        fullName: 'Juan Pérez',
      }),
    ).rejects.toThrow(
      'Ya existe un estudiante con esta matrícula en este curso.',
    )
  })

  it('creates a student and enrollment in a course', async () => {
    mockCourse()
    mocks.prisma.student.findFirst.mockResolvedValue(null)
    mocks.prisma.student.create.mockResolvedValue({
      id: 'student-1',
      studentCode: '2026001',
      firstName: 'Ana',
      lastName: 'Gómez',
      status: 'ACTIVE',
    })
    mocks.prisma.enrollment.upsert.mockResolvedValue({ id: 'enrollment-1' })

    const result = await createService().createStudentInCourse(
      'school-1',
      'course-1',
      {
        studentCode: '2026001',
        fullName: 'Ana Gómez',
      },
    )

    expect(mocks.prisma.student.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        schoolId: 'school-1',
        studentCode: '2026001',
        firstName: 'Ana',
        lastName: 'Gómez',
      }),
    })
    expect(mocks.prisma.enrollment.upsert).toHaveBeenCalledWith({
      where: {
        studentId_schoolYearId: {
          studentId: 'student-1',
          schoolYearId: 'year-1',
        },
      },
      update: expect.objectContaining({
        gradeId: 'grade-1',
        sectionId: 'section-1',
        status: 'ACTIVE',
        listNumber: 1,
      }),
      create: expect.objectContaining({
        schoolId: 'school-1',
        studentId: 'student-1',
        schoolYearId: 'year-1',
        gradeId: 'grade-1',
        sectionId: 'section-1',
        status: 'ACTIVE',
        listNumber: 1,
      }),
    })
    expect(result).toEqual(
      expect.objectContaining({ id: 'student-1', fullName: 'Ana Gómez' }),
    )
  })

  it('reuses an existing student code when the student is not enrolled in the course year', async () => {
    mockCourse()
    mocks.prisma.student.findFirst.mockResolvedValue({
      id: 'student-1',
      studentCode: '2026001',
      firstName: 'Ana',
      lastName: 'Gómez',
      status: 'ACTIVE',
    })
    mocks.prisma.enrollment.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
    mocks.prisma.enrollment.upsert.mockResolvedValue({ id: 'enrollment-1' })

    const result = await createService().createStudentInCourse(
      'school-1',
      'course-1',
      {
        studentCode: '2026001',
        fullName: 'Ana Gómez',
      },
    )

    expect(mocks.prisma.student.create).not.toHaveBeenCalled()
    expect(mocks.prisma.enrollment.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        schoolId: 'school-1',
        studentId: 'student-1',
        schoolYearId: 'year-1',
        gradeId: 'grade-1',
        sectionId: 'section-1',
      }),
    }))
    expect(result).toEqual(
      expect.objectContaining({ id: 'student-1', fullName: 'Ana Gómez' }),
    )
  })

  it('previews course import with duplicates and row errors', async () => {
    mockCourse()
    mocks.prisma.student.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'student-1' })
      .mockResolvedValueOnce(null)
    mocks.prisma.enrollment.findFirst.mockResolvedValueOnce({
      id: 'enrollment-1',
    })

    const result = await createService().previewCourseImport(
      'school-1',
      'course-1',
      [
        { studentCode: '2026001', fullName: 'Ana Gómez' },
        { studentCode: '2026001', fullName: 'Ana Gómez' },
        { studentCode: '2026002', fullName: 'Luis Pérez' },
        { studentCode: '2026003', fullName: '' },
      ],
    )

    expect(result.detectedStudents).toBe(3)
    expect(result.detectedCodes).toBe(4)
    expect(result.duplicates).toBe(2)
    expect(result.errors).toBe(2)
    expect(result.rows[1]).toEqual(expect.objectContaining({ duplicate: true }))
    expect(result.rows[2].errors).toContain('Ya existe en este curso.')
    expect(result.rows[3].errors).toContain('Nombre requerido.')
  })

  it('flags a name-only duplicate even when the name order differs', async () => {
    mockCourse()
    mocks.prisma.student.findMany.mockResolvedValueOnce([
      { firstName: 'Arcelis', lastName: 'Blanco Domínguez' },
    ])

    const result = await createService().previewCourseImport(
      'school-1',
      'course-1',
      [{ fullName: 'Dominguez Arcelis Blanco' }],
    )

    expect(result.duplicates).toBe(1)
    expect(result.rows[0].duplicate).toBe(true)
  })

  it('imports only valid preview rows into the course', async () => {
    mockCourse()
    mocks.prisma.student.findFirst.mockResolvedValue(null)
    mocks.prisma.enrollment.findFirst.mockResolvedValue(null)
    mocks.prisma.student.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'student-1', studentCode: '2026001' }])
    mocks.prisma.student.createMany.mockResolvedValue({ count: 1 })
    mocks.prisma.enrollment.createMany.mockResolvedValue({ count: 1 })

    const result = await createService().importStudentsInCourse(
      'school-1',
      'course-1',
      [
        { studentCode: '2026001', fullName: 'Ana Gómez' },
        { studentCode: '2026002', fullName: '' },
      ],
    )

    expect(result).toEqual({ imported: 1, errors: [] })
    expect(mocks.prisma.student.createMany).toHaveBeenCalledTimes(1)
  })

  it('does not import duplicate rows from the same paste payload', async () => {
    mockCourse()
    mocks.prisma.student.findFirst.mockResolvedValue(null)
    mocks.prisma.enrollment.findFirst.mockResolvedValue(null)
    mocks.prisma.student.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'student-1', studentCode: '2026001' }])
    mocks.prisma.student.createMany.mockResolvedValue({ count: 1 })
    mocks.prisma.enrollment.createMany.mockResolvedValue({ count: 1 })

    const result = await createService().importStudentsInCourse(
      'school-1',
      'course-1',
      [
        { studentCode: '2026001', fullName: 'Ana Gómez' },
        { studentCode: '2026001', fullName: 'Ana Gómez' },
      ],
    )

    expect(result).toEqual({ imported: 1, errors: [] })
    expect(mocks.prisma.student.createMany).toHaveBeenCalledTimes(1)
  })

  it('accepts a section id as the course enrollment context', async () => {
    mocks.prisma.sectionSubject.findFirst.mockResolvedValue(null)
    mocks.prisma.section.findFirst.mockResolvedValue({ id: 'section-1', gradeId: 'grade-1', status: 'ACTIVE' })
    mocks.prisma.schoolYear.findFirst.mockResolvedValue({ id: 'year-1', status: 'ACTIVE' })
    mocks.prisma.enrollment.findMany.mockResolvedValue([])

    await expect(createService().getStudentsByCourse('school-1', 'section-1')).resolves.toEqual([])
    expect(mocks.prisma.enrollment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ schoolYearId: 'year-1', gradeId: 'grade-1', sectionId: 'section-1' }),
    }))
  })

  it('orders course students by their persisted list number', async () => {
    mockCourse()
    mocks.prisma.enrollment.findMany.mockResolvedValue([
      { id: 'enrollment-10', studentId: 'student-10', listNumber: 3 },
      { id: 'enrollment-2', studentId: 'student-2', listNumber: 2 },
      { id: 'enrollment-1', studentId: 'student-1', listNumber: 1 },
    ])
    mocks.prisma.student.findMany.mockResolvedValue([
      { id: 'student-10', studentCode: 'A10', firstName: 'Diez', lastName: 'Alumno', status: 'ACTIVE' },
      { id: 'student-2', studentCode: 'A2', firstName: 'Dos', lastName: 'Alumno', status: 'ACTIVE' },
      { id: 'student-1', studentCode: 'A1', firstName: 'Uno', lastName: 'Alumno', status: 'ACTIVE' },
    ])

    const result = await createService().getStudentsByCourse('school-1', 'course-1')

    expect(result.map(({ studentCode }) => studentCode)).toEqual(['A1', 'A2', 'A10'])
  })

  it('reactivates withdrawn enrollments when importing the same students again', async () => {
    mockCourse()
    mocks.prisma.student.findFirst.mockResolvedValue({
      id: 'student-1',
      studentCode: '2026001',
    })
    mocks.prisma.enrollment.findFirst.mockResolvedValue(null)
    mocks.prisma.student.findMany.mockResolvedValueOnce([{
      id: 'student-1',
      studentCode: '2026001',
      firstName: 'Ana',
      lastName: 'Gomez',
    }])
    mocks.prisma.enrollment.updateMany.mockResolvedValue({ count: 1 })
    mocks.prisma.enrollment.createMany.mockResolvedValue({ count: 0 })

    const result = await createService().importStudentsInCourse(
      'school-1',
      'course-1',
      [{ studentCode: '2026001', fullName: 'Ana Gomez' }],
    )

    expect(mocks.prisma.enrollment.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        studentId: 'student-1',
        schoolYearId: 'year-1',
        status: { not: 'ACTIVE' },
      }),
      data: expect.objectContaining({
        gradeId: 'grade-1',
        sectionId: 'section-1',
        status: 'ACTIVE',
        academicStatus: 'active',
      }),
    })
    expect(result).toEqual({ imported: 1, errors: [] })
  })

  it('withdraws a student from the selected course enrollment', async () => {
    mockCourse()
    mocks.prisma.enrollment.findFirst.mockResolvedValue({
      id: 'enrollment-1',
      studentId: 'student-1',
    })
    mocks.prisma.enrollment.update.mockResolvedValue({
      id: 'enrollment-1',
      status: 'WITHDRAWN',
      academicStatus: 'withdrawn',
    })

    const result = await createService().withdrawStudentFromCourse(
      'school-1',
      'course-1',
      'student-1',
    )

    expect(mocks.prisma.enrollment.update).toHaveBeenCalledWith({
      where: { id: 'enrollment-1' },
      data: {
        status: 'WITHDRAWN',
        academicStatus: 'withdrawn',
      },
    })
    expect(result).toEqual(expect.objectContaining({ status: 'WITHDRAWN' }))
  })

  it('invalidates enrollment counts and course data after an enrollment mutation', async () => {
    mocks.prisma.sectionSubject.findMany.mockResolvedValue([
      {
        id: 'course-1',
        schoolYearId: 'year-1',
        gradeId: 'grade-1',
        sectionId: 'section-1',
        subjectId: 'subject-1',
        status: 'ACTIVE',
      },
    ])
    mocks.prisma.enrollment.groupBy
      .mockResolvedValueOnce([
        { schoolYearId: 'year-1', gradeId: 'grade-1', sectionId: 'section-1', _count: { id: 2 } },
      ])
      .mockResolvedValueOnce([
        { schoolYearId: 'year-1', gradeId: 'grade-1', sectionId: 'section-1', _count: { id: 1 } },
      ])
    mockCourse()
    mocks.prisma.enrollment.findFirst.mockResolvedValue({ id: 'enrollment-1' })
    mocks.prisma.enrollment.update.mockResolvedValue({ id: 'enrollment-1', status: 'WITHDRAWN' })
    const courseDataLoader = vi.fn().mockResolvedValue({ grades: [] })
    const service = createService()

    await service.getEnrollmentCourses('school-1')
    await optionCache.withCache(
      optionCacheKeys.courses.courseData('school-1'),
      courseDataLoader,
    )
    await service.withdrawStudentFromCourse('school-1', 'course-1', 'student-1')
    const refreshed = await service.getEnrollmentCourses('school-1')
    await optionCache.withCache(
      optionCacheKeys.courses.courseData('school-1'),
      courseDataLoader,
    )

    expect(refreshed[0].studentCount).toBe(1)
    expect(mocks.prisma.enrollment.groupBy).toHaveBeenCalledTimes(2)
    expect(courseDataLoader).toHaveBeenCalledTimes(2)
  })

  it('moves a student enrollment to the target course when transferred', async () => {
    mocks.prisma.sectionSubject.findFirst
      .mockResolvedValueOnce({
        id: 'course-1',
        schoolId: 'school-1',
        schoolYearId: 'year-1',
        gradeId: 'grade-1',
        sectionId: 'section-1',
        subjectId: 'subject-1',
        status: 'ACTIVE',
      })
      .mockResolvedValueOnce({
        id: 'course-2',
        schoolId: 'school-1',
        schoolYearId: 'year-1',
        gradeId: 'grade-2',
        sectionId: 'section-2',
        subjectId: 'subject-2',
        status: 'ACTIVE',
      })
    mocks.prisma.enrollment.findFirst
      .mockResolvedValueOnce({ id: 'enrollment-1', studentId: 'student-1' })
      .mockResolvedValueOnce(null)
    mocks.prisma.enrollment.update.mockResolvedValue({
      id: 'enrollment-1',
      gradeId: 'grade-2',
      sectionId: 'section-2',
      academicStatus: 'transferred',
    })

    await createService().transferStudentToCourse(
      'school-1',
      'course-1',
      'student-1',
      'course-2',
    )

    expect(mocks.prisma.enrollment.update).toHaveBeenCalledWith({
      where: { id: 'enrollment-1' },
      data: expect.objectContaining({
        schoolYearId: 'year-1',
        gradeId: 'grade-2',
        sectionId: 'section-2',
        status: 'ACTIVE',
        academicStatus: 'transferred',
      }),
    })
  })
})

describe('StudentsService.notifyGuardians', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.prisma.student.findFirst.mockResolvedValue({ id: 'student-1' })
    mocks.prisma.studentGuardian.findMany.mockResolvedValue([
      { guardianId: 'guardian-1' },
      { guardianId: 'guardian-2' },
    ])
    mocks.prisma.guardianNotification.createMany.mockResolvedValue({
      count: 2,
    })
  })

  it('persists one guardian notification per guardian link', async () => {
    const result = await createService().notifyGuardians(
      'school-1',
      'student-1',
      'user-1',
      {
        subject: 'Aviso',
        message: 'Mensaje',
      },
    )

    expect(mocks.prisma.guardianNotification.createMany).toHaveBeenCalledWith({
      data: [
        {
          schoolId: 'school-1',
          studentId: 'student-1',
          guardianId: 'guardian-1',
          createdBy: 'user-1',
          subject: 'Aviso',
          message: 'Mensaje',
          status: 'queued',
        },
        {
          schoolId: 'school-1',
          studentId: 'student-1',
          guardianId: 'guardian-2',
          createdBy: 'user-1',
          subject: 'Aviso',
          message: 'Mensaje',
          status: 'queued',
        },
      ],
    })
    expect(result.notified).toBe(2)
  })
})
