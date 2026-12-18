import { AuthUser } from '@infa/shared-types';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CampaignStatus, DiscoveryMode, Prisma, UserRole } from '@prisma/client';
import { AgentsGateway } from '../agents/agents.gateway';
import { AuditService } from '../audit/audit.service';
import { dispatchTotal } from '../metrics/metrics.registry';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCampaignDto, QueryCampaignsDto } from './dto/campaign.dto';

const STANDARD_SALES_BUYING_SIGNALS = [
  'TAX_REGISTRY',
  'MANUAL_PROCESS',
  'EXPANSION',
  'IMPORT_EXPORT',
  'NEW_BRANCH',
  'WAREHOUSE_GROWTH',
] as const;

// The only targeting options a caller may set. Everything else is dropped, so a
// request cannot reach the agent's internal switches. sourceLayers, buying
// signals and the sales-only flags are set by the server below.
const CLIENT_CONFIG_KEYS = [
  'city',
  'country',
  'area',
  'industry',
  'province',
  'provinces',
  'cities',
  'areas',
  'locationScope',
  'discoveryModes',
  'service',
  'serviceCodes',
  'service_codes',
  'service_focus',
  'service_focuses',
  'serviceKeywords',
  'keywords',
  'companySizes',
  'businessTypes',
  'maxCompanies',
  'max_companies',
  'limit',
  'qualityProfile',
  'enableOsm',
  'enable_osm',
  'enableWikidata',
  'enable_wikidata',
  'aiPreVerify',
  'ai_pre_verify',
  'require80Accuracy',
  'require_80_accuracy',
  'ownWebsiteUrl',
  'own_website_url',
] as const;

const OWNER_ICP_LIST_FIELDS = [
  'cities',
  'industries',
  'business_types',
  'target_services',
  'operational_terms',
  'target_roles',
] as const;

function normalizeOwnerConfirmedIcpPolicy(
  raw: unknown,
  user: AuthUser,
): Record<string, unknown> | null {
  if (raw === undefined || raw === null) return null;
  if (user.role !== UserRole.SUPER_ADMIN) {
    throw new ForbiddenException('Only a SUPER_ADMIN can submit an owner-confirmed ICP policy');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('icp_policy must be an object');
  }

  const input = raw as Record<string, unknown>;
  if (input.confirmed !== true) {
    throw new BadRequestException('icp_policy.confirmed must be true');
  }
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  const version = input.version;
  if (!id || !Number.isInteger(version) || Number(version) < 1) {
    throw new BadRequestException('icp_policy requires a non-empty id and integer version >= 1');
  }

  const normalized: Record<string, unknown> = {
    id,
    version: Number(version),
    confirmed: true,
  };
  for (const field of OWNER_ICP_LIST_FIELDS) {
    const value = input[field];
    if (value === undefined) continue;
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item.trim())) {
      throw new BadRequestException(`icp_policy.${field} must be a list of non-empty strings`);
    }
    normalized[field] = Array.from(new Set(value.map((item) => item.trim())));
  }

  for (const field of ['min_employees', 'max_employees'] as const) {
    const value = input[field];
    if (value === undefined || value === null) continue;
    if (!Number.isInteger(value) || Number(value) < 0) {
      throw new BadRequestException(`icp_policy.${field} must be a non-negative integer`);
    }
    normalized[field] = Number(value);
  }
  if (
    normalized.min_employees !== undefined &&
    normalized.max_employees !== undefined &&
    Number(normalized.min_employees) > Number(normalized.max_employees)
  ) {
    throw new BadRequestException('icp_policy.min_employees exceeds max_employees');
  }

  if (input.named_person_required !== undefined) {
    if (typeof input.named_person_required !== 'boolean') {
      throw new BadRequestException('icp_policy.named_person_required must be boolean');
    }
    normalized.named_person_required = input.named_person_required;
  }
  return normalized;
}

function hasCampaignInput(value: unknown): boolean {
  if (Array.isArray(value)) return value.some((item) => hasCampaignInput(item));
  if (typeof value === 'string') return value.trim().length > 0;
  return value === true;
}

