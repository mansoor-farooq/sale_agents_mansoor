import { AuthUser } from '@infa/shared-types';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Request, Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireModule } from '../common/decorators/require-module.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import {
  AssignLeadDto,
  ApproveDomainReviewDto,
  BulkApproveLeadsDto,
  BulkAssignLeadsDto,
  CreateLeadNoteDto,
  ExportLeadsQueryDto,
  ExportSelectedLeadsDto,
  QueryLeadsDto,
  ResolveLeadReviewDto,
  UpdateLeadStatusDto,
} from './dto/lead.dto';
import { LeadsService, RequestMeta } from './leads.service';

@Controller('leads')
@RequireModule('leads')
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.SALES_MANAGER,
  UserRole.RESEARCHER,
  UserRole.SALES_REP,
)
export class LeadsController {
  constructor(private readonly leadsService: LeadsService) {}

  private extractMeta(req: Request): RequestMeta {
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
      req.ip ||
      null;
    return { ipAddress, userAgent: req.headers['user-agent'] || null };
  }

  @Get()
  findAll(@CurrentUser() user: AuthUser, @Query() query: QueryLeadsDto) {
    return this.leadsService.findAll(user, query);
  }

  // Declared before :id so "status-counts" is never treated as a lead id.
  @Get('status-counts')
  getStatusCounts(@CurrentUser() user: AuthUser, @Query('campaignId') campaignId?: string) {
    return this.leadsService.getStatusCounts(user, campaignId);
  }

  @Get('review-queue')
  @RequireModule('leads', 'review-queue')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  getReviewQueue(@CurrentUser() user: AuthUser) {
    return this.leadsService.getReviewQueue(user);
  }

  @Post('review-queue/domains/:campaignId/approve')
  @RequireModule('leads', 'review-queue')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  approveDomainReview(
    @CurrentUser() user: AuthUser,
    @Param('campaignId') campaignId: string,
    @Body() dto: ApproveDomainReviewDto,
    @Req() req: Request,
  ) {
    return this.leadsService.approveDomainReview(user, campaignId, dto, this.extractMeta(req));
  }

  // Static/bulk routes declared BEFORE :id routes so Express/NestJS never matches them as :id
  @Get('export')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  async exportFiltered(
    @CurrentUser() user: AuthUser,
    @Query() query: ExportLeadsQueryDto,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const result = await this.leadsService.exportFiltered(
      user,
      query,
      this.extractMeta(req),
    );
    res.setHeader('Content-Type', result.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.filename}"`,
    );
    res.send(result.buffer);
  }

  @Post('export/selected')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  async exportSelected(
    @CurrentUser() user: AuthUser,
    @Body() dto: ExportSelectedLeadsDto,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const result = await this.leadsService.exportSelected(
      user,
      dto,
      this.extractMeta(req),
    );
    res.setHeader('Content-Type', result.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.filename}"`,
    );
    res.send(result.buffer);
  }

  @Post('bulk-approve')
  @RequireModule('leads', 'review-queue')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  bulkApprove(
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkApproveLeadsDto,
    @Req() req: Request,
  ) {
    return this.leadsService.bulkApprove(user, dto, this.extractMeta(req));
  }

  @Post('bulk-assign')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  bulkAssign(
    @CurrentUser() user: AuthUser,
    @Body() dto: BulkAssignLeadsDto,
    @Req() req: Request,
  ) {
    return this.leadsService.bulkAssign(user, dto, this.extractMeta(req));
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.leadsService.findOne(user, id);
  }

  @Get(':id/explanation')
  getExplanation(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.leadsService.getExplanation(user, id);
  }

  @Post(':id/enrich')
  @HttpCode(HttpStatus.ACCEPTED)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.SALES_REP)
  enrichLead(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.leadsService.enrichLead(user, id);
  }

  @Get(':id/enrich/status')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.SALES_REP)
  getLeadEnrichmentStatus(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.leadsService.getLeadEnrichmentStatus(user, id);
  }

  @Post(':id/resolve-review')
  @RequireModule('leads', 'review-queue')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  resolveReview(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ResolveLeadReviewDto,
    @Req() req: Request,
  ) {
    return this.leadsService.resolveReview(user, id, dto, this.extractMeta(req));
  }

  @Patch(':id/status')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.SALES_REP)
  updateStatus(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateLeadStatusDto,
    @Req() req: Request,
  ) {
    return this.leadsService.updateStatus(user, id, dto, this.extractMeta(req));
  }

  @Post(':id/approve')
  @RequireModule('leads', 'review-queue')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.leadsService.approve(user, id, this.extractMeta(req));
  }

  @Post(':id/assign')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER)
  assign(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AssignLeadDto,
    @Req() req: Request,
  ) {
    return this.leadsService.assign(user, id, dto, this.extractMeta(req));
  }

  @Post(':id/notes')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.SALES_REP)
  addNote(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateLeadNoteDto,
    @Req() req: Request,
  ) {
    return this.leadsService.addNote(user, id, dto, this.extractMeta(req));
  }

  @Get(':id/notes')
  getNotes(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.leadsService.getNotes(user, id);
  }

  @Get(':id/audit')
  @Roles(UserRole.PLATFORM_ADMIN, UserRole.SUPER_ADMIN)
  getAudit(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.leadsService.getAudit(user, id);
  }
}
