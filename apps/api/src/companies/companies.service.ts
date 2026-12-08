import { AuthUser } from '@infa/shared-types';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PersonStatus, PhoneSource, Prisma, UserRole } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { assessCompanyQuality, assessContactQuality } from './company-quality';
import {
  ImportCompaniesDto,
  MergeCompanyDto,
  QueryCompaniesDto,
  UpdateCompanyDto,
} from './dto/company.dto';

function normalizeCompanyName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\b(pvt|private|ltd|limited|inc|llc|co|corp)\b\.?/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractDomain(website?: string | null): string | null {
  if (!website) return null;
  try {
    const withProtocol = website.startsWith('http') ? website : `https://${website}`;
    const url = new URL(withProtocol);
    return url.hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return null;
  }
}

const COMPLETENESS_FIELDS = [
  'name',
  'domain',
  'website',
  'ntn',
  'industry',
  'businessType',
  'companySize',
  'estimatedEmployees',
  'city',
  'area',
  'fullAddress',
  'mainPhone',
  'mainEmail',
  'existingERP',
  'linkedinUrl',
  'fbr_status',
] as const;

export function computeCompleteness(company: Record<string, unknown>): number {
  let filled = 0;
  for (const field of COMPLETENESS_FIELDS) {
    const val = company[field];
    if (val !== null && val !== undefined && val !== '') {
      filled += 1;
    }
  }
  return Math.round((filled / COMPLETENESS_FIELDS.length) * 100);
}

