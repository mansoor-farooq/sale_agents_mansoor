import { AuthUser } from '@infa/shared-types';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateDealDto,
  ConvertCompletedTaskToDealDto,
  CreateSalesTaskDto,
  CreateSuppressionDto,
  UpdateDealDto,
  UpdateSalesTaskDto,
} from './dto/workbench.dto';

export function matchSuppressionReasons(
  lead: {
    company: {
      id: string;
      name: string;
      domain?: string | null;
      mainEmail?: string | null;
      mainPhone?: string | null;
    };
    decisionMakers?: Array<{
      decisionMaker: {
        businessEmail?: string | null;
        workPhone?: string | null;
        businessMobile?: string | null;
      };
    }>;
  },
  suppressions: Array<{ entryType: string; value: string; reason: string }>,
): string[] {
  const reasons: string[] = [];
  const domain = (lead.company.domain || '').trim().toLowerCase();
  const compEmail = (lead.company.mainEmail || '').trim().toLowerCase();
  const compPhone = (lead.company.mainPhone || '').trim().toLowerCase();
  const compName = lead.company.name.trim().toLowerCase();
  const dmEmails = new Set(
    (lead.decisionMakers ?? [])
      .map((d) => (d.decisionMaker.businessEmail || '').trim().toLowerCase())
      .filter(Boolean),
  );
  const dmPhones = new Set(
    (lead.decisionMakers ?? [])
      .flatMap((d) => [d.decisionMaker.workPhone, d.decisionMaker.businessMobile])
      .map((p) => (p || '').trim().toLowerCase())
      .filter(Boolean),
  );

  for (const s of suppressions) {
    const val = s.value.trim().toLowerCase();
    if (!val) continue;
    if (s.entryType === 'DOMAIN' && domain && domain === val) {
      reasons.push(`Domain ${val} (${s.reason})`);
    } else if (s.entryType === 'EMAIL' && (compEmail === val || dmEmails.has(val))) {
      reasons.push(`Email ${val} (${s.reason})`);
    } else if (s.entryType === 'PHONE' && (compPhone === val || dmPhones.has(val))) {
      reasons.push(`Phone ${val} (${s.reason})`);
    } else if (s.entryType === 'COMPANY' && (lead.company.id.toLowerCase() === val || compName === val)) {
      reasons.push(`Company ${lead.company.name} (${s.reason})`);
    }
  }
  return Array.from(new Set(reasons));
}

