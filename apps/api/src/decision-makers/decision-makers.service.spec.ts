import { BadRequestException } from '@nestjs/common';
import { DecisionMakersService } from './decision-makers.service';

describe('DecisionMakersService verification', () => {
  const user: any = { id: 'user-1', role: 'SALES_MANAGER', orgId: 'org-a' };
  const contact = {
    id: 'dm-1',
    fullName: 'Test Person',
    jobTitle: 'IT Manager',
    sourceUrl: 'https://example.test/team',
    businessEmail: 'person@example.test',
    workPhone: '+922100000000',
    emailStatus: 'VERIFIED',
    personStatus: 'VERIFIED',
  };

  const build = (existing: Record<string, unknown> = contact) => {
    const prisma: any = {
      decisionMaker: {
        findFirst: jest.fn().mockResolvedValue(existing),
        update: jest.fn().mockImplementation(({ data }) => ({ ...existing, ...data })),
      },
    };
    return { prisma, service: new DecisionMakersService(prisma, { log: jest.fn() } as any) };
  };
  const written = (prisma: any) => prisma.decisionMaker.update.mock.calls[0][0].data;

  it('confirming a person leaves email verification untouched', async () => {
    const { prisma, service } = build();
    await service.verify(user, 'dm-1', { personStatus: 'VERIFIED' });

    expect(written(prisma).personStatus).toBe('VERIFIED');
    expect(written(prisma)).not.toHaveProperty('emailStatus');
    expect(written(prisma)).not.toHaveProperty('emailVerifiedAt');
  });

  it('rejects a verification that states nothing', async () => {
    const { prisma, service } = build();
    await expect(service.verify(user, 'dm-1', {})).rejects.toThrow(BadRequestException);
    expect(prisma.decisionMaker.update).not.toHaveBeenCalled();
  });

  it('refuses to verify an email that does not exist', async () => {
    const { service } = build({ ...contact, businessEmail: null });
    await expect(service.verify(user, 'dm-1', { emailStatus: 'VERIFIED' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('withdraws verification when the checked values change', async () => {
    const { prisma, service } = build();
    await service.update(user, 'dm-1', {
      jobTitle: 'CFO',
      businessEmail: 'other@example.test',
      workPhone: '+922111111111',
    });

    expect(written(prisma)).toMatchObject({
      personStatus: 'UNVERIFIED',
      emailStatus: 'UNVERIFIED',
      emailVerifiedAt: null,
      phoneSource: 'UNVERIFIED',
    });
  });

  it('keeps verification when nothing material changes', async () => {
    const { prisma, service } = build();
    await service.update(user, 'dm-1', { jobTitle: 'IT Manager', department: 'IT' });

    expect(written(prisma)).not.toHaveProperty('personStatus');
    expect(written(prisma)).not.toHaveProperty('emailStatus');
  });
});
