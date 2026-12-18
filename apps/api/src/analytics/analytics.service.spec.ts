import { AnalyticsService } from './analytics.service';

describe('AnalyticsService pilot reconciliation', () => {
  const orgId = 'org-a';

  it('compares recorded qualified counts with linked lead rows and marks mismatches for review', async () => {
    const campaigns = [
      { id: 'campaign-a', name: 'Pilot A', status: 'COMPLETED', totalQualified: 3 },
      { id: 'campaign-b', name: 'Pilot B', status: 'FAILED', totalQualified: 2 },
    ];
    const prisma: any = {
      campaign: { findMany: jest.fn().mockResolvedValue(campaigns) },
      lead: {
        groupBy: jest.fn()
          .mockResolvedValueOnce([
            { campaignId: 'campaign-a', _count: { _all: 5 } },
            { campaignId: 'campaign-b', _count: { _all: 1 } },
          ])
          .mockResolvedValueOnce([
            { campaignId: 'campaign-a', _count: { _all: 3 } },
            { campaignId: 'campaign-b', _count: { _all: 1 } },
          ]),
      },
    };
    const service = new AnalyticsService(prisma);

    await expect(service.getPilotReconciliation(orgId)).resolves.toEqual({
      items: [
        {
          campaignId: 'campaign-a',
          campaignName: 'Pilot A',
          campaignStatus: 'COMPLETED',
          recordedQualified: 3,
          linkedLeadCount: 5,
          linkedQualifiedCount: 3,
          variance: 0,
          reconciliationStatus: 'MATCH',
        },
        {
          campaignId: 'campaign-b',
          campaignName: 'Pilot B',
          campaignStatus: 'FAILED',
          recordedQualified: 2,
          linkedLeadCount: 1,
          linkedQualifiedCount: 1,
          variance: -1,
          reconciliationStatus: 'REVIEW',
        },
      ],
    });
    expect(prisma.campaign.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { orgId, deletedAt: null },
      take: 10,
    }));
    expect(prisma.lead.groupBy).toHaveBeenCalledWith(expect.objectContaining({
      by: ['campaignId'],
      where: { orgId, campaignId: { in: ['campaign-a', 'campaign-b'] } },
    }));
    expect(prisma.lead.groupBy).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ leadCategory: { in: ['HOT', 'STRONG'] } }),
    }));
  });

  it('does not flag saved Needs-review leads as a mismatch when 0 qualified are recorded', async () => {
    const prisma: any = {
      campaign: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'campaign-c', name: 'Pilot C', status: 'COMPLETED', totalQualified: 0 },
        ]),
      },
      lead: {
        groupBy: jest.fn()
          .mockResolvedValueOnce([{ campaignId: 'campaign-c', _count: { _all: 1 } }])
          .mockResolvedValueOnce([]),
      },
    };
    const { items } = await new AnalyticsService(prisma).getPilotReconciliation(orgId);

    expect(items[0]).toMatchObject({
      linkedLeadCount: 1,
      linkedQualifiedCount: 0,
      recordedQualified: 0,
      variance: 0,
      reconciliationStatus: 'MATCH',
    });
  });

  it('returns an empty reconciliation without querying leads when there are no campaigns', async () => {
    const prisma: any = {
      campaign: { findMany: jest.fn().mockResolvedValue([]) },
      lead: { groupBy: jest.fn() },
    };
    const service = new AnalyticsService(prisma);

    await expect(service.getPilotReconciliation(orgId)).resolves.toEqual({ items: [] });
    expect(prisma.lead.groupBy).not.toHaveBeenCalled();
  });
});

describe('AnalyticsService dashboard review KPI', () => {
  it('counts only NEEDS_REVIEW leads in awaitingReview', async () => {
    const leadCount = jest.fn().mockResolvedValue(0);
    const prisma: any = {
      company: { count: jest.fn().mockResolvedValue(0) },
      lead: { count: leadCount },
      decisionMaker: { count: jest.fn().mockResolvedValue(0) },
      campaign: { count: jest.fn().mockResolvedValue(0) },
    };
    const service = new AnalyticsService(prisma);

    await service.getDashboard('org-a');

    expect(leadCount).toHaveBeenCalledWith({
      where: { orgId: 'org-a', status: 'NEEDS_REVIEW' },
    });
  });
});
