import { AuthUser } from '@infa/shared-types';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService, sanitizeAuditValue } from './audit.service';

describe('AuditService (Super Admin Audit Center)', () => {
  const orgId = '11111111-1111-1111-1111-111111111111';
  const superAdmin: AuthUser = {
    id: 'platform-1',
    email: 'superadmin@infotech.com.pk',
    name: 'Platform Super Admin',
    role: 'PLATFORM_ADMIN',
    orgId,
    isActive: true,
  };
  const nonAdmins: AuthUser[] = [
    { ...superAdmin, id: 'co-1', role: 'SUPER_ADMIN' },
    { ...superAdmin, id: 'mgr-1', role: 'SALES_MANAGER' },
    { ...superAdmin, id: 'res-1', role: 'RESEARCHER' },
    { ...superAdmin, id: 'rep-1', role: 'SALES_REP' },
    { ...superAdmin, id: 'ro-1', role: 'READ_ONLY' },
  ];

  const createMockPrisma = () => {
    const prisma: any = {
      auditLog: {
        create: jest.fn().mockResolvedValue({ id: 'log-new' }),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
        deleteMany: jest.fn().mockResolvedValue({ count: 3 }),
      },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({ updatedAt: new Date() }),
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn(async (cb) => cb(prisma)),
    };
    return prisma;
  };

  it('rejects all non-SUPER_ADMIN roles from every Audit Center method', async () => {
    const prisma = createMockPrisma();
    const service = new AuditService(prisma as unknown as PrismaService);

    for (const actor of nonAdmins) {
      await expect(service.getOverview(actor)).rejects.toThrow(ForbiddenException);
      await expect(service.findAll(actor, {})).rejects.toThrow(ForbiddenException);
      await expect(service.findOne(actor, 'log-1')).rejects.toThrow(ForbiddenException);
      await expect(service.getUserTimeline(actor, 'u-1', {})).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.getRetention(actor)).rejects.toThrow(ForbiddenException);
      await expect(
        service.updateRetention(actor, { retentionDays: 90 }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.purgeExpired(actor, { reason: 'Annual cleanup', confirm: true }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.exportEvents(actor, { format: 'json', reason: 'Security review' }),
      ).rejects.toThrow(ForbiddenException);
    }

    expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
  });

  it('deep-redacts sensitive keys across nested payloads and headers', () => {
    const sanitized = sanitizeAuditValue({
      password: 'plain',
      currentPassword: 'old',
      newPassword: 'new',
      totpCode: '123456',
      mfaSecret: 'BASE32SECRET',
      accessToken: 'jwt1',
      refreshToken: 'jwt2',
      authorization: 'Bearer xyz',
      cookie: 'access_token=abc',
      nested: {
        apiKey: 'sk-123',
        safeField: 'visible',
      },
    }) as Record<string, unknown>;

    expect(sanitized.password).toBe('[REDACTED]');
    expect(sanitized.currentPassword).toBe('[REDACTED]');
    expect(sanitized.newPassword).toBe('[REDACTED]');
    expect(sanitized.totpCode).toBe('[REDACTED]');
    expect(sanitized.mfaSecret).toBe('[REDACTED]');
    expect(sanitized.accessToken).toBe('[REDACTED]');
    expect(sanitized.refreshToken).toBe('[REDACTED]');
    expect(sanitized.authorization).toBe('[REDACTED]');
    expect(sanitized.cookie).toBe('[REDACTED]');
    expect((sanitized.nested as Record<string, unknown>).apiKey).toBe('[REDACTED]');
    expect((sanitized.nested as Record<string, unknown>).safeField).toBe('visible');
  });

  it('self-audits findAll, findOne, getUserTimeline, and exportEvents', async () => {
    const prisma = createMockPrisma();
    const service = new AuditService(prisma as unknown as PrismaService);

    await service.findAll(superAdmin, { action: 'LOGIN' });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'AUDIT_LOG_VIEWED' }),
      }),
    );

    prisma.auditLog.findFirst.mockResolvedValue({
      id: 'evt-1',
      orgId,
      action: 'USER_LOGIN',
      entityType: 'User',
      entityId: 'u-1',
      previousValue: null,
      newValue: { email: 'a@b.com' },
      createdAt: new Date(),
    });
    await service.findOne(superAdmin, 'evt-1');
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'AUDIT_EVENT_VIEWED',
          entityId: 'evt-1',
        }),
      }),
    );

    await service.getUserTimeline(superAdmin, 'u-1', {});
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'AUDIT_USER_TIMELINE_VIEWED',
          entityId: 'u-1',
        }),
      }),
    );

    await expect(
      service.exportEvents(superAdmin, { format: 'csv', reason: 'abc' }),
    ).rejects.toThrow(BadRequestException);

    const exported = await service.exportEvents(superAdmin, {
      format: 'json',
      reason: 'Quarterly SOC2 audit',
    });
    expect(exported.contentType).toContain('application/json');
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'AUDIT_EXPORTED' }),
      }),
    );
  });

  it('lets Platform Super Admin query audit events across tenants and filter one tenant', async () => {
    const prisma = createMockPrisma();
    const service = new AuditService(prisma as unknown as PrismaService);

    await service.findAll(superAdmin, {});
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              OR: [
                { userId: null },
                { user: { role: { not: 'PLATFORM_ADMIN' } } },
              ],
            },
          ],
        },
      }),
    );

    await service.findAll(superAdmin, { orgId: '22222222-2222-2222-2222-222222222222' });
    expect(prisma.auditLog.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              OR: [
                { userId: null },
                { user: { role: { not: 'PLATFORM_ADMIN' } } },
              ],
            },
            { orgId: '22222222-2222-2222-2222-222222222222' },
          ],
        },
      }),
    );

    await service.getAuditUsers(superAdmin);
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { role: { not: 'PLATFORM_ADMIN' } } }),
    );
  });

  it('validates retention bounds and sets app.audit_retention_purge during transaction purge', async () => {
    const prisma = createMockPrisma();
    const service = new AuditService(prisma as unknown as PrismaService);

    await expect(
      service.updateRetention(superAdmin, { retentionDays: 7 }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.updateRetention(superAdmin, { retentionDays: 5000 }),
    ).rejects.toThrow(BadRequestException);

    const updated = await service.updateRetention(superAdmin, {
      retentionDays: 180,
    });
    expect(updated.retentionDays).toBe(180);

    await expect(
      service.purgeExpired(superAdmin, { reason: 'Annual purge', confirm: false }),
    ).rejects.toThrow(BadRequestException);

    prisma.systemSetting.findUnique.mockResolvedValue({
      value: { retentionDays: 180 },
      updatedAt: new Date(),
    });
    const purged = await service.purgeExpired(superAdmin, {
      reason: 'Retention policy cleanup',
      confirm: true,
    });

    expect(purged.deletedCount).toBe(3);
    expect(prisma.$executeRaw).toHaveBeenCalled();
    expect(prisma.auditLog.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          orgId,
          createdAt: { lt: expect.any(Date) },
        }),
      }),
    );
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'AUDIT_RETENTION_CLEANUP' }),
      }),
    );
  });
});
