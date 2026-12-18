import { AuthUser } from '@infa/shared-types';
import {
  Body,
  Controller,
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
import { CompaniesService } from './companies.service';
import {
  ImportCompaniesDto,
  MergeCompanyDto,
  QueryCompaniesDto,
  UpdateCompanyDto,
} from './dto/company.dto';

@Controller('companies')
@RequireModule('companies')
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.SALES_MANAGER,
  UserRole.RESEARCHER,
  UserRole.SALES_REP,
)
export class CompaniesController {
  constructor(private readonly companiesService: CompaniesService) {}

  private extractMeta(req: Request) {
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
      req.ip ||
      null;
    return { ipAddress, userAgent: req.headers['user-agent'] || null };
  }

  @Get()
  findAll(@CurrentUser() user: AuthUser, @Query() query: QueryCompaniesDto) {
    return this.companiesService.findAll(user, query);
  }

  @Post('website-preview')
  researchWebsite(@CurrentUser() user: AuthUser, @Body() body: { url: string; refresh?: boolean }) {
    return this.companiesService.researchWebsite(user, body.url, body.refresh === true);
  }

  @Get('decision-makers/search')
  searchDecisionMakers(@CurrentUser() user: AuthUser, @Query('role') role: string) {
    return this.companiesService.searchDecisionMakers(user, role || '');
  }

  @Get('export')
  exportDirectory(@CurrentUser() user: AuthUser) {
    return this.companiesService.exportDirectory(user);
  }

  @Post('import')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  importRows(
    @CurrentUser() user: AuthUser,
    @Body() dto: ImportCompaniesDto,
    @Req() req: Request,
  ) {
    return this.companiesService.importRows(user, dto, this.extractMeta(req));
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.companiesService.findOne(user, id);
  }

  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateCompanyDto,
    @Req() req: Request,
  ) {
    return this.companiesService.update(user, id, dto, this.extractMeta(req));
  }

  @Get(':id/leads')
  getLeads(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.companiesService.getLeads(user, id);
  }

  @Get(':id/evidence')
  getEvidence(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.companiesService.getEvidence(user, id);
  }

  @Get(':id/signals')
  getSignals(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.companiesService.getSignals(user, id);
  }

  @Post(':id/signals')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  recordSignal(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      signalCategory: string;
      title: string;
      summary?: string;
      sourceCode?: string;
      evidenceUrl: string;
      confidence?: number;
      expiresAt?: string;
    },
    @Req() req: Request,
  ) {
    return this.companiesService.recordSignal(user, id, body, this.extractMeta(req));
  }

  @Post(':id/merge')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  merge(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: MergeCompanyDto,
    @Req() req: Request,
  ) {
    return this.companiesService.merge(user, id, dto, this.extractMeta(req));
  }

  @Post(':id/refresh')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  refresh(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.companiesService.refresh(user, id, this.extractMeta(req));
  }
}