@Injectable()
export class WorkbenchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  private ensureRepOrManager(user: AuthUser): void {
    if (user.role === UserRole.READ_ONLY || user.role === UserRole.RESEARCHER) {
      throw new ForbiddenException('Sales workbench is available to Sales Reps, Managers, and Super Admins');
    }
  }

  private resolveTargetAssignee(user: AuthUser, requestedRepId?: string): string | undefined {
    if (user.role === UserRole.SALES_REP) {
      return user.id;
    }
    return requestedRepId?.trim() || undefined;
  }

  async getDailyWorkbench(user: AuthUser, repId?: string) {
    this.ensureRepOrManager(user);

    const targetOwnerId = this.resolveTargetAssignee(user, repId);
    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date(now);
    endOfToday.setHours(23, 59, 59, 999);

    const [tasks, completedCountToday, completedTasks, assignedLeadsRaw, deals, recentActivities, suppressions] =
      await Promise.all([
        this.prisma.salesTask.findMany({
          where: {
            orgId: user.orgId,
            status: { in: ['OPEN', 'SNOOZED'] },
            ...(targetOwnerId ? { assignedToId: targetOwnerId } : {}),
          },
          orderBy: { dueAt: 'asc' },
          take: 60,
          include: {
            lead: {
              select: {
                id: true,
                status: true,
                primaryService: true,
                leadScore: true,
                company: { select: { id: true, name: true, city: true } },
              },
            },
            assignedTo: { select: { id: true, name: true } },
          },
        }),
        this.prisma.salesTask.count({
          where: {
            orgId: user.orgId,
            status: { in: ['COMPLETED', 'CONVERTED'] },
            completedAt: { gte: startOfToday },
            ...(targetOwnerId ? { assignedToId: targetOwnerId } : {}),
          },
        }),
        this.prisma.salesTask.findMany({
          where: {
            orgId: user.orgId,
            status: { in: ['COMPLETED', 'CONVERTED'] },
            ...(targetOwnerId ? { assignedToId: targetOwnerId } : {}),
          },
          orderBy: { completedAt: 'desc' },
          take: 25,
          include: {
            lead: {
              select: {
                id: true,
                status: true,
                primaryService: true,
                leadScore: true,
                company: { select: { id: true, name: true, city: true } },
              },
            },
            assignedTo: { select: { id: true, name: true } },
          },
        }),
        this.prisma.lead.findMany({
          where: {
            orgId: user.orgId,
            ...(targetOwnerId ? { assignedToId: targetOwnerId } : {}),
            status: { notIn: ['WON', 'LOST'] },
          },
          orderBy: [{ nextFollowUpAt: 'asc' }, { leadScore: 'desc' }],
          take: 25,
          include: {
            company: {
              select: {
                id: true,
                name: true,
                domain: true,
                city: true,
                industry: true,
                mainEmail: true,
                mainPhone: true,
              },
            },
            assignedTo: { select: { id: true, name: true } },
            decisionMakers: {
              take: 2,
              include: {
                decisionMaker: {
                  select: {
                    id: true,
                    fullName: true,
                    jobTitle: true,
                    businessEmail: true,
                    emailStatus: true,
                    workPhone: true,
                    businessMobile: true,
                  },
                },
              },
            },
          },
        }),
        this.prisma.deal.findMany({
          where: {
            orgId: user.orgId,
            ...(targetOwnerId ? { ownerId: targetOwnerId } : {}),
          },
          orderBy: { updatedAt: 'desc' },
          take: 25,
          include: {
            company: { select: { id: true, name: true, city: true } },
            owner: { select: { id: true, name: true } },
          },
        }),
        this.prisma.leadNote.findMany({
          where: {
            lead: {
              orgId: user.orgId,
              ...(targetOwnerId ? { assignedToId: targetOwnerId } : {}),
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 15,
          include: {
            user: { select: { id: true, name: true, role: true } },
            lead: { select: { id: true, company: { select: { name: true } } } },
          },
        }),
        this.prisma.suppressionEntry.findMany({
          where: { orgId: user.orgId },
          orderBy: { createdAt: 'desc' },
        }),
      ]);

    const overdueTasks = tasks.filter((t) => t.dueAt.getTime() < startOfToday.getTime());
    const dueTodayTasks = tasks.filter(
      (t) => t.dueAt.getTime() >= startOfToday.getTime() && t.dueAt.getTime() <= endOfToday.getTime(),
    );
    const upcomingTasks = tasks.filter((t) => t.dueAt.getTime() > endOfToday.getTime());

    const assignedLeads = assignedLeadsRaw.map((lead) => {
      const suppressionReasons = matchSuppressionReasons(lead, suppressions);
      return {
        ...lead,
        isSuppressed: suppressionReasons.length > 0,
        suppressionReasons,
      };
    });

    return {
      summary: {
        overdueCount: overdueTasks.length,
        dueTodayCount: dueTodayTasks.length,
        upcomingCount: upcomingTasks.length,
        completedTodayCount: completedCountToday,
        activeLeadsCount: assignedLeads.length,
        activeDealsCount: deals.filter((d) => !d.stage.startsWith('CLOSED_')).length,
        suppressedLeadsCount: assignedLeads.filter((l) => l.isSuppressed).length,
      },
      overdueTasks,
      dueTodayTasks,
      upcomingTasks,
      completedTasks,
      assignedLeads,
      deals,
      recentActivities,
      suppressions,
    };
  }

  async createTask(
    user: AuthUser,
    dto: CreateSalesTaskDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureRepOrManager(user);

    const lead = await this.prisma.lead.findFirst({
      where: { id: dto.leadId, orgId: user.orgId },
      select: { id: true, assignedToId: true },
    });
    if (!lead) {
      throw new NotFoundException(`Lead ${dto.leadId} not found`);
    }
    if (user.role === UserRole.SALES_REP && lead.assignedToId !== user.id) {
      throw new ForbiddenException('You can only create tasks for leads assigned to you');
    }

    const assignedToId =
      user.role === UserRole.SALES_REP ? user.id : dto.assignedToId || lead.assignedToId || user.id;

    const created = await this.prisma.$transaction(async (tx) => {
      const task = await tx.salesTask.create({
        data: {
          orgId: user.orgId,
          leadId: lead.id,
          assignedToId,
          createdById: user.id,
          title: dto.title.trim(),
          taskType: dto.taskType ?? 'FOLLOW_UP',
          priority: dto.priority ?? 'MEDIUM',
          dueAt: new Date(dto.dueAt),
          notes: dto.notes?.trim() || null,
        },
      });
      await tx.lead.update({
        where: { id: lead.id },
        data: { nextFollowUpAt: new Date(dto.dueAt) },
      });
      return task;
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'SALES_TASK_CREATED',
      entityType: 'SalesTask',
      entityId: created.id,
      newValue: { leadId: created.leadId, title: created.title, taskType: created.taskType, dueAt: created.dueAt },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return created;
  }

  async updateTask(
    user: AuthUser,
    id: string,
    dto: UpdateSalesTaskDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureRepOrManager(user);

    const existing = await this.prisma.salesTask.findFirst({
      where: { id, orgId: user.orgId },
    });
    if (!existing) {
      throw new NotFoundException(`SalesTask ${id} not found`);
    }
    if (existing.status === 'CONVERTED') {
      throw new BadRequestException('Converted follow-ups cannot be changed');
    }
    if (user.role === UserRole.SALES_REP && existing.assignedToId !== user.id) {
      throw new ForbiddenException('You can only update your own tasks');
    }

    const updated = await this.prisma.salesTask.update({
      where: { id },
      data: {
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.status === 'COMPLETED' ? { completedAt: new Date() } : {}),
        ...(dto.dueAt !== undefined ? { dueAt: new Date(dto.dueAt) } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'SALES_TASK_UPDATED',
      entityType: 'SalesTask',
      entityId: id,
      previousValue: { status: existing.status, dueAt: existing.dueAt },
      newValue: { status: updated.status, dueAt: updated.dueAt },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }

  async convertCompletedTaskToDeal(
    user: AuthUser,
    taskId: string,
    dto: ConvertCompletedTaskToDealDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureRepOrManager(user);
    const title = dto.title.trim();
    if (!title) {
      throw new BadRequestException('Deal title is required');
    }

    const task = await this.prisma.salesTask.findFirst({
      where: { id: taskId, orgId: user.orgId },
    });
    if (!task) {
      throw new NotFoundException(`SalesTask ${taskId} not found`);
    }
    if (task.status !== 'COMPLETED') {
      throw new BadRequestException('Only completed follow-ups can be converted into a deal');
    }
    if (user.role === UserRole.SALES_REP && task.assignedToId !== user.id) {
      throw new ForbiddenException('You can only convert your own completed follow-ups');
    }

    const lead = await this.prisma.lead.findFirst({
      where: { id: task.leadId, orgId: user.orgId },
      select: { id: true, companyId: true, assignedToId: true },
    });
    if (!lead) {
      throw new NotFoundException(`Lead ${task.leadId} not found`);
    }

    const deal = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.salesTask.updateMany({
        where: { id: task.id, orgId: user.orgId, status: 'COMPLETED' },
        data: { status: 'CONVERTED' },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException('This follow-up has already been converted or changed');
      }
      return tx.deal.create({
        data: {
          orgId: user.orgId,
          leadId: lead.id,
          companyId: lead.companyId,
          ownerId: task.assignedToId || lead.assignedToId || user.id,
          title,
          stage: dto.stage ?? 'DISCOVERY',
          valuePkr: dto.valuePkr ?? 0,
          expectedCloseAt: dto.expectedCloseAt ? new Date(dto.expectedCloseAt) : null,
          nextStep: dto.nextStep?.trim() || null,
        },
      });
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'FOLLOW_UP_CONVERTED_TO_DEAL',
      entityType: 'Deal',
      entityId: deal.id,
      newValue: {
        sourceTaskId: task.id,
        leadId: deal.leadId,
        title: deal.title,
        stage: deal.stage,
        valuePkr: deal.valuePkr,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return deal;
  }

  async createDeal(
    user: AuthUser,
    dto: CreateDealDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureRepOrManager(user);

    const lead = await this.prisma.lead.findFirst({
      where: { id: dto.leadId, orgId: user.orgId },
      select: { id: true, companyId: true, assignedToId: true },
    });
    if (!lead) {
      throw new NotFoundException(`Lead ${dto.leadId} not found`);
    }
    if (user.role === UserRole.SALES_REP && lead.assignedToId !== user.id) {
      throw new ForbiddenException('You can only create deals for leads assigned to you');
    }

    const created = await this.prisma.deal.create({
      data: {
        orgId: user.orgId,
        leadId: lead.id,
        companyId: lead.companyId,
        ownerId: lead.assignedToId || user.id,
        title: dto.title.trim(),
        stage: dto.stage ?? 'DISCOVERY',
        valuePkr: dto.valuePkr ?? 0,
        expectedCloseAt: dto.expectedCloseAt ? new Date(dto.expectedCloseAt) : null,
        nextStep: dto.nextStep?.trim() || null,
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'DEAL_CREATED',
      entityType: 'Deal',
      entityId: created.id,
      newValue: { leadId: created.leadId, title: created.title, stage: created.stage, valuePkr: created.valuePkr },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return created;
  }

  async updateDeal(
    user: AuthUser,
    id: string,
    dto: UpdateDealDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureRepOrManager(user);

    const existing = await this.prisma.deal.findFirst({
      where: { id, orgId: user.orgId },
    });
    if (!existing) {
      throw new NotFoundException(`Deal ${id} not found`);
    }
    if (user.role === UserRole.SALES_REP && existing.ownerId !== user.id) {
      throw new ForbiddenException('You can only update your own deals');
    }

    const updated = await this.prisma.deal.update({
      where: { id },
      data: {
        ...(dto.stage !== undefined ? { stage: dto.stage } : {}),
        ...(dto.valuePkr !== undefined ? { valuePkr: dto.valuePkr } : {}),
        ...(dto.expectedCloseAt !== undefined
          ? { expectedCloseAt: dto.expectedCloseAt ? new Date(dto.expectedCloseAt) : null }
          : {}),
        ...(dto.nextStep !== undefined ? { nextStep: dto.nextStep } : {}),
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'DEAL_UPDATED',
      entityType: 'Deal',
      entityId: id,
      previousValue: { stage: existing.stage, valuePkr: existing.valuePkr },
      newValue: { stage: updated.stage, valuePkr: updated.valuePkr, nextStep: updated.nextStep },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return updated;
  }

  async getSuppressions(user: AuthUser) {
    this.ensureRepOrManager(user);
    return this.prisma.suppressionEntry.findMany({
      where: { orgId: user.orgId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async addSuppression(
    user: AuthUser,
    dto: CreateSuppressionDto,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.ensureRepOrManager(user);
    const value = dto.value.trim().toLowerCase();
    if (!value) {
      throw new BadRequestException('Suppression value is required');
    }

    const entry = await this.prisma.suppressionEntry.upsert({
      where: {
        orgId_entryType_value: {
          orgId: user.orgId,
          entryType: dto.entryType,
          value,
        },
      },
      update: {
        reason: dto.reason ?? 'OPT_OUT',
        notes: dto.notes?.trim() || null,
      },
      create: {
        orgId: user.orgId,
        entryType: dto.entryType,
        value,
        reason: dto.reason ?? 'OPT_OUT',
        notes: dto.notes?.trim() || null,
        createdById: user.id,
      },
    });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'SUPPRESSION_ADDED',
      entityType: 'SuppressionEntry',
      entityId: entry.id,
      newValue: { entryType: entry.entryType, value: entry.value, reason: entry.reason },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return entry;
  }

  async removeSuppression(
    user: AuthUser,
    id: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const existing = await this.prisma.suppressionEntry.findFirst({
      where: { id, orgId: user.orgId },
    });
    if (!existing) {
      throw new NotFoundException(`SuppressionEntry ${id} not found`);
    }
    await this.prisma.suppressionEntry.delete({ where: { id } });

    await this.auditService.log({
      orgId: user.orgId,
      userId: user.id,
      action: 'SUPPRESSION_REMOVED',
      entityType: 'SuppressionEntry',
      entityId: id,
      previousValue: { entryType: existing.entryType, value: existing.value },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return { deleted: true, id };
  }
}
