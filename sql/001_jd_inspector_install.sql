-- ============================================================================
-- JD PostgreSQL Change Inspector — Lightweight Trigger-Based Diff Tracker
-- Safe, isolated schema `jd_inspector`. Does not alter domain tables or RLS.
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS jd_inspector;

-- 1. Configurable source detection rules (per environment: Local / Staging / Live)
CREATE TABLE IF NOT EXISTS jd_inspector.settings (
  id                   int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  mysql_sync_roles     text[] NOT NULL DEFAULT ARRAY['dms_sync', 'mysql_sync', 'legacy_sync', 'cdc_sync'],
  mysql_sync_app_regex text   NOT NULL DEFAULT '(mysql|dms|cdc|importer|jd-import|legacy[-_]?sync|etl)',
  manual_app_regex     text   NOT NULL DEFAULT '(pgadmin|psql|dbeaver|datagrip|tableplus|navicat|postico|heidisql|adminer|beekeeper|omni|arctype)',
  app_roles            text[] NOT NULL DEFAULT ARRAY[
    'jd_app',
    'jd_billing_worker',
    'jd_courier_worker',
    'jd_risk_worker',
    'jd_security_worker',
    'jd_storefront',
    'jd_wallet_writer'
  ],
  app_name_regex       text   NOT NULL DEFAULT '^(jd-core-api|jd-platform|jd-worker|jd-scheduler|jd-public-api|jd-webhook|core-api)',
  retention_days       int    NOT NULL DEFAULT 30,
  updated_at           timestamptz NOT NULL DEFAULT now()
);

INSERT INTO jd_inspector.settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 2. Cell-level change log table
CREATE TABLE IF NOT EXISTS jd_inspector.change_events (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  schema_name  text NOT NULL,
  table_name   text NOT NULL,
  op           text NOT NULL CHECK (op IN ('INSERT', 'UPDATE', 'DELETE')),
  row_pk       jsonb NOT NULL,
  row_pk_text  text NOT NULL,
  source_kind  text NOT NULL CHECK (source_kind IN ('mysql_sync', 'manual_edit', 'app_write', 'unknown')),
  changed_cols text[] NOT NULL DEFAULT '{}',
  before_vals  jsonb,
  after_vals   jsonb,
  db_user      text NOT NULL DEFAULT session_user,
  role_name    text NOT NULL DEFAULT current_user,
  app_name     text NOT NULL DEFAULT coalesce(nullif(current_setting('application_name', true), ''), ''),
  app_user_id  text DEFAULT nullif(current_setting('app.user_id', true), ''),
  tx_id        bigint NOT NULL DEFAULT txid_current()
);

-- Upgrade existing installations without deleting their history.
ALTER TABLE jd_inspector.change_events DROP CONSTRAINT IF EXISTS change_events_source_kind_check;
ALTER TABLE jd_inspector.change_events ADD CONSTRAINT change_events_source_kind_check
  CHECK (source_kind IN ('mysql_sync', 'manual_edit', 'app_write', 'unknown'));

