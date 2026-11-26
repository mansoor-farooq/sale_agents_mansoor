import { ForbiddenException } from '@nestjs/common';
import { DiscoveryMode, UserRole } from '@prisma/client';
import { IcpsService, isSignalStale } from './icps.service';

describe('IcpsService', () => {
  const manager = {
    id: 'u-mgr',
    email: 'manager@infotech.com.pk',
    name: 'Ayesha Siddiqui',
    role: UserRole.SALES_MANAGER,
    orgId: 'org-1',
    isActive: true,
  };

  const readOnlyUser = {
    ...manager,
    id: 'u-ro',
    role: UserRole.READ_ONLY,
  };

  it('blocks READ_ONLY users from ICP endpoints', async () => {
    const prisma: any = {};
    const audit: any = { log: jest.fn() };
    const svc = new IcpsService(prisma, audit);

    await expect(svc.findAll(readOnlyUser)).rejects.toThrow(ForbiddenException);
  });

  it('flags expired or >90d signals as stale and returns matchedCriteria on matchPreview', async () => {
    const now = new Date();
    const oldDate = new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000);
    expect(isSignalStale(oldDate, null, now)).toBe(true);
    expect(isSignalStale(now, null, now)).toBe(false);

    const prisma: any = {
      savedIcp: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'icp-1',
          orgId: 'org-1',
          name: 'Karachi Pharma FBR',
          industries: ['Pharmaceuticals'],
          cities: ['Karachi'],
          companySizes: [],
          businessTypes: [],
          technologies: ['Odoo'],
          buyingSignals: ['HIRING'],
          discoveryMode: DiscoveryMode.INDUSTRY_DISCOVERY,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      company: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'comp-1',
            name: 'MediCore Pharma',
            city: 'Karachi',
            industry: 'Pharmaceuticals',
            companySize: '51-200',
            businessType: 'Manufacturer',
            techStackSignals: ['Odoo'],
            signals: [
              {
                id: 'sig-1',
                signalCategory: 'HIRING',
                title: 'Hiring Odoo / FBR specialist',
                sourceCode: 'LAYER_H_JOBS',
                evidenceUrl: 'https://rozee.pk/job/123',
                confidence: 0.88,
                observedAt: now,
                expiresAt: null,
                isVerified: true,
              },
            ],
            evidences: [],
          },
        ]),
      },
    };
    const audit: any = { log: jest.fn() };
    const svc = new IcpsService(prisma, audit);

    const preview = await svc.matchPreview(manager, 'icp-1');
    expect(preview.totalMatches).toBe(1);
    expect(preview.matches[0].matchedCriteria).toEqual(
      expect.arrayContaining(['Industry: Pharmaceuticals', 'City: Karachi', 'Tech: Odoo', 'Signals: HIRING']),
    );
    expect(preview.matches[0].signals[0].isStale).toBe(false);
  });
});
