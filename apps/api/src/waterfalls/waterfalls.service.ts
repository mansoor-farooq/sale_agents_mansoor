import { AuthUser } from '@infa/shared-types';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateWaterfallDto,
  RunWaterfallSampleDto,
  UpdateProviderBudgetDto,
} from './dto/waterfall.dto';

interface StepShape {
  order: number;
  sourceCode: string;
  condition?: string;
  costCredits?: number;
  timeoutMs?: number;
}

@Injectable()
export class WaterfallsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  private ensureNotReadOnly(user: AuthUser): void {
    if (user.role === UserRole.READ_ONLY) {
      throw new ForbiddenException('READ_ONLY users cannot access enrichment waterfalls');
    }
  }

  async getOverview(user: AuthUser) {
    this.ensureNotReadOnly(user);

    const [definitions, budgets, runs, sources] = await Promise.all([
      this.prisma.waterfallDefinition.findMany({
        where: { orgId: user.orgId },
        orderBy: [{ code: 'asc' }, { version: 'desc' }],
        include: {
          createdBy: { select: { id: true, name: true } },
          _count: { select: { runs: true } },
        },
      }),
      this.prisma.providerBudget.findMany({
        where: { orgId: user.orgId },
        orderBy: { sourceCode: 'asc' },
      }),
      this.prisma.enrichmentRun.findMany({
        where: { orgId: user.orgId },
        orderBy: { startedAt: 'desc' },
        take: 20,
        include: {
          waterfall: { select: { id: true, code: true, name: true, version: true, targetField: true } },
          fieldLogs: { orderBy: { stepOrder: 'asc' }, take: 25 },
        },
      }),
      this.prisma.sourceConfig.findMany({
        where: { orgId: user.orgId },
        orderBy: { layer: 'asc' },
        select: {
          code: true,
          name: true,
          layer: true,
          isActive: true,
          killSwitch: true,
          healthStatus: true,
          permissionStatus: true,
        },
      }),
    ]);

    return { definitions, budgets, runs, sources };
  }

  async createDefinition(
    user: AuthUser,
    dto: CreateWaterfallDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const code = dto.code.trim().toUpperCase().replace(/\s+/g, '_');
    const sortedSteps = [...dto.steps].sort((a, b) => a.order - b.order);
    if (sortedSteps.length === 0) {
      throw new BadRequestException('Waterfall must contain at least one provider step');
    }

    const latest = await this.prisma.waterfallDefinition.findFirst({
      where: { orgId: user.orgId, code },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const nextVersion = (latest?.version ?? 0) + 1;

    const created = await this.prisma.$transaction(async (tx) => {
      if (dto.isActive !== false) {
        await tx.waterfallDefinition.updateMany({
          where: { orgId: user.orgId, code, isActive: true },
          data: { isActive: false },
        });
      }
      return tx.waterfallDefinition.create({
        data: {
          orgId: user.orgId,
          createdById: user.id,
          code,
          name: dto.name.trim(),
          targetField: dto.targetField,
          version: nextVersion,
          isActive: dto.isActive ?? true,
          isReusable: dto.isReusable ?? true,
          stopCriteria: dto.stopCriteria ?? 'VERIFIED',
          maxCreditsPerRun: dto.maxCreditsPerRun ?? 50,
          steps: sortedSteps as unknown as Prisma.InputJsonValue,
        },
      });
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'WATERFALL_CREATED',
      entityType: 'WaterfallDefinition',
      entityId: created.id,
      newValue: {
        code: created.code,
        version: created.version,
        targetField: created.targetField,
        stopCriteria: created.stopCriteria,
        stepsCount: sortedSteps.length,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return created;
  }

  async cloneVersion(
    user: AuthUser,
    id: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const existing = await this.prisma.waterfallDefinition.findFirst({
      where: { id, orgId: user.orgId },
    });
    if (!existing) {
      throw new NotFoundException(`WaterfallDefinition ${id} not found`);
    }

    const latest = await this.prisma.waterfallDefinition.findFirst({
      where: { orgId: user.orgId, code: existing.code },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const nextVersion = (latest?.version ?? existing.version) + 1;

    const cloned = await this.prisma.$transaction(async (tx) => {
      await tx.waterfallDefinition.updateMany({
        where: { orgId: user.orgId, code: existing.code, isActive: true },
        data: { isActive: false },
      });
      return tx.waterfallDefinition.create({
        data: {
          orgId: user.orgId,
          createdById: user.id,
          code: existing.code,
          name: existing.name,
          targetField: existing.targetField,
          version: nextVersion,
          isActive: true,
          isReusable: existing.isReusable,
          stopCriteria: existing.stopCriteria,
          maxCreditsPerRun: existing.maxCreditsPerRun,
          steps: existing.steps as Prisma.InputJsonValue,
        },
      });
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'WATERFALL_VERSION_CLONED',
      entityType: 'WaterfallDefinition',
      entityId: cloned.id,
      previousValue: { id: existing.id, version: existing.version },
      newValue: { id: cloned.id, version: cloned.version },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return cloned;
  }

  async updateBudget(
    user: AuthUser,
    sourceCode: string,
    dto: UpdateProviderBudgetDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const normalized = sourceCode.trim().toUpperCase();
    const existing = await this.prisma.providerBudget.findUnique({
      where: { orgId_sourceCode: { orgId: user.orgId, sourceCode: normalized } },
    });

    const updated = await this.prisma.providerBudget.upsert({
      where: { orgId_sourceCode: { orgId: user.orgId, sourceCode: normalized } },
      update: {
        ...(dto.monthlyLimitCredits !== undefined
          ? { monthlyLimitCredits: dto.monthlyLimitCredits }
          : {}),
        ...(dto.dailyLimitCalls !== undefined
          ? { dailyLimitCalls: dto.dailyLimitCalls }
          : {}),
        ...(dto.resetUsage ? { usedCredits: 0, usedCallsToday: 0, resetAt: new Date() } : {}),
      },
      create: {
        orgId: user.orgId,
        sourceCode: normalized,
        monthlyLimitCredits: dto.monthlyLimitCredits ?? 1000,
        dailyLimitCalls: dto.dailyLimitCalls ?? 500,
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'PROVIDER_BUDGET_UPDATED',
      entityType: 'ProviderBudget',
      entityId: updated.id,
      previousValue: existing,
      newValue: updated,
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }

  private evaluateStopMet(stopCriteria: string, qualityStatus: string): boolean {
    if (stopCriteria === 'NON_EMPTY') {
      return qualityStatus !== 'EMPTY';
    }
    if (stopCriteria === 'LIKELY_VALID') {
      return qualityStatus === 'VERIFIED' || qualityStatus === 'LIKELY_VALID';
    }
    return qualityStatus === 'VERIFIED';
  }

  async executeSample(
    user: AuthUser,
    id: string,
    dto: RunWaterfallSampleDto,
    isDryRun: boolean,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureNotReadOnly(user);

    const wf = await this.prisma.waterfallDefinition.findFirst({
      where: { id, orgId: user.orgId },
    });
    if (!wf) {
      throw new NotFoundException(`WaterfallDefinition ${id} not found`);
    }

    const steps = (Array.isArray(wf.steps) ? wf.steps : []) as unknown as StepShape[];
    const sampleSize = dto.sampleSize ?? 3;

    const [companies, sources, budgets] = await Promise.all([
      this.prisma.company.findMany({
        where: { orgId: user.orgId },
        take: sampleSize,
        orderBy: { updatedAt: 'desc' },
        include: {
          decisionMakers: { take: 1, orderBy: { confidenceScore: 'desc' } },
        },
      }),
      this.prisma.sourceConfig.findMany({ where: { orgId: user.orgId } }),
      this.prisma.providerBudget.findMany({ where: { orgId: user.orgId } }),
    ]);

    const sourceMap = new Map(sources.map((s) => [s.code, s]));
    const budgetMap = new Map(budgets.map((b) => [b.sourceCode, { ...b }]));
    const orgBudget = budgetMap.get('ORG_TOTAL');

    let totalCreditsUsed = 0;
    let winningSourceCode: string | null = null;
    let runStatus = 'COMPLETED';
    const chargedBudgetIds = new Set<string>();
    const logsToCreate: Array<{
      orgId: string;
      companyId: string;
      targetField: string;
      stepOrder: number;
      sourceCode: string;
      status: string;
      qualityStatus: string | null;
      confidence: number | null;
      creditsUsed: number;
      failureReason: string | null;
    }> = [];

    for (const comp of companies) {
      const dm = comp.decisionMakers[0];
      let currentQuality = 'EMPTY';
      if (wf.targetField === 'businessEmail') {
        currentQuality = dm?.businessEmail ? dm.emailStatus : comp.mainEmail ? 'LIKELY_VALID' : 'EMPTY';
      } else if (wf.targetField === 'workPhone') {
        currentQuality = dm?.workPhone || comp.mainPhone ? 'VERIFIED' : 'EMPTY';
      } else if (wf.targetField === 'techStack') {
        currentQuality = comp.techStackSignals.length > 0 ? 'VERIFIED' : 'EMPTY';
      } else {
        currentQuality = comp.industry && comp.city ? 'VERIFIED' : 'LIKELY_VALID';
      }

      let satisfied = false;
      for (const step of steps) {
        const cond = step.condition || 'IF_MISSING';
        if (cond === 'IF_MISSING' && currentQuality !== 'EMPTY') {
          logsToCreate.push({
            orgId: user.orgId,
            companyId: comp.id,
            targetField: wf.targetField,
            stepOrder: step.order,
            sourceCode: step.sourceCode,
            status: 'SKIPPED_CONDITION',
            qualityStatus: currentQuality,
            confidence: null,
            creditsUsed: 0,
            failureReason: 'Field already populated',
          });
          satisfied = this.evaluateStopMet(wf.stopCriteria, currentQuality);
          if (satisfied) break;
          continue;
        }
        if (cond === 'IF_UNVERIFIED' && currentQuality === 'VERIFIED') {
          logsToCreate.push({
            orgId: user.orgId,
            companyId: comp.id,
            targetField: wf.targetField,
            stepOrder: step.order,
            sourceCode: step.sourceCode,
            status: 'SKIPPED_CONDITION',
            qualityStatus: currentQuality,
            confidence: null,
            creditsUsed: 0,
            failureReason: 'Already verified',
          });
          break;
        }

        const stepCost = Math.max(0, Number(step.costCredits ?? 1));
        if (totalCreditsUsed + stepCost > wf.maxCreditsPerRun) {
          runStatus = 'BUDGET_EXCEEDED';
          logsToCreate.push({
            orgId: user.orgId,
            companyId: comp.id,
            targetField: wf.targetField,
            stepOrder: step.order,
            sourceCode: step.sourceCode,
            status: 'SKIPPED_BUDGET',
            qualityStatus: null,
            confidence: null,
            creditsUsed: 0,
            failureReason: `Run credit cap (${wf.maxCreditsPerRun}) reached`,
          });
          break;
        }

        const provBudget = budgetMap.get(step.sourceCode);
        if (
          (provBudget && provBudget.usedCredits + stepCost > provBudget.monthlyLimitCredits) ||
          (orgBudget && orgBudget.usedCredits + stepCost > orgBudget.monthlyLimitCredits)
        ) {
          runStatus = 'BUDGET_EXCEEDED';
          logsToCreate.push({
            orgId: user.orgId,
            companyId: comp.id,
            targetField: wf.targetField,
            stepOrder: step.order,
            sourceCode: step.sourceCode,
            status: 'SKIPPED_BUDGET',
            qualityStatus: null,
            confidence: null,
            creditsUsed: 0,
            failureReason: 'Monthly credit budget exhausted',
          });
          continue;
        }

        const src = sourceMap.get(step.sourceCode);
        const runnable =
          !src ||
          (src.isActive &&
            !src.killSwitch &&
            src.permissionStatus === 'APPROVED' &&
            src.healthStatus !== 'PAUSED_INCIDENT' &&
            src.healthStatus !== 'KILLED');

        if (!runnable) {
          logsToCreate.push({
            orgId: user.orgId,
            companyId: comp.id,
            targetField: wf.targetField,
            stepOrder: step.order,
            sourceCode: step.sourceCode,
            status: 'FAILED',
            qualityStatus: null,
            confidence: null,
            creditsUsed: 0,
            failureReason: `Source paused/disabled (${src?.healthStatus || 'INACTIVE'})`,
          });
          continue;
        }

        const hit = currentQuality !== 'EMPTY' || (src?.reliabilityScore ?? 0.7) >= 0.8;
        const resultQuality = isDryRun
          ? hit
            ? 'PREVIEW'
            : 'UNVERIFIED'
          : hit
            ? 'SIMULATED'
            : 'UNVERIFIED';
        const charged = isDryRun ? 0 : hit ? stepCost : 0;
        totalCreditsUsed += charged;
        if (!isDryRun && charged > 0) {
          if (provBudget) {
            provBudget.usedCredits += charged;
            chargedBudgetIds.add(provBudget.id);
          }
          if (orgBudget) {
            orgBudget.usedCredits += charged;
            chargedBudgetIds.add(orgBudget.id);
          }
        }

        logsToCreate.push({
          orgId: user.orgId,
          companyId: comp.id,
          targetField: wf.targetField,
          stepOrder: step.order,
          sourceCode: step.sourceCode,
          status: hit ? 'HIT' : 'MISS',
          qualityStatus: resultQuality,
          confidence: src?.reliabilityScore ?? 0.8,
          creditsUsed: charged,
          failureReason: hit ? null : 'No verified match returned from source',
        });

        if (hit) {
          winningSourceCode = step.sourceCode;
          if (this.evaluateStopMet(wf.stopCriteria, resultQuality)) {
            break;
          }
        }
      }
    }

    const run = await this.prisma.enrichmentRun.create({
      data: {
        orgId: user.orgId,
        waterfallId: wf.id,
        triggeredById: user.id,
        isDryRun,
        status: runStatus,
        totalCreditsUsed,
        recordsProcessed: companies.length,
        winningSourceCode,
        completedAt: new Date(),
        fieldLogs: {
          create: logsToCreate,
        },
      },
      include: {
        fieldLogs: { orderBy: [{ companyId: 'asc' }, { stepOrder: 'asc' }] },
      },
    });

    if (!isDryRun && totalCreditsUsed > 0) {
      for (const [, b] of budgetMap) {
        if (!chargedBudgetIds.has(b.id)) continue;
        await this.prisma.providerBudget.update({
          where: { id: b.id },
          data: { usedCredits: b.usedCredits, usedCallsToday: { increment: 1 } },
        });
      }
    }

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: isDryRun ? 'WATERFALL_DRY_RUN' : 'WATERFALL_SAMPLE_EXECUTED',
      entityType: 'EnrichmentRun',
      entityId: run.id,
      newValue: {
        waterfallCode: wf.code,
        version: wf.version,
        isDryRun,
        recordsProcessed: run.recordsProcessed,
        totalCreditsUsed: run.totalCreditsUsed,
        status: run.status,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return run;
  }
}
