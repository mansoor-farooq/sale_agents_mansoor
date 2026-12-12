import { AuthUser } from '@infa/shared-types';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CampaignsService } from './campaigns.service';

describe('CampaignsService owner-confirmed ICP policy wiring', () => {
  const owner: AuthUser = {
    id: 'owner-1',
    email: 'owner@example.test',
    name: 'Owner',
    role: 'SUPER_ADMIN',
    orgId: 'org-a',
    isActive: true,
  };

  const campaign = {
    id: 'campaign-1',
    orgId: owner.orgId,
    userId: owner.id,
    icpId: null,
    name: 'Karachi FMCG buyer run',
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

  function makePrisma() {
    return {
      suppressionEntry: { findMany: jest.fn().mockResolvedValue([]) },
      serviceConfig: { findMany: jest.fn().mockResolvedValue([]) },
      savedIcp: { findFirst: jest.fn(), update: jest.fn() },
      sourceConfig: {
        upsert: jest.fn().mockResolvedValue({
          isActive: true,
          killSwitch: false,
          permissionStatus: 'APPROVED',
          healthStatus: 'HEALTHY',
        }),
      },
      campaign: {
        create: jest.fn(({ data }: any) => Promise.resolve({ ...campaign, config: data.config })),
        update: jest.fn().mockResolvedValue({ ...campaign, status: 'RUNNING', startedAt: new Date() }),
      },
      agentJobBatch: { create: jest.fn().mockResolvedValue({ id: 'batch-1' }) },
    } as any;
  }

  it('snapshots and dispatches only a validated owner-confirmed policy', async () => {
    const prisma = makePrisma();
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    let dispatch: any;

    try {
      await service.create(owner, {
        name: campaign.name,
        config: {
          city: 'Karachi',
          enableWikidata: true,
          icp_policy: {
            id: 'karachi-fmcg-v3',
            version: 3,
            confirmed: true,
            cities: ['Karachi'],
            industries: ['tea', 'food', 'FMCG'],
            business_types: [],
            target_services: ['FBR_INVOICING', 'WMS', 'ORDER_BOOKING'],
            operational_terms: ['manufacturing', 'distribution'],
          },
        },
      } as any);
      dispatch = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    } finally {
      fetchSpy.mockRestore();
    }

    expect(prisma.savedIcp.findFirst).not.toHaveBeenCalled();
    expect(prisma.savedIcp.update).not.toHaveBeenCalled();
    expect(prisma.campaign.create.mock.calls[0][0].data.config.icp_policy).toEqual({
      id: 'karachi-fmcg-v3',
      version: 3,
      confirmed: true,
      cities: ['Karachi'],
      industries: ['tea', 'food', 'FMCG'],
      business_types: [],
      target_services: ['FBR_INVOICING', 'WMS', 'ORDER_BOOKING'],
      operational_terms: ['manufacturing', 'distribution'],
    });
    expect(dispatch.config.icp_policy.id).toBe('karachi-fmcg-v3');
    expect(dispatch.config.icp_policy.confirmed).toBe(true);
  });

  it('rejects malformed or unconfirmed policies before any campaign write', async () => {
    const prisma = makePrisma();
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);

    await expect(
      service.create(owner, {
        name: 'Invalid policy run',
        config: { icp_policy: { id: 'x', version: 1, confirmed: false } },
      } as any),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.campaign.create).not.toHaveBeenCalled();
  });

  it('does not let a sales manager submit an owner-confirmed policy', async () => {
    const prisma = makePrisma();
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);
    const manager = { ...owner, role: 'SALES_MANAGER' } as AuthUser;

    await expect(
      service.create(manager, {
        name: 'Manager policy run',
        config: { icp_policy: { id: 'x', version: 1, confirmed: true } },
      } as any),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.campaign.create).not.toHaveBeenCalled();
  });
});
