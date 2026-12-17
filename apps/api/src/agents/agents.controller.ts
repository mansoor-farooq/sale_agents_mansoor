import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  Post,
  Req,
} from '@nestjs/common';
import { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import { Public } from '../common/decorators/public.decorator';
import { progressCallbacksTotal, progressEventLabel } from '../metrics/metrics.registry';
import { PrismaService } from '../prisma/prisma.service';
import { AgentsGateway } from './agents.gateway';

interface InternalProgressBody {
  event?: 'campaign:progress' | 'campaign:completed' | 'campaign:failed' | 'dashboard:updated';
  campaignId?: string;
  orgId?: string;
  data?: Record<string, unknown>;
}

interface InternalSourceEventBody {
  orgId: string;
  sourceCode: string;
  eventType: 'SYNC_SUCCESS' | 'SYNC_FAILED' | 'ACCESS_PAUSED';
  httpStatus?: number;
  incidentType?: string;
  summary?: string;
  retryAfterSec?: number;
  recordsFetched?: number;
  durationMs?: number;
}

function sanitizeIncidentSummary(raw?: string): string {
  if (!raw) return 'Source connector incident';
  return raw
    .replace(/([?&](?:api_key|apikey|token|secret|password|key)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .slice(0, 500);
}

@Controller('agents/internal')
export class AgentsController {
  constructor(
    private readonly gateway: AgentsGateway,
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  private verifyInternalCaller(secret: string | undefined, req: Request) {
    const expectedSecret = process.env.INTERNAL_AGENT_SECRET;
    const remote = req.ip || req.socket?.remoteAddress || '';
    const isLoopback =
      remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';

    if (expectedSecret) {
      if (secret !== expectedSecret) {
        throw new ForbiddenException('Invalid internal agent secret');
      }
    } else if (!isLoopback) {
      throw new ForbiddenException('Internal callback allowed from loopback only');
    }
  }

  @Public()
  @Post('progress')
  receiveProgress(
    @Body() body: InternalProgressBody,
    @Headers('x-internal-secret') secret: string | undefined,
    @Req() req: Request,
  ) {
    this.verifyInternalCaller(secret, req);

    const campaignId = body.campaignId;
    const orgId = body.orgId;
    const event = body.event || 'campaign:progress';
    const data = body.data ?? {};
    progressCallbacksTotal.labels(progressEventLabel(event)).inc();

    if (event === 'campaign:completed' && campaignId) {
      this.gateway.emitCampaignCompleted(campaignId, data, orgId);
    } else if (event === 'campaign:failed' && campaignId) {
      this.gateway.emitCampaignFailed(campaignId, data, orgId);
    } else if (event === 'dashboard:updated') {
      this.gateway.emitDashboardUpdated(data, orgId);
    } else if (campaignId) {
      this.gateway.emitCampaignProgress(campaignId, data, orgId);
    }

    return { ok: true };
  }

  @Public()
  @Post('source-event')
  async receiveSourceEvent(
    @Body() body: InternalSourceEventBody,
    @Headers('x-internal-secret') secret: string | undefined,
    @Req() req: Request,
  ) {
    this.verifyInternalCaller(secret, req);

    const source = await this.prisma.sourceConfig.findFirst({
      where: { orgId: body.orgId, code: body.sourceCode },
    });
    if (!source) {
      return { ok: false, reason: 'source_not_found' };
    }

    const now = new Date();
    const safeSummary = sanitizeIncidentSummary(body.summary);

    if (body.eventType === 'SYNC_SUCCESS') {
      await this.prisma.$transaction([
        this.prisma.sourceConfig.update({
          where: { id: source.id },
          data: {
            lastCheckedAt: now,
            lastSuccessAt: now,
            lastError: null,
            consecutiveFailures: 0,
            ...(source.healthStatus === 'DEGRADED' ? { healthStatus: 'HEALTHY' } : {}),
          },
        }),
        this.prisma.sourceSyncHistory.create({
          data: {
            orgId: body.orgId,
            sourceId: source.id,
            sourceCode: source.code,
            status: 'SUCCESS',
            recordsFetched: body.recordsFetched ?? 0,
            durationMs: body.durationMs ?? null,
            completedAt: now,
          },
        }),
      ]);
      return { ok: true };
    }

    const retryAfterAt =
      body.retryAfterSec && body.retryAfterSec > 0
        ? new Date(now.getTime() + body.retryAfterSec * 1000)
        : null;

    if (body.eventType === 'ACCESS_PAUSED') {
      await this.prisma.$transaction([
        this.prisma.sourceConfig.update({
          where: { id: source.id },
          data: {
            isActive: false,
            healthStatus: 'PAUSED_INCIDENT',
            pausedReason: safeSummary,
            pausedAt: now,
            retryAfterAt,
            lastCheckedAt: now,
            lastError: safeSummary,
            consecutiveFailures: source.consecutiveFailures + 1,
          },
        }),
        this.prisma.sourceIncident.create({
          data: {
            orgId: body.orgId,
            sourceId: source.id,
            sourceCode: source.code,
            httpStatus: body.httpStatus ?? null,
            incidentType: body.incidentType || 'ACCESS_DENIED',
            summary: safeSummary,
            retryAfterSec: body.retryAfterSec ?? null,
            status: 'OPEN',
          },
        }),
        this.prisma.sourceSyncHistory.create({
          data: {
            orgId: body.orgId,
            sourceId: source.id,
            sourceCode: source.code,
            status: 'PAUSED',
            recordsFetched: 0,
            durationMs: body.durationMs ?? null,
            errorSummary: safeSummary,
            completedAt: now,
          },
        }),
      ]);

      await this.auditService.log({
        orgId: body.orgId,
        action: 'SOURCE_CONNECTOR_PAUSED',
        entityType: 'SourceConfig',
        entityId: source.id,
        newValue: {
          sourceCode: source.code,
          httpStatus: body.httpStatus ?? null,
          incidentType: body.incidentType || 'ACCESS_DENIED',
          summary: safeSummary,
          retryAfterSec: body.retryAfterSec ?? null,
        },
      });
      return { ok: true, paused: true };
    }

    const nextFailures = source.consecutiveFailures + 1;
    const circuitTripped = nextFailures >= 3;
    const circuitOpenUntil = circuitTripped ? new Date(now.getTime() + 15 * 60 * 1000) : null;

    await this.prisma.$transaction([
      this.prisma.sourceConfig.update({
        where: { id: source.id },
        data: {
          lastCheckedAt: now,
          lastError: safeSummary,
          consecutiveFailures: nextFailures,
          healthStatus: circuitTripped ? 'PAUSED_INCIDENT' : 'DEGRADED',
          ...(circuitTripped
            ? {
                isActive: false,
                pausedReason: `Circuit breaker tripped after ${nextFailures} consecutive failures: ${safeSummary}`,
                pausedAt: now,
                circuitOpenUntil,
              }
            : {}),
        },
      }),
      ...(circuitTripped
        ? [
            this.prisma.sourceIncident.create({
              data: {
                orgId: body.orgId,
                sourceId: source.id,
                sourceCode: source.code,
                httpStatus: body.httpStatus ?? null,
                incidentType: 'CIRCUIT_OPEN',
                summary: `Circuit breaker opened after ${nextFailures} failures: ${safeSummary}`,
                status: 'OPEN',
              },
            }),
          ]
        : []),
      this.prisma.sourceSyncHistory.create({
        data: {
          orgId: body.orgId,
          sourceId: source.id,
          sourceCode: source.code,
          status: circuitTripped ? 'PAUSED' : 'FAILED',
          recordsFetched: 0,
          durationMs: body.durationMs ?? null,
          errorSummary: safeSummary,
          completedAt: now,
        },
      }),
    ]);

    return { ok: true, circuitTripped };
  }
}