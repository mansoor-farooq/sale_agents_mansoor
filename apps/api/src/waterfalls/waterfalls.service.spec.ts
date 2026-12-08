import { UserRole } from '@prisma/client';
import { WaterfallsService } from './waterfalls.service';

describe('WaterfallsService', () => {
  const admin = {
    id: 'u-admin',
    email: 'super@infotech.com.pk',
    name: 'Tariq Mahmood',
    role: UserRole.SUPER_ADMIN,
    orgId: 'org-1',
    isActive: true,
  };

  it('auto-increments version and deactivates prior active definition', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const create = jest.fn().mockResolvedValue({
      id: 'wf-2',
      code: 'EMAIL_WF',
      version: 2,
      targetField: 'businessEmail',
      stopCriteria: 'VERIFIED',
    });
    const prisma: any = {
      waterfallDefinition: {
        findFirst: jest.fn().mockResolvedValue({ version: 1 }),
        updateMany,
        create,
      },
      $transaction: jest.fn((fn: any) => fn(prisma)),
    };
    const audit: any = { log: jest.fn() };
    const svc = new WaterfallsService(prisma, audit);

    const created = await svc.createDefinition(admin, {
      code: 'email_wf',
      name: 'Email Waterfall',
      targetField: 'businessEmail',
      steps: [{ order: 1, sourceCode: 'LAYER_G_WEBSITE', costCredits: 1 }],
    });

    expect(created.version).toBe(2);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'WATERFALL_CREATED' }),
    );
  });

  it('executes dry-run preview with zero credit spend and records field provenance', async () => {
    const createRun = jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'run-1', ...data }));
    const prisma: any = {
      waterfallDefinition: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'wf-1',
          orgId: 'org-1',
          code: 'EMAIL_WF',
          version: 1,
          targetField: 'businessEmail',
          stopCriteria: 'VERIFIED',
          maxCreditsPerRun: 10,
          steps: [
            { order: 1, sourceCode: 'LAYER_G_WEBSITE', condition: 'IF_MISSING', costCredits: 1 },
            { order: 2, sourceCode: 'LAYER_I_B2B', condition: 'IF_MISSING', costCredits: 5 },
          ],
        }),
      },
      company: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'comp-1',
            name: 'MediCore Pharma',
            mainEmail: null,
            mainPhone: null,
            techStackSignals: [],
            industry: 'Pharmaceuticals',
            city: 'Karachi',
            decisionMakers: [{ businessEmail: 'cto@medicore.pk', emailStatus: 'VERIFIED' }],
          },
        ]),
      },
      sourceConfig: { findMany: jest.fn().mockResolvedValue([]) },
      providerBudget: { findMany: jest.fn().mockResolvedValue([]) },
      enrichmentRun: { create: createRun },
    };
    const audit: any = { log: jest.fn() };
    const svc = new WaterfallsService(prisma, audit);

    const run = await svc.executeSample(admin, 'wf-1', { sampleSize: 1 }, true);
    expect(run.isDryRun).toBe(true);
    expect(run.totalCreditsUsed).toBe(0);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'WATERFALL_DRY_RUN' }),
    );
  });

  it('updates only the provider budget that received a charged hit', async () => {
    const createRun = jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'run-2', ...data }));
    const updateBudget = jest.fn().mockResolvedValue({});
    const prisma: any = {
      waterfallDefinition: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'wf-2',
          orgId: 'org-1',
          code: 'EMAIL_WF',
          version: 1,
          targetField: 'businessEmail',
          stopCriteria: 'VERIFIED',
          maxCreditsPerRun: 10,
          steps: [{ order: 1, sourceCode: 'LAYER_G_WEBSITE', condition: 'IF_MISSING', costCredits: 1 }],
        }),
      },
      company: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'comp-2',
            name: 'Example Manufacturing',
            mainEmail: null,
            mainPhone: null,
            techStackSignals: [],
            industry: 'Manufacturing',
            city: 'Karachi',
            decisionMakers: [{ businessEmail: null, emailStatus: 'UNVERIFIED' }],
          },
        ]),
      },
      sourceConfig: {
        findMany: jest.fn().mockResolvedValue([
          {
            code: 'LAYER_G_WEBSITE',
            isActive: true,
            killSwitch: false,
            permissionStatus: 'APPROVED',
            healthStatus: 'HEALTHY',
            reliabilityScore: 0.95,
          },
        ]),
      },
      providerBudget: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'budget-used', sourceCode: 'LAYER_G_WEBSITE', usedCredits: 0, monthlyLimitCredits: 10 },
          { id: 'budget-unused', sourceCode: 'LAYER_I_B2B', usedCredits: 4, monthlyLimitCredits: 10 },
        ]),
        update: updateBudget,
      },
      enrichmentRun: { create: createRun },
    };
    const audit: any = { log: jest.fn() };
    const svc = new WaterfallsService(prisma, audit);

    const run = await svc.executeSample(admin, 'wf-2', { sampleSize: 1 }, false);

    expect(run.totalCreditsUsed).toBe(1);
    expect(updateBudget).toHaveBeenCalledTimes(1);
    expect(updateBudget).toHaveBeenCalledWith({
      where: { id: 'budget-used' },
      data: { usedCredits: 1, usedCallsToday: { increment: 1 } },
    });
  });

  it('never marks simulated waterfall field logs as VERIFIED', async () => {
    const createRun = jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'run-3', ...data }));
    const prisma: any = {
      waterfallDefinition: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'wf-3',
          orgId: 'org-1',
          code: 'EMAIL_WF',
          version: 1,
          targetField: 'businessEmail',
          stopCriteria: 'VERIFIED',
          maxCreditsPerRun: 10,
          steps: [{ order: 1, sourceCode: 'LAYER_G_WEBSITE', condition: 'IF_MISSING', costCredits: 1 }],
        }),
      },
      company: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'comp-3',
            name: 'Preview Co',
            mainEmail: null,
            mainPhone: null,
            techStackSignals: [],
            industry: 'FMCG',
            city: 'Karachi',
            decisionMakers: [{ businessEmail: null, emailStatus: 'UNVERIFIED' }],
          },
        ]),
      },
      sourceConfig: {
        findMany: jest.fn().mockResolvedValue([
          {
            code: 'LAYER_G_WEBSITE',
            isActive: true,
            killSwitch: false,
            permissionStatus: 'APPROVED',
            healthStatus: 'HEALTHY',
            reliabilityScore: 0.95,
          },
        ]),
      },
      providerBudget: { findMany: jest.fn().mockResolvedValue([]) },
      enrichmentRun: { create: createRun },
    };
    const audit: any = { log: jest.fn() };
    const svc = new WaterfallsService(prisma, audit);

    await svc.executeSample(admin, 'wf-3', { sampleSize: 1 }, true);
    const createdPayload = createRun.mock.calls[0][0].data;
    expect(createdPayload.fieldLogs.create[0].qualityStatus).toBe('PREVIEW');
    expect(createdPayload.fieldLogs.create[0].qualityStatus).not.toBe('VERIFIED');
  });
});
