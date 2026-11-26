import { AuthUser } from '@infa/shared-types';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EmailStatus, PersonStatus, Prisma, UserRole } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  QueryDecisionMakersDto,
  UpdateDecisionMakerDto,
  VerifyDecisionMakerDto,
} from './dto/decision-maker.dto';

@Injectable()
export class DecisionMakersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  private ensureNotReadOnly(user: AuthUser): void {
    if (user.role === UserRole.READ_ONLY) {
      throw new ForbiddenException('READ_ONLY users cannot access decision makers');
    }
  }

  async findAll(user: AuthUser, query: QueryDecisionMakersDto) {
    this.ensureNotReadOnly(user);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.DecisionMakerWhereInput = {
      company: { orgId: user.orgId },
    };

    if (query.companyId) {
      where.companyId = query.companyId;
    }
    if (query.emailStatus) {
      where.emailStatus = query.emailStatus;
    }
    if (query.personStatus) {
      where.personStatus = query.personStatus;
    }
    if (query.search) {
      const s = query.search.trim();
      where.OR = [
        { fullName: { contains: s, mode: 'insensitive' } },
        { jobTitle: { contains: s, mode: 'insensitive' } },
        { businessEmail: { contains: s, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.decisionMaker.findMany({
        where,
        skip,
        take: limit,
        orderBy: { confidenceScore: 'desc' },
        include: {
          company: { select: { id: true, name: true, city: true, industry: true } },
        },
      }),
      this.prisma.decisionMaker.count({ where }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async findOne(user: AuthUser, id: string) {
    this.ensureNotReadOnly(user);

    const dm = await this.prisma.decisionMaker.findFirst({
      where: { id, company: { orgId: user.orgId } },
      include: {
        company: true,
        leads: {
          include: {
            lead: {
              select: {
                id: true,
                primaryService: true,
                leadScore: true,
                status: true,
              },
            },
          },
        },
      },
    });

    if (!dm) {
      throw new NotFoundException(`DecisionMaker ${id} not found`);
    }

    return dm;
  }

  async update(
    user: AuthUser,
    id: string,
    dto: UpdateDecisionMakerDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    const existing = await this.prisma.decisionMaker.findFirst({
      where: { id, company: { orgId: user.orgId } },
    });

    if (!existing) {
      throw new NotFoundException(`DecisionMaker ${id} not found`);
    }

    const updated = await this.prisma.decisionMaker.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.fullName
          ? { normalizedName: dto.fullName.trim().toLowerCase() }
          : {}),
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'DECISION_MAKER_UPDATED',
      entityType: 'DecisionMaker',
      entityId: id,
      previousValue: existing,
      newValue: dto,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }

  async verify(
    user: AuthUser,
    id: string,
    dto: VerifyDecisionMakerDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    const existing = await this.prisma.decisionMaker.findFirst({
      where: { id, company: { orgId: user.orgId } },
    });

    if (!existing) {
      throw new NotFoundException(`DecisionMaker ${id} not found`);
    }

    const now = new Date();
    const emailStatus = dto.emailStatus ?? EmailStatus.VERIFIED;
    const personStatus = dto.personStatus ?? PersonStatus.VERIFIED;

    const updated = await this.prisma.decisionMaker.update({
      where: { id },
      data: {
        emailStatus,
        personStatus,
        ...(dto.phoneSource ? { phoneSource: dto.phoneSource } : {}),
        emailVerifiedAt: emailStatus === EmailStatus.VERIFIED ? now : existing.emailVerifiedAt,
        lastVerifiedAt: now,
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'DECISION_MAKER_VERIFIED',
      entityType: 'DecisionMaker',
      entityId: id,
      previousValue: {
        emailStatus: existing.emailStatus,
        personStatus: existing.personStatus,
      },
      newValue: {
        emailStatus: updated.emailStatus,
        personStatus: updated.personStatus,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }
}