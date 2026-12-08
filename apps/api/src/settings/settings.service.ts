import { AuthUser } from '@infa/shared-types';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as net from 'net';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateServiceConfigDto,
  ResumeSourceDto,
  ToggleSourceKillSwitchDto,
  UpdateScoringConfigDto,
  UpdateServiceConfigDto,
  UpdateSourceConfigDto,
} from './dto/settings.dto';

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  getServices(orgId: string) {
    return this.prisma.serviceConfig.findMany({
      where: { orgId },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    });
  }

  async createService(
    user: AuthUser,
    dto: CreateServiceConfigDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const code = dto.code.trim().toUpperCase();
    const existing = await this.prisma.serviceConfig.findUnique({
      where: { code_orgId: { code, orgId: user.orgId } },
    });

    if (existing) {
      throw new ConflictException(`ServiceConfig ${code} already exists`);
    }

    const created = await this.prisma.serviceConfig.create({
      data: {
        orgId: user.orgId,
        code,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        signals: (dto.signals ?? []) as Prisma.InputJsonValue,
        dmRoles: (dto.dmRoles ?? []) as Prisma.InputJsonValue,
        qualificationRules: (dto.qualificationRules ?? {}) as Prisma.InputJsonValue,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? 0,
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'SERVICE_CONFIG_CREATED',
      entityType: 'ServiceConfig',
      entityId: created.id,
      newValue: created,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return created;
  }

  async updateService(
    user: AuthUser,
    id: string,
    dto: UpdateServiceConfigDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const existing = await this.prisma.serviceConfig.findFirst({
      where: { id, orgId: user.orgId },
    });

    if (!existing) {
      throw new NotFoundException(`ServiceConfig ${id} not found`);
    }

    const updated = await this.prisma.serviceConfig.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.signals !== undefined
          ? { signals: dto.signals as Prisma.InputJsonValue }
          : {}),
        ...(dto.dmRoles !== undefined
          ? { dmRoles: dto.dmRoles as Prisma.InputJsonValue }
          : {}),
        ...(dto.qualificationRules !== undefined
          ? { qualificationRules: dto.qualificationRules as Prisma.InputJsonValue }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'SERVICE_CONFIG_UPDATED',
      entityType: 'ServiceConfig',
      entityId: id,
      previousValue: existing,
      newValue: dto,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }

  async deleteService(
    user: AuthUser,
    id: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const existing = await this.prisma.serviceConfig.findFirst({
      where: { id, orgId: user.orgId },
    });

    if (!existing) {
      throw new NotFoundException(`ServiceConfig ${id} not found`);
    }

    await this.prisma.serviceConfig.delete({ where: { id } });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'SERVICE_CONFIG_DELETED',
      entityType: 'ServiceConfig',
      entityId: id,
      previousValue: existing,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return { deleted: true, id };
  }

  async getSources(orgId: string) {
    const sources = await this.prisma.sourceConfig.findMany({
      where: { orgId },
      orderBy: [{ layer: 'asc' }, { code: 'asc' }],
      include: {
        _count: {
          select: {
            incidents: { where: { status: 'OPEN' } },
            syncHistories: true,
          },
        },
        incidents: {
          where: { status: 'OPEN' },
          orderBy: { createdAt: 'desc' },
          take: 3,
        },
        syncHistories: {
          orderBy: { startedAt: 'desc' },
          take: 3,
        },
      },
    });
    return sources;
  }

  async updateSource(
    user: AuthUser,
    id: string,
    dto: UpdateSourceConfigDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const existing = await this.prisma.sourceConfig.findFirst({
      where: { id, orgId: user.orgId },
    });

    if (!existing) {
      throw new NotFoundException(`SourceConfig ${id} not found`);
    }

    if (dto.isActive === true) {
      if (existing.killSwitch) {
        throw new BadRequestException(
          'Cannot enable source while administrator kill switch is active.',
        );
      }
      const openIncidents = await this.prisma.sourceIncident.count({
        where: { sourceId: id, status: 'OPEN' },
      });
      if (openIncidents > 0 || existing.healthStatus === 'PAUSED_INCIDENT') {
        throw new BadRequestException(
          'Source has open pause incidents. Use Review & Resume to resolve incidents first.',
        );
      }
    }

    const updated = await this.prisma.sourceConfig.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.sourceType !== undefined ? { sourceType: dto.sourceType.trim() } : {}),
        ...(dto.permissionStatus !== undefined
          ? { permissionStatus: dto.permissionStatus.trim() }
          : {}),
        ...(dto.reliabilityScore !== undefined
          ? { reliabilityScore: dto.reliabilityScore }
          : {}),
        ...(dto.rateLimit !== undefined
          ? { rateLimit: dto.rateLimit as Prisma.InputJsonValue }
          : {}),
        ...(dto.concurrencyLimit !== undefined
          ? { concurrencyLimit: dto.concurrencyLimit }
          : {}),
        ...(dto.cadenceMinutes !== undefined
          ? { cadenceMinutes: dto.cadenceMinutes }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.apiKeyRef !== undefined ? { apiKeyRef: dto.apiKeyRef } : {}),
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'SOURCE_CONFIG_UPDATED',
      entityType: 'SourceConfig',
      entityId: id,
      previousValue: existing,
      newValue: dto,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }

  async toggleSourceKillSwitch(
    user: AuthUser,
    id: string,
    dto: ToggleSourceKillSwitchDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const existing = await this.prisma.sourceConfig.findFirst({
      where: { id, orgId: user.orgId },
    });
    if (!existing) {
      throw new NotFoundException(`SourceConfig ${id} not found`);
    }

    const now = new Date();
    const reason = dto.reason?.trim() || (dto.enabled ? 'Administrator kill switch activated' : 'Kill switch cleared by administrator');

    const updated = await this.prisma.$transaction(async (tx) => {
      const src = await tx.sourceConfig.update({
        where: { id },
        data: dto.enabled
          ? {
              killSwitch: true,
              isActive: false,
              healthStatus: 'KILLED',
              pausedReason: reason,
              pausedAt: now,
            }
          : {
              killSwitch: false,
              healthStatus: existing.healthStatus === 'KILLED' ? 'HEALTHY' : existing.healthStatus,
              pausedReason: null,
            },
      });
      if (dto.enabled) {
        await tx.sourceIncident.create({
          data: {
            orgId: user.orgId,
            sourceId: id,
            sourceCode: existing.code,
            incidentType: 'KILL_SWITCH',
            summary: reason,
            status: 'OPEN',
          },
        });
      } else {
        await tx.sourceIncident.updateMany({
          where: { sourceId: id, incidentType: 'KILL_SWITCH', status: 'OPEN' },
          data: {
            status: 'RESOLVED',
            resolvedById: user.id,
            resolvedAt: now,
            resolutionNote: reason,
          },
        });
      }
      return src;
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: dto.enabled ? 'SOURCE_KILL_SWITCH_ENABLED' : 'SOURCE_KILL_SWITCH_CLEARED',
      entityType: 'SourceConfig',
      entityId: id,
      previousValue: { killSwitch: existing.killSwitch, healthStatus: existing.healthStatus },
      newValue: { killSwitch: updated.killSwitch, healthStatus: updated.healthStatus, reason },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }

  async resumeSource(
    user: AuthUser,
    id: string,
    dto: ResumeSourceDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const existing = await this.prisma.sourceConfig.findFirst({
      where: { id, orgId: user.orgId },
    });
    if (!existing) {
      throw new NotFoundException(`SourceConfig ${id} not found`);
    }

    const note = dto.resolutionNote?.trim();
    if (!note || note.length < 5) {
      throw new BadRequestException('A resolutionNote of at least 5 characters is required to resume.');
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.sourceIncident.updateMany({
        where: { sourceId: id, status: 'OPEN' },
        data: {
          status: 'RESOLVED',
          resolvedById: user.id,
          resolvedAt: now,
          resolutionNote: note,
        },
      });
      return tx.sourceConfig.update({
        where: { id },
        data: {
          killSwitch: false,
          isActive: true,
          healthStatus: 'HEALTHY',
          pausedReason: null,
          pausedAt: null,
          retryAfterAt: null,
          circuitOpenUntil: null,
          consecutiveFailures: 0,
          lastError: null,
        },
      });
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'SOURCE_INCIDENT_RESUMED',
      entityType: 'SourceConfig',
      entityId: id,
      previousValue: { healthStatus: existing.healthStatus, pausedReason: existing.pausedReason },
      newValue: { healthStatus: updated.healthStatus, resolutionNote: note },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }

  async getSourceIncidents(orgId: string, sourceId: string) {
    const source = await this.prisma.sourceConfig.findFirst({
      where: { id: sourceId, orgId },
      select: { id: true },
    });
    if (!source) {
      throw new NotFoundException(`SourceConfig ${sourceId} not found`);
    }
    return this.prisma.sourceIncident.findMany({
      where: { sourceId, orgId },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: {
        resolvedBy: { select: { id: true, name: true, email: true } },
      },
    });
  }

  async getSourceSyncHistory(orgId: string, sourceId: string) {
    const source = await this.prisma.sourceConfig.findFirst({
      where: { id: sourceId, orgId },
      select: { id: true },
    });
    if (!source) {
      throw new NotFoundException(`SourceConfig ${sourceId} not found`);
    }
    return this.prisma.sourceSyncHistory.findMany({
      where: { sourceId, orgId },
      orderBy: { startedAt: 'desc' },
      take: 30,
    });
  }

  async getScoring(orgId: string) {
    const config = await this.prisma.scoringConfig.findUnique({
      where: { orgId },
    });

    if (!config) {
      return {
        orgId,
        weights: {
          serviceNeedStrength: 0.25,
          companyFit: 0.25,
          decisionMakerReachability: 0.25,
          evidenceQuality: 0.25,
        },
        thresholds: { hot: 80, strong: 60, potential: 40 },
      };
    }

    return config;
  }

  async updateScoring(
    user: AuthUser,
    dto: UpdateScoringConfigDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const existing = await this.prisma.scoringConfig.findUnique({
      where: { orgId: user.orgId },
    });

    const nextWeights = (dto.weights ??
      existing?.weights ?? {
        serviceNeedStrength: 0.25,
        companyFit: 0.25,
        decisionMakerReachability: 0.25,
        evidenceQuality: 0.25,
      }) as Prisma.InputJsonValue;

    const nextThresholds = (dto.thresholds ??
      existing?.thresholds ?? {
        hot: 80,
        strong: 60,
        potential: 40,
      }) as Prisma.InputJsonValue;

    const updated = await this.prisma.scoringConfig.upsert({
      where: { orgId: user.orgId },
      update: {
        weights: nextWeights,
        thresholds: nextThresholds,
      },
      create: {
        orgId: user.orgId,
        weights: nextWeights,
        thresholds: nextThresholds,
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'SCORING_CONFIG_UPDATED',
      entityType: 'ScoringConfig',
      entityId: updated.id,
      previousValue: existing,
      newValue: updated,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }

  private async runRedisCommand(command: string): Promise<string | null> {
    const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
    let host = '127.0.0.1';
    let port = 6379;
    try {
      const parsed = new URL(redisUrl);
      host = parsed.hostname || host;
      port = parsed.port ? parseInt(parsed.port, 10) : port;
    } catch {
      // ignore invalid URL and use defaults
    }

    return new Promise((resolve) => {
      const socket = new net.Socket();
      let settled = false;
      const done = (val: string | null) => {
        if (!settled) {
          settled = true;
          socket.destroy();
          resolve(val);
        }
      };

      socket.setTimeout(600);
      socket.on('error', () => done(null));
      socket.on('timeout', () => done(null));
      socket.on('data', (buf) => done(buf.toString('utf-8')));

      socket.connect(port, host, () => {
        socket.write(`${command}\r\n`);
      });
    });
  }

  async getCacheStats() {
    const ping = await this.runRedisCommand('PING');
    const available = Boolean(ping && ping.includes('PONG'));
    const dbSizeRaw = available ? await this.runRedisCommand('DBSIZE') : null;
    const keysMatch = dbSizeRaw?.match(/:(\d+)/);

    return {
      available,
      mode: available ? 'redis' : 'local-fallback',
      totalKeys: keysMatch ? parseInt(keysMatch[1], 10) : 0,
      categories: ['companies', 'leads', 'search', 'llm', 'verification'],
    };
  }

  async clearCacheCategory(
    user: AuthUser,
    category: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const ping = await this.runRedisCommand('PING');
    const available = Boolean(ping && ping.includes('PONG'));
    let cleared = false;

    const namespaceMap: Record<string, string[]> = {
      companies: ['company_profile', 'website_analysis', 'social_analysis', 'chamber_directory', 'fbr_atl'],
      leads: ['b2b_provider', 'dm_research'],
      search: ['search_results'],
      llm: ['llm'],
      verification: ['email_verification', 'phone_verification'],
    };
    const namespaces = category === 'all' ? [] : namespaceMap[category] || [category];
    let agentCleared = false;
    try {
      const agentUrl = process.env.AGENT_SERVICE_URL || 'http://localhost:8001';
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (process.env.INTERNAL_AGENT_SECRET) headers['x-internal-secret'] = process.env.INTERNAL_AGENT_SECRET.trim();
      const response = await fetch(`${agentUrl}/internal/cache/clear`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ namespaces }),
        signal: AbortSignal.timeout(1500),
      });
      agentCleared = response.ok;
    } catch {
      agentCleared = false;
    }

    if (available && category === 'all') {
      const res = await this.runRedisCommand('FLUSHDB');
      cleared = Boolean(res && res.includes('OK'));
    }

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'CACHE_CLEARED',
      entityType: 'SystemSetting',
      entityId: `cache:${category}`,
      newValue: {
        category,
        mode: available ? 'redis' : 'local-fallback',
        cleared: cleared || agentCleared,
        agentCleared,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return {
      category,
      available,
      mode: available ? 'redis' : 'local-fallback',
      cleared: cleared || agentCleared,
      agentCleared,
      message: available
        ? `Cache operation processed for category "${category}"`
        : agentCleared
          ? 'Redis unavailable; in-process agent fallback cache was cleared'
          : 'Redis unavailable; no shared cache was reachable',
    };
  }
}
