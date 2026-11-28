import { AuthUser } from '@infa/shared-types';
import { NotFoundException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';

describe('CampaignsService tenant boundaries', () => {
  it('does not grant Campaigns access to Sales Rep at the controller boundary', () => {
    const allowed = Reflect.getMetadata(ROLES_KEY, CampaignsController) as UserRole[];
    expect(allowed).toEqual(
      expect.arrayContaining([UserRole.SUPER_ADMIN, UserRole.SALES_MANAGER, UserRole.RESEARCHER]),
    );
    expect(allowed).not.toContain(UserRole.SALES_REP);
  });

  const user: AuthUser = {
    id: 'user-a',
    email: 'manager@tenant-a.test',
    name: 'Manager',
    role: 'SALES_MANAGER',
    orgId: 'org-a',
    isActive: true,
  };

  it('scopes campaign details to the authenticated organization', async () => {
    const prisma: any = {
      campaign: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new CampaignsService(prisma, { log: jest.fn() } as any);

    await expect(service.findOne(user, 'campaign-from-org-b')).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.campaign.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'campaign-from-org-b', orgId: 'org-a' } }),
    );
  });
});
