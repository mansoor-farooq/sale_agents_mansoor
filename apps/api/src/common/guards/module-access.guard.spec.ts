import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ModuleAccessGuard } from './module-access.guard';

function createContext(user: unknown, modules: string[] | undefined) {
  const reflector = {
    getAllAndOverride: jest.fn((key: string) => {
      if (key === 'isPublic') return false;
      if (key === 'required_module') return modules;
      return undefined;
    }),
  } as unknown as Reflector;
  const context = {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
  return { guard: new ModuleAccessGuard(reflector), context };
}

describe('ModuleAccessGuard', () => {
  it('rejects missing authentication context', () => {
    const { guard, context } = createContext(undefined, ['campaigns']);
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });

  it('requires every module configured for a route', () => {
    const { guard, context } = createContext(
      { role: 'SALES_MANAGER', enabledModules: ['leads'] },
      ['leads', 'review-queue'],
    );
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('fails closed when organization modules are missing', () => {
    const { guard, context } = createContext({ role: 'SALES_MANAGER' }, ['campaigns']);
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('allows Platform Super Admin to access global administration routes', () => {
    const { guard, context } = createContext(
      { role: 'PLATFORM_ADMIN', enabledModules: [] },
      ['organizations'],
    );
    expect(guard.canActivate(context)).toBe(true);
  });

  it('allows a tenant route that explicitly has no optional module requirement', () => {
    const { guard, context } = createContext(
      { role: 'SUPER_ADMIN', enabledModules: [] },
      [],
    );
    expect(guard.canActivate(context)).toBe(true);
  });
});
