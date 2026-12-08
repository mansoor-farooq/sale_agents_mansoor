/**
 * Read-only: lists invented sample companies (formerly written by seed.ts into
 * the real organisation) that are still present outside the demo organisation.
 * Changes nothing.
 *
 *   pnpm --filter @infa/api db:report-demo
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const SAMPLE_DOMAINS = [
  'induscarepharma.com.pk',
  'mehrandenim.com.pk',
  'crescentmetro.pk',
  'sindhonyx.com',
  'portlinklogistics.pk',
];

async function main() {
  const companies = await prisma.company.findMany({
    where: { domain: { in: SAMPLE_DOMAINS }, org: { slug: { not: 'demo-synthetic-data' } } },
    select: {
      id: true,
      name: true,
      domain: true,
      org: { select: { slug: true } },
      leads: { select: { status: true, assignedToId: true, _count: { select: { notes: true, tasks: true, deals: true } } } },
      decisionMakers: { select: { emailStatus: true } },
      _count: { select: { evidences: true, deals: true } },
    },
    orderBy: { name: 'asc' },
  });

  if (companies.length === 0) {
    console.log('No seeded sample companies found outside the demo organisation.');
    return;
  }

  console.log(`${companies.length} seeded sample companies found outside the demo organisation:`);
  console.table(
    companies.map((company) => ({
      organisation: company.org.slug,
      domain: company.domain,
      leads: company.leads.length,
      statuses: company.leads.map((lead) => lead.status).join(', '),
      assigned: company.leads.filter((lead) => lead.assignedToId).length,
      contacts: company.decisionMakers.length,
      verifiedEmails: company.decisionMakers.filter((dm) => dm.emailStatus === 'VERIFIED').length,
      evidence: company._count.evidences,
      notes: company.leads.reduce((sum, lead) => sum + lead._count.notes, 0),
      tasks: company.leads.reduce((sum, lead) => sum + lead._count.tasks, 0),
      deals: company._count.deals,
    })),
  );
  console.log('Nothing was changed. Review these rows and back up the database before removing any.');
}

main()
  .catch((error) => {
    console.error('Report failed:', error instanceof Error ? error.message : error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
