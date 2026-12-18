import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

function loadRootEnv(): void {
  const rootEnvPath = resolve(__dirname, '../../../.env');
  if (!existsSync(rootEnvPath)) return;

  const contents = readFileSync(rootEnvPath, 'utf8');
  for (const line of contents.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator <= 0) continue;

    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadRootEnv();
const prisma = new PrismaClient();

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function main(): Promise<void> {
  const email = required('INFOTECH_ADMIN_EMAIL').toLowerCase();
  const name = required('INFOTECH_ADMIN_NAME');
  const password = required('INFOTECH_ADMIN_INITIAL_PASSWORD');
  const orgSlug = process.env.INFOTECH_ADMIN_ORG_SLUG?.trim() || 'infotechsolutions-com-pk';

  const org = await prisma.organization.upsert({
    where: { slug: orgSlug },
    update: {},
    create: { name: 'InfoTech Solutions', slug: orgSlug },
    select: { id: true, isActive: true },
  });

  if (!org || !org.isActive) {
    throw new Error('The configured InfoTech workspace does not exist or is inactive');
  }

  const existing = await prisma.user.findUnique({
    where: { email_orgId: { email, orgId: org.id } },
    select: { id: true, role: true, isActive: true },
  });

  if (existing) {
    throw new Error('The requested admin email already exists; refusing to change it');
  }

  const existingAdmin = await prisma.user.findFirst({
    where: { orgId: org.id, role: UserRole.SUPER_ADMIN, isActive: true },
    select: { id: true },
  });

  if (existingAdmin) {
    throw new Error('An active company admin already exists; refusing to create a second one');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const created = await prisma.user.create({
    data: {
      orgId: org.id,
      email,
      name,
      passwordHash,
      role: UserRole.SUPER_ADMIN,
      isActive: true,
      mustChangePassword: true,
    },
    select: { id: true },
  });

  await prisma.auditLog.create({
    data: {
      orgId: org.id,
      userId: created.id,
      action: 'INFOTECH_COMPANY_ADMIN_BOOTSTRAPPED',
      entityType: 'User',
      entityId: created.id,
      newValue: { role: UserRole.SUPER_ADMIN, mustChangePassword: true },
    },
  });

  console.log('InfoTech company admin account created with forced first-login password change.');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : 'Company admin bootstrap failed');
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
