import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let prisma: {
    user: {
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    organization: {
      findFirst: jest.Mock;
    };
    auditLog: {
      create: jest.Mock;
    };
  };
  let jwtService: {
    signAsync: jest.Mock;
    verifyAsync: jest.Mock;
  };
  let configService: {
    get: jest.Mock;
    getOrThrow: jest.Mock;
  };

  const mockOrg = {
    id: '11111111-1111-1111-1111-111111111111',
    name: 'InfoTech Solutions',
    slug: 'infotech-solutions',
    isActive: true,
  };

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      organization: {
        findFirst: jest.fn(),
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({ id: 'audit-1' }),
      },
    };

    jwtService = {
      signAsync: jest
        .fn()
        .mockResolvedValueOnce('mock-access-token')
        .mockResolvedValueOnce('mock-refresh-token'),
      verifyAsync: jest.fn(),
    };

    configService = {
      get: jest.fn((key: string) => {
        if (key === 'jwt.expiresIn') return '15m';
        if (key === 'jwt.refreshExpiresIn') return '7d';
        return undefined;
      }),
      getOrThrow: jest.fn((key: string) => {
        if (key === 'jwt.secret') return 'test-access-secret';
        if (key === 'jwt.refreshSecret') return 'test-refresh-secret';
        throw new Error(`Missing config ${key}`);
      }),
    };

    service = new AuthService(
      prisma as unknown as PrismaService,
      jwtService as unknown as JwtService,
      configService as unknown as ConfigService,
    );
  });

  describe('getMe', () => {
    it('returns the active tenant modules and company identity for navigation and route guards', async () => {
      const enabledModules = ['dashboard', 'leads', 'companies', 'settings'];
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        email: 'admin@infotech.com.pk',
        name: 'InfoTech Admin',
        role: UserRole.SUPER_ADMIN,
        orgId: mockOrg.id,
        isActive: true,
        mustChangePassword: false,
        mfaEnabled: false,
        lastLoginAt: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        org: { ...mockOrg, enabledModules },
      });

      const result = await service.getMe('user-1');

      expect(result.enabledModules).toEqual(enabledModules);
      expect(result.org).toEqual({
        id: mockOrg.id,
        name: mockOrg.name,
        slug: mockOrg.slug,
      });
      expect(result.mustChangePassword).toBe(false);
      expect(prisma.user.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            mustChangePassword: true,
            org: { select: expect.objectContaining({ enabledModules: true }) },
          }),
        }),
      );
    });
  });

  describe('register', () => {
    it('creates a new SALES_REP user, hashes password, logs audit, and issues tokens', async () => {
      prisma.organization.findFirst.mockResolvedValue(mockOrg);
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.create.mockImplementation(async ({ data }) => ({
        id: '22222222-2222-2222-2222-222222222222',
        email: data.email,
        name: data.name,
        role: data.role,
        orgId: data.orgId,
        isActive: data.isActive,
        passwordHash: data.passwordHash,
      }));

      const result = await service.register({
        email: 'NewUser@InfoTech.com.pk',
        password: 'StrongPassword123!',
        name: 'Zainab Ali',
      });

      expect(result.user).toEqual({
        id: '22222222-2222-2222-2222-222222222222',
        email: 'newuser@infotech.com.pk',
        name: 'Zainab Ali',
        role: UserRole.SALES_REP,
        orgId: mockOrg.id,
        isActive: true,
        mustChangePassword: false,
        enabledModules: undefined,
      });
      expect(result.accessToken).toBe('mock-access-token');
      expect(result.refreshToken).toBe('mock-refresh-token');

      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: {
          email_orgId: {
            email: 'newuser@infotech.com.pk',
            orgId: mockOrg.id,
          },
        },
      });
      const createdArg = prisma.user.create.mock.calls[0][0].data;
      expect(createdArg.passwordHash).not.toBe('StrongPassword123!');
      expect(await bcrypt.compare('StrongPassword123!', createdArg.passwordHash)).toBe(true);
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'USER_REGISTERED',
            orgId: mockOrg.id,
            entityId: '22222222-2222-2222-2222-222222222222',
          }),
        }),
      );
    });

    it('throws ConflictException when email already exists in organization', async () => {
      prisma.organization.findFirst.mockResolvedValue(mockOrg);
      prisma.user.findUnique.mockResolvedValue({ id: 'existing-id' });

      await expect(
        service.register({
          email: 'sales@infotech.com.pk',
          password: 'Password123!',
          name: 'Duplicate',
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.user.create).not.toHaveBeenCalled();
    });
  });

  describe('login', () => {
    it('validates password, updates lastLoginAt, logs USER_LOGIN, and returns tokens', async () => {
      const passwordHash = await bcrypt.hash('Sales123!', 10);
      prisma.user.findMany.mockResolvedValue([{
        id: 'user-1',
        email: 'sales@infotech.com.pk',
        name: 'Hamza Khan',
        role: UserRole.SALES_REP,
        orgId: mockOrg.id,
        isActive: true,
        passwordHash,
        org: mockOrg,
      }]);
      prisma.user.update.mockResolvedValue({});

      const result = await service.login({
        email: 'sales@infotech.com.pk',
        password: 'Sales123!',
      });

      expect('user' in result).toBe(true);
      if ('user' in result) {
        expect(result.user.email).toBe('sales@infotech.com.pk');
        expect(result.accessToken).toBe('mock-access-token');
        expect(result.refreshToken).toBe('mock-refresh-token');
      }
      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-1' },
          data: { lastLoginAt: expect.any(Date) },
        }),
      );
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'USER_LOGIN' }),
        }),
      );
    });

    it('rejects invalid password with UnauthorizedException, updates no lastLoginAt, and records USER_LOGIN_FAILED', async () => {
      const passwordHash = await bcrypt.hash('Sales123!', 10);
      prisma.user.findMany.mockResolvedValue([{
        id: 'user-1',
        email: 'sales@infotech.com.pk',
        name: 'Hamza Khan',
        role: UserRole.SALES_REP,
        orgId: mockOrg.id,
        isActive: true,
        mfaEnabled: false,
        passwordHash,
        org: mockOrg,
      }]);

      await expect(
        service.login({ email: 'sales@infotech.com.pk', password: 'WrongPassword!' }),
      ).rejects.toThrow(UnauthorizedException);
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'USER_LOGIN_FAILED' }),
        }),
      );
    });

    it('rejects inactive user with UnauthorizedException', async () => {
      const passwordHash = await bcrypt.hash('Sales123!', 10);
      prisma.user.findMany.mockResolvedValue([{
        id: 'user-1',
        email: 'sales@infotech.com.pk',
        name: 'Hamza Khan',
        role: UserRole.SALES_REP,
        orgId: mockOrg.id,
        isActive: false,
        passwordHash,
        org: mockOrg,
      }]);

      await expect(
        service.login({ email: 'sales@infotech.com.pk', password: 'Sales123!' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('requires an organization slug when the same email exists in multiple tenants', async () => {
      prisma.user.findMany.mockResolvedValue([
        { id: 'one', orgId: mockOrg.id },
        { id: 'two', orgId: '22222222-2222-2222-2222-222222222222' },
      ]);

      await expect(
        service.login({ email: 'same@company.com', password: 'Password123!' }),
      ).rejects.toThrow(UnauthorizedException);
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).toHaveBeenCalledTimes(2);
    });
  });

  describe('refresh', () => {
    it('rejects access token presented as refresh token', async () => {
      jwtService.verifyAsync.mockResolvedValue({
        sub: 'user-1',
        email: 'sales@infotech.com.pk',
        orgId: mockOrg.id,
        role: UserRole.SALES_REP,
        type: 'access',
      });

      await expect(service.refresh('some-access-token')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('rejects refresh when user orgId mismatches token orgId', async () => {
      jwtService.verifyAsync.mockResolvedValue({
        sub: 'user-1',
        email: 'sales@infotech.com.pk',
        orgId: '99999999-9999-9999-9999-999999999999',
        role: UserRole.SALES_REP,
        type: 'refresh',
      });
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        email: 'sales@infotech.com.pk',
        name: 'Hamza Khan',
        role: UserRole.SALES_REP,
        orgId: mockOrg.id,
        isActive: true,
        org: mockOrg,
      });

      await expect(service.refresh('valid-refresh-token')).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('forgotPassword and resetPassword', () => {
    it('returns generic message even if email does not exist', async () => {
      prisma.user.findFirst.mockResolvedValue(null);

      const res = await service.forgotPassword({ email: 'nobody@infotech.com.pk' });
      expect(res.message).toContain('If an account with that email exists');
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('resets password when valid non-expired token is supplied', async () => {
      const rawToken = 'abc123resettoken';
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      prisma.user.findFirst.mockResolvedValue({
        id: 'user-1',
        orgId: mockOrg.id,
        passwordResetToken: tokenHash,
        isActive: true,
      });
      prisma.user.update.mockResolvedValue({});

      const result = await service.resetPassword(rawToken, {
        password: 'NewSecurePassword123!',
      });

      expect(result).toEqual({ message: 'Password has been reset successfully' });
      const updateData = prisma.user.update.mock.calls[0][0].data;
      expect(updateData.passwordResetToken).toBeNull();
      expect(updateData.passwordResetExpiresAt).toBeNull();
      expect(await bcrypt.compare('NewSecurePassword123!', updateData.passwordHash)).toBe(true);
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'PASSWORD_RESET' }),
        }),
      );
    });

    it('rejects expired or unknown reset token with BadRequestException', async () => {
      prisma.user.findFirst.mockResolvedValue(null);

      await expect(
        service.resetPassword('expired-or-bad-token', {
          password: 'NewSecurePassword123!',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('logout', () => {
    it('records USER_LOGOUT in AuditLog', async () => {
      const result = await service.logout({
        id: 'user-1',
        email: 'sales@infotech.com.pk',
        name: 'Hamza Khan',
        role: 'SALES_REP',
        orgId: mockOrg.id,
        isActive: true,
      });

      expect(result).toEqual({ message: 'Logged out successfully' });
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'USER_LOGOUT',
            userId: 'user-1',
            orgId: mockOrg.id,
            entityId: 'user-1',
          }),
        }),
      );
    });
  });
});
