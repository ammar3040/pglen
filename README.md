# JD PostgreSQL Change Inspector

See [Cell highlighting update](CHANGES-cell-highlighting.md) for the updated build, setup steps, validation, and tracking limits.

For versioned Windows/macOS/Linux builds and in-app updates, see [RELEASING.md](RELEASING.md). After the one-time setup, use `bun run app 1.0.1` (or `bun run app` to be prompted).

A dedicated read-only PostgreSQL browser & visual cell-level change inspector built for JD Webnship (`Local`, `Staging`, and `Live`).

## Color-Coding & Tabs

- **New Rows (Green):** Whole newly inserted rows highlight green across the entire row.
- **Manual Edits (Amber):** Individual cells edited manually (e.g. `pgAdmin`, `psql`, `DBeaver`, manual SQL) highlight amber with inline `was: <old>` diff previews.
- **MySQL → PG Sync (Blue/Cyan):** Rows or individual cells written by your one-way MySQL → PostgreSQL sync (`dms`, `importer`, `mysql*` roles or `application_name`) highlight cyan/blue, plus `MySQL #id` links from `migration.id_map`.
- **App API Writes (Purple):** Individual cells updated by backend services (`jd_app`, workers, `jd-core-api`) highlight purple.
- **Deleted Rows (Red):** Rows deleted inside the selected time window, reconstructed from `jd_inspector.change_events`.
- **Global Live Feed:** Chronological timeline of changes across all JD schemas.

## Run as a Windows Desktop App (.exe)

Double-click either built executable inside `release\`:

- **Portable single `.exe`:** `release\JD Postgres Change Inspector 1.0.0.exe`
- **Fast launch unpacked `.exe`:** `release\win-unpacked\JD Postgres Change Inspector.exe`

To rebuild the Windows `.exe` after any code changes:

```powershell
bun run app:build
```

In the app top bar, click **Staging / Live URLs** to configure **Local IP**, **Staging IP**, or **Live / Prod IP** using either **Host / IP + Port + Database + Username + Password** fields or a full PostgreSQL URL. Settings are saved in `data/connections.json` and shared between the Windows desktop app and the local web inspector.

## Run in Browser (`http://127.0.0.1:4188`)

```powershell
cd jd-db-inspector
bun run build
bun run start
# Open http://127.0.0.1:4188
```

For hot-reload frontend + API development:

```powershell
bun run dev
# UI: http://127.0.0.1:5188  |  API: http://127.0.0.1:4188
```

## Staging & Live Setup

1. Click **Staging / Live URLs** in the top bar (or fill `STAGING_DATABASE_URL` / `LIVE_DATABASE_URL` in `.env`).
2. Browse queries always run inside `BEGIN READ ONLY` with `statement_timeout = 12000ms`.
3. To track exact cell-level `old -> new` diffs on Staging or Live, click **Setup Triggers** to either run `sql/001_jd_inspector_install.sql` or copy the SQL for your DBA, and configure your MySQL sync role / `application_name` regex.
4. To remove triggers cleanly later, run `sql/002_jd_inspector_uninstall.sql`.
