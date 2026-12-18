import { UserRole } from '@prisma/client';
import { CompaniesService } from './companies.service';

const user = { orgId: 'org-a', role: UserRole.RESEARCHER } as any;

function harness(existing: any = null) {
  const tx = {
    sourceDocument: { upsert: jest.fn().mockResolvedValue({}) },
    decisionMaker: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'person-a' }), update: jest.fn() },
    claim: { findFirst: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({}) },
    company: { update: jest.fn().mockResolvedValue({}) },
  };
  const prisma: any = {
    decisionMaker: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
    claim: { findFirst: jest.fn().mockResolvedValue(null) },
    company: {
      findFirst: jest.fn().mockResolvedValue(existing),
      upsert: jest.fn().mockResolvedValue({ id: 'company-a' }),
    },
    $transaction: jest.fn(async (callback: any) => callback(tx)),
  };
  return { service: new CompaniesService(prisma, {} as any), prisma, tx };
}

describe('website preview persistence', () => {
  afterEach(() => jest.restoreAllMocks());

  it('serves a fresh org-scoped cache without a crawl', async () => {
    const existing = {
      id: 'company-a', orgId: 'org-a', domain: 'example.com', name: 'Example', website: 'https://example.com',
      lastResearchedAt: new Date(), decisionMakers: [{ id: 'person-a', fullName: 'Sara Khan', jobTitle: 'Director', businessEmail: 'sara.khan@example.com' }],
      claims: [{ field: 'person', value: 'Sara Khan', subjectId: 'person-a', subjectType: 'PERSON', sourceUrl: 'https://example.com/team', excerpt: 'Sara Khan, Director', observedAt: new Date() }],
    };
    const { service, prisma } = harness(existing);
    const fetchSpy = jest.spyOn(global, 'fetch');
    const result = await service.researchWebsite(user, 'https://www.example.com/');
    expect(prisma.company.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { orgId: 'org-a', domain: 'example.com' } }));
    expect(result.fetched).toBe(false);
    expect(result.contacts?.[0].business_email).toBe('sara.khan@example.com');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('persists observed people and claims under the requesting organization', async () => {
    const { service, prisma, tx } = harness();
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({
      status: 'COMPLETE', website: 'https://example.com', companyName: 'Example', sources: ['https://example.com/team'],
      contacts: [{ field: 'person', value: 'Sara Khan', full_name: 'Sara Khan', job_title: 'Director', business_email: 'sara.khan@example.com', source_url: 'https://example.com/team', excerpt: 'Sara Khan, Director, sara.khan@example.com', observed_at: '2026-12-16T00:00:00Z' }],
    }) } as Response);
    const result = await service.researchWebsite(user, 'example.com');
    expect(prisma.company.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { orgId: 'org-a', domain: 'example.com' } }));
    expect(prisma.company.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { domain_orgId: { domain: 'example.com', orgId: 'org-a' } } }));
    expect(tx.decisionMaker.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ fullName: 'Sara Khan', businessEmail: 'sara.khan@example.com' }) }));
    expect(tx.claim.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ orgId: 'org-a', basis: 'OBSERVED', sourceUrl: 'https://example.com/team', excerpt: expect.stringContaining('Sara Khan') }) }));
    expect(result.fetched).toBe(true);
  });

  it('returns stale saved facts with an explicit refresh option', async () => {
    const stale = { id: 'company-a', orgId: 'org-a', domain: 'example.com', name: 'Example', website: 'https://example.com', lastResearchedAt: new Date('2020-01-01'), decisionMakers: [], claims: [{ field: 'email', value: 'info@example.com', subjectId: 'company-a', subjectType: 'COMPANY', sourceUrl: 'https://example.com/contact', excerpt: 'info@example.com', observedAt: null }], sourceUrls: [] };
    const { service } = harness(stale);
    const fetchSpy = jest.spyOn(global, 'fetch');
    const result = await service.researchWebsite(user, 'example.com');
    expect(result.status).toBe('STALE');
    expect(result.refreshAvailable).toBe(true);
    expect(result.contacts?.[0].value).toBe('info@example.com');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does not write facts for blocked or empty crawl results', async () => {
    const stale = { id: 'company-a', orgId: 'org-a', domain: 'example.com', name: 'Example', website: 'https://example.com', lastResearchedAt: new Date('2020-01-01'), decisionMakers: [], claims: [], sourceUrls: ['https://example.com/team'] };
    const { service, prisma, tx } = harness(stale);
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ status: 'NOT_ALLOWED', contacts: [], paidApiCalls: 0 }) } as Response);
    const result = await service.researchWebsite(user, 'example.com', true);
    expect(result.fetched).toBe(true);
    expect(prisma.company.upsert).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.company.update).not.toHaveBeenCalled();
  });

  it('limits role searches to the caller organization', async () => {
    const { service, prisma } = harness();
    await service.searchDecisionMakers(user, 'Procurement Manager');
    expect(prisma.decisionMaker.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ company: { orgId: 'org-a' }, jobTitle: { contains: 'Procurement Manager', mode: 'insensitive' } }) }));
  });

});
