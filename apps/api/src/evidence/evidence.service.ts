import { AuthUser } from '@infa/shared-types';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { QueryEvidenceDto } from './dto/evidence.dto';

@Injectable()
export class EvidenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  private ensureNotReadOnly(user: AuthUser): void {
    if (user.role === UserRole.READ_ONLY) {
      throw new ForbiddenException('READ_ONLY users cannot access evidence');
    }
  }

  async findAll(user: AuthUser, query: QueryEvidenceDto) {
    this.ensureNotReadOnly(user);

    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const skip = (page - 1) * limit;

    const where: Prisma.EvidenceWhereInput = {
      company: { orgId: user.orgId },
    };

    if (query.companyId) where.companyId = query.companyId;
    if (query.leadId) where.leadId = query.leadId;
    if (query.service) where.service = query.service;
    if (query.signalType) where.signalType = query.signalType;
    if (query.isVerified !== undefined) where.isVerified = query.isVerified;

    const [items, total] = await Promise.all([
      this.prisma.evidence.findMany({
        where,
        skip,
        take: limit,
        orderBy: { dateFound: 'desc' },
        include: {
          company: { select: { id: true, name: true, city: true } },
        },
      }),
      this.prisma.evidence.count({ where }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async remove(
    user: AuthUser,
    id: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    const existing = await this.prisma.evidence.findFirst({
      where: { id, company: { orgId: user.orgId } },
    });

    if (!existing) {
      throw new NotFoundException(`Evidence ${id} not found`);
    }

    await this.prisma.evidence.delete({ where: { id } });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'EVIDENCE_DELETED',
      entityType: 'Evidence',
      entityId: id,
      previousValue: existing,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return { deleted: true, id };
  }
}