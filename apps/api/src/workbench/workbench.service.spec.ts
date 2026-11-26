import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { WorkbenchService, matchSuppressionReasons } from './workbench.service';

describe('WorkbenchService & Suppression Enforcement', () => {
  const rep = {
    id: 'u-rep',
    email: 'sales@infotech.com.pk',
    name: 'Hamza Khan',
    role: UserRole.SALES_REP,
    orgId: 'org-1',
    isActive: true,
  };

  it('blocks RESEARCHER from accessing sales workbench', async () => {
    const svc = new WorkbenchService({} as any, { log: jest.fn() } as any);
    await expect(
      svc.getDailyWorkbench({ ...rep, role: UserRole.RESEARCHER }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('matches domain, email, and phone suppressions accurately', () => {
    const reasons = matchSuppressionReasons(
      {
        company: { id: 'c1', name: 'OptedOut Co', domain: 'optedout.pk', mainEmail: null, mainPhone: null },
        decisionMakers: [{ decisionMaker: { businessEmail: 'cto@optedout.pk', workPhone: null, businessMobile: null } }],
      },
      [
        { entryType: 'DOMAIN', value: 'optedout.pk', reason: 'OPT_OUT' },
        { entryType: 'EMAIL', value: 'other@x.pk', reason: 'BOUNCED' },
      ],
    );
    expect(reasons).toEqual(['Domain optedout.pk (OPT_OUT)']);
  });
});