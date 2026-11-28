import { AuthUser } from '@infa/shared-types';
import { Controller, Delete, Get, Param, Query, Req } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Request } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireModule } from '../common/decorators/require-module.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { QueryEvidenceDto } from './dto/evidence.dto';
import { EvidenceService } from './evidence.service';

@Controller('evidence')
@RequireModule('companies')
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.SALES_MANAGER,
  UserRole.RESEARCHER,
  UserRole.SALES_REP,
)
export class EvidenceController {
  constructor(private readonly evidenceService: EvidenceService) {}

  @Get()
  findAll(@CurrentUser() user: AuthUser, @Query() query: QueryEvidenceDto) {
    return this.evidenceService.findAll(user, query);
  }

  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
      req.ip ||
      null;
    return this.evidenceService.remove(user, id, {
      ipAddress,
      userAgent: req.headers['user-agent'] || null,
    });
  }
}
