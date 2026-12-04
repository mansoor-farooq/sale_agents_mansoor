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
      expect.objectContaining({ where: { id: 'campaign-from-org-b', orgId: 'org-a' } }),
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
        },
      } as any);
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
});
