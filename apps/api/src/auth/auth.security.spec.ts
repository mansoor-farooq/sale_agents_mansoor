import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { RolesGuard } from '../common/guards/roles.guard';
import { PrismaService } from '../prisma/prisma.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';

describe('Auth Security Boundaries', () => {
  describe('JwtStrategy', () => {
    it('rejects refresh token used as access token', async () => {
      const configService = {
        getOrThrow: jest.fn().mockReturnValue('test-secret'),
      } as unknown as ConfigService;
      const prisma = {
        user: { findUnique: jest.fn() },
      } as unknown as PrismaService;

      const strategy = new JwtStrategy(configService, prisma);

      await expect(
        strategy.validate({
          sub: 'user-1',
          email: 'sales@infotech.com.pk',
          orgId: 'org-1',
          role: 'SALES_REP',
          type: 'refresh',
        }),
      ).rejects.toThrow(UnauthorizedException);
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('rejects token when user is deactivated in DB', async () => {
      const configService = {
        getOrThrow: jest.fn().mockReturnValue('test-secret'),
      } as unknown as ConfigService;
      const prisma = {
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'user-1',
            email: 'sales@infotech.com.pk',
            name: 'Hamza',
            role: UserRole.SALES_REP,
            orgId: 'org-1',
            isActive: false,
            org: { id: 'org-1', isActive: true },
          }),
        },
      } as unknown as PrismaService;

      const strategy = new JwtStrategy(configService, prisma);

      await expect(
        strategy.validate({
          sub: 'user-1',
          email: 'sales@infotech.com.pk',
          orgId: 'org-1',
          role: 'SALES_REP',
          type: 'access',
        }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('RolesGuard', () => {
    const createContext = (user: unknown, roles?: UserRole[], isPublic = false) => {
      const reflector = {
        getAllAndOverride: jest.fn((key: string) => {
          if (key === 'isPublic') return isPublic;
          if (key === 'roles') return roles;
          return undefined;
        }),
      } as unknown as Reflector;

      const guard = new RolesGuard(reflector);
      const context = {
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({
          getRequest: () => ({ user }),
        }),
      } as unknown as ExecutionContext;

      return { guard, context };
    };

    it('throws UnauthorizedException when unauthenticated user accesses protected route', () => {
      const { guard, context } = createContext(undefined, [UserRole.SALES_MANAGER]);
      expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
    });

    it('throws ForbiddenException when inactive user accesses protected route', () => {
      const { guard, context } = createContext(
        { id: '1', role: UserRole.SUPER_ADMIN, isActive: false },
        [UserRole.SUPER_ADMIN],
      );
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });

    it('throws ForbiddenException when role lacks required permission', () => {
      const { guard, context } = createContext(
        { id: '1', role: UserRole.SALES_REP, isActive: true },
        [UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER],
      );
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });

    it('allows matching active role', () => {
      const { guard, context } = createContext(
        { id: '1', role: UserRole.SALES_MANAGER, isActive: true },
        [UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER],
      );
      expect(guard.canActivate(context)).toBe(true);
    });

    it('does not treat Platform Super Admin as a Company Admin on tenant routes', () => {
      const { guard, context } = createContext(
        { id: 'platform-1', role: UserRole.PLATFORM_ADMIN, isActive: true },
        [UserRole.SUPER_ADMIN],
      );
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });

    it('does not treat the legacy local-admin identity as authenticated', () => {
      const { guard, context } = createContext(
        {
          id: '00000000-0000-0000-0000-000000000001',
          role: UserRole.PLATFORM_ADMIN,
          isActive: true,
        },
        [UserRole.SUPER_ADMIN],
      );
      expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
    });
  });

  describe('AuthController', () => {
    it('rejects public self-registration so accounts are created by an admin', () => {
      const controller = new AuthController(
        {} as AuthService,
        {} as ConfigService,
      );

      expect(() => controller.register()).toThrow(ForbiddenException);
    });
  });
});
