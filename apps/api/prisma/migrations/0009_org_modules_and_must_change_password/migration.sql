-- Add per-organization enabledModules and per-user mustChangePassword
ALTER TABLE "Organization"
  ADD COLUMN IF NOT EXISTS "enabledModules" TEXT[] NOT NULL DEFAULT ARRAY['dashboard', 'workbench', 'leads', 'companies', 'campaigns', 'pipeline', 'review-queue', 'analytics', 'settings'];

ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;