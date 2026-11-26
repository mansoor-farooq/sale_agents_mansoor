import { BadRequestException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { SettingsService } from './settings.service';

describe('SettingsService Source Governance', () => {
  const adminUser = {
    id: 'u-admin',
    email: 'super@infotech.com.pk',
    name: 'Tariq Mahmood',
    role: UserRole.SUPER_ADMIN,
    orgId: 'org-1',
    isActive: true,
  };

  function makeService(overrides: Partial<Record<string, jest.Mock>> = {}) {
    const prisma: any = {
      sourceConfig: {
        findFirst: overrides.findFirst ?? jest.fn(),
        update: overrides.update ?? jest.fn(),
        findMany: overrides.findMany ?? jest.fn(),
      },
      sourceIncident: {
        count: overrides.incidentCount ?? jest.fn().mockResolvedValue(0),
        create: overrides.incidentCreate ?? jest.fn(),
        updateMany: overrides.incidentUpdateMany ?? jest.fn(),
      },
      $transaction: jest.fn((fn: any) => fn(prisma)),
    };
    const audit: any = { log: jest.fn().mockResolvedValue(undefined) };
    return { service: new SettingsService(prisma, audit), prisma, audit };
  }

  it('blocks enabling a source when killSwitch is active or open incident exists', async () => {
    const { service } = makeService({
      findFirst: jest.fn().mockResolvedValue({
        id: 'src-1',
        orgId: 'org-1',
        code: 'LAYER_E_SEARCH',
        killSwitch: true,
        healthStatus: 'KILLED',
      }),
    });

    await expect(
      service.updateSource(adminUser, 'src-1', { isActive: true }),
    ).rejects.toThrow(BadRequestException);

    const { service: pausedSvc } = makeService({
      findFirst: jest.fn().mockResolvedValue({
        id: 'src-1',
        orgId: 'org-1',
        code: 'LAYER_E_SEARCH',
        killSwitch: false,
        healthStatus: 'PAUSED_INCIDENT',
      }),
      incidentCount: jest.fn().mockResolvedValue(1),
    });

    await expect(
      pausedSvc.updateSource(adminUser, 'src-1', { isActive: true }),
    ).rejects.toThrow(BadRequestException);
  });

  it('requires a resolutionNote and resolves open incidents when resuming a connector', async () => {
    const updateMock = jest.fn().mockResolvedValue({
      id: 'src-1',
      healthStatus: 'HEALTHY',
      isActive: true,
      killSwitch: false,
    });
    const resolveIncidentsMock = jest.fn().mockResolvedValue({ count: 1 });
    const { service, audit } = makeService({
      findFirst: jest.fn().mockResolvedValue({
        id: 'src-1',
        orgId: 'org-1',
        code: 'LAYER_E_SEARCH',
        healthStatus: 'PAUSED_INCIDENT',
        pausedReason: 'HTTP 429 rate limit',
      }),
      update: updateMock,
      incidentUpdateMany: resolveIncidentsMock,
    });

    await expect(
      service.resumeSource(adminUser, 'src-1', { resolutionNote: 'ok' }),
    ).rejects.toThrow(BadRequestException);

    const resumed = await service.resumeSource(adminUser, 'src-1', {
      resolutionNote: 'Confirmed quota reset with provider',
    });

    expect(resumed.healthStatus).toBe('HEALTHY');
    expect(resolveIncidentsMock).toHaveBeenCalledTimes(1);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SOURCE_INCIDENT_RESUMED' }),
    );
  });
});
