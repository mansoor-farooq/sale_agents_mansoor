import { AuthUser } from '@infa/shared-types';
import { Body, Controller, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Request } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireModule } from '../common/decorators/require-module.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import {
  CreateWaterfallDto,
  RunWaterfallSampleDto,
  UpdateProviderBudgetDto,
} from './dto/waterfall.dto';
import { WaterfallsService } from './waterfalls.service';

@Controller('waterfalls')
@RequireModule('settings')
@Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
export class WaterfallsController {
  constructor(private readonly waterfallsService: WaterfallsService) {}

  private extractMeta(req: Request) {
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
      req.ip ||
      null;
    return { ipAddress, userAgent: req.headers['user-agent'] || null };
  }

  @Get()
  getOverview(@CurrentUser() user: AuthUser) {
    return this.waterfallsService.getOverview(user);
  }

  @Post()
  @Roles(UserRole.SUPER_ADMIN)
  createDefinition(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateWaterfallDto,
    @Req() req: Request,
  ) {
    return this.waterfallsService.createDefinition(user, dto, this.extractMeta(req));
  }

  @Post(':id/clone-version')
  @Roles(UserRole.SUPER_ADMIN)
  cloneVersion(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.waterfallsService.cloneVersion(user, id, this.extractMeta(req));
  }

  @Patch('budgets/:sourceCode')
  @Roles(UserRole.SUPER_ADMIN)
  updateBudget(
    @CurrentUser() user: AuthUser,
    @Param('sourceCode') sourceCode: string,
    @Body() dto: UpdateProviderBudgetDto,
    @Req() req: Request,
  ) {
    return this.waterfallsService.updateBudget(user, sourceCode, dto, this.extractMeta(req));
  }

  @Post(':id/preview')
  preview(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RunWaterfallSampleDto,
    @Req() req: Request,
  ) {
    return this.waterfallsService.executeSample(user, id, dto, true, this.extractMeta(req));
  }

  @Post(':id/run-sample')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  runSample(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RunWaterfallSampleDto,
    @Req() req: Request,
  ) {
    return this.waterfallsService.executeSample(user, id, dto, false, this.extractMeta(req));
  }
}
