import { HealthController } from './health.controller';

describe('HealthController evidence readiness', () => {
  it('reports normalized evidence persistence when both tables exist', async () => {
    const prisma = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ '?column?': 1 }])
        .mockResolvedValueOnce([{ table_name: 'SourceDocument' }, { table_name: 'Claim' }]),
    };
    const result = await new HealthController(prisma as any).check();
    expect(result).toMatchObject({ status: 'ok', database: 'up', evidencePersistence: 'ready' });
    expect(result).not.toHaveProperty('evidenceMigration');
  });

  it('reports legacy fallback and migration when normalized tables are absent', async () => {
    const prisma = {
      $queryRaw: jest
        .fn()
        .mockResolvedValueOnce([{ '?column?': 1 }])
        .mockResolvedValueOnce([{ table_name: 'Evidence' }]),
    };
    const result = await new HealthController(prisma as any).check();
    expect(result).toMatchObject({
      status: 'ok',
      database: 'up',
      evidencePersistence: 'legacy_fallback',
      evidenceMigration: '0012_claims_evidence',
    });
  });

  it('keeps database failure and evidence readiness visibly unknown', async () => {
    const prisma = { $queryRaw: jest.fn().mockRejectedValue(new Error('database unavailable')) };
    const result = await new HealthController(prisma as any).check();
    expect(result).toMatchObject({
      status: 'ok',
      database: 'down',
      evidencePersistence: 'unknown',
      evidenceMigration: '0012_claims_evidence',
    });
  });
});
