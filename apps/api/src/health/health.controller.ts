import { Controller, Get } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';
import { PrismaService } from '../prisma/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async check() {
    let database = 'up';
    let evidencePersistence: 'ready' | 'legacy_fallback' | 'unknown' = 'unknown';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      const tables = await this.prisma.$queryRaw<Array<{ table_name: string }>>`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN ('SourceDocument', 'Claim')
      `;
      const names = new Set((tables || []).map((row) => row.table_name));
      evidencePersistence = names.has('SourceDocument') && names.has('Claim')
        ? 'ready'
        : 'legacy_fallback';
    } catch {
      database = 'down';
      evidencePersistence = 'unknown';
    }

    return {
      status: 'ok',
      service: 'infa-api',
      database,
      evidencePersistence,
      ...(evidencePersistence !== 'ready'
        ? { evidenceMigration: '0012_claims_evidence' }
        : {}),
      timestamp: new Date().toISOString(),
    };
  }
}
