import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import { CompaniesService } from './companies.service';

const enabled = process.env.RUN_CONTACT_DB_SMOKE === '1';

(enabled ? describe : describe.skip)('website preview local database smoke', () => {
  const prisma = new PrismaClient();
  const orgId = randomUUID();
  const domain = `slice-c-${orgId}.example.test`;
  const user = { orgId, role: 'RESEARCHER' } as any;

  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: orgId } });
    await expect(prisma.organization.count({ where: { id: orgId } })).resolves.toBe(0);
    await prisma.$disconnect();
  });

  it('writes source-backed data and reads it on the next normalized-domain lookup', async () => {
    await prisma.organization.create({ data: { id: orgId, name: 'Slice C local smoke', slug: `slice-c-${orgId}` } });
    const service = new CompaniesService(prisma as any, {} as any);
    const agentCall = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'COMPLETE',
        website: `https://${domain}`,
        companyName: 'Synthetic Slice C Fixture',
        sources: [`https://${domain}/team`],
        paidApiCalls: 0,
        contacts: [{
          field: 'person',
          value: 'Morgan Example',
          full_name: 'Morgan Example',
          job_title: 'Procurement Director',
          business_email: `morgan.example@${domain}`,
          source_url: `https://${domain}/team`,
          excerpt: `Morgan Example, Procurement Director, morgan.example@${domain}`,
          observed_at: new Date().toISOString(),
        }],
      }),
    } as Response);

    try {
      const first = await service.researchWebsite(user, `https://${domain}/`);
      expect(first.fetched).toBe(true);
      const second = await service.researchWebsite(user, `https://www.${domain}/`);
      expect(second.fetched).toBe(false);
      expect(second.status).toBe('CACHED');
      expect(second.contacts?.some((contact) => contact.full_name === 'Morgan Example' && contact.business_email === `morgan.example@${domain}`)).toBe(true);
      expect(agentCall).toHaveBeenCalledTimes(1);

      const company = await prisma.company.findFirst({ where: { orgId, domain }, include: { decisionMakers: true, sourceDocuments: true, claims: true } });
      expect(company?.decisionMakers).toHaveLength(1);
      expect(company?.sourceDocuments).toHaveLength(1);
      expect(company?.claims).toHaveLength(1);
      expect(company?.claims[0].sourceUrl).toBe(`https://${domain}/team`);
    } finally {
      agentCall.mockRestore();
    }
  });
});
