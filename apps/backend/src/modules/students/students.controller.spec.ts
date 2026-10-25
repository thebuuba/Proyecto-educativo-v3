import { Reflector } from '@nestjs/core'
import type { ExecutionContext } from '@nestjs/common'
import { describe, expect, it } from 'vitest'
import { RolesGuard } from '../../common/guards/roles.guard'
import { StudentsController } from './students.controller'

describe('StudentsController access', () => {
  it('limits student reads to staff roles', () => {
    const guard = new RolesGuard(new Reflector())
    const context = (roles: string[]) => ({
      getHandler: () => StudentsController.prototype.findAll,
      getClass: () => StudentsController,
      switchToHttp: () => ({ getRequest: () => ({ user: { roles } }) }),
    }) as unknown as ExecutionContext

    expect(guard.canActivate(context(['student']))).toBe(false)
    expect(guard.canActivate(context(['teacher']))).toBe(true)
  })
})
