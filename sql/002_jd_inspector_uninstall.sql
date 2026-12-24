-- Remove all PgLens / JD Inspector triggers and isolated schema cleanly.
-- Safe to run even if the tracker was only partially installed or already removed.
DO $$
DECLARE
  v_rec record;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_event_trigger WHERE evtname = 'trg_jd_inspector_auto_attach'
  ) THEN
    DROP EVENT TRIGGER trg_jd_inspector_auto_attach;
  END IF;
EXCEPTION WHEN insufficient_privilege THEN
  NULL;
END $$;

DO $$
DECLARE
  v_rec record;
BEGIN
  FOR v_rec IN
    SELECT n.nspname AS sname, c.relname AS tname
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE t.tgname = 'trg_jd_inspector_track'
       AND NOT t.tgisinternal
  LOOP
    BEGIN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_jd_inspector_track ON %I.%I;', v_rec.sname, v_rec.tname);
    EXCEPTION WHEN insufficient_privilege THEN
      NULL;
    END;
  END LOOP;
END $$;

DROP SCHEMA IF EXISTS jd_inspector CASCADE;
