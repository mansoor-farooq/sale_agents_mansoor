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
import { Roles } from '../common/decorators/roles.decorator';
import { AuditMeta, AuditService } from './audit.service';
import {
  ExportAuditDto,
  PurgeAuditLogsDto,
  QueryAuditDto,
  UpdateAuditRetentionDto,
} from './dto/audit.dto';

@Controller('audit')
@Roles(UserRole.PLATFORM_ADMIN)
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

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

  @Get('overview')
  getOverview(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.auditService.getOverview(user, this.extractMeta(req));
  }

  @Get('users')
  getAuditUsers(@CurrentUser() user: AuthUser) {
    return this.auditService.getAuditUsers(user);
  }

  @Get('retention')
  getRetention(@CurrentUser() user: AuthUser) {
    return this.auditService.getRetention(user);
  }

  @Patch('retention')
  updateRetention(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateAuditRetentionDto,
    @Req() req: Request,
  ) {
    return this.auditService.updateRetention(user, dto, this.extractMeta(req));
  }

  @Post('retention/purge')
  @HttpCode(HttpStatus.OK)
  purgeExpired(
    @CurrentUser() user: AuthUser,
    @Body() dto: PurgeAuditLogsDto,
    @Req() req: Request,
  ) {
    return this.auditService.purgeExpired(user, dto, this.extractMeta(req));
  }

  @Get('users/:userId')
  getUserTimeline(
    @CurrentUser() user: AuthUser,
    @Param('userId') userId: string,
    @Query() query: QueryAuditDto,
    @Req() req: Request,
  ) {
    return this.auditService.getUserTimeline(
      user,
      userId,
      query,
      this.extractMeta(req),
    );
  }

  @Post('export')
  @HttpCode(HttpStatus.OK)
  async exportEvents(
    @CurrentUser() user: AuthUser,
    @Body() dto: ExportAuditDto,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const result = await this.auditService.exportEvents(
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

  @Get()
  findAll(
    @CurrentUser() user: AuthUser,
    @Query() query: QueryAuditDto,
    @Req() req: Request,
  ) {
    return this.auditService.findAll(user, query, this.extractMeta(req));
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.auditService.findOne(user, id, this.extractMeta(req));
  }
}
