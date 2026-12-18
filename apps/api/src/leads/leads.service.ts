import { AuthUser } from '@infa/shared-types';
import {
  BadRequestException,
  BadGatewayException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { CampaignStatus, LeadStatus, NoteType, Prisma, UserRole } from '@prisma/client';
import { AgentsGateway } from '../agents/agents.gateway';
import { AuditService } from '../audit/audit.service';
import { ExportableLead, ExportService } from '../export/export.service';
import { PrismaService } from '../prisma/prisma.service';
import { matchSuppressionReasons } from '../workbench/workbench.service';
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

const CONTACTED_STATUSES = new Set<LeadStatus>([
  LeadStatus.CONTACTED,
  LeadStatus.REPLIED,
  LeadStatus.INTERESTED,
  LeadStatus.MEETING_SCHEDULED,
  LeadStatus.PROPOSAL_SENT,
  LeadStatus.NEGOTIATION,
]);

const AUTO_ASSIGN_TRANSITION_STATUSES = new Set<LeadStatus>([
  LeadStatus.DISCOVERED,
  LeadStatus.QUALIFIED,
  LeadStatus.VERIFIED,
  LeadStatus.APPROVED,
]);

function normalizeReviewHost(value: string): string | null {
  try {
    const candidate = value.includes('://') ? value : `https://${value}`;
    const parsed = new URL(candidate);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    return parsed.hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return null;
  }
}

type DomainReviewQueueRecord = {
  jobId: string;
  campaignId: string | null;
  companyName: string;
  source: string;
  sourceUrl: string | null;
  status: string;
  approvalStatus: string;
  candidateScores: Array<Record<string, unknown>>;
  reasons: string[];
};

export interface RequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

@Injectable()
export class LeadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly exportService: ExportService,
    @Optional() private readonly agentsGateway?: AgentsGateway,
  ) {}

  private ensureCanAccessLeads(user: AuthUser): void {
    if (user.role === UserRole.READ_ONLY) {
      throw new ForbiddenException('READ_ONLY users do not have access to leads');
    }
  }

  private ensureCanManageLeads(user: AuthUser): void {
    this.ensureCanAccessLeads(user);
    if (
      user.role !== UserRole.PLATFORM_ADMIN &&
      user.role !== UserRole.SUPER_ADMIN &&
      user.role !== UserRole.SALES_MANAGER
    ) {
      throw new ForbiddenException(
        'Only SUPER_ADMIN or SALES_MANAGER can perform this action',
      );
    }
  }

  private assertEvidenceGate(lead: { scoringBreakdown: Prisma.JsonValue }): void {
    if (process.env.EVIDENCE_GATE_MODE !== 'enforce') return;
    const breakdown = lead.scoringBreakdown;
    const shadow = breakdown && typeof breakdown === 'object' && !Array.isArray(breakdown)
      ? (breakdown as Record<string, unknown>)._evidenceShadow
      : undefined;
    const decision = shadow && typeof shadow === 'object'
      ? (shadow as Record<string, unknown>).decision
      : undefined;
    const outcome = decision && typeof decision === 'object'
      ? (decision as Record<string, unknown>).outcome
      : undefined;
    const expiresAt = decision && typeof decision === 'object'
      ? (decision as Record<string, unknown>).expires_at
      : undefined;
    if (outcome !== 'ACCEPTED' || typeof expiresAt !== 'string' ||
        !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) {
      throw new BadRequestException('Current accepted evidence decision is required');
    }
  }

  private ensureCanReadLead(user: AuthUser, lead: { assignedToId: string | null }): void {
    this.ensureCanAccessLeads(user);
    if (user.role === UserRole.SALES_REP && lead.assignedToId !== user.id) {
      throw new ForbiddenException('You can only access leads assigned to you');
    }
  }

  private ensureCanMutateLead(user: AuthUser, lead: { assignedToId: string | null }): void {
    this.ensureCanAccessLeads(user);
    if (user.role === UserRole.RESEARCHER) {
      throw new ForbiddenException('RESEARCHER has read-only access to leads');
    }
    if (user.role === UserRole.SALES_REP && lead.assignedToId !== user.id) {
      throw new ForbiddenException('You can only modify leads assigned to you');
    }
  }

  private async getEnrichmentLead(user: AuthUser, id: string) {
    this.ensureCanAccessLeads(user);
    const lead = await this.prisma.lead.findFirst({
      where: { id, orgId: user.orgId },
      select: { id: true, assignedToId: true },
    });
    if (!lead) throw new NotFoundException(`Lead ${id} not found`);
    this.ensureCanMutateLead(user, lead);
    return lead;
  }

  private async callLeadEnrichmentAgent(
    method: 'POST' | 'GET',
    id: string,
    user: AuthUser,
  ): Promise<Record<string, unknown>> {
    const agentUrl = process.env.AGENT_SERVICE_URL || 'http://127.0.0.1:5002';
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (process.env.INTERNAL_AGENT_SECRET) {
      headers['x-internal-secret'] = process.env.INTERNAL_AGENT_SECRET.trim();
    }
    const query = new URLSearchParams({ orgId: user.orgId, userId: user.id, userRole: user.role });
    const url = `${agentUrl}/internal/leads/${encodeURIComponent(id)}/enrich${method === 'GET' ? `/status?${query}` : ''}`;
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        ...(method === 'POST' ? { body: JSON.stringify({ orgId: user.orgId, userId: user.id, userRole: user.role, freeOnly: true }) } : {}),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new BadGatewayException('Lead enrichment agent is unavailable');
    }
    if (!response.ok) {
      throw new BadGatewayException(`Lead enrichment agent returned HTTP ${response.status}`);
    }
    try {
      return (await response.json()) as Record<string, unknown>;
    } catch {
      throw new BadGatewayException('Lead enrichment agent returned an invalid response');
    }
  }

  async enrichLead(user: AuthUser, id: string) {
    await this.getEnrichmentLead(user, id);
    return this.callLeadEnrichmentAgent('POST', id, user);
  }

  async getLeadEnrichmentStatus(user: AuthUser, id: string) {
    await this.getEnrichmentLead(user, id);
    return this.callLeadEnrichmentAgent('GET', id, user);
  }

  private buildWhereClause(
    user: AuthUser,
    query: QueryLeadsDto,
    options: { includeNeedsReview?: boolean } = {},
  ): Prisma.LeadWhereInput {
    const andConditions: Prisma.LeadWhereInput[] = [{ orgId: user.orgId }];

    if (user.role === UserRole.SALES_REP) {
      andConditions.push({ assignedToId: user.id });
    } else if (query.assignedToId) {
      andConditions.push({ assignedToId: query.assignedToId });
    }

    if (query.campaignId) {
      andConditions.push({ campaignId: query.campaignId });
    }

    if (query.search) {
      const s = query.search.trim();
      andConditions.push({
        OR: [
          { company: { name: { contains: s, mode: 'insensitive' } } },
          { company: { domain: { contains: s, mode: 'insensitive' } } },
          { primaryService: { contains: s, mode: 'insensitive' } },
          { salesIntelligenceSummary: { contains: s, mode: 'insensitive' } },
        ],
      });
    }

    const companyFilter: Prisma.CompanyWhereInput = {};
    if (query.country) {
      companyFilter.country = { contains: query.country.trim(), mode: 'insensitive' };
    }
    if (query.city) companyFilter.city = { equals: query.city.trim(), mode: 'insensitive' };
    if (query.area) companyFilter.area = { contains: query.area.trim(), mode: 'insensitive' };
    if (query.province) {
      companyFilter.province = { equals: query.province.trim(), mode: 'insensitive' };
    }
    if (query.industry) {
      companyFilter.industry = { equals: query.industry.trim(), mode: 'insensitive' };
    }
    if (query.businessType) {
      companyFilter.businessType = { equals: query.businessType.trim(), mode: 'insensitive' };
    }
    if (query.hasWebsite !== undefined) {
      companyFilter.hasWebsite = query.hasWebsite;
    }
    if (query.hasFacebook !== undefined) {
      companyFilter.hasFacebookBusiness = query.hasFacebook;
    }
    if (Object.keys(companyFilter).length > 0) {
      andConditions.push({ company: companyFilter });
    }

    if (query.service) {
      const svc = query.service.trim();
      andConditions.push({
        OR: [
          { primaryService: svc },
          { secondaryService: svc },
          { crossSellService: svc },
        ],
      });
    }

    if (query.needStatus) {
      const matchObj = query.service
        ? { service: query.service.trim(), needStatus: query.needStatus.trim() }
        : { needStatus: query.needStatus.trim() };
      andConditions.push({
        serviceOpportunities: {
          array_contains: [matchObj],
        },
      });
    }

    if (query.minScore !== undefined || query.maxScore !== undefined) {
      andConditions.push({
        leadScore: {
          ...(query.minScore !== undefined ? { gte: query.minScore } : {}),
          ...(query.maxScore !== undefined ? { lte: query.maxScore } : {}),
        },
      });
    }

    if (query.hasDm === true) {
      andConditions.push({ decisionMakers: { some: {} } });
    } else if (query.hasDm === false) {
      andConditions.push({ decisionMakers: { none: {} } });
    }

    if (query.hasPhone === true) {
      andConditions.push({
        decisionMakers: {
          some: {
            decisionMaker: {
              OR: [
                { workPhone: { not: null } },
                { businessMobile: { not: null } },
              ],
            },
          },
        },
      });
    }

    if (query.hasEmail === true) {
      andConditions.push({
        decisionMakers: {
          some: {
            decisionMaker: { businessEmail: { not: null } },
          },
        },
      });
    }

    if (query.hasWhatsapp === true) {
      andConditions.push({
        OR: [
          { company: { hasWhatsappBusiness: true } },
          {
            decisionMakers: {
              some: {
                decisionMaker: { whatsappBusiness: { not: null } },
              },
            },
          },
        ],
      });
    }

    if (query.verified === true) {
      andConditions.push({
        OR: [
          { status: LeadStatus.VERIFIED },
          {
            decisionMakers: {
              some: {
                decisionMaker: { emailStatus: 'VERIFIED' },
              },
            },
          },
        ],
      });
    }

    if (query.status) {
      andConditions.push({ status: query.status });
    } else if (!query.campaignId && !options.includeNeedsReview) {
      // The general sales list excludes leads awaiting review. An explicit
      // campaign view shows all results for that run within the caller's scope.
      andConditions.push({ status: { not: LeadStatus.NEEDS_REVIEW } });
    }

    if (query.fromDate || query.toDate) {
      andConditions.push({
        createdAt: {
          ...(query.fromDate ? { gte: new Date(query.fromDate) } : {}),
          ...(query.toDate ? { lte: new Date(query.toDate) } : {}),
        },
      });
    }

    return { AND: andConditions };
  }

  async findAll(user: AuthUser, query: QueryLeadsDto) {
    this.ensureCanAccessLeads(user);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;
    const where = this.buildWhereClause(user, query);

    const sortBy = query.sortBy ?? 'leadScore';
    const sortOrder = query.sortOrder ?? 'desc';

    const [rows, total] = await Promise.all([
      this.prisma.lead.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: sortOrder },
        include: {
          company: true,
          campaign: { select: { id: true, name: true } },
          assignedTo: { select: { id: true, name: true, email: true } },
          approvedBy: { select: { id: true, name: true } },
          decisionMakers: {
            where: { decisionMaker: { fullName: { not: null }, sourceUrl: { not: null } } },
            include: { decisionMaker: true },
            orderBy: { priority: 'asc' },
          },
          _count: {
            select: {
              evidences: true,
              notes: true,
            },
          },
        },
      }),
      this.prisma.lead.count({ where }),
    ]);

    const items = rows.map((row) => ({
      ...row,
      _count: {
        evidence: row._count.evidences,
        evidences: row._count.evidences,
        notes: row._count.notes,
      },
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
    this.ensureCanAccessLeads(user);

    const lead = await this.prisma.lead.findFirst({
      where: { id, orgId: user.orgId },
      include: {
        company: { include: { claims: {
          where: { orgId: user.orgId, subjectType: { in: ['PERSON', 'COMPANY'] } },
          orderBy: { retrievedAt: 'asc' },
        } } },
        campaign: true,
        assignedTo: { select: { id: true, name: true, email: true } },
        approvedBy: { select: { id: true, name: true } },
        decisionMakers: {
          where: { decisionMaker: { fullName: { not: null }, sourceUrl: { not: null } } },
          include: { decisionMaker: true },
          orderBy: { priority: 'asc' },
        },
        evidences: {
          orderBy: { dateFound: 'desc' },
        },
        notes: {
          orderBy: { createdAt: 'desc' },
          include: {
            user: { select: { id: true, name: true, role: true } },
          },
        },
      },
    });

    if (!lead) {
      throw new NotFoundException(`Lead ${id} not found`);
    }

    this.ensureCanReadLead(user, lead);

    const allClaims = lead.company?.claims ?? [];
    const personClaims = allClaims.filter((claim) => claim.subjectType === 'PERSON');
    const companyClaims = allClaims.filter((claim) => claim.subjectType === 'COMPANY');
    const toContactItem = (claim: (typeof companyClaims)[number]) => ({
      value: claim.value,
      sourceUrl: claim.sourceUrl,
      excerpt: (claim.excerpt ?? '').slice(0, 200),
      observedAt: claim.observedAt ?? claim.retrievedAt,
      conflict: false,
    });
    // One entry per (value, source page): refreshes re-observe the same fact, so keep the latest.
    const byField = (field: string) => {
      const latest = new Map<string, (typeof companyClaims)[number]>();
      for (const c of companyClaims) {
        if (c.field !== `company.${field}` && c.field !== field) continue;
        latest.set(`${c.value}\u0000${c.sourceUrl}`, c);
      }
      return [...latest.values()].map(toContactItem);
    };
    const publicContacts = {
      emails: byField('email'),
      phones: byField('phone'),
      whatsapps: byField('whatsapp'),
      addresses: byField('address'),
      socials: byField('social'),
    };
    const company = lead.company
      ? Object.fromEntries(Object.entries(lead.company).filter(([key]) => key !== 'claims'))
      : lead.company;
    const decisionMakers = (lead.decisionMakers ?? []).map((link) => {
      const fieldEvidence = Object.fromEntries(
        personClaims
          .filter((claim) => claim.subjectId === link.decisionMaker.id && claim.field.startsWith('person.'))
          .map((claim) => [claim.field, {
            value: claim.value,
            sourceUrl: claim.sourceUrl,
            excerpt: claim.excerpt,
            status: claim.status,
          }]),
      );
      return { ...link, decisionMaker: { ...link.decisionMaker, fieldEvidence } };
    });

    return {
      ...lead,
      company,
      decisionMakers,
      publicContacts,
      evidence: lead.evidences,
    };
  }

  async updateStatus(
    user: AuthUser,
    id: string,
    dto: UpdateLeadStatusDto,
    meta?: RequestMeta,
  ) {
    this.ensureCanAccessLeads(user);

    const lead = await this.prisma.lead.findFirst({
      where: { id, orgId: user.orgId },
    });

    if (!lead) {
      throw new NotFoundException(`Lead ${id} not found`);
    }

    this.ensureCanMutateLead(user, lead);

    const previousStatus = lead.status;
    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.lead.update({
        where: { id },
        data: {
          status: dto.status,
          ...(CONTACTED_STATUSES.has(dto.status)
            ? { lastContactedAt: new Date() }
            : {}),
          ...(dto.nextFollowUpAt
            ? { nextFollowUpAt: new Date(dto.nextFollowUpAt) }
            : {}),
        },
      });

      await tx.leadNote.create({
        data: {
          leadId: id,
          userId: user.id,
          noteType: NoteType.SYSTEM,
          content: dto.note
            ? `Status changed from ${previousStatus} to ${dto.status}: ${dto.note}`
            : `Status changed from ${previousStatus} to ${dto.status}`,
        },
      });

      await tx.auditLog.create({
        data: {
          orgId: user.orgId,
          userId: user.id,
          action: 'LEAD_STATUS_UPDATED',
          entityType: 'Lead',
          entityId: id,
          previousValue: { status: previousStatus },
          newValue: {
            status: dto.status,
            note: dto.note ?? null,
            ...(dto.nextFollowUpAt ? { nextFollowUpAt: dto.nextFollowUpAt } : {}),
          },
          ipAddress: meta?.ipAddress ?? null,
          userAgent: meta?.userAgent ?? null,
        },
      });

      return next;
    });

    this.agentsGateway?.emitLeadStatusChanged(user.orgId, {
      leadId: id,
      status: updated.status,
      previousStatus,
      updatedById: user.id,
    });

    return updated;
  }

  async approve(user: AuthUser, id: string, meta?: RequestMeta) {
    this.ensureCanManageLeads(user);

    const lead = await this.prisma.lead.findFirst({
      where: { id, orgId: user.orgId },
      include: {
        company: true,
        decisionMakers: { include: { decisionMaker: true } },
      },
    });

    if (!lead) {
      throw new NotFoundException(`Lead ${id} not found`);
    }

    this.assertEvidenceGate(lead);
    if (process.env.EVIDENCE_GATE_MODE === 'enforce') {
      const suppressions = await this.prisma.suppressionEntry.findMany({
        where: { orgId: user.orgId },
        select: { entryType: true, value: true, reason: true },
      });
      if (matchSuppressionReasons(lead, suppressions).length > 0) {
        throw new BadRequestException('Suppressed leads cannot be approved');
      }
    }

    const previousStatus = lead.status;
    const updated = await this.prisma.lead.update({
      where: { id },
      data: {
        status: LeadStatus.APPROVED,
        approvedById: user.id,
        reviewedAt: new Date(),
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'LEAD_APPROVED',
      entityType: 'Lead',
      entityId: id,
      previousValue: { status: previousStatus, approvedById: lead.approvedById },
      newValue: { status: LeadStatus.APPROVED, approvedById: user.id },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    this.agentsGateway?.emitLeadStatusChanged(user.orgId, {
      leadId: id,
      status: updated.status,
      previousStatus,
      updatedById: user.id,
    });

    return updated;
  }

  async assign(
    user: AuthUser,
    id: string,
    dto: AssignLeadDto,
    meta?: RequestMeta,
  ) {
    this.ensureCanManageLeads(user);

    const [lead, assignee] = await Promise.all([
      this.prisma.lead.findFirst({ where: { id, orgId: user.orgId } }),
      this.prisma.user.findFirst({
        where: { id: dto.assignedToId, orgId: user.orgId, isActive: true },
      }),
    ]);

    if (!lead) {
      throw new NotFoundException(`Lead ${id} not found`);
    }
    if (!assignee) {
      throw new BadRequestException(
        `Target assignee ${dto.assignedToId} not found or inactive in organization`,
      );
    }

    const nextStatus = AUTO_ASSIGN_TRANSITION_STATUSES.has(lead.status)
      ? LeadStatus.ASSIGNED
      : lead.status;

    const updated = await this.prisma.lead.update({
      where: { id },
      data: {
        assignedToId: assignee.id,
        assignedAt: new Date(),
        status: nextStatus,
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'LEAD_ASSIGNED',
      entityType: 'Lead',
      entityId: id,
      previousValue: {
        assignedToId: lead.assignedToId,
        status: lead.status,
      },
      newValue: {
        assignedToId: assignee.id,
        status: nextStatus,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }

  async addNote(user: AuthUser, id: string, dto: CreateLeadNoteDto, meta?: RequestMeta) {
    this.ensureCanAccessLeads(user);

    const lead = await this.prisma.lead.findFirst({
      where: { id, orgId: user.orgId },
    });

    if (!lead) {
      throw new NotFoundException(`Lead ${id} not found`);
    }

    this.ensureCanMutateLead(user, lead);

    const note = await this.prisma.leadNote.create({
      data: {
        leadId: id,
        userId: user.id,
        noteType: dto.noteType ?? NoteType.GENERAL,
        content: dto.content,
      },
      include: {
        user: { select: { id: true, name: true, role: true } },
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'LEAD_NOTE_ADDED',
      entityType: 'Lead',
      entityId: id,
      newValue: { noteId: note.id, noteType: note.noteType },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return note;
  }

  async getNotes(user: AuthUser, id: string) {
    this.ensureCanAccessLeads(user);

    const lead = await this.prisma.lead.findFirst({
      where: { id, orgId: user.orgId },
      select: { id: true, assignedToId: true },
    });

    if (!lead) {
      throw new NotFoundException(`Lead ${id} not found`);
    }

    this.ensureCanReadLead(user, lead);

    return this.prisma.leadNote.findMany({
      where: { leadId: id },
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, name: true, role: true } },
      },
    });
  }

  /**
   * Whole-set lead counts per tab, independent of the page/filter currently loaded in the UI.
   * Same tenant + SALES_REP visibility rules as the list (via buildWhereClause).
   */
  async getStatusCounts(user: AuthUser, campaignId?: string) {
    const where = this.buildWhereClause(user, { campaignId } as QueryLeadsDto, {
      includeNeedsReview: true,
    });
    const grouped = await this.prisma.lead.groupBy({ by: ['status'], where, _count: { _all: true } });
    const byStatus: Record<string, number> = {};
    let total = 0;
    for (const row of grouped) {
      byStatus[row.status] = row._count._all;
      total += row._count._all;
    }
    const needsReview = byStatus[LeadStatus.NEEDS_REVIEW] ?? 0;
    const verifiedStatus = byStatus[LeadStatus.VERIFIED] ?? 0;
    return {
      total,
      byStatus,
      // Mirrors the web tabs: verified = VERIFIED status; likely = everything else except review.
      verified: verifiedStatus,
      likely: total - verifiedStatus - needsReview,
      needsReview,
    };
  }

  async getAudit(user: AuthUser, id: string) {
    if (user.role !== UserRole.PLATFORM_ADMIN && user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only PLATFORM_ADMIN or SUPER_ADMIN can view audit trails');
    }

    // Always org-scoped: the lead must belong to the caller's organization.
    const lead = await this.prisma.lead.findFirst({
      where: { id, orgId: user.orgId },
      select: { id: true, assignedToId: true },
    });

    if (!lead) {
      throw new NotFoundException(`Lead ${id} not found`);
    }

    return this.prisma.auditLog.findMany({
      where: {
        orgId: user.orgId,
        entityType: 'Lead',
        entityId: id,
      },
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, name: true, email: true, role: true } },
      },
    });
  }

  async bulkApprove(user: AuthUser, dto: BulkApproveLeadsDto, meta?: RequestMeta) {
    this.ensureCanManageLeads(user);

    if (process.env.EVIDENCE_GATE_MODE === 'enforce') {
      const leads = await this.prisma.lead.findMany({
        where: {
          id: { in: dto.leadIds },
          orgId: user.orgId,
        },
        include: {
          company: true,
          decisionMakers: { include: { decisionMaker: true } },
        },
      });
      for (const lead of leads) {
        this.assertEvidenceGate(lead);
      }
      const suppressions = await this.prisma.suppressionEntry.findMany({
        where: { orgId: user.orgId },
        select: { entryType: true, value: true, reason: true },
      });
      for (const lead of leads) {
        if (matchSuppressionReasons(lead, suppressions).length > 0) {
          throw new BadRequestException('Suppressed leads cannot be approved');
        }
      }
    }

    const now = new Date();
    const result = await this.prisma.lead.updateMany({
      where: {
        id: { in: dto.leadIds },
        orgId: user.orgId,
      },
      data: {
        status: LeadStatus.APPROVED,
        approvedById: user.id,
        reviewedAt: now,
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'LEADS_BULK_APPROVED',
      entityType: 'Lead',
      entityId: user.orgId,
      newValue: { leadIds: dto.leadIds, updatedCount: result.count },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return { updatedCount: result.count };
  }

  async bulkAssign(user: AuthUser, dto: BulkAssignLeadsDto, meta?: RequestMeta) {
    this.ensureCanManageLeads(user);

    const assignee = await this.prisma.user.findFirst({
      where: { id: dto.assignedToId, orgId: user.orgId, isActive: true },
    });

    if (!assignee) {
      throw new BadRequestException(
        `Target assignee ${dto.assignedToId} not found or inactive in organization`,
      );
    }

    const now = new Date();
    const [assignedTransition, existingStageUpdate] = await this.prisma.$transaction([
      this.prisma.lead.updateMany({
        where: {
          id: { in: dto.leadIds },
          orgId: user.orgId,
          status: { in: Array.from(AUTO_ASSIGN_TRANSITION_STATUSES) },
        },
        data: {
          assignedToId: assignee.id,
          assignedAt: now,
          status: LeadStatus.ASSIGNED,
        },
      }),
      this.prisma.lead.updateMany({
        where: {
          id: { in: dto.leadIds },
          orgId: user.orgId,
          status: { notIn: Array.from(AUTO_ASSIGN_TRANSITION_STATUSES) },
        },
        data: {
          assignedToId: assignee.id,
          assignedAt: now,
        },
      }),
    ]);

    const updatedCount = assignedTransition.count + existingStageUpdate.count;

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'LEADS_BULK_ASSIGNED',
      entityType: 'Lead',
      entityId: user.orgId,
      newValue: {
        leadIds: dto.leadIds,
        assignedToId: assignee.id,
        updatedCount,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return { updatedCount };
  }

  async exportFiltered(
    user: AuthUser,
    query: ExportLeadsQueryDto,
    meta?: RequestMeta,
  ) {
    this.ensureCanManageLeads(user);

    const where = this.buildWhereClause(user, query);
    const [rawLeads, suppressions] = await Promise.all([
      this.prisma.lead.findMany({
        where,
        orderBy: { leadScore: 'desc' },
        take: 5000,
        include: {
          company: true,
          assignedTo: { select: { id: true, name: true, email: true } },
          decisionMakers: {
            where: { decisionMaker: { fullName: { not: null }, sourceUrl: { not: null } } },
            include: { decisionMaker: true },
            orderBy: { priority: 'asc' },
          },
          evidences: true,
        },
      }),
      this.prisma.suppressionEntry.findMany({
        where: { orgId: user.orgId },
        select: { entryType: true, value: true, reason: true },
      }),
    ]);

    const leads = rawLeads.filter((l) => {
      if (matchSuppressionReasons(l, suppressions).length > 0) return false;
      this.assertEvidenceGate(l);
      return true;
    });
    const suppressedExcludedCount = rawLeads.length - leads.length;

    const format = query.format ?? 'xlsx';
    const exported = await this.exportService.exportLeads(
      leads as unknown as ExportableLead[],
      format,
    );

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'LEADS_EXPORTED',
      entityType: 'Lead',
      entityId: user.orgId,
      newValue: {
        count: leads.length,
        suppressedExcludedCount,
        format,
        mode: 'filtered',
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return exported;
  }

  async exportSelected(
    user: AuthUser,
    dto: ExportSelectedLeadsDto,
    meta?: RequestMeta,
  ) {
    this.ensureCanManageLeads(user);

    const [rawLeads, suppressions] = await Promise.all([
      this.prisma.lead.findMany({
        where: {
          id: { in: dto.leadIds },
          orgId: user.orgId,
        },
        orderBy: { leadScore: 'desc' },
        include: {
          company: true,
          assignedTo: { select: { id: true, name: true, email: true } },
          decisionMakers: {
            where: { decisionMaker: { fullName: { not: null }, sourceUrl: { not: null } } },
            include: { decisionMaker: true },
            orderBy: { priority: 'asc' },
          },
          evidences: true,
        },
      }),
      this.prisma.suppressionEntry.findMany({
        where: { orgId: user.orgId },
        select: { entryType: true, value: true, reason: true },
      }),
    ]);

    const leads = rawLeads.filter((l) => {
      if (matchSuppressionReasons(l, suppressions).length > 0) return false;
      this.assertEvidenceGate(l);
      return true;
    });
    const suppressedExcludedCount = rawLeads.length - leads.length;

    const format = dto.format ?? 'xlsx';
    const exported = await this.exportService.exportLeads(
      leads as unknown as ExportableLead[],
      format,
    );

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'LEADS_EXPORTED',
      entityType: 'Lead',
      entityId: user.orgId,
      newValue: {
        count: leads.length,
        suppressedExcludedCount,
        leadIds: dto.leadIds,
        format,
        mode: 'selected',
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return exported;
  }

  async getReviewQueue(user: AuthUser) {
    this.ensureCanAccessLeads(user);

    const domainJobPromise = this.prisma.campaign.findMany({
      where: {
        orgId: user.orgId,
        status: { in: [CampaignStatus.COMPLETED, CampaignStatus.FAILED] },
        deletedAt: null,
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
      select: {
        id: true,
        stageResults: true,
      },
    });

    const [reviewLeads, companies, domainJobs] = await Promise.all([
      this.prisma.lead.findMany({
        where: { orgId: user.orgId, status: LeadStatus.NEEDS_REVIEW },
        orderBy: [{ leadScore: 'desc' }, { updatedAt: 'desc' }],
        take: 40,
        include: {
          campaign: { select: { id: true, name: true } },
          company: {
            select: {
              id: true,
              name: true,
              domain: true,
              website: true,
              city: true,
              fullAddress: true,
              industry: true,
              mainPhone: true,
            },
          },
          evidences: {
            orderBy: { dateFound: 'desc' },
            take: 5,
          },
        },
      }),
      this.prisma.company.findMany({
        where: { orgId: user.orgId },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          name: true,
          normalizedName: true,
          domain: true,
          mainPhone: true,
          city: true,
          industry: true,
          _count: { select: { leads: true, decisionMakers: true } },
        },
      }),
      domainJobPromise,
    ]);

    const now = Date.now();
    const staleCutoff = now - 90 * 24 * 60 * 60 * 1000;

    const leadsWithReasons = reviewLeads.map((lead) => {
      const reasons: string[] = [];
      if (lead.evidences.length === 0) reasons.push('Missing supporting evidence');
      if (
        lead.evidences.length > 0 &&
        lead.evidences.every((e) => (e.expiresAt ? e.expiresAt.getTime() < now : e.dateFound.getTime() < staleCutoff))
      ) {
        reasons.push('All supporting evidence is stale (>90d)');
      }
      if (lead.company.domain && lead.company.website && !lead.company.website.toLowerCase().includes(lead.company.domain.toLowerCase())) {
        reasons.push('Domain vs website mismatch');
      }
      if (lead.leadScore < 60) {
        reasons.push(`Low composite score (${Math.round(lead.leadScore)})`);
      }
      return {
        ...lead,
        reviewReasons: reasons.length > 0 ? reasons : ['Routed for human verification'],
      };
    });

    // Detect duplicate company candidates within the same organization
    const duplicatePairs: Array<{
      reason: string;
      primary: (typeof companies)[number];
      duplicate: (typeof companies)[number];
    }> = [];
    const seenPairs = new Set<string>();
    for (let i = 0; i < companies.length; i++) {
      for (let j = i + 1; j < companies.length; j++) {
        const a = companies[i];
        const b = companies[j];
        let reason: string | null = null;
        if (a.domain && b.domain && a.domain.toLowerCase() === b.domain.toLowerCase()) {
          reason = 'SAME_DOMAIN';
        } else if (a.normalizedName && b.normalizedName && a.normalizedName === b.normalizedName) {
          reason = 'SAME_NORMALIZED_NAME';
        } else if (a.mainPhone && b.mainPhone && a.mainPhone === b.mainPhone) {
          reason = 'SAME_PHONE';
        }
        if (reason) {
          const pairKey = `${a.id}:${b.id}`;
          if (!seenPairs.has(pairKey)) {
            seenPairs.add(pairKey);
            duplicatePairs.push({ reason, primary: a, duplicate: b });
          }
        }
        if (duplicatePairs.length >= 20) break;
      }
      if (duplicatePairs.length >= 20) break;
    }

    const domainReviews: DomainReviewQueueRecord[] = [];
    const seenDomainReviews = new Set<string>();
    for (const job of domainJobs) {
      if (!job || typeof job !== 'object') continue;
      const typedJob = job as {
        id?: unknown;
        stageResults?: unknown;
      };
      if (typeof typedJob.id !== 'string') continue;
      const stageResults = typedJob.stageResults;
      if (!stageResults || typeof stageResults !== 'object' || Array.isArray(stageResults)) continue;
      const identityStage = (stageResults as Record<string, unknown>).identity_resolve;
      if (!identityStage || typeof identityStage !== 'object' || Array.isArray(identityStage)) continue;
      const queue = (identityStage as Record<string, unknown>).domain_review_queue;
      if (!Array.isArray(queue)) continue;
      for (const entry of queue) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const raw = entry as Record<string, unknown>;
        if (typeof raw.company_name !== 'string' || !raw.company_name.trim()) continue;
        if (typeof raw.source !== 'string' || !raw.source.trim()) continue;
        const sourceUrl = typeof raw.source_url === 'string' ? raw.source_url : null;
        const dedupeKey = `${typedJob.id}:${raw.company_name}:${sourceUrl ?? ''}`;
        if (seenDomainReviews.has(dedupeKey)) continue;
        seenDomainReviews.add(dedupeKey);
        const candidateScores = Array.isArray(raw.candidate_scores)
          ? raw.candidate_scores.filter(
              (candidate): candidate is Record<string, unknown> =>
                Boolean(candidate) && typeof candidate === 'object' && !Array.isArray(candidate),
            )
          : [];
        const reasons = Array.isArray(raw.reasons)
          ? raw.reasons.filter((reason): reason is string => typeof reason === 'string')
          : [];
        domainReviews.push({
          jobId: typedJob.id,
          campaignId: typeof typedJob.id === 'string' ? typedJob.id : null,
          companyName: raw.company_name,
          source: raw.source,
          sourceUrl,
          status: typeof raw.status === 'string' ? raw.status : 'UNKNOWN',
          approvalStatus: typeof raw.approval_status === 'string' ? raw.approval_status : 'PENDING_REVIEW',
          candidateScores,
          reasons,
        });
      }
    }

    return {
      reviewLeads: leadsWithReasons,
      duplicatePairs,
      domainReviews,
    };
  }

  async approveDomainReview(
    user: AuthUser,
    campaignId: string,
    dto: ApproveDomainReviewDto,
    meta?: RequestMeta,
  ) {
    const reviewerRoles = new Set<UserRole>([UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER]);
    if (!reviewerRoles.has(user.role)) {
      throw new ForbiddenException('Only reviewers can approve official domains');
    }

    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, orgId: user.orgId, deletedAt: null },
      select: { id: true, stageResults: true },
    });
    if (!campaign) throw new NotFoundException('Domain review campaign not found');

    const stageResults = campaign.stageResults;
    const identityStage = stageResults && typeof stageResults === 'object' && !Array.isArray(stageResults)
      ? (stageResults as Record<string, unknown>).identity_resolve
      : null;
    const queue = identityStage && typeof identityStage === 'object' && !Array.isArray(identityStage)
      ? (identityStage as Record<string, unknown>).domain_review_queue
      : null;
    const entry = Array.isArray(queue)
      ? queue.find((candidate) => {
          if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
          const item = candidate as Record<string, unknown>;
          return item.company_name === dto.companyName && item.source_url === dto.sourceUrl;
        })
      : null;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new BadRequestException('The requested domain review record is not present in this job');
    }

    const approvedHost = normalizeReviewHost(dto.approvedDomain);
    const websiteHost = normalizeReviewHost(dto.websiteUrl);
    const crossReferenceHost = normalizeReviewHost(dto.crossReferenceUrl);
    if (!approvedHost || !websiteHost || websiteHost !== approvedHost) {
      throw new BadRequestException('Company site must be a valid URL on the approved domain');
    }
    if (!crossReferenceHost || crossReferenceHost === approvedHost) {
      throw new BadRequestException('A different cross-reference URL is required');
    }

    const item = entry as Record<string, unknown>;
    const candidateScores = Array.isArray(item.candidate_scores) ? item.candidate_scores : [];
    const candidateDomains = candidateScores.flatMap((candidate) => {
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return [];
      const value = (candidate as Record<string, unknown>).candidate_domain;
      const normalized = typeof value === 'string' ? normalizeReviewHost(value) : null;
      return normalized ? [normalized] : [];
    });
    if (!candidateDomains.includes(approvedHost)) {
      throw new BadRequestException('Approved domain is not one of the source candidate domains');
    }

    const companies = await this.prisma.company.findMany({
      where: { orgId: user.orgId, name: dto.companyName },
      take: 2,
    });
    if (companies.length === 0) throw new NotFoundException('Company for domain review not found');
    if (companies.length > 1) throw new BadRequestException('Company name is ambiguous; manual company selection is required');
    const company = companies[0];
    const existingSources = company.sourcesLastChecked && typeof company.sourcesLastChecked === 'object' && !Array.isArray(company.sourcesLastChecked)
      ? company.sourcesLastChecked as Prisma.JsonObject
      : {};
    const approvedAt = new Date().toISOString();
    const sourcesLastChecked: Prisma.JsonObject = {
      ...existingSources,
      domainReview: {
        status: 'APPROVED',
        approvedDomain: approvedHost,
        approvedWebsite: dto.websiteUrl,
        sourceUrl: dto.sourceUrl,
        companySiteUrl: dto.websiteUrl,
        crossReferenceUrl: dto.crossReferenceUrl,
        candidateDomains,
        note: dto.note.trim(),
        approvedBy: user.id,
        approvedAt,
      },
    };
    const updated = await this.prisma.company.update({
      where: { id: company.id },
      data: { domain: approvedHost, website: dto.websiteUrl, hasWebsite: true, sourcesLastChecked },
    });
    const existingLeadCount = await this.prisma.lead.count({
      where: { orgId: user.orgId, companyId: company.id },
    });
    // Domain approval removes the unconfirmed-domain hold. Promote only
    // pending-review leads; qualified/contacted/lost lifecycle states remain
    // untouched and tenant/company scope stays explicit.
    const leadUpdateMany = (this.prisma.lead as unknown as {
      updateMany?: (args: Record<string, unknown>) => Promise<{ count: number }>;
    }).updateMany;
    const promotedLeadCount = typeof leadUpdateMany === 'function'
      ? (await leadUpdateMany({
          where: {
            orgId: user.orgId,
            companyId: company.id,
            status: LeadStatus.NEEDS_REVIEW,
          },
          data: { status: LeadStatus.DISCOVERED },
        })).count
      : 0;

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'DOMAIN_REVIEW_APPROVED',
      entityType: 'Company',
      entityId: company.id,
      newValue: {
        campaignId,
        companyName: dto.companyName,
        approvedDomain: approvedHost,
        companySiteUrl: dto.websiteUrl,
        crossReferenceUrl: dto.crossReferenceUrl,
        candidateSourceUrl: dto.sourceUrl,
        note: dto.note.trim(),
        promotedLeadCount,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return {
      company: updated,
      existingLeadCount,
      promotedLeadCount,
      salesReady: true,
      requiresEnrichment: existingLeadCount === 0,
    };
  }

  async getExplanation(user: AuthUser, id: string) {
    this.ensureCanAccessLeads(user);

    const lead = await this.prisma.lead.findFirst({
      where: { id, orgId: user.orgId },
      include: {
        company: {
          include: {
            signals: { orderBy: { observedAt: 'desc' }, take: 10 },
          },
        },
        evidences: { orderBy: { dateFound: 'desc' } },
        decisionMakers: {
          where: { decisionMaker: { fullName: { not: null }, sourceUrl: { not: null } } },
          include: { decisionMaker: true },
        },
      },
    });
    if (!lead) {
      throw new NotFoundException(`Lead ${id} not found`);
    }
    this.ensureCanReadLead(user, lead);

    const now = Date.now();
    const staleCutoff = now - 90 * 24 * 60 * 60 * 1000;
    const freshEvidences = lead.evidences.filter((e) =>
      e.expiresAt ? e.expiresAt.getTime() >= now : e.dateFound.getTime() >= staleCutoff,
    );
    const verifiedDms = lead.decisionMakers.filter(
      (l) => Boolean(l.decisionMaker.fullName) && Boolean(l.decisionMaker.sourceUrl) &&
        (l.decisionMaker.emailStatus === 'VERIFIED' || l.decisionMaker.emailStatus === 'LIKELY_VALID'),
    );

    const rawBreakdown = (lead.scoringBreakdown ?? {}) as Record<string, number>;
    // DM Reachability is derived from the decision makers linked right now, so
    // the score can never contradict the "N DM(s), M verified email(s)" detail.
    const dmReachability = verifiedDms.length > 0
      ? 90
      : lead.decisionMakers.some((l) =>
          Boolean(l.decisionMaker.businessEmail || l.decisionMaker.workPhone || l.decisionMaker.whatsappBusiness))
        ? 60
        : lead.decisionMakers.length > 0
          ? 20
          : 0;
    const factors = [
      {
        factor: 'Company Fit',
        score: rawBreakdown.businessFit ?? 0,
        detail: [lead.company.industry, lead.company.city, lead.company.companySize].filter(Boolean).join(' • ') || 'Incomplete firmographics',
      },
      {
        factor: 'Evidence Quality',
        score: rawBreakdown.dataConfidence ?? rawBreakdown.needEvidence ?? 0,
        detail: `${lead.evidences.length} evidence record(s), ${lead.company.signals.length} signal(s)`,
      },
      {
        factor: 'Freshness',
        score: rawBreakdown.freshness ?? (freshEvidences.length > 0 ? 85 : 35),
        detail: `${freshEvidences.length} fresh vs ${lead.evidences.length - freshEvidences.length} stale`,
      },
      {
        factor: 'DM Reachability',
        score: dmReachability,
        detail: `${lead.decisionMakers.length} DM(s), ${verifiedDms.length} verified email(s)`,
      },
    ];

    return {
      leadId: lead.id,
      leadScore: lead.leadScore,
      leadCategory: lead.leadCategory,
      status: lead.status,
      whyThisCompany: lead.whyThisCompany,
      factors,
      evidences: lead.evidences.map((e) => ({
        id: e.id,
        signal: e.signal,
        signalType: e.signalType,
        sourceUrl: e.sourceUrl,
        sourceType: e.sourceType,
        dateFound: e.dateFound,
        isStale: e.expiresAt ? e.expiresAt.getTime() < now : e.dateFound.getTime() < staleCutoff,
      })),
    };
  }

  async resolveReview(
    user: AuthUser,
    id: string,
    dto: ResolveLeadReviewDto,
    meta?: RequestMeta,
  ) {
    this.ensureCanManageLeads(user);

    const existing = await this.prisma.lead.findFirst({
      where: { id, orgId: user.orgId },
    });
    if (!existing) {
      throw new NotFoundException(`Lead ${id} not found`);
    }

    const note = dto.resolutionNote?.trim();
    if (!note || note.length < 3) {
      throw new BadRequestException('resolutionNote is required');
    }

    const nextStatus =
      dto.decision === 'APPROVE'
        ? LeadStatus.APPROVED
        : dto.decision === 'DISCARD'
          ? LeadStatus.LOST
          : LeadStatus.DISCOVERED;

    const updated = await this.prisma.$transaction(async (tx) => {
      const lead = await tx.lead.update({
        where: { id },
        data: {
          status: nextStatus,
          reviewedAt: new Date(),
          ...(dto.decision === 'APPROVE' ? { approvedById: user.id } : {}),
        },
      });
      await tx.leadNote.create({
        data: {
          leadId: id,
          userId: user.id,
          noteType: NoteType.SYSTEM,
          content: `Review resolved (${dto.decision}): ${note}`,
        },
      });
      return lead;
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'LEAD_REVIEW_RESOLVED',
      entityType: 'Lead',
      entityId: id,
      previousValue: { status: existing.status },
      newValue: { status: updated.status, decision: dto.decision, resolutionNote: note },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }
}
