import { AuthUser } from '@infa/shared-types';
import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { decryptAesGcm, encryptAesGcm } from '../common/crypto/aes-gcm';
import { UsersService } from './users.service';

describe('UsersService Security & RBAC', () => {
  const superAdmin: AuthUser = {
    id: 'super-1',
    email: 'super@infotech.com.pk',
    name: 'Tariq Mahmood',
    role: 'SUPER_ADMIN',
    orgId: 'org-1',
    isActive: true,
  };

  const salesManager: AuthUser = {
    id: 'mgr-1',
    email: 'manager@infotech.com.pk',
    name: 'Ayesha Siddiqui',
    role: 'SALES_MANAGER',
    orgId: 'org-1',
    isActive: true,
  };

  const makeMockDeps = () => {
    const settingsStore = new Map<string, unknown>();
    const prisma: any = {
      user: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      systemSetting: {
        upsert: jest.fn(),
        findUnique: jest.fn(),
        delete: jest.fn(),
      },
    };
    const auditService: any = { log: jest.fn(async () => undefined) };
    return { prisma, auditService, settingsStore };
  };

  it('encrypts and decrypts MFA secrets via AES-256-GCM without storing plaintext', () => {
    const env = encryptAesGcm('JBSWY3DPEHPK3PXP');
    expect(JSON.stringify(env)).not.toContain('JBSWY3DPEHPK3PXP');
    expect(decryptAesGcm(env)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('does not expose plaintext password vault methods on UsersService', () => {
    const { prisma, auditService } = makeMockDeps();
    const svc = new UsersService(prisma, auditService) as unknown as Record<string, unknown>;
    expect(svc.revealPassword).toBeUndefined();
    expect(svc.setUserPassword).toBeUndefined();
  });

  it('blocks non-SUPER_ADMIN from getDetails and initiateRecovery', async () => {
    const { prisma, auditService } = makeMockDeps();
    const svc = new UsersService(prisma, auditService);

    await expect(svc.getDetails(salesManager, 'u-2')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(svc.initiateRecovery(salesManager, 'u-2')).rejects.toThrow(
      ForbiddenException,
    );
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('lists users only from the authenticated tenant scope supplied by the controller', async () => {
    const { prisma, auditService } = makeMockDeps();
    const svc = new UsersService(prisma, auditService);
    prisma.user.findMany.mockResolvedValue([]);

    await svc.findAll(superAdmin.orgId);

    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { orgId: superAdmin.orgId } }),
    );
  });

  it('allows SUPER_ADMIN to create user without storing plaintext password in SystemSetting and inspect safe details', async () => {
    const { prisma, auditService } = makeMockDeps();
    const svc = new UsersService(prisma, auditService);

    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({
      id: 'u-2',
      orgId: 'org-1',
      email: 'newrep@infotech.com.pk',
      name: 'New Rep',
      role: UserRole.SALES_REP,
      isActive: true,
      mfaEnabled: false,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const created = await svc.create(superAdmin, {
      email: 'newrep@infotech.com.pk',
      name: 'New Rep',
      password: 'InitPassword123!',
      role: UserRole.SALES_REP,
    });

    expect(created.email).toBe('newrep@infotech.com.pk');
    expect(prisma.user.create.mock.calls[0][0].data.mustChangePassword).toBe(true);
    expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();

    prisma.user.findFirst.mockResolvedValue({
      id: 'u-2',
      orgId: 'org-1',
      email: 'newrep@infotech.com.pk',
      name: 'New Rep',
      role: UserRole.SALES_REP,
      isActive: true,
      mfaEnabled: false,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      org: { id: 'org-1', name: 'InfoTech Solutions', slug: 'infotech-solutions' },
      _count: {
        assignedLeads: 2,
        approvedLeads: 0,
        campaigns: 0,
        leadNotes: 1,
        auditLogs: 3,
      },
    });

    const details = await svc.getDetails(superAdmin, 'u-2');
    expect(details.mfaEnabled).toBe(false);
    expect(details._count.assignedLeads).toBe(2);
    expect((details as Record<string, unknown>).hasVaultedPassword).toBeUndefined();
    expect((details as Record<string, unknown>).passwordHash).toBeUndefined();
  });

  it('allows Company Admin to assign a Sales Manager role and rejects Platform role assignment', async () => {
    const { prisma, auditService } = makeMockDeps();
    const svc = new UsersService(prisma, auditService);
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({
      id: 'manager-2',
      orgId: superAdmin.orgId,
      email: 'manager2@infotech.com.pk',
      name: 'Manager Two',
      role: UserRole.SALES_MANAGER,
      isActive: true,
    });

    await svc.create(superAdmin, {
      email: 'manager2@infotech.com.pk',
      name: 'Manager Two',
      password: 'InitialPassword123!',
      role: UserRole.SALES_MANAGER,
    });
    expect(prisma.user.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({
        orgId: superAdmin.orgId,
        role: UserRole.SALES_MANAGER,
        mustChangePassword: true,
      }),
    );

    await expect(
      svc.create(superAdmin, {
        email: 'platform@infotech.com.pk',
        name: 'Platform Role Attempt',
        password: 'InitialPassword123!',
        role: UserRole.PLATFORM_ADMIN,
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.user.create).toHaveBeenCalledTimes(1);
  });

  it('allows SUPER_ADMIN to initiate recovery without returning token or password', async () => {
    const { prisma, auditService } = makeMockDeps();
    const svc = new UsersService(prisma, auditService);

    prisma.user.findFirst.mockResolvedValue({
      id: 'u-2',
      email: 'newrep@infotech.com.pk',
      isActive: true,
    });
    prisma.user.update.mockResolvedValue({});

    const res = await svc.initiateRecovery(superAdmin, 'u-2');
    expect(res.initiated).toBe(true);
    expect(res.expiresAt).toBeInstanceOf(Date);
    expect((res as Record<string, unknown>).token).toBeUndefined();
    expect((res as Record<string, unknown>).password).toBeUndefined();

    const updateArg = prisma.user.update.mock.calls[0][0].data;
    expect(typeof updateArg.passwordResetToken).toBe('string');
    expect(updateArg.passwordResetToken).toHaveLength(64);
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ADMIN_USER_RECOVERY_INITIATED',
        entityId: 'u-2',
      }),
    );
  });

  it('emits USER_ROLE_CHANGED audit event when role changes', async () => {
    const { prisma, auditService } = makeMockDeps();
    const svc = new UsersService(prisma, auditService);

    prisma.user.findFirst.mockResolvedValue({
      id: 'u-2',
      orgId: 'org-1',
      email: 'rep@infotech.com.pk',
      name: 'Rep',
      role: UserRole.SALES_REP,
      isActive: true,
      mfaEnabled: false,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prisma.user.update.mockResolvedValue({
      id: 'u-2',
      orgId: 'org-1',
      email: 'rep@infotech.com.pk',
      name: 'Rep',
      role: UserRole.SALES_MANAGER,
      isActive: true,
      mfaEnabled: false,
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await svc.update(superAdmin, 'u-2', { role: UserRole.SALES_MANAGER });

    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'USER_ROLE_CHANGED',
        previousValue: { role: UserRole.SALES_REP },
        newValue: { role: UserRole.SALES_MANAGER },
      }),
    );
  });
});
