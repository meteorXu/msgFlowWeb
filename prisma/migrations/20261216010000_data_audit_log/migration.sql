-- Statement attribution for destructive changes.
--
-- The 2026-12-13 loss (a cascade that emptied the user tables) had to be
-- reconstructed from the schema and the backups, because nothing in the
-- database said which session did it. This records every DELETE, UPDATE and
-- TRUNCATE on the business tables with the session that ran it.
--
-- The audit is deliberately limited to the small business tables. The bulk
-- tables (SignalClassification, Message, MessageHistory) are cleaned and
-- rebuilt by design, and auditing their deletions would write millions of
-- rows for an operation that is expected.

CREATE TABLE IF NOT EXISTS "DataAuditLog" (
    "id" TEXT NOT NULL,
    "tableName" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "rowId" TEXT,
    "actor" TEXT NOT NULL,
    "sessionUser" TEXT,
    "applicationName" TEXT,
    "clientAddr" TEXT,
    "statement" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DataAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "DataAuditLog_tableName_at_idx" ON "DataAuditLog" ("tableName", "at" DESC);
CREATE INDEX IF NOT EXISTS "DataAuditLog_at_idx" ON "DataAuditLog" ("at" DESC);

CREATE OR REPLACE FUNCTION msgflow_write_data_audit() RETURNS trigger AS $$
DECLARE
    audited_row_id TEXT;
    audited_row JSONB;
BEGIN
    -- Not every audited table is keyed by "id" (RegistrationCode is keyed by
    -- its email), so the key is read out of the row itself and the whole row
    -- is the fallback.
    IF (TG_OP = 'DELETE') THEN
        audited_row := to_jsonb(OLD);
    ELSE
        audited_row := to_jsonb(NEW);
    END IF;
    audited_row_id := COALESCE(
        audited_row->>'id',
        audited_row->>'email',
        audited_row->>'key',
        left(audited_row::text, 200)
    );
    INSERT INTO "DataAuditLog" (
        "id", "tableName", "operation", "rowId", "actor", "sessionUser",
        "applicationName", "clientAddr", "statement", "at"
    ) VALUES (
        md5(random()::text || clock_timestamp()::text || TG_TABLE_NAME || audited_row_id),
        TG_TABLE_NAME,
        TG_OP,
        audited_row_id,
        current_user,
        session_user,
        current_setting('application_name', true),
        inet_client_addr()::text,
        current_query(),
        clock_timestamp()
    );
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION msgflow_write_data_audit_truncate() RETURNS trigger AS $$
BEGIN
    INSERT INTO "DataAuditLog" (
        "id", "tableName", "operation", "rowId", "actor", "sessionUser",
        "applicationName", "clientAddr", "statement", "at"
    ) VALUES (
        md5(random()::text || clock_timestamp()::text || TG_TABLE_NAME),
        TG_TABLE_NAME,
        'TRUNCATE',
        NULL,
        current_user,
        session_user,
        current_setting('application_name', true),
        inet_client_addr()::text,
        current_query(),
        clock_timestamp()
    );
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Row level: DELETE on the child tables also fires when a parent row is
-- deleted with ON DELETE CASCADE, so a cascade that empties the user
-- tables leaves one audit row per affected row.
DO $$
DECLARE
    audited_table TEXT;
BEGIN
    FOREACH audited_table IN ARRAY ARRAY[
        'User', 'Admin', 'Subscription', 'PointsHistory', 'ChannelStar',
        'RegistrationCode', 'SystemSettings', 'PageEvent', 'Channel'
    ] LOOP
        EXECUTE format(
            'DROP TRIGGER IF EXISTS "msgflow_audit_delete_%s" ON %I',
            lower(audited_table), audited_table
        );
        EXECUTE format(
            'CREATE TRIGGER "msgflow_audit_delete_%s" AFTER DELETE ON %I '
            'FOR EACH ROW EXECUTE FUNCTION msgflow_write_data_audit()',
            lower(audited_table), audited_table
        );
    END LOOP;
END;
$$;

-- Statement level: TRUNCATE does not fire row triggers, and a truncated
-- table is exactly the kind of accident this audit exists for.
DO $$
DECLARE
    audited_table TEXT;
BEGIN
    FOREACH audited_table IN ARRAY ARRAY[
        'User', 'Admin', 'Subscription', 'PointsHistory', 'ChannelStar',
        'RegistrationCode', 'SystemSettings', 'PageEvent', 'Channel'
    ] LOOP
        EXECUTE format(
            'DROP TRIGGER IF EXISTS "msgflow_audit_truncate_%s" ON %I',
            lower(audited_table), audited_table
        );
        EXECUTE format(
            'CREATE TRIGGER "msgflow_audit_truncate_%s" AFTER TRUNCATE ON %I '
            'FOR EACH STATEMENT EXECUTE FUNCTION msgflow_write_data_audit_truncate()',
            lower(audited_table), audited_table
        );
    END LOOP;
END;
$$;

-- The runtime role writes the audit rows through the trigger, so it needs
-- the insert right. The role only exists on the production host.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'msgflow_app') THEN
        EXECUTE 'GRANT INSERT ON "DataAuditLog" TO msgflow_app';
        EXECUTE 'GRANT SELECT ON "DataAuditLog" TO msgflow_app';
    END IF;
END;
$$;
