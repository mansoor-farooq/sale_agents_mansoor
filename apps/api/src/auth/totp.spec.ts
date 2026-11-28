import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { decryptAesGcm, encryptAesGcm } from '../common/crypto/aes-gcm';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import {
  buildOtpAuthUrl,
  generateTotpCode,
  generateTotpSecret,
  verifyTotpCode,
} from './totp';

describe('TOTP RFC 6238 & MFA / Password Change Flows', () => {
  describe('TOTP helper', () => {
    it('generates valid Base32 secret, otpauth URL, and verifies ±1 step window', () => {
      const secret = generateTotpSecret();
      expect(secret).toMatch(/^[A-Z2-7]+$/);

      const url = buildOtpAuthUrl({
        secret,
        accountName: 'super@infotech.com.pk',
        issuer: 'INFA',
      });
      expect(url).toContain('otpauth://totp/INFA:super%40infotech.com.pk');
      expect(url).toContain(`secret=${secret}`);

      const now = 1700000000000;
      const currentCode = generateTotpCode(secret, now);
      const prevStepCode = generateTotpCode(secret, now - 30_000);
      const outOfWindowCode = generateTotpCode(secret, now - 120_000);

      expect(verifyTotpCode(secret, currentCode, 1, now)).toBe(true);
      expect(verifyTotpCode(secret, prevStepCode, 1, now)).toBe(true);
      expect(verifyTotpCode(secret, outOfWindowCode, 1, now)).toBe(false);
      expect(verifyTotpCode(secret, 'abcdef', 1, now)).toBe(false);
    });
  });

  describe('AuthService MFA & changePassword & session revocation', () => {
    const orgId = '11111111-1111-1111-1111-111111111111';
    const org = { id: orgId, name: 'InfoTech', slug: 'infotech-solutions', isActive: true };

    const makeAuthService = () => {
      const settingsStore = new Map<string, unknown>();
      const prisma: any = {
        user: {
          findFirst: jest.fn(),
          findUnique: jest.fn(),
          findMany: jest.fn(),
          update: jest.fn().mockResolvedValue({}),
        },
        organization: {
          findFirst: jest.fn().mockResolvedValue(org),
        },
        auditLog: {
          create: jest.fn().mockResolvedValue({ id: 'audit-1' }),
        },
        systemSetting: {
          findUnique: jest.fn(async ({ where }: any) =>
            settingsStore.has(where.key)
              ? { key: where.key, value: settingsStore.get(where.key) }
              : null,
          ),
          upsert: jest.fn(async ({ where, create, update }: any) => {
            const val = settingsStore.has(where.key) ? update.value : create.value;
            settingsStore.set(where.key, val);
            return { key: where.key, value: val };
          }),
          delete: jest.fn(async ({ where }: any) => {
            settingsStore.delete(where.key);
          }),
        },
      };

      const jwtService: any = {
        signAsync: jest.fn().mockResolvedValue('signed-jwt'),
        verifyAsync: jest.fn(),
      };

      const configService: any = {
        get: jest.fn((k: string) => (k === 'jwt.expiresIn' ? '15m' : '7d')),
        getOrThrow: jest.fn(() => 'test-secret'),
      };

      const service = new AuthService(
        prisma as unknown as PrismaService,
        jwtService as unknown as JwtService,
        configService as unknown as ConfigService,
      );

      return { service, prisma, jwtService, settingsStore };
    };

    it('completes setupMfa -> enableMfa -> login challenge -> verifyMfaLogin -> disableMfa', async () => {
      const { service, prisma, jwtService, settingsStore } = makeAuthService();
      const passwordHash = await bcrypt.hash('SuperAdmin123!', 10);
      const actor = {
        id: 'super-1',
        email: 'super@infotech.com.pk',
        name: 'Tariq',
        role: 'SUPER_ADMIN' as const,
        orgId,
        isActive: true,
      };

      prisma.user.findUnique.mockResolvedValue({
        ...actor,
        passwordHash,
        mfaEnabled: false,
        mfaSecret: null,
        org,
      });

      const setupRes = await service.setupMfa(actor);
      expect(setupRes.otpauthUrl).toContain('otpauth://totp/');
      expect(settingsStore.has(`mfa:pending:${actor.id}`)).toBe(true);

      const code = generateTotpCode(setupRes.manualKey);
      const enableRes = await service.enableMfa(actor, {
        currentPassword: 'SuperAdmin123!',
        totpCode: code,
      });
      expect(enableRes).toEqual({ mfaEnabled: true });

      const savedMfaSecret = prisma.user.update.mock.calls[0][0].data.mfaSecret;
      expect(savedMfaSecret).not.toContain(setupRes.manualKey);
      expect(decryptAesGcm(savedMfaSecret)).toBe(setupRes.manualKey);

      // Login without totpCode returns challenge
      prisma.user.findMany.mockResolvedValue([{
        ...actor,
        passwordHash,
        mfaEnabled: true,
        mfaSecret: savedMfaSecret,
        org,
      }]);
      const challenge = await service.login({
        email: actor.email,
        password: 'SuperAdmin123!',
      });
      expect(challenge).toEqual({
        mfaRequired: true,
        challengeToken: 'signed-jwt',
      });

      // Verify challenge
      jwtService.verifyAsync.mockResolvedValue({
        sub: actor.id,
        email: actor.email,
        orgId,
        role: UserRole.SUPER_ADMIN,
        type: 'mfa_challenge',
      });
      prisma.user.findUnique.mockResolvedValue({
        ...actor,
        passwordHash,
        mfaEnabled: true,
        mfaSecret: savedMfaSecret,
        org,
      });

      const loginRes = await service.verifyMfaLogin({
        challengeToken: 'signed-jwt',
        totpCode: generateTotpCode(setupRes.manualKey),
      });
      expect(loginRes.accessToken).toBe('signed-jwt');
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'USER_LOGIN_SUCCESS' }),
        }),
      );

      // Disable MFA
      const disableRes = await service.disableMfa(actor, {
        currentPassword: 'SuperAdmin123!',
        totpCode: generateTotpCode(setupRes.manualKey),
      });
      expect(disableRes).toEqual({ mfaEnabled: false });
    });

    it('changes password, revokes older sessions, and rejects invalid currentPassword', async () => {
      const { service, prisma, settingsStore } = makeAuthService();
      const passwordHash = await bcrypt.hash('OldPass123!', 10);
      const actor = {
        id: 'u-1',
        email: 'sales@infotech.com.pk',
        name: 'Hamza',
        role: 'SALES_REP' as const,
        orgId,
        isActive: true,
      };

      prisma.user.findUnique.mockResolvedValue({
        ...actor,
        passwordHash,
        mfaEnabled: false,
        mfaSecret: null,
        org,
      });

      await expect(
        service.changePassword(actor, {
          currentPassword: 'WrongPassword!',
          newPassword: 'NewStrongPassword123!',
        }),
      ).rejects.toThrow(UnauthorizedException);

      const res = await service.changePassword(actor, {
        currentPassword: 'OldPass123!',
        newPassword: 'NewStrongPassword123!',
      });

      expect(res.accessToken).toBe('signed-jwt');
      expect(settingsStore.has(`auth:revoked-before:${actor.id}`)).toBe(true);
      const newHash = prisma.user.update.mock.calls[0][0].data.passwordHash;
      expect(await bcrypt.compare('NewStrongPassword123!', newHash)).toBe(true);
      expect(prisma.auditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'PASSWORD_CHANGED' }),
        }),
      );
    });

    it('rejects refresh token issued before auth:revoked-before timestamp', async () => {
      const { service, prisma, jwtService, settingsStore } = makeAuthService();
      const actor = {
        id: 'u-1',
        email: 'sales@infotech.com.pk',
        name: 'Hamza',
        role: 'SALES_REP' as const,
        orgId,
        isActive: true,
      };

      await service.revokeSessions(actor, { revokeCurrent: true });
      const stored = settingsStore.get(`auth:revoked-before:${actor.id}`) as {
        revokedBefore: number;
      };
      expect(typeof stored.revokedBefore).toBe('number');

      jwtService.verifyAsync.mockResolvedValue({
        sub: actor.id,
        email: actor.email,
        orgId,
        role: UserRole.SALES_REP,
        type: 'refresh',
        iat: Math.floor((stored.revokedBefore - 10_000) / 1000),
      });
      prisma.user.findUnique.mockResolvedValue({ ...actor, org });

      await expect(service.refresh('old-refresh-token')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('encrypts mfaSecret using AES-256-GCM', () => {
      const env = encryptAesGcm('SECRETKEY');
      expect(decryptAesGcm(JSON.stringify(env))).toBe('SECRETKEY');
    });
  });
});
