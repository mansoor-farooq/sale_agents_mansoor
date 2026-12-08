import { AuthUser } from '@infa/shared-types';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Request } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireModule } from '../common/decorators/require-module.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { CampaignsService } from './campaigns.service';
import { BulkDeleteCampaignsDto, CreateCampaignDto, QueryCampaignsDto } from './dto/campaign.dto';

@Controller('campaigns')
@RequireModule('campaigns')
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.SALES_MANAGER,
  UserRole.RESEARCHER,
)
export class CampaignsController {
  constructor(private readonly campaignsService: CampaignsService) {}

  private extractMeta(req: Request) {
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
      req.ip ||
      null;
    return { ipAddress, userAgent: req.headers['user-agent'] || null };
  }

  @Get()
  findAll(@CurrentUser() user: AuthUser, @Query() query: QueryCampaignsDto) {
    return this.campaignsService.findAll(user, query);
  }

  @Post()
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateCampaignDto,
    @Req() req: Request,
  ) {
    return this.campaignsService.create(user, dto, this.extractMeta(req));
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.campaignsService.findOne(user, id);
  }

  @Get(':id/progress')
  getProgress(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.campaignsService.getProgress(user, id);
  }

  @Post(':id/pause')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  pause(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.campaignsService.pause(user, id, this.extractMeta(req));
  }

  @Post(':id/resume')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  resume(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.campaignsService.resume(user, id, this.extractMeta(req));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.campaignsService.cancel(user, id, this.extractMeta(req));
  }

  @Post('bulk-delete')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN)
  bulkDelete(
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkDeleteCampaignsDto,
    @Req() req: Request,
  ) {
    return this.campaignsService.bulkRemove(user, dto.ids, this.extractMeta(req));
  }

  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.campaignsService.remove(user, id, this.extractMeta(req));
  }
}
