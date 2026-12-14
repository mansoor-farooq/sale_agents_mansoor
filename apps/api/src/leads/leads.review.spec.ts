import { BadRequestException } from '@nestjs/common';
import { LeadStatus, UserRole } from '@prisma/client';
import { LeadsService } from './leads.service';

describe('LeadsService Review Queue & Explanation', () => {
  const manager = {
    id: 'u-mgr',
    email: 'manager@infotech.com.pk',
    name: 'Ayesha Siddiqui',
    role: UserRole.SALES_MANAGER,
    orgId: 'org-1',
    isActive: true,
  };

  it('returns review leads with reasons and detects same-domain duplicate company pairs', async () => {
    const prisma: any = {
      lead: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'lead-1',
            leadScore: 48,
            company: { id: 'c1', name: 'Acme', domain: 'acme.pk', website: 'https://other.pk', city: 'Karachi', industry: 'IT', mainPhone: null },
            evidences: [],
          },
        ]),
      },
      company: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'c1', name: 'Acme Pvt', normalizedName: 'acme', domain: 'acme.pk', mainPhone: null, city: 'Karachi', industry: 'IT', _count: { leads: 1, decisionMakers: 1 } },
          { id: 'c2', name: 'Acme Ltd', normalizedName: 'acme', domain: 'acme.pk', mainPhone: null, city: 'Karachi', industry: 'IT', _count: { leads: 0, decisionMakers: 0 } },
        ]),
      },
      campaign: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const svc = new LeadsService(prisma, { log: jest.fn() } as any, {} as any);
    const res = await svc.getReviewQueue(manager);
    expect(res.reviewLeads).toHaveLength(1);
    expect(res.reviewLeads[0].reviewReasons).toEqual(
      expect.arrayContaining(['Missing supporting evidence', 'Domain vs website mismatch']),
    );
    expect(res.duplicatePairs).toHaveLength(1);
    expect(res.duplicatePairs[0].reason).toBe('SAME_DOMAIN');
  });

  it('requires resolutionNote and logs LEAD_REVIEW_RESOLVED on resolveReview', async () => {
    const updateMock = jest.fn().mockResolvedValue({ id: 'lead-1', status: LeadStatus.APPROVED });
    const noteCreateMock = jest.fn().mockResolvedValue({});
    const auditMock = { log: jest.fn() };
    const prisma: any = {
      lead: {
        findFirst: jest.fn().mockResolvedValue({ id: 'lead-1', orgId: 'org-1', status: LeadStatus.NEEDS_REVIEW }),
        update: updateMock,
      },
      leadNote: { create: noteCreateMock },
      $transaction: jest.fn((fn: any) => fn(prisma)),
    };
    const svc = new LeadsService(prisma, auditMock as any, {} as any);

    await expect(
      svc.resolveReview(manager, 'lead-1', { decision: 'APPROVE', resolutionNote: 'x' }),
    ).rejects.toThrow(BadRequestException);

    const out = await svc.resolveReview(manager, 'lead-1', {
      decision: 'APPROVE',
      resolutionNote: 'Verified domain and FBR NTN manually',
    });
    expect(out.status).toBe(LeadStatus.APPROVED);
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'LEAD_REVIEW_RESOLVED' }),
    );
  });

  it('returns only structured domain reviews from the current tenant jobs', async () => {
    const campaignFindMany = jest.fn().mockImplementation(async (args: any) => {
      expect(args.where.orgId).toBe('org-1');
      expect(args.where.status.in).toEqual(expect.arrayContaining(['COMPLETED', 'FAILED']));
      return [
        {
          id: 'campaign-1',
          stageResults: {
            identity_resolve: {
              domain_review_queue: [
                {
                  company_name: 'Example Foods',
                  source: 'LAYER_L_WIKIDATA',
                  source_url: 'https://www.wikidata.org/entity/Q12345',
                  status: 'UNKNOWN',
                  approval_status: 'PENDING_REVIEW',
                  candidate_scores: [{ candidate_domain: 'example.test', score: 12 }],
                  reasons: ['insufficient_first_party_evidence'],
                },
                { company_name: '', source: 'LAYER_L_WIKIDATA' },
              ],
            },
          },
        },
      ];
    });
    const prisma: any = {
      lead: { findMany: jest.fn().mockResolvedValue([]) },
      company: { findMany: jest.fn().mockResolvedValue([]) },
      campaign: { findMany: campaignFindMany },
    };
    const svc = new LeadsService(prisma, { log: jest.fn() } as any, {} as any);

    const res = await svc.getReviewQueue(manager);

    expect(res.domainReviews).toEqual([
      expect.objectContaining({
        jobId: 'campaign-1',
        campaignId: 'campaign-1',
        companyName: 'Example Foods',
        status: 'UNKNOWN',
        approvalStatus: 'PENDING_REVIEW',
        sourceUrl: 'https://www.wikidata.org/entity/Q12345',
        reasons: ['insufficient_first_party_evidence'],
      }),
    ]);
  });

  it('approves a queued domain with first-party and cross-reference evidence', async () => {
    const companyUpdate = jest.fn().mockResolvedValue({
      id: 'company-1',
      name: 'Example Foods',
      domain: 'example.test',
      website: 'https://example.test/about',
      hasWebsite: true,
      sourcesLastChecked: { domainReview: { status: 'APPROVED' } },
    });
    const auditMock = { log: jest.fn().mockResolvedValue(undefined) };
    const prisma: any = {
      campaign: {
        findFirst: jest.fn().mockImplementation(async (args: any) => {
          expect(args.where).toEqual({ id: 'campaign-org-1', orgId: 'org-1', deletedAt: null });
          return {
            id: 'campaign-org-1',
            stageResults: {
              identity_resolve: {
                domain_review_queue: [{
                  company_name: 'Example Foods',
                  source_url: 'https://www.wikidata.org/entity/Q12345',
                  candidate_scores: [{ candidate_domain: 'example.test', score: 88 }],
                }],
              },
            },
          };
        }),
      },
      company: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'company-1',
          name: 'Example Foods',
          sourcesLastChecked: { existingFact: 'preserved' },
        }]),
        update: companyUpdate,
      },
      lead: { count: jest.fn().mockResolvedValue(2) },
    };
    const svc = new LeadsService(prisma, auditMock as any, {} as any);

    const result = await svc.approveDomainReview(manager, 'campaign-org-1', {
      companyName: 'Example Foods',
      sourceUrl: 'https://www.wikidata.org/entity/Q12345',
      approvedDomain: 'example.test',
      websiteUrl: 'https://www.example.test/about',
      crossReferenceUrl: 'https://registry.example.org/example-foods',
      note: 'Company site and registry cross-reference match',
    });

    expect(result).toEqual(expect.objectContaining({ existingLeadCount: 2, salesReady: true, requiresEnrichment: false }));
    expect(companyUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'company-1' },
      data: expect.objectContaining({ domain: 'example.test', hasWebsite: true }),
    }));
    expect(companyUpdate.mock.calls[0][0].data.sourcesLastChecked).toEqual(expect.objectContaining({
      existingFact: 'preserved',
      domainReview: expect.objectContaining({
        status: 'APPROVED',
        approvedDomain: 'example.test',
        crossReferenceUrl: 'https://registry.example.org/example-foods',
      }),
    }));
    expect(auditMock.log).toHaveBeenCalledWith(expect.objectContaining({
      orgId: 'org-1',
      action: 'DOMAIN_REVIEW_APPROVED',
      entityId: 'company-1',
    }));
  });

  it('fails closed for tenant mismatch and non-candidate domains', async () => {
    const jobFindFirst = jest.fn().mockResolvedValue(null);
    const prisma: any = {
      campaign: { findFirst: jobFindFirst },
      company: { findMany: jest.fn(), update: jest.fn() },
      lead: { count: jest.fn() },
    };
    const svc = new LeadsService(prisma, { log: jest.fn() } as any, {} as any);

    await expect(svc.approveDomainReview(manager, 'job-other-org', {
      companyName: 'Example Foods',
      sourceUrl: 'https://www.wikidata.org/entity/Q12345',
      approvedDomain: 'example.test',
      websiteUrl: 'https://example.test',
      crossReferenceUrl: 'https://registry.example.org/example-foods',
      note: 'Verified externally',
    })).rejects.toThrow('Domain review campaign not found');
    expect(jobFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'job-other-org', orgId: 'org-1', deletedAt: null } }));

    jobFindFirst.mockResolvedValue({
      id: 'job-org-1',
      stageResults: {
        identity_resolve: {
          domain_review_queue: [{
            company_name: 'Example Foods',
            source_url: 'https://www.wikidata.org/entity/Q12345',
            candidate_scores: [{ candidate_domain: 'official.example.test' }],
          }],
        },
      },
    });
    await expect(svc.approveDomainReview(manager, 'job-org-1', {
      companyName: 'Example Foods',
      sourceUrl: 'https://www.wikidata.org/entity/Q12345',
      approvedDomain: 'imposter.test',
      websiteUrl: 'https://imposter.test',
      crossReferenceUrl: 'https://registry.example.org/example-foods',
      note: 'This must not be accepted',
    })).rejects.toThrow('not one of the source candidate domains');
    expect(prisma.company.findMany).not.toHaveBeenCalled();
  });
});
