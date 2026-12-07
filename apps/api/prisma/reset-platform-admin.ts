import { PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value || value.length < 8) {
    throw new Error(`${name} is required and must contain at least 8 characters`);
  }
  return value;
}

async function main() {
  const email = (process.env.PLATFORM_ADMIN_EMAIL || 'superadmin@salesagentteam.com.pk')
    .trim()
    .toLowerCase();
  const password = required('PLATFORM_RESET_PASSWORD');
  const user = await prisma.user.findFirst({
    where: { email, role: UserRole.PLATFORM_ADMIN },
    select: { id: true, orgId: true, email: true },
  });

  if (!user) {
    throw new Error(`Platform Admin account not found for ${email}`);
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        mustChangePassword: true,
        passwordResetToken: null,
        passwordResetExpiresAt: null,
      },
    }),
    prisma.auditLog.create({
      data: {
        orgId: user.orgId,
        userId: user.id,
        action: 'PLATFORM_ADMIN_PASSWORD_RESET',
        entityType: 'User',
        entityId: user.id,
        newValue: { email: user.email, mustChangePassword: true },
      },
    }),
  ]);

  console.log(`Reset password for ${email}; first-login password change is required.`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : 'Platform password reset failed');
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
