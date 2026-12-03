import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { OrganizationsService } from './organizations.service';

describe('OrganizationsService Multi-Org Isolation', () => {
  const orgAdmin = {
    id: 'u-org-admin',
    email: 'admin@infotech.com.pk',
    name: 'Org Super Admin',
    role: UserRole.SUPER_ADMIN,
    orgId: 'org-1',
    isActive: true,
  };

  const platformAdmin = {
    ...orgAdmin,
    id: 'u-plat',
    email: 'super@infotech.com.pk',
    role: UserRole.PLATFORM_ADMIN,
  };

  it('blocks organization SUPER_ADMIN from listing or creating organizations', async () => {
    const svc = new OrganizationsService({} as any, { log: jest.fn() } as any);
    await expect(svc.findAll(orgAdmin)).rejects.toThrow(ForbiddenException);
    await expect(svc.create(orgAdmin, { name: 'New Org' })).rejects.toThrow(ForbiddenException);
  });

  it('lists only company admins beneath each company, never global Platform Admin identities', async () => {
    const organization = { findMany: jest.fn().mockResolvedValue([]) };
    const svc = new OrganizationsService({ organization } as any, { log: jest.fn() } as any);

    await svc.findAll(platformAdmin);

    expect(organization.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          users: expect.objectContaining({
            where: { role: { not: UserRole.PLATFORM_ADMIN } },
          }),
        }),
      }),
    );
  });

  it('refuses to edit Platform HQ through tenant organization controls', async () => {
    const prisma: any = {
      organization: {
        findUnique: jest.fn().mockResolvedValue({ id: 'hq-id', slug: 'platform-hq' }),
        update: jest.fn(),
      },
    };
    const svc = new OrganizationsService(prisma, { log: jest.fn() } as any);

    await expect(svc.update(platformAdmin, 'hq-id', { name: 'Changed HQ' })).rejects.toThrow(
      'Platform HQ organization cannot be edited',
    );
    expect(prisma.organization.update).not.toHaveBeenCalled();
  });

  it('allows PLATFORM_ADMIN to create an organization with an org-scoped SUPER_ADMIN', async () => {
    const prisma: any = {
      organization: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'org-2', name: 'InfoTech Solutions Sales Team', slug: 'infotech-solutions-sales-team' }),
      },
      serviceConfig: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn() },
      sourceConfig: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn() },
      scoringConfig: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
      user: {
        create: jest.fn().mockResolvedValue({
          id: 'u-2',
          email: 'sales.admin@infotech.com.pk',
          name: 'InfoTech Sales Admin',
          role: UserRole.SUPER_ADMIN,
          isActive: true,
          mustChangePassword: true,
        }),
      },
      $transaction: jest.fn((fn: any) => fn(prisma)),
    };
    const audit = { log: jest.fn() };
    const svc = new OrganizationsService(prisma, audit as any);

    const res = await svc.create(platformAdmin, {
      name: 'InfoTech Solutions Sales Team',
      adminName: 'InfoTech Sales Admin',
      adminEmail: 'sales.admin@infotech.com.pk',
      adminPassword: 'StrongPassword123!',
    });

    expect(res.org.slug).toBe('infotech-solutions-sales-team');
    expect(res.orgAdmin?.role).toBe(UserRole.SUPER_ADMIN);
    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          orgId: 'org-2',
          role: UserRole.SUPER_ADMIN,
          mustChangePassword: true,
        }),
      }),
    );
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ORGANIZATION_CREATED' }),
    );
  });

  it('lets PLATFORM_ADMIN block a user only inside the selected tenant and audits the action', async () => {
    const prisma: any = {
      organization: {
        findUnique: jest.fn().mockResolvedValue({ id: 'org-2', name: 'Youngs Food', slug: 'youngs-food' }),
      },
      user: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'u-2', name: 'Team Member', email: 'member@example.com',
          role: UserRole.SALES_REP, isActive: true,
        }),
        update: jest.fn().mockResolvedValue({
          id: 'u-2', name: 'Team Member', email: 'member@example.com',
          role: UserRole.SALES_REP, isActive: false,
        }),
      },
    };
    const audit = { log: jest.fn() };
    const svc = new OrganizationsService(prisma, audit as any);

    const result = await svc.setOrganizationUserActive(platformAdmin, 'org-2', 'u-2', false);

    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { id: 'u-2', orgId: 'org-2', role: { not: UserRole.PLATFORM_ADMIN } },
      select: expect.any(Object),
    });
    expect(result.isActive).toBe(false);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'COMPANY_USER_DEACTIVATED', entityId: 'u-2' }),
    );
  });

  it('blocks company admins from cross-tenant account controls', async () => {
    const svc = new OrganizationsService({} as any, { log: jest.fn() } as any);
    await expect(
      svc.setOrganizationUserActive(orgAdmin, 'org-2', 'u-2', false),
    ).rejects.toThrow(ForbiddenException);
  });
});
