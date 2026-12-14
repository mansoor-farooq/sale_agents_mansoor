import { LeadStatus, UserRole } from '@prisma/client';
import { LeadsService } from './leads.service';

describe('LeadsService domain approval sales visibility', () => {
  const manager = {
    id: 'u-mgr',
    email: 'manager@infotech.com.pk',
    name: 'Ayesha Siddiqui',
    role: UserRole.SALES_MANAGER,
    orgId: 'org-1',
    isActive: true,
  };

  it('promotes only this company tenant pending leads and records the count', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 2 });
    const companyUpdate = jest.fn().mockResolvedValue({ id: 'company-1', name: 'Example Foods' });
    const audit = { log: jest.fn().mockResolvedValue(undefined) };
    const prisma: any = {
      campaign: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'campaign-org-1',
          stageResults: {
            identity_resolve: {
              domain_review_queue: [{
                company_name: 'Example Foods',
                source_url: 'https://www.wikidata.org/entity/Q12345',
                candidate_scores: [{ candidate_domain: 'example.test' }],
              }],
            },
          },
        }),
      },
      company: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'company-1',
          name: 'Example Foods',
          sourcesLastChecked: {},
        }]),
        update: companyUpdate,
      },
      lead: {
        count: jest.fn().mockResolvedValue(3),
        updateMany,
      },
    };

    const service = new LeadsService(prisma, audit as any, {} as any);
    const result = await service.approveDomainReview(manager, 'campaign-org-1', {
      companyName: 'Example Foods',
      sourceUrl: 'https://www.wikidata.org/entity/Q12345',
      approvedDomain: 'example.test',
      websiteUrl: 'https://www.example.test/about',
      crossReferenceUrl: 'https://registry.example.org/example-foods',
      note: 'Company site and registry cross-reference match',
    });

    expect(result).toEqual(expect.objectContaining({
      existingLeadCount: 3,
      promotedLeadCount: 2,
      salesReady: true,
      requiresEnrichment: false,
    }));
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        orgId: 'org-1',
        companyId: 'company-1',
        status: LeadStatus.NEEDS_REVIEW,
      },
      data: { status: LeadStatus.DISCOVERED },
    });
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
      action: 'DOMAIN_REVIEW_APPROVED',
      newValue: expect.objectContaining({ promotedLeadCount: 2 }),
    }));
  });
});
