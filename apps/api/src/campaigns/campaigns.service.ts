import { AuthUser } from '@infa/shared-types';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { CampaignStatus, JobStatus, Prisma, UserRole } from '@prisma/client';
import { AgentsGateway } from '../agents/agents.gateway';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCampaignDto, QueryCampaignsDto } from './dto/campaign.dto';

@Injectable()
export class CampaignsService {
  private readonly logger = new Logger(CampaignsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Optional() private readonly agentsGateway?: AgentsGateway,
  ) {}

  private ensureNotReadOnly(user: AuthUser): void {
    if (user.role === UserRole.READ_ONLY) {
      throw new ForbiddenException('READ_ONLY users cannot access campaigns');
    }
  }

  async findAll(user: AuthUser, query: QueryCampaignsDto) {
    this.ensureNotReadOnly(user);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.CampaignWhereInput = {
      orgId: user.orgId,
    };
    if (query.status) where.status = query.status;
    if (query.mode) where.mode = query.mode;

    const [items, total] = await Promise.all([
      this.prisma.campaign.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          createdBy: { select: { id: true, name: true, email: true } },
          _count: { select: { leads: true, jobBatches: true } },
        },
      }),
      this.prisma.campaign.count({ where }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async create(
    user: AuthUser,
    dto: CreateCampaignDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    const rawConfig = (dto.config ?? {}) as Record<string, unknown>;
    const requestedSourceLayers = Array.isArray(rawConfig.sourceLayers)
      ? rawConfig.sourceLayers.map((layer) => String(layer)).filter((layer) => layer !== 'H')
      : ['A', 'B', 'C', 'E', 'F', 'G'];
    // Sales Agent Team is a sales prospecting product. Keep job-board signals
    // out of customer campaigns even when a caller bypasses the web form.
    const campaignConfig: Record<string, unknown> = {
      ...rawConfig,
      salesOnly: true,
      verifiedOnly: true,
      includeJobSignals: false,
      sourceLayers: requestedSourceLayers,
    };
    const rawServiceCodes = campaignConfig.serviceCodes ?? campaignConfig.service_codes;
    const requestedServiceCodes = Array.isArray(rawServiceCodes)
      ? Array.from(new Set(rawServiceCodes.map((code) => String(code).trim()).filter(Boolean)))
      : [];
    if (requestedServiceCodes.length > 0) {
      const availableServices = await this.prisma.serviceConfig.findMany({
        where: {
          orgId: user.orgId,
          isActive: true,
          code: { in: requestedServiceCodes },
        },
        select: { code: true },
      });
      if (availableServices.length !== requestedServiceCodes.length) {
        throw new BadRequestException('One or more selected services are not active for this company');
      }
    }

    let icpId: string | null = null;
    if (dto.icpId) {
      const icp = await this.prisma.savedIcp.findFirst({
        where: { id: dto.icpId, orgId: user.orgId },
        select: { id: true },
      });
      if (icp) {
        icpId = icp.id;
        await this.prisma.savedIcp.update({
          where: { id: icp.id },
          data: { lastUsedAt: new Date() },
        });
      }
    }

    const campaign = await this.prisma.campaign.create({
      data: {
        orgId: user.orgId,
        userId: user.id,
        icpId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        mode: dto.mode ?? 'INDUSTRY_DISCOVERY',
        status: CampaignStatus.PENDING,
        config: {
          ...campaignConfig,
          ...(requestedServiceCodes.length > 0 ? { serviceCodes: requestedServiceCodes } : {}),
        } as Prisma.InputJsonValue,
      },
    });

    let batch = null;
    let agentDispatchWarning: string | null = null;
    let finalCampaign = campaign;

    const agentUrl = process.env.AGENT_SERVICE_URL || 'http://localhost:8001';
    try {
      const response = await fetch(`${agentUrl}/internal/campaigns/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignId: campaign.id,
          orgId: user.orgId,
          mode: campaign.mode,
          config: campaign.config,
        }),
        signal: AbortSignal.timeout(3000),
      });

      if (response.ok) {
        const dispatchPayload = (await response.json().catch(() => ({}))) as {
          totalJobs?: number;
        };
        finalCampaign = await this.prisma.campaign.update({
          where: { id: campaign.id },
          data: {
            status: CampaignStatus.RUNNING,
            startedAt: new Date(),
          },
        });
        batch = await this.prisma.agentJobBatch.create({
          data: {
            orgId: user.orgId,
            campaignId: campaign.id,
            status: JobStatus.RUNNING,
            totalJobs: dispatchPayload.totalJobs ?? 0,
            startedAt: new Date(),
          },
        });
      } else {
        agentDispatchWarning = `Agent service returned HTTP ${response.status}; campaign saved as PENDING.`;
      }
    } catch (err: unknown) {
      agentDispatchWarning = `Agent service unavailable (${err instanceof Error ? err.message : String(err)}); campaign saved as PENDING.`;
      this.logger.warn(agentDispatchWarning);
    }

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'CAMPAIGN_CREATED',
      entityType: 'Campaign',
      entityId: campaign.id,
      newValue: {
        name: campaign.name,
        mode: campaign.mode,
        status: finalCampaign.status,
        agentDispatchWarning,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    this.agentsGateway?.emitCampaignProgress(
      campaign.id,
      {
        campaignId: campaign.id,
        status: finalCampaign.status,
        totalDiscovered: finalCampaign.totalDiscovered,
        totalResearched: finalCampaign.totalResearched,
        totalQualified: finalCampaign.totalQualified,
        totalFailed: finalCampaign.totalFailed,
      },
      user.orgId,
    );

    return {
      campaign: finalCampaign,
      batch,
      agentDispatchWarning,
    };
  }

  async findOne(user: AuthUser, id: string) {
    this.ensureNotReadOnly(user);

    const campaign = await this.prisma.campaign.findFirst({
      where: { id, orgId: user.orgId },
      include: {
        createdBy: { select: { id: true, name: true, email: true } },
        jobBatches: {
          orderBy: { createdAt: 'desc' },
          take: 5,
        },
        _count: { select: { leads: true, jobBatches: true } },
      },
    });

    if (!campaign) {
      throw new NotFoundException(`Campaign ${id} not found`);
    }

    const campaignLeads = await this.prisma.lead.findMany({
      where: { orgId: user.orgId, campaignId: id },
      orderBy: { leadScore: 'desc' },
      take: 30,
      select: {
        id: true,
        status: true,
        leadScore: true,
        leadCategory: true,
        company: {
          select: {
            id: true,
            name: true,
            domain: true,
            website: true,
            city: true,
            industry: true,
            primarySource: true,
            sourceUrls: true,
          },
        },
      },
    });

    const companyMap = new Map<
      string,
      {
        id: string;
        name: string;
        domain: string | null;
        website: string | null;
        city: string | null;
        industry: string | null;
        primarySource: string;
        sourceUrls: string[];
        bestScore: number;
        leadCount: number;
      }
    >();
    const sourceCounts = new Map<string, number>();

    for (const lead of campaignLeads) {
      const c = lead.company;
      if (!c) continue;
      if (!companyMap.has(c.id)) {
        const urls = Array.isArray(c.sourceUrls)
          ? c.sourceUrls.map((u: unknown) => String(u))
          : [];
        const srcKey = c.primarySource ?? 'UNKNOWN';
        companyMap.set(c.id, {
          id: c.id,
          name: c.name,
          domain: c.domain,
          website: c.website,
          city: c.city,
          industry: c.industry,
          primarySource: srcKey,
          sourceUrls: urls,
          bestScore: Number(lead.leadScore ?? 0),
          leadCount: 1,
        });
        sourceCounts.set(srcKey, (sourceCounts.get(srcKey) ?? 0) + 1);
      } else {
        const entry = companyMap.get(c.id)!;
        entry.leadCount += 1;
        entry.bestScore = Math.max(entry.bestScore, Number(lead.leadScore ?? 0));
      }
    }

    return {
      ...campaign,
      discoveredCompanies: Array.from(companyMap.values()),
      sourcesUsed: Array.from(sourceCounts.entries()).map(([sourceCode, count]) => ({
        sourceCode,
        count,
      })),
    };
  }

  async getProgress(user: AuthUser, id: string) {
    this.ensureNotReadOnly(user);

    const campaign = await this.prisma.campaign.findFirst({
      where: { id, orgId: user.orgId },
      include: {
        jobBatches: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            jobs: {
              select: {
                id: true,
                currentStage: true,
                status: true,
              },
            },
          },
        },
      },
    });

    if (!campaign) {
      throw new NotFoundException(`Campaign ${id} not found`);
    }

    const latestBatch = campaign.jobBatches[0] ?? null;
    return {
      campaignId: campaign.id,
      status: campaign.status,
      totalDiscovered: campaign.totalDiscovered,
      totalResearched: campaign.totalResearched,
      totalQualified: campaign.totalQualified,
      totalFailed: campaign.totalFailed,
      startedAt: campaign.startedAt,
      completedAt: campaign.completedAt,
      latestBatch,
    };
  }

  private async transitionStatus(
    user: AuthUser,
    id: string,
    targetStatus: CampaignStatus,
    allowedFrom: CampaignStatus[],
    action: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    const campaign = await this.prisma.campaign.findFirst({
      where: { id, orgId: user.orgId },
    });

    if (!campaign) {
      throw new NotFoundException(`Campaign ${id} not found`);
    }

    if (!allowedFrom.includes(campaign.status)) {
      throw new BadRequestException(
        `Cannot transition campaign from ${campaign.status} to ${targetStatus}`,
      );
    }

    const updated = await this.prisma.campaign.update({
      where: { id },
      data: {
        status: targetStatus,
        ...(targetStatus === CampaignStatus.RUNNING && !campaign.startedAt
          ? { startedAt: new Date() }
          : {}),
        ...(targetStatus === CampaignStatus.CANCELLED
          ? { completedAt: new Date() }
          : {}),
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action,
      entityType: 'Campaign',
      entityId: id,
      previousValue: { status: campaign.status },
      newValue: { status: updated.status },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    this.agentsGateway?.emitCampaignProgress(
      id,
      {
        campaignId: id,
        status: updated.status,
        totalDiscovered: updated.totalDiscovered,
        totalResearched: updated.totalResearched,
        totalQualified: updated.totalQualified,
        totalFailed: updated.totalFailed,
      },
      user.orgId,
    );

    return updated;
  }

  pause(user: AuthUser, id: string, meta?: { ipAddress?: string | null; userAgent?: string | null }) {
    return this.transitionStatus(
      user,
      id,
      CampaignStatus.PAUSED,
      [CampaignStatus.RUNNING, CampaignStatus.PENDING],
      'CAMPAIGN_PAUSED',
      meta,
    );
  }

  resume(user: AuthUser, id: string, meta?: { ipAddress?: string | null; userAgent?: string | null }) {
    return this.transitionStatus(
      user,
      id,
      CampaignStatus.RUNNING,
      [CampaignStatus.PAUSED, CampaignStatus.PENDING],
      'CAMPAIGN_RESUMED',
      meta,
    );
  }

  cancel(user: AuthUser, id: string, meta?: { ipAddress?: string | null; userAgent?: string | null }) {
    return this.transitionStatus(
      user,
      id,
      CampaignStatus.CANCELLED,
      [CampaignStatus.PENDING, CampaignStatus.RUNNING, CampaignStatus.PAUSED],
      'CAMPAIGN_CANCELLED',
      meta,
    );
  }

  async remove(
    user: AuthUser,
    id: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    const existing = await this.prisma.campaign.findFirst({
      where: { id, orgId: user.orgId },
    });

    if (!existing) {
      throw new NotFoundException(`Campaign ${id} not found`);
    }

    await this.prisma.campaign.delete({ where: { id } });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'CAMPAIGN_DELETED',
      entityType: 'Campaign',
      entityId: id,
      previousValue: { name: existing.name, status: existing.status },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return { deleted: true, id };
  }
}
