# PgLens Rust/Tauri v2 migration — resume here

Goal: release 1.0.4 using Rust + the native OS WebView, preserving all existing database features and React UI. No Node/Bun sidecar or bundled Chromium in the shipped app. Build-time JavaScript tooling remains necessary.

## Current checkpoint

- Original application: Electron 1.0.3. Production scripts and GitHub release `v1.0.3` remain intact during migration.
- Assessment: `TAURI-MIGRATION.md`.
- Source of truth for existing API behavior: `server/app-server.ts`, `server/types.ts`, `src/api/client.ts`.
- **Toolchain installed & verified on this PC:** `rustc 1.101.0`, `cargo 1.101.0`, Visual Studio Community 18 (`MSVC 14.51.36231`), Windows 11 SDK `10.0.26100.0`, Edge WebView2 `159.0.4402.78`, `node`, `bun`.
- **Full native Rust backend implemented & verified under `src-tauri/`:**
  - `models.rs` (camelCase serde parity with `server/types.ts`)
  - `database.rs` (SQLx lazy/temp pools, explicit TLS policy, read-only & maintenance tx guards)
  - `connections.rs` (one-time Electron/portable profile migration, IPv6/URL escaping, password-preserving edits, masking, malformed JSON guard, lazy pool cache & invalidation, orderly shutdown)
  - `tracker.rs` (embedded `sql/001_jd_inspector_install.sql` & `002_jd_inspector_uninstall.sql`, confirmation guards, regex validation, retention bounds, domain filter parity)
  - `introspect.rs` (`to_jsonb` lossless decoding, `bigint` string parity, `bytea` truncation, sensitive-column redaction, all 6 diff tabs, row history + audit fallback, timeline filtering)
  - `updater.rs` (single update API: `updateApiUrl` or GitHub Releases fallback, preferred direct OS installer, HTTPS validation, OS browser opener)
  - `main.rs` + `capabilities/main.json` (all IPC commands, window controls, bounds, version/platform, background update check, exit pool shutdown)
  - `pg_parity_test.rs` (`#[ignore]` real PostgreSQL 16 integration test)
