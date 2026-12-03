import { AuthUser } from '@infa/shared-types';
import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Request } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import {
  CreateOrgAdminDto,
  CreateOrganizationDto,
  SetOrganizationUserActiveDto,
  UpdateOrganizationDto,
} from './dto/organization.dto';
import { OrganizationsService } from './organizations.service';

@Controller('organizations')
@Roles(UserRole.PLATFORM_ADMIN)
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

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
    return this.organizationsService.findAll(user);
  }

  @Get('service-catalog')
  getServiceCatalog(@CurrentUser() user: AuthUser) {
    return this.organizationsService.getServiceCatalog(user);
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateOrganizationDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.create(user, dto, this.extractMeta(req));
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateOrganizationDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.update(user, id, dto, this.extractMeta(req));
  }

  @Post(':id/admins')
  createOrgAdmin(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateOrgAdminDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.createOrgAdmin(user, id, dto, this.extractMeta(req));
  }

  @Patch(':orgId/users/:userId/status')
  setOrganizationUserActive(
    @CurrentUser() user: AuthUser,
    @Param('orgId') orgId: string,
    @Param('userId') userId: string,
    @Body() dto: SetOrganizationUserActiveDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.setOrganizationUserActive(
      user,
      orgId,
      userId,
      dto.isActive,
      this.extractMeta(req),
    );
  }
}
