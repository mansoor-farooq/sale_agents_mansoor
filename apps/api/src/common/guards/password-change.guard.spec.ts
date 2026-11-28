import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PasswordChangeGuard } from './password-change.guard';

function createContext(user: unknown, allowChange = false, isPublic = false) {
  const reflector = {
    getAllAndOverride: jest.fn((key: string) => {
      if (key === 'isPublic') return isPublic;
      if (key === 'allow_password_change_required') return allowChange;
      return undefined;
    }),
  } as unknown as Reflector;
  const context = {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
  return { guard: new PasswordChangeGuard(reflector), context };
}

describe('PasswordChangeGuard', () => {
  it('rejects missing authenticated context', () => {
    const { guard, context } = createContext(undefined);
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });

  it('blocks application access until the initial password changes', () => {
    const { guard, context } = createContext({ mustChangePassword: true });
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('allows only explicitly marked password-change routes during the gate', () => {
    const { guard, context } = createContext({ mustChangePassword: true }, true);
    expect(guard.canActivate(context)).toBe(true);
  });

  it('does not block an already initialized account', () => {
    const { guard, context } = createContext({ mustChangePassword: false });
    expect(guard.canActivate(context)).toBe(true);
  });
});