CREATE INDEX IF NOT EXISTS idx_jd_insp_table_time
  ON jd_inspector.change_events (schema_name, table_name, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_jd_insp_row_lookup
  ON jd_inspector.change_events (schema_name, table_name, row_pk_text, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_jd_insp_recent
  ON jd_inspector.change_events (occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_jd_insp_source_recent
  ON jd_inspector.change_events (source_kind, occurred_at DESC);

-- 3. Redact sensitive security/crypto columns before storing JSONB diffs
CREATE OR REPLACE FUNCTION jd_inspector.redact_row(p_row jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_sensitive text[] := ARRAY[
    'password_hash',
    'token_hash',
    'secret_hash',
    'code_hash',
    'ciphertext',
    'wrapped_dek',
    'key_cipher',
    'totp_secret',
    'recovery_code_hash'
  ];
  v_k text;
  v_out jsonb := p_row;
BEGIN
  IF p_row IS NULL THEN
    RETURN NULL;
  END IF;
  FOREACH v_k IN ARRAY v_sensitive LOOP
    IF v_out ? v_k AND v_out -> v_k IS NOT NULL AND v_out ->> v_k <> '' THEN
      v_out := jsonb_set(v_out, ARRAY[v_k], to_jsonb('***REDACTED***'::text), false);
    END IF;
  END LOOP;
  RETURN v_out;
END;
$$;

-- 4. Detect whether a write came from MySQL sync, Manual SQL/pgAdmin edit, or Application runtime
CREATE OR REPLACE FUNCTION jd_inspector.classify_source() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = jd_inspector, migration, pg_catalog AS $$
DECLARE
  v_override text := nullif(current_setting('jd.change_source', true), '');
  v_app_name text := coalesce(nullif(current_setting('application_name', true), ''), '');
  v_app_uid  text := nullif(current_setting('app.user_id', true), '');
  v_suser    text := session_user;
  v_cuser    text := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v_cfg      jd_inspector.settings%ROWTYPE;
  v_imp_run  boolean := false;
BEGIN
  IF v_override IN ('mysql_sync', 'manual_edit', 'app_write', 'unknown') THEN
    RETURN v_override;
  END IF;

  SELECT * INTO v_cfg FROM jd_inspector.settings WHERE id = 1;

  -- Interactive SQL GUIs & CLIs are always manual edits
  IF v_app_name <> '' AND v_app_name ~* v_cfg.manual_app_regex THEN
    RETURN 'manual_edit';
  END IF;

  -- Application runtime (app.user_id set by RLS context or core-api / worker roles)
  IF v_app_uid IS NOT NULL
     OR v_cuser = ANY (v_cfg.app_roles)
     OR v_suser = ANY (v_cfg.app_roles)
     OR (v_app_name <> '' AND v_app_name ~* v_cfg.app_name_regex) THEN
    RETURN 'app_write';
  END IF;

  -- Explicit MySQL -> Postgres sync tools / DMS / CDC / importer roles or app names
  IF v_suser = ANY (v_cfg.mysql_sync_roles)
     OR v_cuser = ANY (v_cfg.mysql_sync_roles)
     OR (v_app_name <> '' AND v_app_name ~* v_cfg.mysql_sync_app_regex) THEN
    RETURN 'mysql_sync';
  END IF;

  -- Check if an importer batch is actively running when jd-rebuild connects cleanly
  BEGIN
    IF pg_catalog.to_regclass('migration.runs') IS NOT NULL AND v_app_name = 'jd-rebuild' THEN
      SELECT EXISTS (
        SELECT 1 FROM migration.runs WHERE status = 'running' AND started_at >= now() - interval '12 hours'
      ) INTO v_imp_run;
      IF v_imp_run THEN
        RETURN 'mysql_sync';
      END IF;
    END IF;
  EXCEPTION WHEN insufficient_privilege OR undefined_table THEN
    v_imp_run := false;
  END;

  RETURN 'unknown';
END;
$$;

-- 5. Generic AFTER INSERT/UPDATE/DELETE trigger function (TG_ARGV[0] = comma-separated PK columns)
CREATE OR REPLACE FUNCTION jd_inspector.capture_row_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = jd_inspector, pg_catalog AS $$
DECLARE
  v_pk_spec   text := coalesce(TG_ARGV[0], '');
  v_pk_cols   text[];
  v_col       text;
  v_row_new   jsonb;
  v_row_old   jsonb;
  v_raw_new   jsonb;
  v_raw_old   jsonb;
  v_ref_row   jsonb;
  v_pk_obj    jsonb := '{}'::jsonb;
  v_pk_parts  text[] := '{}';
  v_pk_text   text := '';
  v_changed   text[] := '{}';
  v_before    jsonb := '{}'::jsonb;
  v_after     jsonb := '{}'::jsonb;
  v_k         text;
  v_val_new   jsonb;
  v_val_old   jsonb;
  v_source    text;
  v_schema    text := coalesce(TG_ARGV[1], TG_TABLE_SCHEMA);
  v_table     text := coalesce(TG_ARGV[2], TG_TABLE_NAME);
BEGIN
  IF TG_TABLE_SCHEMA IN ('pg_catalog', 'information_schema', 'pg_toast', 'jd_inspector', 'pglens')
     OR TG_TABLE_SCHEMA LIKE 'pg_temp%'
     OR TG_TABLE_SCHEMA LIKE 'pg_toast%' THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_row_new := jd_inspector.redact_row(to_jsonb(NEW));
    v_ref_row := v_row_new;
  ELSIF TG_OP = 'UPDATE' THEN
    v_raw_new := to_jsonb(NEW);
    v_raw_old := to_jsonb(OLD);
    v_row_new := jd_inspector.redact_row(v_raw_new);
    v_row_old := jd_inspector.redact_row(v_raw_old);
    v_ref_row := v_row_new;
  ELSE
    v_row_old := jd_inspector.redact_row(to_jsonb(OLD));
    v_ref_row := v_row_old;
  END IF;

  -- Build canonical primary key JSON + text identifier
  IF v_pk_spec <> '' THEN
    SELECT array_agg(value) INTO v_pk_cols FROM jsonb_array_elements_text(v_pk_spec::jsonb);
    FOREACH v_col IN ARRAY v_pk_cols LOOP
      v_pk_obj := v_pk_obj || jsonb_build_object(v_col, v_ref_row -> v_col);
      v_pk_parts := array_append(v_pk_parts, v_col || '=' || coalesce(v_ref_row ->> v_col, 'NULL'));
    END LOOP;
    v_pk_text := array_to_string(v_pk_parts, '|');
  ELSE
    v_pk_text := md5(v_ref_row::text);
    v_pk_obj := jsonb_build_object('_row_hash', v_pk_text);
  END IF;

  v_source := jd_inspector.classify_source();

  IF TG_OP = 'INSERT' THEN
    SELECT coalesce(array_agg(k.col ORDER BY k.col), '{}')
      INTO v_changed
      FROM jsonb_object_keys(v_row_new) AS k(col);

    INSERT INTO jd_inspector.change_events (
      schema_name, table_name, op, row_pk, row_pk_text, source_kind,
      changed_cols, before_vals, after_vals
    ) VALUES (
      v_schema, v_table, 'INSERT', v_pk_obj, v_pk_text, v_source,
      v_changed, NULL, v_row_new
    );

  ELSIF TG_OP = 'UPDATE' THEN
    -- Compare original values, then store redacted values. Two different secrets
    -- must still highlight even though neither value may appear in the log.
    FOR v_k, v_val_new IN SELECT key, value FROM jsonb_each(v_raw_new) LOOP
      IF v_val_new IS DISTINCT FROM (v_raw_old -> v_k) THEN
        v_changed := array_append(v_changed, v_k);
        v_before  := v_before || jsonb_build_object(v_k, v_row_old -> v_k);
        v_after   := v_after  || jsonb_build_object(v_k, v_row_new -> v_k);
      END IF;
    END LOOP;

    -- Skip no-op updates where zero column values changed
    IF cardinality(v_changed) = 0 THEN
      RETURN NULL;
    END IF;

    INSERT INTO jd_inspector.change_events (
      schema_name, table_name, op, row_pk, row_pk_text, source_kind,
      changed_cols, before_vals, after_vals
    ) VALUES (
      v_schema, v_table, 'UPDATE', v_pk_obj, v_pk_text, v_source,
      v_changed, v_before, v_after
    );

  ELSIF TG_OP = 'DELETE' THEN
    SELECT coalesce(array_agg(k.col ORDER BY k.col), '{}')
      INTO v_changed
      FROM jsonb_object_keys(v_row_old) AS k(col);

    INSERT INTO jd_inspector.change_events (
      schema_name, table_name, op, row_pk, row_pk_text, source_kind,
      changed_cols, before_vals, after_vals
    ) VALUES (
      v_schema, v_table, 'DELETE', v_pk_obj, v_pk_text, v_source,
      v_changed, v_row_old, NULL
    );
  END IF;

  RETURN NULL;
END;
$$;

-- 6. Attach trigger helper for one table (resolves exact PK column list)
CREATE OR REPLACE FUNCTION jd_inspector.attach_table(p_schema text, p_table text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = jd_inspector, pg_catalog AS $$
DECLARE
  v_oid     oid;
  v_relkind "char";
  v_pk_cols text := '';
BEGIN
  IF p_schema IN ('pg_catalog', 'information_schema', 'pg_toast', 'jd_inspector', 'pglens')
     OR p_schema LIKE 'pg_temp%'
     OR p_schema LIKE 'pg_toast%' THEN
    RETURN 'skipped_internal';
  END IF;

  SELECT c.oid, c.relkind
    INTO v_oid, v_relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = p_schema
     AND c.relname = p_table
     AND c.relkind IN ('r', 'p')
     AND NOT c.relispartition;

  IF v_oid IS NULL THEN
    RETURN 'skipped_not_found';
  END IF;

  SELECT coalesce(jsonb_agg(a.attname ORDER BY k.ord)::text, '')
    INTO v_pk_cols
    FROM pg_index i
    CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
   WHERE i.indrelid = v_oid
     AND i.indisprimary;

  -- For partitioned parent tables pass parent schema/table explicitly so child
  -- partition inserts log under the parent table. For regular tables let
  -- TG_TABLE_SCHEMA / TG_TABLE_NAME resolve dynamically across table renames.
  IF v_relkind = 'p' THEN
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_jd_inspector_track ON %I.%I;
       CREATE TRIGGER trg_jd_inspector_track
       AFTER INSERT OR UPDATE OR DELETE ON %I.%I
       FOR EACH ROW EXECUTE FUNCTION jd_inspector.capture_row_change(%L, %L, %L);',
      p_schema, p_table, p_schema, p_table, v_pk_cols, p_schema, p_table
    );
  ELSE
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_jd_inspector_track ON %I.%I;
       CREATE TRIGGER trg_jd_inspector_track
       AFTER INSERT OR UPDATE OR DELETE ON %I.%I
       FOR EACH ROW EXECUTE FUNCTION jd_inspector.capture_row_change(%L);',
      p_schema, p_table, p_schema, p_table, v_pk_cols
    );
  END IF;

  RETURN coalesce(nullif(v_pk_cols, ''), '_no_pk_');
END;
$$;

-- 6b. Detach trigger helper for one table
CREATE OR REPLACE FUNCTION jd_inspector.detach_table(p_schema text, p_table text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = jd_inspector, pg_catalog AS $$
BEGIN
  EXECUTE format('DROP TRIGGER IF EXISTS trg_jd_inspector_track ON %I.%I;', p_schema, p_table);
  RETURN true;
END;
$$;

-- 7. Attach triggers to all domain tables (skips system/audit/migration-log/dbmate internals)
CREATE OR REPLACE FUNCTION jd_inspector.attach_all(
  p_schemas text[] DEFAULT NULL,
  p_include_logs boolean DEFAULT false
) RETURNS TABLE (schema_name text, table_name text, pk_cols text, status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = jd_inspector, pg_catalog AS $$
DECLARE
  v_rec record;
  v_pk  text;
BEGIN
  FOR v_rec IN
    SELECT n.nspname AS sname, c.relname AS tname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p')
       AND NOT c.relispartition
       AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'jd_inspector', 'pglens')
       AND n.nspname NOT LIKE 'pg_temp%'
       AND n.nspname NOT LIKE 'pg_toast%'
       AND NOT (n.nspname = 'public' AND c.relname IN (
         'schema_migrations',
         '_prisma_migrations',
         '__drizzle_migrations',
         'flyway_schema_history',
         'knex_migrations',
         'knex_migrations_lock',
         'sequelize_meta'
       ))
       AND (p_include_logs OR n.nspname NOT IN ('audit'))
       AND (p_schemas IS NULL OR n.nspname = ANY (p_schemas))
     ORDER BY n.nspname, c.relname
  LOOP
    BEGIN
      v_pk := jd_inspector.attach_table(v_rec.sname, v_rec.tname);
      schema_name := v_rec.sname;
      table_name  := v_rec.tname;
      pk_cols     := v_pk;
      status      := 'attached';
      RETURN NEXT;
    EXCEPTION WHEN insufficient_privilege OR object_not_in_prerequisite_state THEN
      schema_name := v_rec.sname;
      table_name  := v_rec.tname;
      pk_cols     := '';
      status      := 'skipped_permission';
      RETURN NEXT;
    END;
  END LOOP;
END;
$$;

-- 8. Remove triggers cleanly from all tables
CREATE OR REPLACE FUNCTION jd_inspector.detach_all() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = jd_inspector, pg_catalog AS $$
DECLARE
  v_rec record;
  v_cnt int := 0;
BEGIN
  FOR v_rec IN
    SELECT n.nspname AS sname, c.relname AS tname
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE t.tgname = 'trg_jd_inspector_track'
       AND NOT t.tgisinternal
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_jd_inspector_track ON %I.%I;', v_rec.sname, v_rec.tname);
    v_cnt := v_cnt + 1;
  END LOOP;
  RETURN v_cnt;
END;
$$;

-- 9. Prune old events beyond retention_days
CREATE OR REPLACE FUNCTION jd_inspector.prune_old_events(p_days int DEFAULT NULL) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = jd_inspector, pg_catalog AS $$
DECLARE
  v_days int;
  v_deleted bigint;
BEGIN
  SELECT coalesce(p_days, retention_days, 30) INTO v_days FROM jd_inspector.settings WHERE id = 1;
  DELETE FROM jd_inspector.change_events
   WHERE occurred_at < now() - make_interval(days => v_days);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

-- Grants for read-only inspector accounts if present
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'jd_readonly') THEN
    GRANT USAGE ON SCHEMA jd_inspector TO jd_readonly;
    GRANT SELECT ON jd_inspector.change_events, jd_inspector.settings TO jd_readonly;
  END IF;
END $$;

-- Immediately attach to all JD domain tables!
SELECT * FROM jd_inspector.attach_all(NULL, false);

-- Auto-attach trigger to every future CREATE TABLE when installed by a superuser/DBA.
-- Safely skipped if the installing DB role does not have event-trigger privileges.
CREATE OR REPLACE FUNCTION jd_inspector.on_ddl_create_table() RETURNS event_trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = jd_inspector, pg_catalog AS $$
DECLARE
  v_obj record;
BEGIN
  FOR v_obj IN
    SELECT schema_name, objid
      FROM pg_event_trigger_ddl_commands()
     WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
       AND object_type = 'table'
  LOOP
    IF v_obj.schema_name NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'jd_inspector', 'pglens', 'audit')
       AND v_obj.schema_name NOT LIKE 'pg_temp%'
       AND v_obj.schema_name NOT LIKE 'pg_toast%' THEN
      PERFORM jd_inspector.attach_table(
        v_obj.schema_name,
        (SELECT relname FROM pg_class WHERE oid = v_obj.objid)
      );
    END IF;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND rolsuper) THEN
    DROP EVENT TRIGGER IF EXISTS trg_jd_inspector_auto_attach;
    CREATE EVENT TRIGGER trg_jd_inspector_auto_attach
      ON ddl_command_end
      WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      EXECUTE FUNCTION jd_inspector.on_ddl_create_table();
  END IF;
EXCEPTION WHEN insufficient_privilege THEN
  NULL;
END $$;
