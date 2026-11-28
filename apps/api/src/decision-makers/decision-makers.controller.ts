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
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Request } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequireModule } from '../common/decorators/require-module.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { DecisionMakersService } from './decision-makers.service';
import {
  QueryDecisionMakersDto,
  UpdateDecisionMakerDto,
  VerifyDecisionMakerDto,
} from './dto/decision-maker.dto';

@Controller('decision-makers')
@RequireModule('companies')
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.SALES_MANAGER,
  UserRole.RESEARCHER,
  UserRole.SALES_REP,
)
export class DecisionMakersController {
  constructor(private readonly decisionMakersService: DecisionMakersService) {}

  private extractMeta(req: Request) {
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
      req.ip ||
      null;
    return { ipAddress, userAgent: req.headers['user-agent'] || null };
  }

  @Get()
  findAll(@CurrentUser() user: AuthUser, @Query() query: QueryDecisionMakersDto) {
    return this.decisionMakersService.findAll(user, query);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.decisionMakersService.findOne(user, id);
  }

  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateDecisionMakerDto,
    @Req() req: Request,
  ) {
    return this.decisionMakersService.update(user, id, dto, this.extractMeta(req));
  }

  @Post(':id/verify')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER)
  verify(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: VerifyDecisionMakerDto,
    @Req() req: Request,
  ) {
    return this.decisionMakersService.verify(user, id, dto, this.extractMeta(req));
  }
}
