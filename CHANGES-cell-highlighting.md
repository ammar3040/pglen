# Cell highlighting update

Working source is in this C: project. The D: archive and the original release/PgLens.exe are unchanged.

## Use

1. Open the updated desktop build in release-updated.
2. Configure the database connection. Existing credentials were not copied from the archive.
3. In **Setup Triggers**, use **Install tracker** or **Re-attach all tables** to upgrade that database's tracker. This executes DDL and requires an appropriately privileged account. The update has not been applied to your databases.
4. Select a table and time window. Refresh defaults to five seconds; Manual pauses polling.
5. A changed cell has a colored background and border. Click it (or focus it and press Enter) for its old/new values and history. Each cell preview shows its latest individual edit, including edits that restore an earlier value.

Amber means manual or unknown; purple means API; cyan means sync. New rows are green and deleted rows are red in the Deleted tab. Unknown sources remain visible in All rows and the timeline.

API roles, API/webhook application names, and manual-tool rules are editable in Setup Triggers. Labels are inferred from connection metadata, not authenticated proof of a human or API. For explicit API attribution, run `SET LOCAL jd.change_source = 'app_write'` in the **same transaction and connection** as the write.

## Correctness improvements

- Compare sensitive fields before redaction; record that a field changed without storing its secret values.
- Preserve NULL, JSON, arrays and unusual column names, including `__proto__` and the inspector's internal alias.
- Encode trigger primary-key column lists as JSON, supporting commas in column names.
- Attribute partition trigger events to the browsed parent table.
- Keep cells with unknown sources highlighted; include all sources in sidebar event totals.
- Read rows and events in one consistent database snapshot and ignore obsolete row responses after navigation.
- Refresh an open row's history when another change arrives.

## Coverage limits

Tracking begins after triggers are installed and active. It cannot reconstruct earlier changes. Views/materialized views, TRUNCATE, disabled/bypassed triggers, and replication writes that do not fire these triggers are not captured as cell edits. The automatic installer excludes audit/schema-migration tables; individual ordinary tables can be attached explicitly.

Tables without a primary key use a content fingerprint: duplicate rows cannot be distinguished and history can split after edits. Changing a primary key also splits history. A stable primary key is required for dependable long-term row history. Legacy text keys with delimiter characters can be ambiguous. These limitations are not solved by a faster refresh interval.

Cell history currently filters the latest 100 events for that row. Values in the configured sensitive-column list are redacted. Existing legacy events retain their original source labels; the new Unknown fallback applies to future writes after upgrading the tracker.

## Verification

TypeScript checks, production UI/Electron builds, and 21 database assertions passed. Database integration checks used a separate disposable PostgreSQL 16 cluster bound to 127.0.0.1:55439, which was stopped afterward. No user connection profiles were used. A graphical smoke test was blocked by the Windows sandbox's Electron directory permissions, so visual interaction was not verified here.

To repeat integration checks, initialize a disposable cluster at that port, apply sql/001_jd_inspector_install.sql, then run:

```text
npx tsc -p tsconfig.test.json
node .test-build/server/cell-highlights.integration.js
```

The test creates/drops only its `highlight_test` schema, but also reapplies the installer; never run it against an existing application database.
