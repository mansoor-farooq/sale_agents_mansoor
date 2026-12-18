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

  it('filters legacy policy blocks without hiding persisted failures or linked leads', async () => {
    const errorLog = [{ stage: 'COMPLETED', error: 'Could not save company' }];
    const campaign = {
      id: 'campaign-1', _count: { leads: 4 }, errorLog,
      runSummary: { savedLeads: 2, saveFailures: 2, providerProblems: { gemini: 'BLOCKED', zerobounce: 'BLOCKED', osm: 'ERROR' } },
    };
    const prisma = {
      campaign: { findFirst: jest.fn().mockResolvedValue(campaign) },
      lead: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new CampaignsService(prisma as never, {} as never);
    const result = await service.findOne(user, campaign.id);

    expect(result._count.leads).toBe(4);
    expect(result.runSummary).toMatchObject({ savedLeads: 2, saveFailures: 2, providerProblems: { osm: 'ERROR' }, errorLog });
    expect(result.runSummary?.providerProblems).not.toHaveProperty('gemini');
    expect(result.runSummary?.providerProblems).not.toHaveProperty('zerobounce');
  });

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
      suppressionEntry: { findMany: jest.fn().mockResolvedValue([]) },
      serviceConfig: { findMany: jest.fn().mockResolvedValue([]) },
      savedIcp: { findFirst: jest.fn().mockResolvedValue(null) },
      campaign: {
        create: jest.fn().mockResolvedValue(created),
        update: jest.fn().mockResolvedValue({ ...created, status: 'RUNNING', startedAt: new Date() }),
      },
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

  it('snapshots the selected organization ICP into agent qualification config', async () => {
    const savedIcp = {
      id: 'icp-a', updatedAt: new Date('2026-12-10T00:00:00.123Z'),
      industries: ['Manufacturing'], cities: ['Karachi'], businessTypes: ['Distributor'],
      targetServices: ['ERP'], buyingSignals: ['manual inventory'],
    };
    const campaign = {
      id: 'campaign-1', orgId: user.orgId, userId: user.id, icpId: savedIcp.id,
      name: 'ICP test', description: null, mode: 'INDUSTRY_DISCOVERY', status: 'PENDING', config: {},
      totalDiscovered: 0, totalResearched: 0, totalQualified: 0, totalFailed: 0,
      startedAt: null, completedAt: null, createdAt: new Date(), updatedAt: new Date(),
    };
    const prisma: any = {
      suppressionEntry: { findMany: jest.fn().mockResolvedValue([]) },
      serviceConfig: { findMany: jest.fn().mockResolvedValue([]) },
      savedIcp: {
        findFirst: jest.fn().mockResolvedValue(savedIcp),
        update: jest.fn().mockResolvedValue(savedIcp),
      },
      campaign: {
        create: jest.fn(({ data }: any) => Promise.resolve({ ...campaign, config: data.config })),
        update: jest.fn().mockResolvedValue({ ...campaign, status: 'RUNNING', startedAt: new Date() }),
      },
    };
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    try {
      await service.create(user, { name: 'ICP test', icpId: savedIcp.id } as any);
      expect(prisma.campaign.create.mock.calls[0][0].data.config.icp_policy).toEqual({
        id: savedIcp.id,
        version: savedIcp.updatedAt.getTime(),
        confirmed: true,
        industries: savedIcp.industries,
        cities: savedIcp.cities,
        business_types: savedIcp.businessTypes,
        target_services: savedIcp.targetServices,
        operational_terms: savedIcp.buyingSignals,
      });
      const dispatch = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
      expect(dispatch.config.icp_policy.id).toBe(savedIcp.id);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('restarts the agent run on resume', async () => {
    const paused = { id: 'campaign-1', orgId: user.orgId, status: 'PAUSED', mode: 'GEOGRAPHIC', config: {} };
    const prisma: any = {
      suppressionEntry: { findMany: jest.fn().mockResolvedValue([]) },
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
      suppressionEntry: { findMany: jest.fn().mockResolvedValue([]) },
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

  it('dispatches only organization-scoped suppression entries intact', async () => {
    const suppressionEntries = [{ entryType: 'DOMAIN', value: 'example.test', reason: null }];
    const campaign = {
      id: 'campaign-e2', orgId: user.orgId, userId: user.id, icpId: null,
      name: 'E2 test', description: null, mode: 'INDUSTRY_DISCOVERY', status: 'PENDING', config: {},
      totalDiscovered: 0, totalResearched: 0, totalQualified: 0, totalFailed: 0,
      startedAt: null, completedAt: null, createdAt: new Date(), updatedAt: new Date(),
    };
    const prisma: any = {
      suppressionEntry: { findMany: jest.fn().mockResolvedValue(suppressionEntries) },
      campaign: {
        create: jest.fn().mockResolvedValue(campaign),
        update: jest.fn().mockResolvedValue({ ...campaign, status: 'RUNNING' }),
      },
    };
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    try {
      await service.create(user, { name: 'E2 test' } as any);
      expect(prisma.suppressionEntry.findMany).toHaveBeenCalledWith({
        where: { orgId: user.orgId },
        select: { entryType: true, value: true, reason: true },
      });
      const dispatch = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
      expect(dispatch.exclusionEntries).toEqual(suppressionEntries);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('normalizes public-source opt-ins and provisions only missing rows for this organization', async () => {
    const campaign = {
      id: 'campaign-public', orgId: user.orgId, userId: user.id, icpId: null,
      name: 'Public source test', description: null, mode: 'INDUSTRY_DISCOVERY', status: 'PENDING', config: {},
      totalDiscovered: 0, totalResearched: 0, totalQualified: 0, totalFailed: 0,
      startedAt: null, completedAt: null, createdAt: new Date(), updatedAt: new Date(),
    };
    const prisma: any = {
      sourceConfig: {
        upsert: jest.fn(({ create }: any) => Promise.resolve({
          ...create, retryAfterAt: null, circuitOpenUntil: null,
        })),
      },
      suppressionEntry: { findMany: jest.fn().mockResolvedValue([]) },
      campaign: {
        create: jest.fn(({ data }: any) => Promise.resolve({ ...campaign, config: data.config })),
        update: jest.fn().mockResolvedValue({ ...campaign, status: 'RUNNING' }),
      },
    };
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    try {
      await service.create(user, {
        name: 'Public source test',
        config: { enableOsm: true, enable_wikidata: true, sourceLayers: ['A', 'J', 'L'] },
      } as any);

      expect(prisma.sourceConfig.upsert).toHaveBeenCalledTimes(2);
      expect(prisma.sourceConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
        where: { code_orgId: { code: 'LAYER_J_OSM', orgId: user.orgId } },
        update: {},
        create: expect.objectContaining({ orgId: user.orgId, code: 'LAYER_J_OSM', isActive: true }),
      }));
      expect(prisma.sourceConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
        where: { code_orgId: { code: 'LAYER_L_WIKIDATA', orgId: user.orgId } },
        update: {},
        create: expect.objectContaining({ orgId: user.orgId, code: 'LAYER_L_WIKIDATA', isActive: true }),
      }));
      const stored = prisma.campaign.create.mock.calls[0][0].data.config;
      expect(stored).toMatchObject({ enableOsm: true, enableWikidata: true, sourceLayers: ['A', 'J', 'L'] });
      const dispatch = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
      expect(dispatch.config).toMatchObject({ enableOsm: true, enableWikidata: true, sourceLayers: ['A', 'J', 'L'] });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('does not opt in from non-boolean values and keeps optional sources disabled by default', async () => {
    const campaign = {
      id: 'campaign-default', orgId: user.orgId, userId: user.id, icpId: null,
      name: 'Default source test', description: null, mode: 'INDUSTRY_DISCOVERY', status: 'PENDING', config: {},
      totalDiscovered: 0, totalResearched: 0, totalQualified: 0, totalFailed: 0,
      startedAt: null, completedAt: null, createdAt: new Date(), updatedAt: new Date(),
    };
    const prisma: any = {
      sourceConfig: { upsert: jest.fn() },
      suppressionEntry: { findMany: jest.fn().mockResolvedValue([]) },
      campaign: {
        create: jest.fn(({ data }: any) => Promise.resolve({ ...campaign, config: data.config })),
        update: jest.fn().mockResolvedValue({ ...campaign, status: 'RUNNING' }),
      },
    };
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    try {
      await service.create(user, {
        name: 'Default source test', config: { enableOsm: 'true', enableWikidata: 1 },
      } as any);
      expect(prisma.sourceConfig.upsert).not.toHaveBeenCalled();
      expect(prisma.campaign.create.mock.calls[0][0].data.config).toMatchObject({
        enableOsm: false, enableWikidata: false, sourceLayers: ['A', 'B', 'C', 'E', 'F', 'G'],
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('keeps a public-source campaign pending and warns without dispatch when the tenant killed the source', async () => {
    const campaign = {
      id: 'campaign-blocked', orgId: user.orgId, userId: user.id, icpId: null,
      name: 'Blocked source test', description: null, mode: 'INDUSTRY_DISCOVERY', status: 'PENDING', config: {},
      totalDiscovered: 0, totalResearched: 0, totalQualified: 0, totalFailed: 0,
      startedAt: null, completedAt: null, createdAt: new Date(), updatedAt: new Date(),
    };
    const prisma: any = {
      sourceConfig: {
        upsert: jest.fn().mockResolvedValue({
          orgId: user.orgId,
          code: 'LAYER_J_OSM',
          isActive: true,
          killSwitch: true,
          permissionStatus: 'APPROVED',
          healthStatus: 'HEALTHY',
          retryAfterAt: null,
          circuitOpenUntil: null,
        }),
      },
      suppressionEntry: { findMany: jest.fn() },
      campaign: { create: jest.fn(({ data }: any) => Promise.resolve({ ...campaign, config: data.config })) },
    };
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    try {
      const result = await service.create(user, {
        name: 'Blocked source test', config: { enableOsm: true },
      } as any);
      expect(result.campaign.status).toBe('PENDING');
      expect(result.agentDispatchWarning).toContain('administrator kill switch is active');
      expect(prisma.sourceConfig.upsert).toHaveBeenCalledWith(expect.objectContaining({
        where: { code_orgId: { code: 'LAYER_J_OSM', orgId: user.orgId } },
        update: {},
      }));
      expect(prisma.suppressionEntry.findMany).not.toHaveBeenCalled();
      expect(prisma.campaign.update).toBeUndefined();
      // batch creation removed — campaigns store run data directly
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('strips Google Places flags and layer K before campaign persistence and dispatch', async () => {
    const campaign = {
      id: 'campaign-free-only', orgId: user.orgId, userId: user.id, icpId: null,
      name: 'Free-only campaign', description: null, mode: 'INDUSTRY_DISCOVERY', status: 'PENDING', config: {},
      totalDiscovered: 0, totalResearched: 0, totalQualified: 0, totalFailed: 0,
      startedAt: null, completedAt: null, createdAt: new Date(), updatedAt: new Date(),
    };
    const prisma: any = {
      sourceConfig: { upsert: jest.fn() },
      suppressionEntry: { findMany: jest.fn().mockResolvedValue([]) },
      campaign: {
        create: jest.fn(({ data }: any) => Promise.resolve({ ...campaign, config: data.config })),
        update: jest.fn().mockResolvedValue({ ...campaign, status: 'RUNNING' }),
      },
    };
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    try {
      await service.create(user, {
        name: 'Free-only campaign',
        config: {
          enableGooglePlaces: true,
          enable_google_places: true,
          sourceLayers: ['A', 'K', 'B'],
        },
      } as any);

      const storedConfig = prisma.campaign.create.mock.calls[0][0].data.config;
      expect(storedConfig.sourceLayers).toEqual(['A', 'B']);
      expect(storedConfig).not.toHaveProperty('enableGooglePlaces');
      expect(storedConfig).not.toHaveProperty('enable_google_places');
      expect(prisma.sourceConfig.upsert).not.toHaveBeenCalled();
      const dispatch = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
      expect(dispatch.config.sourceLayers).toEqual(['A', 'B']);
      expect(dispatch.config).not.toHaveProperty('enableGooglePlaces');
      expect(dispatch.config).not.toHaveProperty('enable_google_places');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('strips legacy Google Places settings when resuming a stored campaign', async () => {
    const paused = {
      id: 'campaign-legacy-google-places', orgId: user.orgId, userId: user.id,
      status: 'PAUSED', mode: 'GEOGRAPHIC',
      config: {
        enableGooglePlaces: true,
        enable_google_places: true,
        sourceLayers: ['A', 'K', 'B'],
      },
    };
    const prisma: any = {
      sourceConfig: { upsert: jest.fn() },
      suppressionEntry: { findMany: jest.fn().mockResolvedValue([]) },
      campaign: {
        findFirst: jest.fn().mockResolvedValue(paused),
        update: jest.fn().mockResolvedValue({ ...paused, status: 'RUNNING' }),
      },
    };
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    try {
      await service.resume(user, paused.id);
      const dispatch = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
      expect(dispatch.config.sourceLayers).toEqual(['A', 'B']);
      expect(dispatch.config).not.toHaveProperty('enableGooglePlaces');
      expect(dispatch.config).not.toHaveProperty('enable_google_places');
      expect(prisma.sourceConfig.upsert).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('derives smart discovery modes and quality settings from campaign inputs', async () => {
    const campaign = {
      id: 'campaign-smart', orgId: user.orgId, userId: user.id, icpId: null,
      name: 'Smart campaign', description: null, mode: 'SERVICE_OPPORTUNITY', status: 'PENDING', config: {},
      totalDiscovered: 0, totalResearched: 0, totalQualified: 0, totalFailed: 0,
      startedAt: null, completedAt: null, createdAt: new Date(), updatedAt: new Date(),
    };
    const prisma: any = {
      serviceConfig: { findMany: jest.fn().mockResolvedValue([{ code: 'ORDER_BOOKING_SALES_AUTOMATION' }]) },
      suppressionEntry: { findMany: jest.fn().mockResolvedValue([]) },
      campaign: {
        create: jest.fn(({ data }: any) => Promise.resolve({ ...campaign, config: data.config })),
        update: jest.fn().mockResolvedValue({ ...campaign, status: 'RUNNING' }),
      },
    };
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    try {
      await service.create(user, {
        name: 'Smart campaign',
        mode: 'SOURCE_IMPORT',
        config: {
          discoveryModes: ['SOURCE_IMPORT'],
          serviceCodes: ['ORDER_BOOKING_SALES_AUTOMATION'],
          country: 'Pakistan',
          provinces: ['Sindh'],
          cities: ['Karachi'],
          industry: 'FMCG',
          qualityProfile: 'BEST_QUALITY',
        },
      } as any);

      const stored = prisma.campaign.create.mock.calls[0][0].data;
      expect(stored.mode).toBe('SERVICE_OPPORTUNITY');
      expect(stored.config.discoveryModes).toEqual([
        'SERVICE_OPPORTUNITY',
        'GEOGRAPHIC',
        'INDUSTRY_DISCOVERY',
      ]);
      expect(stored.config.qualityProfile).toBe('BEST_QUALITY');
      expect(stored.config.maxCompanies).toBe(25);
      expect(stored.config.require80Accuracy).toBe(true);
      expect(stored.config.aiPreVerify).toBe(true);
      expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)).config.discoveryModes).toEqual(
        stored.config.discoveryModes,
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
