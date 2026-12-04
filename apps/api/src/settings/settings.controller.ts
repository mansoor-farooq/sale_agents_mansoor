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
import {
  CreateServiceConfigDto,
  ResumeSourceDto,
  ToggleSourceKillSwitchDto,
  UpdateScoringConfigDto,
  UpdateServiceConfigDto,
  UpdateSourceConfigDto,
} from './dto/settings.dto';
import { SettingsService } from './settings.service';

@Controller('settings')
@RequireModule('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  private extractMeta(req: Request) {
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
      req.ip ||
      null;
    return { ipAddress, userAgent: req.headers['user-agent'] || null };
  }

  @Get('services')
  @RequireModule()
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  getServices(@CurrentUser() user: AuthUser) {
    return this.settingsService.getServices(user.orgId);
  }

  @Post('services')
  @RequireModule()
  @Roles(UserRole.SUPER_ADMIN)
  createService(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateServiceConfigDto,
    @Req() req: Request,
  ) {
    return this.settingsService.createService(user, dto, this.extractMeta(req));
  }

  @Patch('services/:id')
  @RequireModule()
  @Roles(UserRole.SUPER_ADMIN)
  updateService(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateServiceConfigDto,
    @Req() req: Request,
  ) {
    return this.settingsService.updateService(user, id, dto, this.extractMeta(req));
  }

  @Delete('services/:id')
  @RequireModule()
  @Roles(UserRole.SUPER_ADMIN)
  deleteService(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.settingsService.deleteService(user, id, this.extractMeta(req));
  }

  @Get('sources')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  getSources(@CurrentUser() user: AuthUser) {
    return this.settingsService.getSources(user.orgId);
  }

  @Patch('sources/:id')
  @Roles(UserRole.SUPER_ADMIN)
  updateSource(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateSourceConfigDto,
    @Req() req: Request,
  ) {
    return this.settingsService.updateSource(user, id, dto, this.extractMeta(req));
  }

  @Post('sources/:id/kill-switch')
  @Roles(UserRole.SUPER_ADMIN)
  toggleSourceKillSwitch(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ToggleSourceKillSwitchDto,
    @Req() req: Request,
  ) {
    return this.settingsService.toggleSourceKillSwitch(user, id, dto, this.extractMeta(req));
  }

  @Post('sources/:id/resume')
  @Roles(UserRole.SUPER_ADMIN)
  resumeSource(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ResumeSourceDto,
    @Req() req: Request,
  ) {
    return this.settingsService.resumeSource(user, id, dto, this.extractMeta(req));
  }

  @Get('sources/:id/incidents')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  getSourceIncidents(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.settingsService.getSourceIncidents(user.orgId, id);
  }

  @Get('sources/:id/sync-history')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  getSourceSyncHistory(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.settingsService.getSourceSyncHistory(user.orgId, id);
  }

  @Get('scoring')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  getScoring(@CurrentUser() user: AuthUser) {
    return this.settingsService.getScoring(user.orgId);
  }

  @Patch('scoring')
  @Roles(UserRole.SUPER_ADMIN)
  updateScoring(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateScoringConfigDto,
    @Req() req: Request,
  ) {
    return this.settingsService.updateScoring(user, dto, this.extractMeta(req));
  }

  @Get('cache')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  getCacheStats() {
    return this.settingsService.getCacheStats();
  }

  @Delete('cache/:category')
  @Roles(UserRole.SUPER_ADMIN)
  clearCacheCategory(
    @CurrentUser() user: AuthUser,
    @Param('category') category: string,
    @Req() req: Request,
  ) {
    return this.settingsService.clearCacheCategory(
      user,
      category,
      this.extractMeta(req),
    );
  }
}