function deriveSmartDiscoveryModes(
  rawConfig: Record<string, unknown>,
  fallback: DiscoveryMode,
): DiscoveryMode[] {
  const modes: DiscoveryMode[] = [];
  const hasService = [
    rawConfig.service,
    rawConfig.serviceCodes,
    rawConfig.service_codes,
    rawConfig.service_focus,
    rawConfig.service_focuses,
  ].some(hasCampaignInput);
  const hasLocation = [
    rawConfig.country,
    rawConfig.province,
    rawConfig.provinces,
    rawConfig.city,
    rawConfig.cities,
    rawConfig.area,
    rawConfig.areas,
    rawConfig.locationScope,
  ].some(hasCampaignInput);
  const hasIndustry = [rawConfig.industry, rawConfig.industries].some(hasCampaignInput);

  if (hasService) modes.push(DiscoveryMode.SERVICE_OPPORTUNITY);
  if (hasLocation) modes.push(DiscoveryMode.GEOGRAPHIC);
  if (hasIndustry) modes.push(DiscoveryMode.INDUSTRY_DISCOVERY);
  if (rawConfig.sourceImport === true || rawConfig.source_import === true) {
    modes.push(DiscoveryMode.SOURCE_IMPORT);
  }
  if (rawConfig.crossSell === true || rawConfig.cross_sell === true) {
    modes.push(DiscoveryMode.CROSS_SELL);
  }
  if (hasCampaignInput(rawConfig.seedCompanies) || hasCampaignInput(rawConfig.seed_companies)) {
    modes.push(DiscoveryMode.SIMILAR_COMPANY);
  }

  return Array.from(new Set(modes.length > 0 ? modes : [fallback]));
}

@Injectable()
export class CampaignsService {
  private readonly logger = new Logger(CampaignsService.name);

