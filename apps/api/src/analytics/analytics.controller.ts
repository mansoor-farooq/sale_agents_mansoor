import { AuthUser } from '@infa/shared-types';
import { Controller, Get } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireModule } from '../common/decorators/require-module.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AnalyticsService } from './analytics.service';

@Controller('analytics')
@RequireModule('analytics')
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.SALES_MANAGER,
  UserRole.RESEARCHER,
  UserRole.SALES_REP,
  UserRole.READ_ONLY,
)
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('dashboard')
  getDashboard(@CurrentUser() user: AuthUser) {
    return this.analyticsService.getDashboard(user.orgId);
  }

  @Get('pilot-reconciliation')
  getPilotReconciliation(@CurrentUser() user: AuthUser) {
    return this.analyticsService.getPilotReconciliation(user.orgId);
  }

  @Get('services')
  getServices(@CurrentUser() user: AuthUser) {
    return this.analyticsService.getServices(user.orgId);
  }

  @Get('cities')
  getCities(@CurrentUser() user: AuthUser) {
    return this.analyticsService.getCities(user.orgId);
  }

  @Get('pipeline')
  getPipeline(@CurrentUser() user: AuthUser) {
    return this.analyticsService.getPipeline(user.orgId);
  }

  @Get('score-dist')
  getScoreDistribution(@CurrentUser() user: AuthUser) {
    return this.analyticsService.getScoreDistribution(user.orgId);
  }

  @Get('trend')
  getTrend(@CurrentUser() user: AuthUser) {
    return this.analyticsService.getTrend(user.orgId);
  }

  @Get('contact-coverage')
  getContactCoverage(@CurrentUser() user: AuthUser) {
    return this.analyticsService.getContactCoverage(user.orgId);
  }

  @Get('governance')
  getGovernance(@CurrentUser() user: AuthUser) {
    return this.analyticsService.getGovernanceMetrics(user.orgId);
  }
}
