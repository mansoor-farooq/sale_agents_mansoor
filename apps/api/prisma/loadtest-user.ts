// Local dev only. Usage: tsx prisma/loadtest-user.ts create <out-env-file> | remove
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const EMAIL = 'k6-loadtest@example.test';
const ORG_SLUG = process.env.LOADTEST_ORG_SLUG || 'infotech-solutions';

const envPath = resolve(__dirname, '../../../.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0 && !line.trim().startsWith('#')) {
      const k = line.slice(0, i).trim();
      if (process.env[k] === undefined) process.env[k] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    }
  }
}
if (process.env.NODE_ENV === 'production') throw new Error('refusing to run with NODE_ENV=production');
const dbUrl = process.env.DATABASE_URL ?? '';
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(dbUrl)) throw new Error('refusing: DATABASE_URL is not local');

const prisma = new PrismaClient();

async function main() {
  const [cmd, outFile] = process.argv.slice(2);
  const org = await prisma.organization.findUnique({ where: { slug: ORG_SLUG }, select: { id: true } });
  if (!org) throw new Error(`org ${ORG_SLUG} not found`);
  if (cmd === 'create') {
    if (!outFile) throw new Error('out env file required');
    const password = randomBytes(18).toString('base64url');
    const passwordHash = await bcrypt.hash(password, 12);
    await prisma.user.upsert({
      where: { email_orgId: { email: EMAIL, orgId: org.id } },
      update: { passwordHash, isActive: true, mustChangePassword: false, role: UserRole.SALES_REP },
      create: { orgId: org.id, email: EMAIL, name: 'k6 load test', passwordHash, role: UserRole.SALES_REP, isActive: true, mustChangePassword: false },
    });
    writeFileSync(outFile, `K6_EMAIL=${EMAIL}\nK6_PASSWORD=${password}\n`);
    console.log('load-test user ready (SALES_REP); credentials written to', outFile);
  } else if (cmd === 'remove') {
    const r = await prisma.user.deleteMany({ where: { email: EMAIL, orgId: org.id } });
    console.log('removed users:', r.count);
  } else throw new Error('usage: create <file> | remove');
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