- **Dual-mode frontend adapter implemented & built:** `src/tauri-bridge.ts`, `src/api/client.ts` (Tauri IPC first, HTTP fallback for dev/Electron), `src/main.tsx`, updated `src/components/AboutModal.tsx`.
- **Verified checks passed (2026-12-25):**
  - `bun run typecheck` + `bun run build` (Vite `dist/assets/index-C9eZMUxO.js`, 101.62 KB gzip)
  - `cargo test --manifest-path src-tauri/Cargo.toml`: **6/6** unit tests passed (0.01s)
  - Live disposable PostgreSQL 16 parity test (`cargo test -- --ignored --nocapture`): **1/1 passed** (0.78s)
  - `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: **clean (0 warnings)**
  - Standalone release build (`cargo build --release --features tauri/custom-protocol`): **4,591,616 bytes (4.38 MB)** at `src-tauri/target/release/pglens-desktop.exe`
  - Boot smoke test (5s idle, `HasExited: False`, empty `STDERR`): Rust host Working Set **51.2 MB**; 6 WebView2 child processes summed Working Set **371.2 MB** (422.4 MB summed tree Working Set — note shared DLL pages are counted per process).
- **Still pending before releasing 1.0.4:** manual visual QA of every screen inside the Tauri preview window, custom frameless rounded window parity check (currently native OS decorations for stability), Tauri bundle/installer config (`bundle.active: true`, NSIS/DMG/DEB/AppImage CI workflow), OS keychain review for saved DB credentials, and Electron `1.0.3` → Tauri `1.0.4` upgrade transition plan.

## Architecture decisions

1. Keep React, CSS and Vite. Use Tauri IPC directly; eliminate the production localhost HTTP server.
2. Use SQLx PostgreSQL with Tokio and native TLS. Lazy pools: min 0, max 3 per environment, 15s idle timeout, 8s acquire timeout. Explicit SSL selection (`require` = VerifyFull, `no-verify` = Require, `disable` = Disable).
3. Browse in repeatable-read, read-only transactions with 12s statement deadlines. Tracker writes get separate explicit commands and 30s deadlines. Never expose arbitrary SQL execution to the renderer.
4. Keep response shapes in `server/types.ts`. Parameterize values; quote schema/table identifiers and validate sort columns against metadata.
5. Embed tracker SQL via `include_str!`. Preserve behavior before optimizing queries.
6. Migrate existing Electron profiles once without deleting the original. Never overwrite destination or silently discard malformed JSON. Review OS credential storage before final release.
7. Native window decorations enabled for the preview alpha; verify custom frameless/rounded controls before enabling them in 1.0.4.
8. Optimize measured bottlenecks: bounded result pages, no overlapping polling, pause hidden-window polling, reuse pools. Benchmark full process tree including WebView workers (private working set & cold startup).

## Ordered implementation checklist

### A. Tooling and foundation
- [x] Find/install accessible Rust MSVC and C++ build tools, Windows 11 SDK 26100, Node/npm/bun.
- [x] Add Tauri v2 manifest, config, capabilities and Rust entrypoint.
- [x] Resolve dependencies and create `Cargo.lock`; pass `cargo clippy -- -D warnings`.
- [ ] Add opt-in native development scripts (`tauri:dev`, `tauri:build`); do not replace working Electron release commands prematurely.

### B. Connections (reference: server/connections.ts)
- [x] Serde models matching camelCase UI payloads and all three SSL modes.
- [x] Load/save profiles, defaults, URL validation/building, password-preserving edits, masked public representation.
- [x] One-time import from Electron user-data directory and legacy portable data; never overwrite destination or silently discard malformed JSON.
- [x] Lazy bounded pools, invalidation on edits, temporary connection testing and orderly shutdown.
- [x] Read-only and maintenance transactions.
- [x] Unit tests: URL escaping/IPv6, SSL URL precedence, masking, blank-password edit, malformed profile, non-overwrite migration.

### C. Tracker (reference: server/tracker.ts; sql/)
- [x] Status including domain-table filtering, partition handling, settings and source counts.
- [x] Install/uninstall with confirmation required at the Rust command boundary.
- [x] Attach table with bound schema/table arguments.
- [x] Settings updates with PostgreSQL regex validation and retention bounds.
- [x] Integration tests against disposable PostgreSQL 16 (never run on user databases).

### D. Introspection (reference: server/introspect.ts)
- [x] Schema/table listing and counts, primary keys and column metadata.
- [x] Bounded row pagination/search/sort and existing count semantics.
- [x] Timestamp fallback, sensitive columns, MySQL-origin annotations.
- [x] Cell-change attribution, ignored timestamp noise and deleted rows.
- [x] Row history including audit fallback; timeline filtering and session exclusion.
- [x] Parity integration test passed on disposable PostgreSQL 16 (`pg_parity_test.rs`).

### E. UI integration
- [x] Route every method in `src/api/client.ts` through typed Tauri invoke commands (with HTTP fallback for dev/Electron).
- [x] Replace `pglensWindow` bridge via `src/tauri-bridge.ts`: minimize/maximize/close/bounds/events/version/update notices.
- [x] Update `AboutModal` Electron-specific text.
- [x] Restrict capabilities/CSP to local app content (+ Google Fonts); no remote page IPC.
- [ ] Manual visual smoke-test of every screen inside `pglens-desktop.exe` (with and without a configured DB).
- [ ] Verify custom frameless window & rounded corners parity under Tauri v2 (optional before cutover).

### F. Release 1.0.4
- [ ] Measure Private Working Set & active DB-query RAM vs Electron 1.0.3 on identical workload; decide whether to add PostgreSQL `LISTEN / NOTIFY` in 1.0.4.
- [ ] Replace Electron build pipeline only after manual QA passes. Add Tauri NSIS/DMG/DEB/AppImage CI workflow (preserving Apple signing/notarization verification).
- [ ] Review OS keychain/credential storage option before final release.
- [ ] Set synchronized version `1.0.4` in `package.json`, `tauri.conf.json`, `Cargo.toml`, and `release.json`.
- [ ] Plan Electron `1.0.3` → Tauri `1.0.4` user transition (installer ownership, shortcuts, profile import, update metadata, rollback).
- [ ] Build, inspect, and publish validated native artifacts with accurate measured size/RAM notes.

## Verification log

2026-12-25 (earlier): inspected API routing, connection handling, tracker operations, desktop bridge and release pipeline. Native toolchain unavailable on PATH.

2026-12-25 (checkpoint 2): installed `Rustlang.Rustup` (`rustc 1.101.0`, `cargo 1.101.0`) and `Microsoft.WindowsSDK.10.0.26100` (`10.0.26100.7705`). Implemented full Rust backend (`models.rs`, `database.rs`, `connections.rs`, `tracker.rs`, `introspect.rs`, `updater.rs`, `main.rs`, `pg_parity_test.rs`) and dual-mode UI adapter (`src/tauri-bridge.ts`, `src/api/client.ts`, `src/main.tsx`). Verified `bun run typecheck`, `bun run build`, `cargo test` (6/6), disposable PG16 parity test (1/1 in 0.78s), `cargo clippy -- -D warnings` (clean), standalone `--features tauri/custom-protocol` release build (4.38 MB), and 5s boot smoke test (empty stderr; Rust host 51.2 MB WS, 6 WebView2 child procs 371.2 MB summed WS). Working Electron `1.0.3` pipeline untouched. Next: manual visual QA of `pglens-desktop.exe` (preview), then complete Section F to package and release `1.0.4`.
