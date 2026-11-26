-- Non-destructive append-only immutability enforcement for AuditLog
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'AuditLog records are append-only and cannot be updated';
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF current_setting('app.audit_retention_purge', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'AuditLog records cannot be deleted directly';
    END IF;
    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_immutable_trg ON "AuditLog";

CREATE TRIGGER audit_log_immutable_trg
BEFORE UPDATE OR DELETE ON "AuditLog"
FOR EACH ROW
EXECUTE FUNCTION prevent_audit_log_mutation();

CREATE INDEX IF NOT EXISTS "AuditLog_orgId_createdAt_desc_idx"
  ON "AuditLog" ("orgId", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "AuditLog_action_idx"
  ON "AuditLog" ("action");