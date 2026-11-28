import { AuthUser } from '@infa/shared-types';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Request } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireModule } from '../common/decorators/require-module.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { CreateIcpDto, UpdateIcpDto } from './dto/icp.dto';
import { IcpsService } from './icps.service';

@Controller('icps')
@RequireModule('campaigns')
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.SALES_MANAGER,
  UserRole.RESEARCHER,
  UserRole.SALES_REP,
)
export class IcpsController {
  constructor(private readonly icpsService: IcpsService) {}

  private extractMeta(req: Request) {
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
      req.ip ||
      null;
    return { ipAddress, userAgent: req.headers['user-agent'] || null };
  }

  @Get()
  findAll(@CurrentUser() user: AuthUser) {
    return this.icpsService.findAll(user);
  }

  @Post()
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateIcpDto,
    @Req() req: Request,
  ) {
    return this.icpsService.create(user, dto, this.extractMeta(req));
  }

  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateIcpDto,
    @Req() req: Request,
  ) {
    return this.icpsService.update(user, id, dto, this.extractMeta(req));
  }

  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.icpsService.remove(user, id, this.extractMeta(req));
  }

  @Post(':id/match-preview')
  matchPreview(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.icpsService.matchPreview(user, id);
  }
}
