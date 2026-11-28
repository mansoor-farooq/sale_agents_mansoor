import { AuthUser } from '@infa/shared-types';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import { Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { REQUIRED_MODULE_KEY } from '../decorators/require-module.decorator';

@Injectable()
export class ModuleAccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const requiredModuleValue = this.reflector.getAllAndOverride<string | string[]>(
      REQUIRED_MODULE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requiredModuleValue) return true;
    const requiredModules = Array.isArray(requiredModuleValue)
      ? requiredModuleValue
      : [requiredModuleValue];

    const request = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const user = request.user;
    if (!user) throw new UnauthorizedException('Authenticated user context missing');

    if (user.role === UserRole.PLATFORM_ADMIN) {
      return true;
    }

    const enabled = user.enabledModules;
    if (
      !Array.isArray(enabled) ||
      !requiredModules.every((requiredModule) => enabled.includes(requiredModule))
    ) {
      throw new ForbiddenException(
        `Required module access is not enabled for your organization`,
      );
    }

    return true;
  }
}
