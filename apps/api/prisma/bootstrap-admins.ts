import { PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
const tenantModules = [
  'dashboard',
  'workbench',
  'leads',
  'companies',
  'campaigns',
  'pipeline',
  'review-queue',
  'analytics',
  'settings',
];

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required to create the missing bootstrap account`);
  return value;
}

async function ensurePlatformAdmin() {
  const org = await prisma.organization.upsert({
    where: { slug: 'platform-hq' },
    update: {},
    create: {
      name: 'Platform HQ',
      slug: 'platform-hq',
      enabledModules: tenantModules,
    },
  });

  const email = 'superadmin@salesagentteam.com.pk';
  const existing = await prisma.user.findUnique({
    where: { email_orgId: { email, orgId: org.id } },
    select: { id: true, role: true },
  });
  if (existing) {
    if (existing.role !== UserRole.PLATFORM_ADMIN) {
      await prisma.user.update({
        where: { id: existing.id },
        data: { role: UserRole.PLATFORM_ADMIN },
      });
      await prisma.auditLog.create({
        data: {
          orgId: org.id,
          userId: existing.id,
          action: 'PLATFORM_BOOTSTRAP_ROLE_REPAIRED',
          entityType: 'User',
          entityId: existing.id,
          newValue: { email, role: UserRole.PLATFORM_ADMIN },
        },
      });
    }
    return;
  }

  const emailInOtherTenant = await prisma.user.findFirst({
    where: { email, orgId: { not: org.id } },
    select: { id: true },
  });
  if (emailInOtherTenant) {
    throw new Error('Platform bootstrap email already belongs to another tenant; refusing promotion');
  }

  const passwordHash = await bcrypt.hash(required('PLATFORM_BOOTSTRAP_PASSWORD'), 12);
  const created = await prisma.user.create({
    data: {
      orgId: org.id,
      email,
      name: process.env.PLATFORM_BOOTSTRAP_NAME?.trim() || 'Sales Agent Team Admin',
      passwordHash,
      role: UserRole.PLATFORM_ADMIN,
      isActive: true,
      mustChangePassword: true,
    },
    select: { id: true },
  });
  await prisma.auditLog.create({
    data: {
      orgId: org.id,
      userId: created.id,
      action: 'PLATFORM_BOOTSTRAP_ACCOUNT_CREATED',
      entityType: 'User',
      entityId: created.id,
      newValue: { email, role: UserRole.PLATFORM_ADMIN, mustChangePassword: true },
    },
  });
}

async function ensureInfoTechCompanyAdmin() {
  const org = await prisma.organization.upsert({
    where: { slug: 'infotechsolutions-com-pk' },
    update: {},
    create: {
      name: 'InfoTechSolutions.com.pk',
      slug: 'infotechsolutions-com-pk',
      settings: {
        country: 'Pakistan',
        defaultCity: 'Karachi',
        currency: 'PKR',
        timezone: 'Asia/Karachi',
      },
      enabledModules: tenantModules,
    },
  });

  const existingAdmin = await prisma.user.findFirst({
    where: { orgId: org.id, role: UserRole.SUPER_ADMIN },
    select: { id: true },
  });
  if (existingAdmin) return;

  const email = (process.env.INFOTECH_ADMIN_EMAIL || 'super@infotech.com.pk')
    .trim()
    .toLowerCase();
  const existingUser = await prisma.user.findUnique({
    where: { email_orgId: { email, orgId: org.id } },
    select: { id: true, role: true },
  });
  if (existingUser) {
    if (existingUser.role === UserRole.PLATFORM_ADMIN) {
      throw new Error('Refusing to convert a Platform Super Admin into an InfoTech Company Admin');
    }
    throw new Error('Configured InfoTech admin email is already used by a non-admin account');
  }

  const passwordHash = await bcrypt.hash(
    required('INFOTECH_ADMIN_INITIAL_PASSWORD'),
    12,
  );
  const created = await prisma.user.create({
    data: {
      orgId: org.id,
      email,
      name: required('INFOTECH_ADMIN_NAME'),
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
      userId: null,
      action: 'INFOTECH_COMPANY_ADMIN_BOOTSTRAPPED',
      entityType: 'User',
      entityId: created.id,
      newValue: { email, role: UserRole.SUPER_ADMIN, mustChangePassword: true },
    },
  });
}

async function main() {
  await ensurePlatformAdmin();
  await ensureInfoTechCompanyAdmin();
  console.log('Platform and InfoTech admin accounts are provisioned safely.');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : 'Admin provisioning failed');
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
