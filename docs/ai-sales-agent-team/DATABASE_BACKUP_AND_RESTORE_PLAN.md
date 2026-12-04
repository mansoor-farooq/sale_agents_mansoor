# Database backup and restore plan

## What is backed up

The backup is a complete PostgreSQL database snapshot, not a backup tied to a particular Super Admin. It includes the schema, tables, indexes, constraints, users, organizations, tenant services, campaigns, leads, pipeline data, settings, audit records, and other persisted application data in one consistent dump.

One full dump is the correct recovery unit for the deployed application. A company-level export can be added later for portability, but it must not be confused with disaster recovery and must not bypass tenant authorization.

## Format and portability

`tools/database/backup.ps1` creates a PostgreSQL custom-format `.dump` file and a SHA-256 sidecar. The custom format is portable between machines running a compatible PostgreSQL major version and can be restored with `pg_restore` or selected in pgAdmin. With `-IncludePlainSql`, it also creates a readable `.sql` export for environments that specifically require a SQL script.

The target database must be created first. Restore into a separate empty/staging database before replacing a production database. Keep the PostgreSQL major version and required extensions (including `pgvector` where used) compatible with the source.

## Schedule and retention

The recommended startup policy is one server-side run every day at 02:00 local server time, retaining 30 days of successful snapshots. The interval is configuration, not application logic: the same script can be scheduled every two days or weekly. The scheduler must run on the server that can reach PostgreSQL; it must not depend on a browser session or a Company Admin click.

The script writes to `backups/database/` by default, validates the dump with `pg_restore --list`, writes a checksum, and removes files older than `RetentionDays`. This directory is intentionally ignored by Git because dumps contain live tenant data. Production deployments should copy completed dumps to encrypted, access-controlled off-site/object storage as a second copy.

## Windows Task Scheduler

Do not commit a machine-specific scheduled task. Register it on each deployment server after choosing the interval and output location:

```powershell
schtasks /Create /TN "Sales Agent Team Database Backup" /SC DAILY /ST 02:00 /TR "powershell.exe -NoProfile -ExecutionPolicy Bypass -File E:\sale_agents\tools\database\backup.ps1 -RetentionDays 30" /F
```

For a two-day schedule, use `/SC DAILY /MO 2`; for weekly, use `/SC WEEKLY /D SUN`. Run the task under a service account that can read the environment/secret store and write the backup directory. Prefer a secret manager or protected `PGPASSWORD`; never put a real password in Git or in the task command line.

## Linux/containers

Use the same script through PowerShell 7, or use an equivalent `pg_dump --format=custom --no-owner --no-privileges` cron/systemd job. Mount a persistent backup volume and send a second encrypted copy off-host. A container restart or a web-process restart must not delete the backup volume.

## Restore procedure

1. Verify the `.sha256` sidecar and inspect the dump with `pg_restore --list`.
2. Create a new staging database with the correct PostgreSQL version/extensions.
3. Run `tools/database/restore.ps1 -BackupFile <file> -TargetDatabaseUrl <staging-url> -Force`.
4. Run Prisma/application migrations only when the target code version requires them; do not use migrations as a substitute for restoring data.
5. Start the API against staging and verify login, tenant isolation, services, campaigns, leads, pipeline, and audit visibility.
6. Promote the restored database only after the application checks pass and a new backup of the current production database exists.

The restore script requires `-Force` because it cleans/replaces objects in the target database. It never downloads or exposes a dump through the web UI. Only an infrastructure operator should run it; raw database backups must not be available to Company Admins, Sales Managers, or Sales Reps.

## Operational checks

- Alert when a scheduled job exits non-zero or no fresh backup exists within the expected interval.
- Periodically perform a staging restore; a successful `pg_dump` alone does not prove recoverability.
- Keep at least one off-site encrypted copy and document who can decrypt it.
- Record backup/restore operational events outside the tenant audit UI; the application audit log is not a substitute for infrastructure logs.
- A backup captures all tenants together. If a customer needs a tenant-only export, implement a separate, permissioned export workflow with explicit field and relationship rules.
