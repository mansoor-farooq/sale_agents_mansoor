import { AuthUser } from '@infa/shared-types';
import { NotFoundException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';

describe('CampaignsService tenant boundaries', () => {
  it('does not grant Campaigns access to Sales Rep at the controller boundary', () => {
    const allowed = Reflect.getMetadata(ROLES_KEY, CampaignsController) as UserRole[];
    expect(allowed).toEqual(
      expect.arrayContaining([UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER]),
    );
    expect(allowed).not.toContain(UserRole.SALES_REP);
  });

  const user: AuthUser = {
    id: 'user-a',
    email: 'manager@tenant-a.test',
    name: 'Manager',
    role: 'SALES_MANAGER',
    orgId: 'org-a',
    isActive: true,
  };

  it('scopes campaign details to the authenticated organization', async () => {
    const prisma: any = {
      campaign: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);

    await expect(service.findOne(user, 'campaign-from-org-b')).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.campaign.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'campaign-from-org-b', orgId: 'org-a', deletedAt: null } }),
    );
  });

  it('forces customer campaigns into the sales-only path', async () => {
    const created = {
      id: 'campaign-1',
      orgId: user.orgId,
      userId: user.id,
      icpId: null,
      name: 'Sales run',
      description: null,
      mode: 'INDUSTRY_DISCOVERY',
      status: 'PENDING',
      config: {},
      totalDiscovered: 0,
      totalResearched: 0,
      totalQualified: 0,
      totalFailed: 0,
      startedAt: null,
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const prisma: any = {
      serviceConfig: { findMany: jest.fn().mockResolvedValue([]) },
      savedIcp: { findFirst: jest.fn().mockResolvedValue(null) },
      campaign: {
        create: jest.fn().mockResolvedValue(created),
        update: jest.fn().mockResolvedValue({ ...created, status: 'RUNNING', startedAt: new Date() }),
      },
      agentJobBatch: { create: jest.fn().mockResolvedValue({ id: 'batch-1' }) },
    };
    const service = new CampaignsService(prisma, { log: jest.fn() } as any, undefined);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'queued' }), { status: 200 }),
    );

    try {
      await service.create(user, {
        name: 'Sales run',
        config: {
          includeJobSignals: true,
          sourceLayers: ['A', 'H'],
          city: 'Karachi',
          skip_db_persist: true,
          seed_companies: [{ name: 'Injected' }],
          queries: ['anything'],
          import_rows: [{}],
          fail_at_stage: 'research',
          verifiedOnly: false,
        },
      } as any);

      const stored = prisma.campaign.create.mock.calls[0][0].data.config;
      expect(stored).toMatchObject({ city: 'Karachi', verifiedOnly: true });
      for (const key of ['skip_db_persist', 'seed_companies', 'queries', 'import_rows', 'fail_at_stage']) {
        expect(stored).not.toHaveProperty(key);
      }
    } finally {
      fetchSpy.mockRestore();
    }

    expect(prisma.campaign.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          config: expect.objectContaining({
            salesOnly: true,
            includeJobSignals: false,
            sourceLayers: ['A'],
          }),
        }),
      }),
    );
  });

  it('restarts the agent run on resume', async () => {
    const paused = { id: 'campaign-1', orgId: user.orgId, status: 'PAUSED', mode: 'GEOGRAPHIC', config: {} };
    const prisma: any = {
      campaign: {
        findFirst: jest.fn().mockResolvedValue(paused),
        update: jest.fn().mockResolvedValue({ ...paused, status: 'RUNNING' }),
      },
    };
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    try {
      await service.resume(user, 'campaign-1');
      expect(String(fetchSpy.mock.calls[0][0])).toContain('/internal/campaigns/dispatch');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('keeps a campaign paused when the agent cannot be reached', async () => {
    const paused = { id: 'campaign-1', orgId: user.orgId, status: 'PAUSED', mode: 'GEOGRAPHIC', config: {} };
    const prisma: any = {
      campaign: {
        findFirst: jest.fn().mockResolvedValue(paused),
        update: jest.fn().mockResolvedValue({ ...paused, status: 'RUNNING' }),
      },
    };
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);
    const fetchSpy = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));

    try {
      await expect(service.resume(user, 'campaign-1')).rejects.toThrow('was not resumed');
    } finally {
      fetchSpy.mockRestore();
    }
    expect(prisma.campaign.update).toHaveBeenLastCalledWith({
      where: { id: 'campaign-1' },
      data: { status: 'PAUSED' },
    });
  });
});
