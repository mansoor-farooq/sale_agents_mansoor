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
});
