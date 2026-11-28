-- Migration 0008 promoted a tenant admin by email alone. Restore that known
-- InfoTech tenant account to Company Admin without touching other identities.
UPDATE "User" AS u
SET role = 'SUPER_ADMIN'
FROM "Organization" AS o
WHERE u."orgId" = o.id
  AND o.slug = 'infotech-solutions'
  AND lower(u.email) = 'super@infotech.com.pk'
  AND u.role = 'PLATFORM_ADMIN';