@Injectable()
export class CompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  private ensureNotReadOnly(user: AuthUser): void {
    if (user.role === UserRole.READ_ONLY) {
      throw new ForbiddenException('READ_ONLY users do not have access to companies');
    }
  }

  async findAll(user: AuthUser, query: QueryCompaniesDto) {
    this.ensureNotReadOnly(user);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.CompanyWhereInput = {
      orgId: user.orgId,
    };

    if (query.search) {
      const s = query.search.trim();
      where.OR = [
        { name: { contains: s, mode: 'insensitive' } },
        { normalizedName: { contains: s.toLowerCase(), mode: 'insensitive' } },
        { domain: { contains: s, mode: 'insensitive' } },
        { ntn: { contains: s, mode: 'insensitive' } },
      ];
    }
    if (query.city) {
      where.city = { equals: query.city.trim(), mode: 'insensitive' };
    }
    if (query.area) {
      where.area = { contains: query.area.trim(), mode: 'insensitive' };
    }
    if (query.industry) {
      where.industry = { equals: query.industry.trim(), mode: 'insensitive' };
    }
    if (query.companySize) {
      where.companySize = query.companySize;
    }
    if (query.hasWebsite !== undefined) {
      where.hasWebsite = query.hasWebsite;
    }
    if (query.noLeadsOnly) {
      where.leads = { none: {} };
    }

    const sortBy = query.sortBy ?? 'createdAt';
    const sortOrder = query.sortOrder ?? 'desc';
    const orderBy: Prisma.CompanyOrderByWithRelationInput = {
      [sortBy]: sortOrder,
    };

    const [rows, total] = await Promise.all([
      this.prisma.company.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: {
          _count: {
            select: {
              leads: true,
              decisionMakers: true,
              evidences: true,
            },
          },
        },
      }),
      this.prisma.company.count({ where }),
    ]);

    const items = rows.map((row) => ({
      ...row,
      completeness: computeCompleteness(row as unknown as Record<string, unknown>),
      quality: assessCompanyQuality(row),
    }));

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

    const company = await this.prisma.company.findFirst({
      where: { id, orgId: user.orgId },
      include: {
        decisionMakers: {
          where: { fullName: { not: null }, sourceUrl: { not: null } },
          orderBy: { confidenceScore: 'desc' },
        },
        leads: {
          orderBy: { leadScore: 'desc' },
          include: {
            assignedTo: { select: { id: true, name: true, email: true } },
          },
        },
        evidences: {
          orderBy: { dateFound: 'desc' },
        },
        _count: {
          select: {
            leads: true,
            decisionMakers: true,
            evidences: true,
          },
        },
      },
    });

    if (!company) {
      throw new NotFoundException(`Company ${id} not found`);
    }

    return {
      ...company,
      completeness: computeCompleteness(company as unknown as Record<string, unknown>),
      quality: assessCompanyQuality(company),
      decisionMakers: company.decisionMakers.map((dm) => ({
        ...dm,
        quality: assessContactQuality(dm),
      })),
    };
  }

  async update(
    user: AuthUser,
    id: string,
    dto: UpdateCompanyDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    const existing = await this.prisma.company.findFirst({
      where: { id, orgId: user.orgId },
    });

    if (!existing) {
      throw new NotFoundException(`Company ${id} not found`);
    }

    const updateData: Prisma.CompanyUpdateInput = {
      ...dto,
      ...(dto.name ? { normalizedName: normalizeCompanyName(dto.name) } : {}),
    };

    const updated = await this.prisma.company.update({
      where: { id },
      data: updateData,
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'COMPANY_UPDATED',
      entityType: 'Company',
      entityId: id,
      previousValue: existing,
      newValue: dto,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return {
      ...updated,
      completeness: computeCompleteness(updated as unknown as Record<string, unknown>),
    };
  }

  async getLeads(user: AuthUser, id: string) {
    this.ensureNotReadOnly(user);

    const company = await this.prisma.company.findFirst({
      where: { id, orgId: user.orgId },
      select: { id: true },
    });

    if (!company) {
      throw new NotFoundException(`Company ${id} not found`);
    }

    return this.prisma.lead.findMany({
      where: {
        orgId: user.orgId,
        companyId: id,
        ...(user.role === UserRole.SALES_REP ? { assignedToId: user.id } : {}),
      },
      orderBy: { leadScore: 'desc' },
      include: {
        assignedTo: { select: { id: true, name: true, email: true } },
        approvedBy: { select: { id: true, name: true } },
        _count: { select: { evidences: true, notes: true } },
      },
    });
  }

  async getEvidence(user: AuthUser, id: string) {
    this.ensureNotReadOnly(user);

    const company = await this.prisma.company.findFirst({
      where: { id, orgId: user.orgId },
      select: { id: true },
    });

    if (!company) {
      throw new NotFoundException(`Company ${id} not found`);
    }

    return this.prisma.evidence.findMany({
      where: { companyId: id },
      orderBy: { dateFound: 'desc' },
    });
  }

  async getSignals(user: AuthUser, id: string) {
    this.ensureNotReadOnly(user);

    const company = await this.prisma.company.findFirst({
      where: { id, orgId: user.orgId },
      select: { id: true },
    });
    if (!company) {
      throw new NotFoundException(`Company ${id} not found`);
    }

    const now = new Date();
    const cutoff = now.getTime() - 90 * 24 * 60 * 60 * 1000;
    const signals = await this.prisma.companySignal.findMany({
      where: { companyId: id, orgId: user.orgId },
      orderBy: { observedAt: 'desc' },
    });

    return signals.map((s) => ({
      ...s,
      isStale: s.expiresAt ? s.expiresAt.getTime() < now.getTime() : s.observedAt.getTime() < cutoff,
    }));
  }

  async recordSignal(
    user: AuthUser,
    id: string,
    body: {
      signalCategory: string;
      title: string;
      summary?: string;
      sourceCode?: string;
      evidenceUrl: string;
      confidence?: number;
      expiresAt?: string;
    },
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    const company = await this.prisma.company.findFirst({
      where: { id, orgId: user.orgId },
      select: { id: true, name: true },
    });
    if (!company) {
      throw new NotFoundException(`Company ${id} not found`);
    }

    const evidenceUrl = (body.evidenceUrl || '').trim();
    const title = (body.title || '').trim();
    const signalCategory = (body.signalCategory || '').trim().toUpperCase();
    if (!evidenceUrl || !title || !signalCategory) {
      throw new BadRequestException('signalCategory, title, and evidenceUrl are required');
    }

    const observedAt = new Date();
    const expiresAt = body.expiresAt
      ? new Date(body.expiresAt)
      : new Date(observedAt.getTime() + 90 * 24 * 60 * 60 * 1000);

    const created = await this.prisma.companySignal.create({
      data: {
        orgId: user.orgId,
        companyId: id,
        signalCategory,
        title,
        summary: body.summary?.trim() || null,
        sourceCode: (body.sourceCode || 'MANUAL_RESEARCH').trim(),
        evidenceUrl,
        confidence: Math.max(0, Math.min(1, Number(body.confidence ?? 0.8))),
        observedAt,
        expiresAt,
        isVerified: true,
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'COMPANY_SIGNAL_RECORDED',
      entityType: 'CompanySignal',
      entityId: created.id,
      newValue: {
        companyId: id,
        signalCategory: created.signalCategory,
        evidenceUrl: created.evidenceUrl,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return { ...created, isStale: false };
  }

  async merge(
    user: AuthUser,
    sourceId: string,
    dto: MergeCompanyDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    if (sourceId === dto.targetCompanyId) {
      throw new BadRequestException('Cannot merge a company into itself');
    }

    const [source, target] = await Promise.all([
      this.prisma.company.findFirst({ where: { id: sourceId, orgId: user.orgId } }),
      this.prisma.company.findFirst({
        where: { id: dto.targetCompanyId, orgId: user.orgId },
      }),
    ]);

    if (!source) {
      throw new NotFoundException(`Source company ${sourceId} not found`);
    }
    if (!target) {
      throw new NotFoundException(`Target company ${dto.targetCompanyId} not found`);
    }

    const mergeRecord = await this.prisma.$transaction(async (tx) => {
      await tx.decisionMaker.updateMany({
        where: { companyId: sourceId },
        data: { companyId: dto.targetCompanyId },
      });

      await tx.lead.updateMany({
        where: { companyId: sourceId, orgId: user.orgId },
        data: { companyId: dto.targetCompanyId },
      });

      await tx.evidence.updateMany({
        where: { companyId: sourceId },
        data: { companyId: dto.targetCompanyId },
      });

      await tx.agentJob.updateMany({
        where: { companyId: sourceId, orgId: user.orgId },
        data: { companyId: dto.targetCompanyId },
      });

      const createdMerge = await tx.companyMerge.create({
        data: {
          mergedFromId: sourceId,
          mergedToId: dto.targetCompanyId,
          reason: dto.reason,
          confidence: dto.confidence ?? null,
        },
      });

      await tx.auditLog.create({
        data: {
          orgId: user.orgId,
          userId: user.id,
          action: 'COMPANY_MERGED',
          entityType: 'Company',
          entityId: dto.targetCompanyId,
          previousValue: { sourceCompanyId: sourceId, sourceName: source.name },
          newValue: {
            targetCompanyId: dto.targetCompanyId,
            targetName: target.name,
            reason: dto.reason,
            mergeId: createdMerge.id,
          },
          ipAddress: meta?.ipAddress ?? null,
          userAgent: meta?.userAgent ?? null,
        },
      });

      return createdMerge;
    });

    return mergeRecord;
  }

  async importRows(
    user: AuthUser,
    dto: ImportCompaniesDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    let imported = 0;
    let skipped = 0;
    const errors: Array<{ row: number; name?: string; error: string }> = [];

    for (let i = 0; i < dto.rows.length; i++) {
      const row = dto.rows[i];
      try {
        if (!row.name || row.name.trim().length === 0) {
          errors.push({ row: i + 1, error: 'Company name is required' });
          continue;
        }

        const normalizedName = normalizeCompanyName(row.name);
        const domain = extractDomain(row.website);
        const ntn = row.ntn?.trim() || null;
        const city = row.city?.trim() || null;

        const orConditions: Prisma.CompanyWhereInput[] = [];
        if (domain) {
          orConditions.push({ domain });
        }
        if (ntn) {
          orConditions.push({ ntn });
        }
        orConditions.push(
          city
            ? { normalizedName, city: { equals: city, mode: 'insensitive' } }
            : { normalizedName },
        );

        const existing = await this.prisma.company.findFirst({
          where: {
            orgId: user.orgId,
            OR: orConditions,
          },
        });

        if (existing) {
          skipped += 1;
          continue;
        }

        const company = await this.prisma.company.create({
          data: {
            orgId: user.orgId,
            name: row.name.trim(),
            normalizedName,
            domain,
            website: row.website?.trim() || null,
            hasWebsite: Boolean(row.website && row.website.trim().length > 0),
            city,
            area: row.area?.trim() || null,
            industry: row.industry?.trim() || null,
            mainPhone: row.mainPhone?.trim() || null,
            mainEmail: row.mainEmail?.trim() || null,
            ntn,
            sourceUrls: row.sourceUrl ? [row.sourceUrl.trim()] : [],
            primarySource: 'SOURCE_IMPORT',
          },
        });

        if (row.representativeName && row.sourceUrl) {
          await this.prisma.decisionMaker.create({
            data: {
              companyId: company.id,
              fullName: row.representativeName.trim(),
              normalizedName: row.representativeName.trim().toLowerCase(),
              jobTitle: row.representativeTitle?.trim() || null,
              sourceUrl: row.sourceUrl.trim(),
              sourceType: 'SOURCE_IMPORT',
              phoneSource: PhoneSource.UNVERIFIED,
              personStatus: PersonStatus.UNVERIFIED,
            },
          });
        }

        imported += 1;
      } catch (err: unknown) {
        errors.push({
          row: i + 1,
          name: row.name,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'COMPANIES_IMPORTED',
      entityType: 'Company',
      entityId: user.orgId,
      newValue: { imported, skipped, errorCount: errors.length },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return { imported, skipped, errors };
  }

  async refresh(
    user: AuthUser,
    id: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    const existing = await this.prisma.company.findFirst({
      where: { id, orgId: user.orgId },
    });

    if (!existing) {
      throw new NotFoundException(`Company ${id} not found`);
    }

    const agentUrl = process.env.AGENT_SERVICE_URL || 'http://localhost:8001';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (process.env.INTERNAL_AGENT_SECRET) {
      headers['x-internal-secret'] = process.env.INTERNAL_AGENT_SECRET.trim();
    }

    let dispatchResponse: Response;
    try {
      dispatchResponse = await fetch(`${agentUrl}/internal/companies/${id}/research`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ orgId: user.orgId, forceRefresh: true }),
        signal: AbortSignal.timeout(3000),
      });
    } catch (error) {
      throw new BadRequestException(
        `Agent service unavailable; refresh was not queued (${error instanceof Error ? error.message : String(error)})`,
      );
    }

    if (!dispatchResponse.ok) {
      throw new BadRequestException(`Agent service rejected refresh (HTTP ${dispatchResponse.status})`);
    }

    const dispatch = (await dispatchResponse.json().catch(() => ({}))) as {
      taskId?: string;
      executionMode?: string;
    };

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'COMPANY_REFRESH_REQUESTED',
      entityType: 'Company',
      entityId: id,
      newValue: {
        status: 'queued',
        taskId: dispatch.taskId,
        executionMode: dispatch.executionMode,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return {
      status: 'refresh_requested',
      taskId: dispatch.taskId,
      executionMode: dispatch.executionMode,
      company: existing,
    };
  }
}
