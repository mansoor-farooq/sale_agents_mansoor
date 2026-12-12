import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { WorkbenchService, matchSuppressionReasons } from './workbench.service';

describe('WorkbenchService & Suppression Enforcement', () => {
  const rep = {
    id: 'u-rep',
    email: 'sales@infotech.com.pk',
    name: 'Hamza Khan',
    role: UserRole.SALES_REP,
    orgId: 'org-1',
    isActive: true,
  };

  it('blocks RESEARCHER from accessing sales workbench', async () => {
    const svc = new WorkbenchService({} as any, { log: jest.fn() } as any);
    await expect(
      svc.getDailyWorkbench({ ...rep, role: UserRole.RESEARCHER }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('returns recent completed follow-ups scoped to the current rep', async () => {
    const completedTask = {
      id: 'task-done', status: 'COMPLETED', assignedToId: rep.id,
      lead: { id: 'lead-1', company: { id: 'company-1', name: 'Example Co', city: null } },
    };
    const prisma: any = {
      salesTask: {
        findMany: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([completedTask]),
        count: jest.fn().mockResolvedValue(1),
      },
      lead: { findMany: jest.fn().mockResolvedValue([]) },
      deal: { findMany: jest.fn().mockResolvedValue([]) },
      leadNote: { findMany: jest.fn().mockResolvedValue([]) },
      suppressionEntry: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const svc = new WorkbenchService(prisma, { log: jest.fn() } as any);

    const result = await svc.getDailyWorkbench(rep);

    expect(result.completedTasks).toEqual([completedTask]);
    expect(prisma.salesTask.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({
        orgId: rep.orgId,
        status: { in: ['COMPLETED', 'CONVERTED'] },
        assignedToId: rep.id,
      }),
      take: 25,
    }));
  });

  it('matches domain, email, and phone suppressions accurately', () => {
    const reasons = matchSuppressionReasons(
      {
        company: { id: 'c1', name: 'OptedOut Co', domain: 'optedout.pk', mainEmail: null, mainPhone: null },
        decisionMakers: [{ decisionMaker: { businessEmail: 'cto@optedout.pk', workPhone: null, businessMobile: null } }],
      },
      [
        { entryType: 'DOMAIN', value: 'optedout.pk', reason: 'OPT_OUT' },
        { entryType: 'EMAIL', value: 'other@x.pk', reason: 'BOUNCED' },
      ],
    );
    expect(reasons).toEqual(['Domain optedout.pk (OPT_OUT)']);
  });

  it('converts a completed follow-up into one organization-linked deal', async () => {
    const task = {
      id: 'task-1', orgId: rep.orgId, leadId: 'lead-1', assignedToId: rep.id,
      status: 'COMPLETED', title: 'Discuss the ERP requirement',
    };
    const lead = { id: 'lead-1', orgId: rep.orgId, companyId: 'company-1', assignedToId: rep.id };
    const deal = { id: 'deal-1', leadId: lead.id, companyId: lead.companyId, ownerId: rep.id, title: 'ERP opportunity' };
    const tx = {
      salesTask: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      deal: { create: jest.fn().mockResolvedValue(deal) },
    };
    const prisma: any = {
      salesTask: { findFirst: jest.fn().mockResolvedValue(task) },
      lead: { findFirst: jest.fn().mockResolvedValue(lead) },
      $transaction: jest.fn((callback: (value: typeof tx) => unknown) => callback(tx)),
    };
    const audit = { log: jest.fn().mockResolvedValue(undefined) };
    const svc = new WorkbenchService(prisma, audit as any);

    await expect(svc.convertCompletedTaskToDeal(rep, task.id, { title: deal.title })).resolves.toBe(deal);

    expect(prisma.salesTask.findFirst).toHaveBeenCalledWith({ where: { id: task.id, orgId: rep.orgId } });
    expect(prisma.lead.findFirst).toHaveBeenCalledWith({
      where: { id: lead.id, orgId: rep.orgId },
      select: { id: true, companyId: true, assignedToId: true },
    });
    expect(tx.salesTask.updateMany).toHaveBeenCalledWith({
      where: { id: task.id, orgId: rep.orgId, status: 'COMPLETED' },
      data: { status: 'CONVERTED' },
    });
    expect(tx.deal.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: rep.orgId,
        leadId: lead.id,
        companyId: lead.companyId,
        ownerId: rep.id,
        title: deal.title,
        stage: 'DISCOVERY',
        valuePkr: 0,
      }),
    });
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
      orgId: rep.orgId,
      action: 'FOLLOW_UP_CONVERTED_TO_DEAL',
      entityId: deal.id,
      newValue: expect.objectContaining({ sourceTaskId: task.id, leadId: lead.id }),
    }));
  });

  it('rejects converting a follow-up that is not completed', async () => {
    const prisma: any = {
      salesTask: { findFirst: jest.fn().mockResolvedValue({ id: 'task-1', orgId: rep.orgId, status: 'OPEN' }) },
      lead: { findFirst: jest.fn() },
      deal: { create: jest.fn() },
    };
    const svc = new WorkbenchService(prisma, { log: jest.fn() } as any);

    await expect(
      svc.convertCompletedTaskToDeal(rep, 'task-1', { title: 'Opportunity' }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.lead.findFirst).not.toHaveBeenCalled();
    expect(prisma.deal.create).not.toHaveBeenCalled();
  });

  it('prevents a rep from converting another rep\'s completed follow-up', async () => {
    const prisma: any = {
      salesTask: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'task-1', orgId: rep.orgId, status: 'COMPLETED', assignedToId: 'u-other', leadId: 'lead-1',
        }),
      },
      lead: { findFirst: jest.fn() },
      deal: { create: jest.fn() },
    };
    const svc = new WorkbenchService(prisma, { log: jest.fn() } as any);

    await expect(
      svc.convertCompletedTaskToDeal(rep, 'task-1', { title: 'Opportunity' }),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.lead.findFirst).not.toHaveBeenCalled();
    expect(prisma.deal.create).not.toHaveBeenCalled();
  });

  it('does not create a second deal when another request already claimed conversion', async () => {
    const task = { id: 'task-1', orgId: rep.orgId, leadId: 'lead-1', assignedToId: rep.id, status: 'COMPLETED' };
    const tx = {
      salesTask: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      deal: { create: jest.fn() },
    };
    const prisma: any = {
      salesTask: { findFirst: jest.fn().mockResolvedValue(task) },
      lead: { findFirst: jest.fn().mockResolvedValue({ id: 'lead-1', orgId: rep.orgId, companyId: 'company-1' }) },
      $transaction: jest.fn((callback: (value: typeof tx) => unknown) => callback(tx)),
    };
    const svc = new WorkbenchService(prisma, { log: jest.fn() } as any);

    await expect(
      svc.convertCompletedTaskToDeal(rep, task.id, { title: 'Opportunity' }),
    ).rejects.toThrow(BadRequestException);
    expect(tx.deal.create).not.toHaveBeenCalled();
  });
});
