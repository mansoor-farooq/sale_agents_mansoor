import { AuthUser } from '@infa/shared-types';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Request } from 'express';
import { AuditMeta } from '../audit/audit.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireModule } from '../common/decorators/require-module.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { CreateUserDto, UpdateUserDto } from './dto/user.dto';
import { UsersService } from './users.service';

@Controller('users')
@RequireModule('settings')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  private extractMeta(req: Request): AuditMeta {
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
      req.ip ||
      null;
    const reqId = req.headers['x-request-id'];
    return {
      ipAddress,
      userAgent: req.headers['user-agent'] || null,
      correlationId: typeof reqId === 'string' ? reqId : null,
    };
  }

  @Get()
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  findAll(@CurrentUser() user: AuthUser) {
    return this.usersService.findAll(user.orgId);
  }

  @Get(':id/details')
  @Roles(UserRole.SUPER_ADMIN)
  getDetails(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.usersService.getDetails(user, id, this.extractMeta(req));
  }

  @Post(':id/initiate-recovery')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  initiateRecovery(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.usersService.initiateRecovery(user, id, this.extractMeta(req));
  }

  @Post()
  @Roles(UserRole.SUPER_ADMIN)
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateUserDto,
    @Req() req: Request,
  ) {
    return this.usersService.create(user, dto, this.extractMeta(req));
  }

  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @Req() req: Request,
  ) {
    return this.usersService.update(user, id, dto, this.extractMeta(req));
  }

  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.usersService.remove(user, id, this.extractMeta(req));
  }

  @Post(':id/activate')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  activate(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.usersService.setActive(user, id, true, this.extractMeta(req));
  }

  @Post(':id/deactivate')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  deactivate(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.usersService.setActive(user, id, false, this.extractMeta(req));
  }
}
