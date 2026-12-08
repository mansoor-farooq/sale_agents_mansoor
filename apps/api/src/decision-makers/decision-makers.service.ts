import { AuthUser } from '@infa/shared-types';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EmailStatus, PersonStatus, PhoneSource, Prisma, UserRole } from '@prisma/client';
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
      fullName: { not: null },
      sourceUrl: { not: null },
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
      where: { id, company: { orgId: user.orgId }, fullName: { not: null }, sourceUrl: { not: null } },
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

    // A verification applies to the value that was checked. Changing the value
    // withdraws it.
    const changed = (field: keyof UpdateDecisionMakerDto & keyof typeof existing) =>
      dto[field] !== undefined && dto[field] !== existing[field];
    const identityChanged = changed('fullName') || changed('jobTitle') || changed('sourceUrl');
    const phoneChanged =
      changed('workPhone') || changed('businessMobile') || changed('whatsappBusiness');

    const updated = await this.prisma.decisionMaker.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.fullName
          ? { normalizedName: dto.fullName.trim().toLowerCase() }
          : {}),
        ...(identityChanged
          ? { personStatus: PersonStatus.UNVERIFIED, lastVerifiedAt: null }
          : {}),
        ...(changed('businessEmail')
          ? { emailStatus: EmailStatus.UNVERIFIED, emailVerifiedAt: null }
          : {}),
        ...(phoneChanged && !dto.phoneSource ? { phoneSource: PhoneSource.UNVERIFIED } : {}),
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

    if (!(existing.fullName || '').trim() || !(existing.sourceUrl || '').trim()) {
      throw new BadRequestException('Only named contacts with a public source URL can be verified');
    }

    // Only what the caller states was checked is recorded. Confirming a person
    // says nothing about their email or phone.
    if (!dto.emailStatus && !dto.personStatus && !dto.phoneSource) {
      throw new BadRequestException('State what was checked: personStatus, emailStatus or phoneSource');
    }
    if (dto.emailStatus === EmailStatus.VERIFIED && !(existing.businessEmail || '').trim()) {
      throw new BadRequestException('This contact has no email address to verify');
    }

    const now = new Date();
    const updated = await this.prisma.decisionMaker.update({
      where: { id },
      data: {
        ...(dto.personStatus
          ? {
              personStatus: dto.personStatus,
              lastVerifiedAt: dto.personStatus === PersonStatus.VERIFIED ? now : null,
            }
          : {}),
        ...(dto.emailStatus
          ? {
              emailStatus: dto.emailStatus,
              emailVerifiedAt: dto.emailStatus === EmailStatus.VERIFIED ? now : null,
            }
          : {}),
        ...(dto.phoneSource ? { phoneSource: dto.phoneSource } : {}),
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
