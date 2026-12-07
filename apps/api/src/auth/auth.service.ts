import { AuthUser, UserRole } from '@infa/shared-types';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, UserRole as PrismaUserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { sanitizeAuditValue } from '../audit/audit.service';
import { decryptAesGcm, encryptAesGcm } from '../common/crypto/aes-gcm';
import { PrismaService } from '../prisma/prisma.service';
import {
  ChangePasswordDto,
  DisableMfaDto,
  EnableMfaDto,
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
  RevokeSessionsDto,
  VerifyMfaLoginDto,
} from './dto/auth.dto';
import { JwtPayload } from './strategies/jwt.strategy';
import {
  buildOtpAuthUrl,
  generateTotpSecret,
  verifyTotpCode,
} from './totp';

export interface RequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
  correlationId?: string | null;
}

export interface AuthTokensResponse {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
  mfaRequired?: false;
}

export interface MfaChallengeResponse {
  mfaRequired: true;
  challengeToken: string;
}

export type LoginResponse = AuthTokensResponse | MfaChallengeResponse;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  private toAuthUser(user: {
    id: string;
    email: string;
    name: string;
    role: PrismaUserRole | UserRole;
    orgId: string;
    isActive: boolean;
    mustChangePassword?: boolean;
    org?: { enabledModules?: string[] | null } | null;
  }): AuthUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role as UserRole,
      orgId: user.orgId,
      isActive: user.isActive,
      mustChangePassword: Boolean(user.mustChangePassword),
      enabledModules: Array.isArray(user.org?.enabledModules)
        ? user.org.enabledModules
        : undefined,
    };
  }

  private async generateTokens(user: AuthUser): Promise<{
    accessToken: string;
    refreshToken: string;
  }> {
    const accessPayload: JwtPayload = {
      sub: user.id,
      email: user.email,
      orgId: user.orgId,
      role: user.role,
      type: 'access',
    };

    const refreshPayload: JwtPayload = {
      sub: user.id,
      email: user.email,
      orgId: user.orgId,
      role: user.role,
      type: 'refresh',
    };

    const accessSecret = this.configService.getOrThrow<string>('jwt.secret');
    const accessExpiresIn = this.configService.get<string>('jwt.expiresIn') || '15m';
    const refreshSecret = this.configService.getOrThrow<string>('jwt.refreshSecret');
    const refreshExpiresIn =
      this.configService.get<string>('jwt.refreshExpiresIn') || '7d';

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(accessPayload, {
        secret: accessSecret,
        expiresIn: accessExpiresIn,
      }),
      this.jwtService.signAsync(refreshPayload, {
        secret: refreshSecret,
        expiresIn: refreshExpiresIn,
      }),
    ]);

    return { accessToken, refreshToken };
  }

  private async generateMfaChallengeToken(user: AuthUser): Promise<string> {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      orgId: user.orgId,
      role: user.role,
      type: 'mfa_challenge',
    };
    const secret = this.configService.getOrThrow<string>('jwt.secret');
    return this.jwtService.signAsync(payload, {
      secret,
      expiresIn: '5m',
    });
  }

  private async isSessionRevoked(
    userId: string,
    iatSeconds?: number,
  ): Promise<boolean> {
    if (!this.prisma.systemSetting?.findUnique) {
      return false;
    }
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: `auth:revoked-before:${userId}` },
    });
    const revokedBefore =
      row?.value && typeof row.value === 'object'
        ? (row.value as { revokedBefore?: number }).revokedBefore
        : undefined;
    if (typeof revokedBefore !== 'number') {
      return false;
    }
    return typeof iatSeconds !== 'number' || iatSeconds * 1000 < revokedBefore;
  }

  private async setRevokedBefore(userId: string, timestampMs: number): Promise<void> {
    if (!this.prisma.systemSetting?.upsert) {
      return;
    }
    const key = `auth:revoked-before:${userId}`;
    await this.prisma.systemSetting.upsert({
      where: { key },
      update: { value: { revokedBefore: timestampMs } },
      create: { key, value: { revokedBefore: timestampMs } },
    });
  }

  private async recordAudit(
    action: string,
    entityId: string,
    orgId: string,
    userId: string | null,
    meta?: RequestMeta,
    newValue?: Record<string, unknown>,
    previousValue?: Record<string, unknown>,
  ): Promise<void> {
    const sanitizedNew = newValue
      ? (sanitizeAuditValue(newValue) as Record<string, unknown>)
      : {};
    const result =
      action.includes('FAILED') || sanitizedNew.result === 'FAILURE'
        ? 'FAILURE'
        : 'SUCCESS';

    await this.prisma.auditLog.create({
      data: {
        orgId,
        userId,
        action,
        entityType: 'User',
        entityId,
        previousValue: previousValue
          ? (sanitizeAuditValue(previousValue) as Prisma.InputJsonValue)
          : undefined,
        newValue: {
          ...sanitizedNew,
          category: 'AUTH',
          result,
          ...(meta?.correlationId ? { correlationId: meta.correlationId } : {}),
        } as Prisma.InputJsonValue,
        ipAddress: meta?.ipAddress ?? null,
        userAgent: meta?.userAgent ?? null,
      },
    });
  }

  private resolveLoginEmail(identifier: string): string {
    const trimmed = identifier.trim().toLowerCase();
    if (trimmed === 'superadmin') {
      return 'superadmin@salesagentteam.com.pk';
    }
    return trimmed;
  }

  async validateUser(
    email: string,
    password: string,
    orgSlug?: string,
  ): Promise<AuthUser | null> {
    const normalizedEmail = this.resolveLoginEmail(email);
    const users = await this.prisma.user.findMany({
      where: {
        email: normalizedEmail,
        ...(orgSlug ? { org: { slug: orgSlug.trim().toLowerCase() } } : {}),
      },
      include: { org: true },
      take: 2,
    });
    const user = users.length === 1 ? users[0] : null;

    if (!user || !user.isActive || !user.org?.isActive) {
      return null;
    }

    const passwordValid = await bcrypt.compare(password, user.passwordHash);
    if (!passwordValid) {
      return null;
    }

    return this.toAuthUser(user);
  }

  async register(dto: RegisterDto, meta?: RequestMeta): Promise<AuthTokensResponse> {
    const normalizedEmail = dto.email.trim().toLowerCase();

    const org = dto.orgId
      ? await this.prisma.organization.findFirst({
          where: { id: dto.orgId, isActive: true },
        })
      : await this.prisma.organization.findFirst({
          where: {
            slug: dto.orgSlug?.trim().toLowerCase() || 'infotechsolutions-com-pk',
            isActive: true,
          },
        });

    if (!org) {
      throw new BadRequestException('Target organization not found or inactive');
    }

    const existing = await this.prisma.user.findUnique({
      where: {
        email_orgId: {
          email: normalizedEmail,
          orgId: org.id,
        },
      },
    });

    if (existing) {
      throw new ConflictException('Email is already registered in this organization');
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);

    const createdUser = await this.prisma.user.create({
      data: {
        orgId: org.id,
        email: normalizedEmail,
        passwordHash,
        name: dto.name.trim(),
        role: PrismaUserRole.SALES_REP,
        isActive: true,
      },
    });

    const authUser = this.toAuthUser(createdUser);
    await this.recordAudit('USER_REGISTERED', authUser.id, authUser.orgId, authUser.id, meta, {
      email: authUser.email,
      role: authUser.role,
    });

    const tokens = await this.generateTokens(authUser);
    return {
      user: authUser,
      ...tokens,
    };
  }

  async login(dto: LoginDto, meta?: RequestMeta): Promise<LoginResponse> {
    const normalizedEmail = this.resolveLoginEmail(dto.email);
    const matchingUsers = await this.prisma.user.findMany({
      where: {
        email: normalizedEmail,
        ...(dto.orgSlug ? { org: { slug: dto.orgSlug.trim().toLowerCase() } } : {}),
      },
      include: { org: true },
      take: 2,
    });
    if (matchingUsers.length > 1) {
      await Promise.all(
        [...new Set(matchingUsers.map((candidate) => candidate.orgId))].map((orgId) =>
          this.recordAudit(
            'USER_LOGIN_FAILED',
            normalizedEmail,
            orgId,
            null,
            meta,
            { email: normalizedEmail, reason: 'AMBIGUOUS_TENANT_ACCOUNT', result: 'FAILURE' },
          ),
        ),
      );
      throw new UnauthorizedException('Invalid email or password');
    }
    const user = matchingUsers.length === 1 ? matchingUsers[0] : null;

    const passwordValid =
      Boolean(user && user.isActive && user.org?.isActive) &&
      (await bcrypt.compare(dto.password, user!.passwordHash));

    if (!user || !user.isActive || !user.org?.isActive || !passwordValid) {
      const auditOrgId =
        user?.orgId ??
        (
          await this.prisma.organization.findFirst({
            where: {
              ...(dto.orgSlug ? { slug: dto.orgSlug.trim().toLowerCase() } : {}),
              isActive: true,
            },
            select: { id: true },
          })
        )?.id;

      if (auditOrgId) {
        await this.recordAudit(
          'USER_LOGIN_FAILED',
          user?.id ?? normalizedEmail,
          auditOrgId,
          user?.id ?? null,
          meta,
          {
            email: normalizedEmail,
            reason: !user
              ? 'UNKNOWN_ACCOUNT'
              : !user.isActive || !user.org?.isActive
                ? 'INACTIVE_ACCOUNT'
                : 'INVALID_PASSWORD',
            result: 'FAILURE',
          },
        );
      }

      throw new UnauthorizedException('Invalid email or password');
    }

    const authUser = this.toAuthUser(user);

    if (user.mfaEnabled) {
      if (!dto.totpCode) {
        const challengeToken = await this.generateMfaChallengeToken(authUser);
        return {
          mfaRequired: true,
          challengeToken,
        };
      }

      const secret = decryptAesGcm(user.mfaSecret);
      if (!secret || !verifyTotpCode(secret, dto.totpCode)) {
        await this.recordAudit(
          'USER_MFA_CHALLENGE_FAILED',
          user.id,
          user.orgId,
          user.id,
          meta,
          { email: user.email, result: 'FAILURE' },
        );
        throw new UnauthorizedException('Invalid MFA verification code');
      }
    }

    await this.prisma.user.update({
      where: { id: authUser.id },
      data: { lastLoginAt: new Date() },
    });

    await this.recordAudit('USER_LOGIN', authUser.id, authUser.orgId, authUser.id, meta, {
      email: authUser.email,
      mfaVerified: Boolean(user.mfaEnabled),
    });

    const tokens = await this.generateTokens(authUser);
    return {
      user: authUser,
      ...tokens,
    };
  }

  async verifyMfaLogin(
    dto: VerifyMfaLoginDto,
    meta?: RequestMeta,
  ): Promise<AuthTokensResponse> {
    const accessSecret = this.configService.getOrThrow<string>('jwt.secret');
    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(dto.challengeToken, {
        secret: accessSecret,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired MFA challenge token');
    }

    if (!payload?.sub || !payload?.orgId || payload.type !== 'mfa_challenge') {
      throw new UnauthorizedException('Invalid MFA challenge token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { org: true },
    });

    if (
      !user ||
      !user.isActive ||
      !user.org?.isActive ||
      user.orgId !== payload.orgId ||
      !user.mfaEnabled
    ) {
      throw new UnauthorizedException('MFA verification is unavailable for this user');
    }

    const secret = decryptAesGcm(user.mfaSecret);
    if (!secret || !verifyTotpCode(secret, dto.totpCode)) {
      await this.recordAudit(
        'USER_MFA_CHALLENGE_FAILED',
        user.id,
        user.orgId,
        user.id,
        meta,
        { email: user.email, result: 'FAILURE' },
      );
      throw new UnauthorizedException('Invalid MFA verification code');
    }

    const authUser = this.toAuthUser(user);
    await this.prisma.user.update({
      where: { id: authUser.id },
      data: { lastLoginAt: new Date() },
    });

    await this.recordAudit(
      'USER_LOGIN_SUCCESS',
      authUser.id,
      authUser.orgId,
      authUser.id,
      meta,
      { email: authUser.email, mfaVerified: true },
    );

    const tokens = await this.generateTokens(authUser);
    return {
      user: authUser,
      ...tokens,
    };
  }

  async setupMfa(actor: AuthUser, meta?: RequestMeta) {
    if (
      actor.role !== PrismaUserRole.SUPER_ADMIN &&
      actor.role !== PrismaUserRole.PLATFORM_ADMIN
    ) {
      throw new ForbiddenException('Only SUPER_ADMIN or PLATFORM_ADMIN can configure MFA');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: { id: true, email: true, orgId: true, isActive: true },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User account is unavailable');
    }

    const secret = generateTotpSecret();
    const envelope = encryptAesGcm(secret);
    const expiresAt = Date.now() + 10 * 60 * 1000;
    const key = `mfa:pending:${user.id}`;

    await this.prisma.systemSetting.upsert({
      where: { key },
      update: {
        value: {
          envelope: envelope as unknown as Prisma.InputJsonValue,
          expiresAt,
        } as Prisma.InputJsonValue,
      },
      create: {
        key,
        value: {
          envelope: envelope as unknown as Prisma.InputJsonValue,
          expiresAt,
        } as Prisma.InputJsonValue,
      },
    });

    await this.recordAudit(
      'USER_MFA_SETUP_INITIATED',
      user.id,
      user.orgId,
      user.id,
      meta,
      { expiresAt: new Date(expiresAt).toISOString() },
    );

    return {
      otpauthUrl: buildOtpAuthUrl({
        secret,
        accountName: user.email,
        issuer: 'INFA',
      }),
      manualKey: secret,
    };
  }

  async enableMfa(actor: AuthUser, dto: EnableMfaDto, meta?: RequestMeta) {
    if (
      actor.role !== PrismaUserRole.SUPER_ADMIN &&
      actor.role !== PrismaUserRole.PLATFORM_ADMIN
    ) {
      throw new ForbiddenException('Only SUPER_ADMIN or PLATFORM_ADMIN can enable MFA');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User account is unavailable');
    }

    const passwordValid = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const pendingKey = `mfa:pending:${user.id}`;
    const pendingRow = await this.prisma.systemSetting.findUnique({
      where: { key: pendingKey },
    });

    const pendingVal =
      pendingRow?.value && typeof pendingRow.value === 'object'
        ? (pendingRow.value as { envelope?: unknown; expiresAt?: number })
        : null;

    if (!pendingVal?.envelope || !pendingVal.expiresAt || pendingVal.expiresAt < Date.now()) {
      throw new BadRequestException('MFA setup session expired or not initiated');
    }

    const secret = decryptAesGcm(pendingVal.envelope);
    if (!secret || !verifyTotpCode(secret, dto.totpCode)) {
      throw new BadRequestException('Invalid TOTP verification code');
    }

    const encryptedAtRest = JSON.stringify(encryptAesGcm(secret));
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        mfaEnabled: true,
        mfaSecret: encryptedAtRest,
      },
    });

    await this.prisma.systemSetting
      .delete({ where: { key: pendingKey } })
      .catch(() => undefined);

    await this.recordAudit('USER_MFA_ENABLED', user.id, user.orgId, user.id, meta, {
      mfaEnabled: true,
    });

    return { mfaEnabled: true };
  }

  async disableMfa(actor: AuthUser, dto: DisableMfaDto, meta?: RequestMeta) {
    if (
      actor.role !== PrismaUserRole.SUPER_ADMIN &&
      actor.role !== PrismaUserRole.PLATFORM_ADMIN
    ) {
      throw new ForbiddenException('Only SUPER_ADMIN or PLATFORM_ADMIN can disable MFA');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User account is unavailable');
    }

    const passwordValid = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    if (!user.mfaEnabled || !user.mfaSecret) {
      throw new BadRequestException('MFA is not currently enabled');
    }

    const secret = decryptAesGcm(user.mfaSecret);
    if (!secret || !verifyTotpCode(secret, dto.totpCode)) {
      throw new UnauthorizedException('Invalid MFA verification code');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        mfaEnabled: false,
        mfaSecret: null,
      },
    });

    await this.recordAudit('USER_MFA_DISABLED', user.id, user.orgId, user.id, meta, {
      mfaEnabled: false,
    });

    return { mfaEnabled: false };
  }

  async changePassword(
    actor: AuthUser,
    dto: ChangePasswordDto,
    meta?: RequestMeta,
  ): Promise<AuthTokensResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      include: { org: true },
    });

    if (!user || !user.isActive || !user.org?.isActive) {
      throw new UnauthorizedException('User account is unavailable');
    }

    const passwordValid = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    if (user.mfaEnabled) {
      const secret = decryptAesGcm(user.mfaSecret);
      if (!dto.totpCode || !secret || !verifyTotpCode(secret, dto.totpCode)) {
        throw new UnauthorizedException('Valid MFA verification code is required');
      }
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    const updatedUser = await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, mustChangePassword: false },
      include: { org: true },
    });

    const revokeCutoff = Math.floor(Date.now() / 1000) * 1000;
    await this.setRevokedBefore(user.id, revokeCutoff);

    await this.recordAudit('PASSWORD_CHANGED', user.id, user.orgId, user.id, meta, {
      sessionsRevokedBefore: new Date(revokeCutoff).toISOString(),
    });

    const authUser = this.toAuthUser(updatedUser);
    const tokens = await this.generateTokens(authUser);
    return {
      user: authUser,
      ...tokens,
    };
  }

  async revokeSessions(
    actor: AuthUser,
    dto: RevokeSessionsDto,
    meta?: RequestMeta,
  ): Promise<
    | { revoked: true; revokeCurrent: true }
    | {
        revoked: true;
        revokeCurrent: false;
        user: AuthUser;
        accessToken: string;
        refreshToken: string;
      }
  > {
    const revokeCurrent = Boolean(dto.revokeCurrent);
    const cutoff = revokeCurrent
      ? Date.now() + 1000
      : Math.floor(Date.now() / 1000) * 1000;

    await this.setRevokedBefore(actor.id, cutoff);

    await this.recordAudit('SESSIONS_REVOKED', actor.id, actor.orgId, actor.id, meta, {
      revokeCurrent,
      revokedBefore: new Date(cutoff).toISOString(),
    });

    if (revokeCurrent) {
      return { revoked: true, revokeCurrent: true };
    }

    const tokens = await this.generateTokens(actor);
    return {
      revoked: true,
      revokeCurrent: false,
      user: actor,
      ...tokens,
    };
  }

  async refresh(refreshToken: string | undefined, meta?: RequestMeta): Promise<AuthTokensResponse> {
    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token is required');
    }

    const refreshSecret = this.configService.getOrThrow<string>('jwt.refreshSecret');
    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(refreshToken, {
        secret: refreshSecret,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (!payload?.sub || !payload?.orgId || payload.type !== 'refresh') {
      throw new UnauthorizedException('Invalid refresh token payload');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { org: true },
    });

    if (!user || !user.isActive || !user.org?.isActive || user.orgId !== payload.orgId) {
      throw new UnauthorizedException('User account is inactive or mismatched');
    }

    if (await this.isSessionRevoked(user.id, payload.iat)) {
      throw new UnauthorizedException('Session has been revoked');
    }

    const authUser = this.toAuthUser(user);
    await this.recordAudit('TOKEN_REFRESHED', authUser.id, authUser.orgId, authUser.id, meta);

    const tokens = await this.generateTokens(authUser);
    return {
      user: authUser,
      ...tokens,
    };
  }

  async logout(user: AuthUser, meta?: RequestMeta): Promise<{ message: string }> {
    await this.recordAudit('USER_LOGOUT', user.id, user.orgId, user.id, meta);
    return { message: 'Logged out successfully' };
  }

  async forgotPassword(dto: ForgotPasswordDto, meta?: RequestMeta): Promise<{ message: string }> {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: {
        email: normalizedEmail,
        isActive: true,
        ...(dto.orgSlug ? { org: { slug: dto.orgSlug.trim().toLowerCase() } } : {}),
      },
      include: { org: true },
    });

    if (user && user.org?.isActive) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          passwordResetToken: tokenHash,
          passwordResetExpiresAt: expiresAt,
        },
      });

      await this.recordAudit('PASSWORD_RESET_REQUESTED', user.id, user.orgId, user.id, meta, {
        expiresAt: expiresAt.toISOString(),
      });
    }

    return {
      message: 'If an account with that email exists, a password reset link has been sent.',
    };
  }

  async resetPassword(
    rawToken: string,
    dto: ResetPasswordDto,
    meta?: RequestMeta,
  ): Promise<{ message: string }> {
    if (!rawToken || rawToken.trim().length === 0) {
      throw new BadRequestException('Reset token is required');
    }

    const tokenHash = crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
    const user = await this.prisma.user.findFirst({
      where: {
        passwordResetToken: tokenHash,
        passwordResetExpiresAt: { gt: new Date() },
        isActive: true,
      },
    });

    if (!user) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        passwordResetToken: null,
        passwordResetExpiresAt: null,
      },
    });

    await this.setRevokedBefore(user.id, Date.now());
    await this.recordAudit('PASSWORD_RESET', user.id, user.orgId, user.id, meta);

    return { message: 'Password has been reset successfully' };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        orgId: true,
        isActive: true,
        mustChangePassword: true,
        mfaEnabled: true,
        lastLoginAt: true,
        createdAt: true,
        org: {
          select: {
            id: true,
            name: true,
            slug: true,
            enabledModules: true,
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User account is unavailable');
    }

    const { org, ...authUser } = user;
    return {
      ...authUser,
      enabledModules: org.enabledModules,
      org: {
        id: org.id,
        name: org.name,
        slug: org.slug,
      },
    };
  }
}
