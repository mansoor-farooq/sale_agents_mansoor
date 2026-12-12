import { AuthUser } from '@infa/shared-types';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Request } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireModule } from '../common/decorators/require-module.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import {
  CreateDealDto,
  ConvertCompletedTaskToDealDto,
  CreateSalesTaskDto,
  CreateSuppressionDto,
  UpdateDealDto,
  UpdateSalesTaskDto,
} from './dto/workbench.dto';
import { WorkbenchService } from './workbench.service';

@Controller('workbench')
@RequireModule('workbench')
@Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.SALES_REP)
export class WorkbenchController {
  constructor(private readonly workbenchService: WorkbenchService) {}

  private extractMeta(req: Request) {
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
      req.ip ||
      null;
    return { ipAddress, userAgent: req.headers['user-agent'] || null };
  }

  @Get()
  getDailyWorkbench(@CurrentUser() user: AuthUser, @Query('repId') repId?: string) {
    return this.workbenchService.getDailyWorkbench(user, repId);
  }

  @Post('tasks')
  createTask(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateSalesTaskDto,
    @Req() req: Request,
  ) {
    return this.workbenchService.createTask(user, dto, this.extractMeta(req));
  }

  @Patch('tasks/:id')
  updateTask(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateSalesTaskDto,
    @Req() req: Request,
  ) {
    return this.workbenchService.updateTask(user, id, dto, this.extractMeta(req));
  }

  @Post('tasks/:id/convert-to-deal')
  @RequireModule('workbench', 'pipeline')
  convertCompletedTaskToDeal(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ConvertCompletedTaskToDealDto,
    @Req() req: Request,
  ) {
    return this.workbenchService.convertCompletedTaskToDeal(user, id, dto, this.extractMeta(req));
  }

  @Post('deals')
  @RequireModule('workbench', 'pipeline')
  createDeal(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateDealDto,
    @Req() req: Request,
  ) {
    return this.workbenchService.createDeal(user, dto, this.extractMeta(req));
  }

  @Patch('deals/:id')
  @RequireModule('workbench', 'pipeline')
  updateDeal(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateDealDto,
    @Req() req: Request,
  ) {
    return this.workbenchService.updateDeal(user, id, dto, this.extractMeta(req));
  }

  @Get('suppressions')
  getSuppressions(@CurrentUser() user: AuthUser) {
    return this.workbenchService.getSuppressions(user);
  }

  @Post('suppressions')
  addSuppression(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateSuppressionDto,
    @Req() req: Request,
  ) {
    return this.workbenchService.addSuppression(user, dto, this.extractMeta(req));
  }

  @Delete('suppressions/:id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  removeSuppression(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.workbenchService.removeSuppression(user, id, this.extractMeta(req));
  }
}
