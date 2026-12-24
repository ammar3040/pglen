-- Remove all JD Inspector triggers and isolated schema cleanly
SELECT jd_inspector.detach_all();
DROP SCHEMA IF EXISTS jd_inspector CASCADE;
