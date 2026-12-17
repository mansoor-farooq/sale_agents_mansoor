import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AgentsController } from '../agents/agents.controller';
import { CampaignsService } from '../campaigns/campaigns.service';
import { MetricsController } from './metrics.controller';
import { registry } from './metrics.registry';

const loopback = { ip: '127.0.0.1' } as any;
const remote = { ip: '203.0.113.9' } as any;

async function sample(name: string, labels: Record<string, string>): Promise<number> {
  const metric = (await registry.getMetricsAsJSON()).find((entry) => entry.name === name);
  const match = (metric?.values ?? []).find((value) =>
    Object.entries(labels).every(([key, expected]) => (value.labels as Record<string, string>)[key] === expected),
  );
  return match?.value ?? 0;
}

describe('MetricsController', () => {
  const controller = new MetricsController();
  const response = () => ({ setHeader: jest.fn() }) as any;
  const original = process.env.INTERNAL_AGENT_SECRET;

  afterEach(() => {
    if (original === undefined) delete process.env.INTERNAL_AGENT_SECRET;
    else process.env.INTERNAL_AGENT_SECRET = original;
  });

  it('serves Prometheus text to a loopback caller when no secret is configured', async () => {
    delete process.env.INTERNAL_AGENT_SECRET;
    const res = response();

    const body = await controller.scrape(undefined, loopback, res);

    expect(body).toContain('infa_api_dispatch_total');
    expect(body).toContain('process_cpu_user_seconds_total');
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', expect.stringContaining('text/plain'));
  });

  it('rejects a remote caller when no secret is configured', async () => {
    delete process.env.INTERNAL_AGENT_SECRET;
    await expect(controller.scrape(undefined, remote, response())).rejects.toThrow(ForbiddenException);
  });

  it('requires the shared secret once one is configured, even from loopback', async () => {
    process.env.INTERNAL_AGENT_SECRET = ' metrics-test-secret ';
    await expect(controller.scrape(undefined, loopback, response())).rejects.toThrow(ForbiddenException);
    await expect(controller.scrape('wrong', loopback, response())).rejects.toThrow(ForbiddenException);
    await expect(controller.scrape('metrics-test-secret', remote, response())).resolves.toContain('infa_api_dispatch_total');
  });
});

describe('GET /metrics over real HTTP', () => {
  it('returns Prometheus text with the right content type to a loopback client', async () => {
    delete process.env.INTERNAL_AGENT_SECRET;
    const moduleRef = await Test.createTestingModule({ controllers: [MetricsController] }).compile();
    const app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    try {
      const { port } = app.getHttpServer().address() as { port: number };
      const res = await fetch(`http://127.0.0.1:${port}/metrics`);

      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/plain');
      expect(await res.text()).toContain('# TYPE infa_api_dispatch_total counter');
    } finally {
      await app.close();
    }
  });
});

describe('API counters', () => {
  const user: any = { id: 'user-1', orgId: 'org-1' };
  const paused = { id: 'campaign-1', orgId: 'org-1', status: 'PAUSED', mode: 'GEOGRAPHIC', config: {} };
  const buildService = () => {
    const prisma: any = {
      suppressionEntry: { findMany: jest.fn().mockResolvedValue([]) },
      campaign: {
        findFirst: jest.fn().mockResolvedValue(paused),
        update: jest.fn().mockResolvedValue({ ...paused, status: 'RUNNING' }),
      },
    };
    return new CampaignsService(prisma, { log: jest.fn() } as any);
  };

  it('counts a successful dispatch as ok', async () => {
    const before = await sample('infa_api_dispatch_total', { outcome: 'ok' });
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    try {
      await buildService().resume(user, 'campaign-1');
    } finally {
      fetchSpy.mockRestore();
    }
    expect(await sample('infa_api_dispatch_total', { outcome: 'ok' })).toBe(before + 1);
  });

  it('counts an agent HTTP error and an unreachable agent separately', async () => {
    const httpBefore = await sample('infa_api_dispatch_total', { outcome: 'http_error' });
    const downBefore = await sample('infa_api_dispatch_total', { outcome: 'unavailable' });

    let fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 503 }));
    await expect(buildService().resume(user, 'campaign-1')).rejects.toThrow();
    fetchSpy.mockRestore();

    fetchSpy = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(buildService().resume(user, 'campaign-1')).rejects.toThrow();
    fetchSpy.mockRestore();

    expect(await sample('infa_api_dispatch_total', { outcome: 'http_error' })).toBe(httpBefore + 1);
    expect(await sample('infa_api_dispatch_total', { outcome: 'unavailable' })).toBe(downBefore + 1);
  });

  it('counts progress callbacks by known event and buckets unknown names as other', async () => {
    delete process.env.INTERNAL_AGENT_SECRET;
    const gateway: any = { emitCampaignProgress: jest.fn(), emitCampaignCompleted: jest.fn() };
    const controller = new AgentsController(gateway, {} as any, {} as any);
    const progressBefore = await sample('infa_api_progress_callbacks_total', { event: 'campaign:progress' });
    const otherBefore = await sample('infa_api_progress_callbacks_total', { event: 'other' });

    controller.receiveProgress({ event: 'campaign:progress', campaignId: 'c1', orgId: 'o1', data: {} }, undefined, loopback);
    controller.receiveProgress({ event: 'made:up:event' as any, campaignId: 'c1', orgId: 'o1', data: {} }, undefined, loopback);

    expect(await sample('infa_api_progress_callbacks_total', { event: 'campaign:progress' })).toBe(progressBefore + 1);
    expect(await sample('infa_api_progress_callbacks_total', { event: 'other' })).toBe(otherBefore + 1);
  });
});
