import { AuthUser, UserRole } from '@infa/shared-types';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';

export interface JwtPayload {
  sub: string;
  email: string;
  orgId: string;
  role: UserRole;
  type: 'access' | 'refresh' | 'mfa_challenge';
  iat?: number;
}

function extractJwtFromCookieOrHeader(req: Request): string | null {
  const cookieToken = req?.cookies?.access_token;
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    return cookieToken;
  }
  return ExtractJwt.fromAuthHeaderAsBearerToken()(req);
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: extractJwtFromCookieOrHeader,
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('jwt.secret'),
    });
  }

  async validate(payload: JwtPayload): Promise<AuthUser> {
    if (!payload?.sub || !payload?.orgId || payload.type !== 'access') {
      throw new UnauthorizedException('Invalid access token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { org: true },
    });

    if (!user || !user.isActive || !user.org?.isActive) {
      throw new UnauthorizedException('User account or organization is inactive');
    }

    if (user.orgId !== payload.orgId) {
      throw new UnauthorizedException('Token organization mismatch');
    }

    if (this.prisma.systemSetting?.findUnique) {
      const revokedSetting = await this.prisma.systemSetting.findUnique({
        where: { key: `auth:revoked-before:${user.id}` },
      });
      const revokedBefore =
        revokedSetting?.value && typeof revokedSetting.value === 'object'
          ? (revokedSetting.value as { revokedBefore?: number }).revokedBefore
          : undefined;
      if (
        typeof revokedBefore === 'number' &&
        (typeof payload.iat !== 'number' || payload.iat * 1000 < revokedBefore)
      ) {
        throw new UnauthorizedException('Session has been revoked');
      }
    }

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
}