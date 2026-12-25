# PgLens 1.0.4 migration assessment

Status: migration started; native foundation is in `src-tauri/`. Migration and release are not complete. Read `MIGRATION-PLAN.md` for the current checkpoint and ordered continuation checklist.

The desktop application is `jd-db-inspector`; `pglen` is the separate marketing website. The current desktop version is 1.0.3. Its working tree was clean when inspected.

## Required implementation

The React/Vite frontend can remain. Replacing Electron alone will not produce a Rust-only application: the database backend currently uses Node's HTTP server, filesystem APIs, and the `pg` driver.

| Current implementation | Tauri v2 replacement |
| --- | --- |
| `electron/main.ts`, `electron/preload.cjs` | Rust entry point, native WebView window, narrowly scoped Tauri commands and window permissions |
| `src/api/client.ts` HTTP calls | Typed invoke adapter preserving response shapes from `server/types.ts` |
| `server/connections.ts` | Rust PostgreSQL connection pools, existing SSL mode behavior, profile persistence and migration |
| `server/introspect.ts` | Rust table metadata, paginated rows, filtering, sorting, row history, timeline and cell annotations |
| `server/tracker.ts` and `sql/` | Rust tracker commands using existing SQL resources, preserving explicit install/uninstall confirmation |
| `electron/updater.ts` and update controller | Tauri-compatible release notification/update mechanism and transition from existing Electron installations |
| Electron builder and release scripts | Native Tauri installers, Rust CI, signing, notarization and artifact validation |

Preserve existing profile files during migration. Electron's user-data location must be explicitly imported; a Tauri bundle identifier alone does not guarantee that the new application uses the same directory. Never include local `data/` or `.env` files in installers.

The frontend also depends on `window.pglensWindow` for window controls, version display and update notifications. Port that bridge and review custom titlebar dragging and resizing on every OS. Update the Electron-specific security description in `AboutModal.tsx`.

## Build availability

Rust and Cargo were not found on PATH or in the checked conventional Rust installation paths. A native build therefore cannot currently be validated here. Windows Tauri builds require the Rust MSVC toolchain and Microsoft C++ build tools; see https://v2.tauri.app/start/prerequisites/ . macOS artifacts require a macOS runner and signing/notarization credentials.

## Release acceptance

Before promoting 1.0.4, compare Rust API results with the existing database integration fixtures, including cell highlighting, deleted rows, tracker settings and SSL behavior. Validate profile migration, window controls and installation upgrades. Build each supported OS on its native runner and verify signatures where configured.

Measure installed size, installer download size, cold startup and total process memory on the same machines and database workload as 1.0.3. The proposed 8–15 MB installer and 40–90 MB idle RAM figures are targets, not measurements of PgLens. WebView runtime installation can add download size on machines without that runtime.

Do not publish the existing Electron workflow as 1.0.4 and describe it as Tauri. Version metadata remains 1.0.3 until the migration is implemented and verified.
