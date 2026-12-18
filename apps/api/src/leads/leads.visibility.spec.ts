import { LeadStatus, UserRole } from '@prisma/client';
import { LeadsService } from './leads.service';

describe('LeadsService sales-list visibility', () => {
  const user = {
    id: 'manager-1',
    email: 'manager@example.test',
    name: 'Manager',
    role: UserRole.SALES_MANAGER,
    orgId: 'org-1',
  } as any;

  const buildService = () => new LeadsService({} as any, {} as any, {} as any);

  it('excludes pending-review leads from the default sales list', () => {
    const where = (buildService() as any).buildWhereClause(user, {});

    expect(where.AND).toContainEqual({ status: { not: LeadStatus.NEEDS_REVIEW } });
  });

  it('preserves explicit NEEDS_REVIEW queries for the Review Queue', () => {
    const where = (buildService() as any).buildWhereClause(user, {
      status: LeadStatus.NEEDS_REVIEW,
    });

    expect(where.AND).toContainEqual({ status: LeadStatus.NEEDS_REVIEW });
    expect(where.AND).not.toContainEqual({ status: { not: LeadStatus.NEEDS_REVIEW } });
  });

  it('includes review leads in campaign results while preserving tenant and assignment scope', () => {
    const where = (buildService() as any).buildWhereClause(
      { ...user, role: UserRole.SALES_REP }, { campaignId: 'campaign-1' },
    );

    expect(where.AND).toContainEqual({ orgId: user.orgId });
    expect(where.AND).toContainEqual({ assignedToId: user.id });
    expect(where.AND).toContainEqual({ campaignId: 'campaign-1' });
    expect(where.AND).not.toContainEqual({ status: { not: LeadStatus.NEEDS_REVIEW } });
  });
});