  private readonly optionalPublicSources = [
    {
      code: 'LAYER_J_OSM',
      name: 'OpenStreetMap Local Business Discovery',
      layer: 5,
      reliabilityScore: 0.84,
      rateLimit: { requestsPerMinute: 4, burst: 1 },
      concurrencyLimit: 1,
      cadenceMinutes: 1440,
    },
    {
      code: 'LAYER_L_WIKIDATA',
      name: 'Wikidata Structured Company Candidates',
      layer: 12,
      reliabilityScore: 0.72,
      rateLimit: { requestsPerMinute: 10, burst: 1 },
      concurrencyLimit: 1,
      cadenceMinutes: 1440,
    },
  ] as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Optional() private readonly agentsGateway?: AgentsGateway,
  ) {}

  private async dispatchToAgent(campaign: {
    id: string;
    orgId: string;
    mode: string;
    config: Prisma.JsonValue;
  }): Promise<{ ok: true; totalJobs: number } | { ok: false; reason: string }> {
    const agentUrl = process.env.AGENT_SERVICE_URL || `http://127.0.0.1:${process.env.AGENT_PORT || 5002}`;
    try {
      const config = campaign.config && typeof campaign.config === 'object' && !Array.isArray(campaign.config)
        ? { ...campaign.config as Record<string, unknown> }
        : {};
      delete config.enableGooglePlaces;
      delete config.enable_google_places;
      if (Array.isArray(config.sourceLayers)) {
        config.sourceLayers = config.sourceLayers.filter(
          (layer) => String(layer).trim().toUpperCase() !== 'K',
        );
      }
      for (const source of this.optionalPublicSources) {
        const selected = source.code === 'LAYER_J_OSM'
          ? config.enableOsm === true
          : config.enableWikidata === true;
        if (!selected) continue;

        const sourceConfig = await this.prisma.sourceConfig.upsert({
          where: { code_orgId: { code: source.code, orgId: campaign.orgId } },
          create: {
            orgId: campaign.orgId,
            code: source.code,
            name: source.name,
            layer: source.layer,
            sourceType: 'PUBLIC_WEB',
            permissionStatus: 'APPROVED',
            healthStatus: 'HEALTHY',
            killSwitch: false,
            reliabilityScore: source.reliabilityScore,
            rateLimit: source.rateLimit,
            concurrencyLimit: source.concurrencyLimit,
            cadenceMinutes: source.cadenceMinutes,
            isActive: true,
            apiKeyRef: null,
          },
          update: {},
        });
        const blockedReason = this.optionalSourceBlockedReason(sourceConfig);
        if (blockedReason) {
          return { ok: false, reason: `${source.name} is blocked: ${blockedReason}` };
        }
      }

      const exclusionEntries = await this.prisma.suppressionEntry.findMany({
        where: { orgId: campaign.orgId },
        select: { entryType: true, value: true, reason: true },
      });
      const response = await fetch(`${agentUrl}/internal/campaigns/dispatch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(process.env.INTERNAL_AGENT_SECRET
            ? { 'x-internal-secret': process.env.INTERNAL_AGENT_SECRET.trim() }
            : {}),
        },
        body: JSON.stringify({
          campaignId: campaign.id,
          orgId: campaign.orgId,
          mode: campaign.mode,
          config,
          exclusionEntries,
        }),
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) {
        dispatchTotal.labels('http_error').inc();
        return { ok: false, reason: `Agent service returned HTTP ${response.status}` };
      }
      dispatchTotal.labels('ok').inc();
      const payload = (await response.json().catch(() => ({}))) as { totalJobs?: number };
      return { ok: true, totalJobs: payload.totalJobs ?? 0 };
    } catch (err: unknown) {
      dispatchTotal.labels('unavailable').inc();
      return {
        ok: false,
        reason: `Campaign dispatch unavailable (${err instanceof Error ? err.message : String(err)})`,
      };
    }
  }

  private optionalSourceBlockedReason(source: {
    isActive: boolean;
    killSwitch: boolean;
    permissionStatus: string;
    healthStatus: string;
    retryAfterAt?: Date | null;
    circuitOpenUntil?: Date | null;
  }): string | null {
    if (source.killSwitch) return 'administrator kill switch is active';
    if (!source.isActive) return 'source is disabled for this organization';
    if (source.permissionStatus !== 'APPROVED') return `permission is ${source.permissionStatus}`;
    if (source.healthStatus === 'PAUSED_INCIDENT' || source.healthStatus === 'KILLED') {
      return `source health is ${source.healthStatus}`;
    }
    const now = Date.now();
    if (source.retryAfterAt && new Date(source.retryAfterAt).getTime() > now) {
      return 'source is in Retry-After cooldown';
    }
    if (source.circuitOpenUntil && new Date(source.circuitOpenUntil).getTime() > now) {
      return 'source circuit is open';
    }
    return null;
  }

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
      deletedAt: null,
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
          _count: { select: { leads: true } },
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
    const ownerConfirmedIcpPolicy = normalizeOwnerConfirmedIcpPolicy(rawConfig.icp_policy, user);
    const automatedFreeSourceMix = rawConfig.salesOnly === true;
    const enableOsm = automatedFreeSourceMix || rawConfig.enableOsm === true || rawConfig.enable_osm === true;
    const enableWikidata = automatedFreeSourceMix || rawConfig.enableWikidata === true || rawConfig.enable_wikidata === true;
    const fallbackMode = dto.mode ?? DiscoveryMode.INDUSTRY_DISCOVERY;
    const discoveryModes = deriveSmartDiscoveryModes(rawConfig, fallbackMode);
    const qualityProfile = rawConfig.qualityProfile === 'MORE_RESULTS' ? 'MORE_RESULTS' : 'BEST_QUALITY';
    const requestedMaxCompanies = Number(rawConfig.maxCompanies ?? rawConfig.max_companies);
    const maxCompanies = Number.isFinite(requestedMaxCompanies) && requestedMaxCompanies > 0
      ? Math.min(500, Math.max(1, Math.trunc(requestedMaxCompanies)))
      : qualityProfile === 'BEST_QUALITY' ? 25 : 50;
    const requestedSourceLayers = Array.isArray(rawConfig.sourceLayers)
      ? rawConfig.sourceLayers.map((layer) => String(layer)).filter((layer) => !['H', 'J', 'K', 'L'].includes(layer.trim().toUpperCase()))
      : ['A', 'B', 'C', 'E', 'F', 'G'];
    if (enableOsm) requestedSourceLayers.push('J');
    if (enableWikidata) requestedSourceLayers.push('L');
    // Sales Agent Team is a sales prospecting product. Keep job-board signals
    // out of customer campaigns even when a caller bypasses the web form.
    const clientConfig = Object.fromEntries(
      CLIENT_CONFIG_KEYS.filter((key) => rawConfig[key] !== undefined).map((key) => [key, rawConfig[key]]),
    );
    delete clientConfig.enable_osm;
    delete clientConfig.enable_wikidata;
    delete clientConfig.max_companies;
    const campaignConfig: Record<string, unknown> = {
      ...clientConfig,
      enableOsm,
      enableWikidata,
      buyingSignals: STANDARD_SALES_BUYING_SIGNALS,
      salesOnly: true,
      verifiedOnly: true,
      includeJobSignals: false,
      discoveryModes,
      qualityProfile,
      maxCompanies,
      require80Accuracy: qualityProfile === 'BEST_QUALITY',
      aiPreVerify: qualityProfile === 'BEST_QUALITY',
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
    let icpPolicy: Record<string, unknown> | null = ownerConfirmedIcpPolicy;
    if (dto.icpId) {
      const icp = await this.prisma.savedIcp.findFirst({
        where: { id: dto.icpId, orgId: user.orgId },
        select: {
          id: true,
          updatedAt: true,
          industries: true,
          cities: true,
          businessTypes: true,
          targetServices: true,
          buyingSignals: true,
        },
      });
      if (icp) {
        icpId = icp.id;
        icpPolicy = {
          id: icp.id,
          version: icp.updatedAt.getTime(),
          confirmed: true,
          industries: icp.industries,
          cities: icp.cities,
          business_types: icp.businessTypes,
          target_services: icp.targetServices,
          operational_terms: icp.buyingSignals,
        };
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
        mode: discoveryModes[0],
        status: CampaignStatus.PENDING,
        config: {
          ...campaignConfig,
          icp_policy: icpPolicy,
          ...(requestedServiceCodes.length > 0 ? { serviceCodes: requestedServiceCodes } : {}),
        } as Prisma.InputJsonValue,
      },
    });

    let agentDispatchWarning: string | null = null;
    let finalCampaign = campaign;

    const dispatch = await this.dispatchToAgent(campaign);
    if (dispatch.ok) {
      finalCampaign = await this.prisma.campaign.update({
        where: { id: campaign.id },
        data: {
          status: CampaignStatus.RUNNING,
          startedAt: new Date(),
        },
      });
    } else {
      agentDispatchWarning = `${dispatch.reason}; campaign saved as PENDING.`;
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
      agentDispatchWarning,
    };
  }

  async findOne(user: AuthUser, id: string) {
    this.ensureNotReadOnly(user);

    const campaign = await this.prisma.campaign.findFirst({
      where: { id, orgId: user.orgId, deletedAt: null },
      include: {
        createdBy: { select: { id: true, name: true, email: true } },
        _count: { select: { leads: true } },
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

    const summary = campaign.runSummary as Prisma.JsonObject | null;
    const errorLog = Array.isArray(campaign.errorLog) ? campaign.errorLog : [];
    const problems = summary?.providerProblems;
    const providerProblems = problems && typeof problems === 'object' && !Array.isArray(problems)
      ? Object.fromEntries(Object.entries(problems).filter(([, status]) => status !== 'BLOCKED'))
      : {};
    const runSummary = summary ? { ...summary, providerProblems, errorLog } : null;

    return {
      ...campaign,
      runSummary,
      leads: campaignLeads.map((lead) => ({
        id: lead.id,
        status: lead.status,
        leadScore: lead.leadScore,
        leadCategory: lead.leadCategory,
        company: lead.company,
      })),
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
      where: { id, orgId: user.orgId, deletedAt: null },
    });

    if (!campaign) {
      throw new NotFoundException(`Campaign ${id} not found`);
    }

    return {
      campaignId: campaign.id,
      status: campaign.status,
      totalDiscovered: campaign.totalDiscovered,
      totalResearched: campaign.totalResearched,
      totalQualified: campaign.totalQualified,
      totalFailed: campaign.totalFailed,
      startedAt: campaign.startedAt,
      completedAt: campaign.completedAt,
      runSummary: campaign.runSummary,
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
      where: { id, orgId: user.orgId, deletedAt: null },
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

  async resume(user: AuthUser, id: string, meta?: { ipAddress?: string | null; userAgent?: string | null }) {
    this.ensureNotReadOnly(user);
    const previous = await this.prisma.campaign.findFirst({
      where: { id, orgId: user.orgId, deletedAt: null },
      select: { status: true },
    });
    // The status must read RUNNING before dispatch, or the new run halts itself.
    const updated = await this.transitionStatus(
      user,
      id,
      CampaignStatus.RUNNING,
      [CampaignStatus.PAUSED, CampaignStatus.PENDING],
      'CAMPAIGN_RESUMED',
      meta,
    );
    const dispatch = await this.dispatchToAgent(updated);
    if (!dispatch.ok) {
      await this.prisma.campaign.update({
        where: { id },
        data: { status: previous?.status ?? CampaignStatus.PAUSED },
      });
      throw new ServiceUnavailableException(`Campaign was not resumed. ${dispatch.reason}.`);
    }
    return updated;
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

    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only the Company Admin can delete campaigns');
    }

    const existing = await this.prisma.campaign.findFirst({
      where: { id, orgId: user.orgId, deletedAt: null },
    });

    if (!existing) {
      throw new NotFoundException(`Campaign ${id} not found`);
    }

    const deletedAt = new Date();
    const updated = await this.prisma.campaign.update({
      where: { id },
      data: {
        deletedAt,
        deletedById: user.id,
        ...(([CampaignStatus.PENDING, CampaignStatus.RUNNING, CampaignStatus.PAUSED] as CampaignStatus[]).includes(existing.status)
          ? { status: CampaignStatus.CANCELLED, completedAt: deletedAt }
          : {}),
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'CAMPAIGN_SOFT_DELETED',
      entityType: 'Campaign',
      entityId: id,
      previousValue: { name: existing.name, status: existing.status },
      newValue: { status: updated.status, deletedAt: updated.deletedAt },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return { deleted: true, id, deletedAt: updated.deletedAt };
  }

  async bulkRemove(
    user: AuthUser,
    ids: string[],
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    if (user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only the Company Admin can delete campaigns');
    }

    const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
    if (uniqueIds.length === 0) throw new BadRequestException('Select at least one campaign');
    if (uniqueIds.length > 100) throw new BadRequestException('You can delete at most 100 campaigns at once');

    const deletedAt = new Date();
    const existing = await this.prisma.campaign.findMany({
      where: { orgId: user.orgId, id: { in: uniqueIds }, deletedAt: null },
      select: { id: true, status: true },
    });
    await this.prisma.$transaction(
      existing.map((campaign) => this.prisma.campaign.update({
        where: { id: campaign.id },
        data: {
          deletedAt,
          deletedById: user.id,
          ...([CampaignStatus.PENDING, CampaignStatus.RUNNING, CampaignStatus.PAUSED] as CampaignStatus[]).includes(campaign.status)
            ? { status: CampaignStatus.CANCELLED, completedAt: deletedAt }
            : {},
        },
      })),
    );
    const deletedCount = existing.length;

    if (deletedCount > 0) {
      await this.auditService.log({
        orgId: user.orgId,
        userId: user.id,
        action: 'CAMPAIGNS_SOFT_DELETED',
        entityType: 'Campaign',
        entityId: uniqueIds[0],
        newValue: { ids: existing.map((campaign) => campaign.id), deleted: deletedCount, deletedAt },
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
      });
    }

    return { deleted: deletedCount, ids: existing.map((campaign) => campaign.id) };
  }
}
