import { ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    // Bypass login/auth: attach default admin user when no valid JWT is present
    try {
      const result = await super.canActivate(context);
      if (result) return true;
    } catch {
      // Fall through to attach default user
    }

    const request = context.switchToHttp().getRequest();
    if (!request.user) {
      request.user = {
        id: '00000000-0000-0000-0000-000000000001',
        email: 'admin@local.dev',
        name: 'Local Admin',
        role: 'PLATFORM_ADMIN',
        organizationId: null,
        isActive: true,
        mustChangePassword: false,
        enabledModules: ['LEAD_GENERATION', 'COMPANY_ENRICHMENT', 'CAMPAIGNS', 'ANALYTICS'],
      };
    }
    return true;
  }

  handleRequest<TUser = unknown>(err: unknown, user: TUser): TUser {
    if (err || !user) {
      throw err instanceof Error ? err : new UnauthorizedException('Authentication required');
    }
    return user;
  }
}