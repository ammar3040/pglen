# PgLens builds and updates

## One command

From this project folder:

```powershell
bun run app 1.0.1
```

Or `bun run app` to prompt for a version and suggest the next patch. The equivalent named alias is `bun run run:app --version 1.0.1`. Bun does not support arbitrary dynamic script names such as `bun run:app-1.0.1`; pass the version as an argument.

The command starts Windows, Linux and macOS jobs on GitHub Actions, waits for them, downloads all artifacts into `release/1.0.1/`, and saves the successful version in `release.json`. It creates a **draft release**. Review its files and click **Publish release** to make the update available to installed users. Merely building does not send an update to users.

Each release builds the **committed code at `release.json.ref`**, not uncommitted local files. Commit and push this project and `.github/workflows/release.yml` before running the command. It cannot build every native OS on this Windows PC: the command coordinates the three native CI runners.

## One-time setup

1. Install Bun, Node.js 22+, Git, and GitHub CLI (`gh`). Run `gh auth login` with access to Actions and releases.
2. Put the project in a **public GitHub repository** with Actions enabled. In `release.json`, set `repository` to `YOUR-OWNER/YOUR-REPOSITORY`, and `ref` to the branch to build. That repository is permanently embedded as the update source in each installer; keep its ownership stable. Private repositories need a different authenticated update-distribution design and are not supported by this configuration.
3. Run `bun install` and commit the updated `bun.lock`. This installs the new pinned `electron-updater` dependency. Existing lockfiles predate that dependency; installation refreshes Bun's lockfile. CI runs `bun install` for this reason.
4. Add these GitHub Actions secrets for the macOS job:
   - `MAC_CSC_LINK`: base64-encoded Developer ID Application `.p12` certificate (including private key).
   - `MAC_CSC_KEY_PASSWORD`: certificate password.
   - `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`: notarization credentials.
5. For signed Windows installers, add `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` for the Windows signing certificate. Without them Windows installers are unsigned. Windows and Apple signing certificates are separate.

The production macOS job intentionally fails without signing/notarization credentials. macOS auto-updates require a correctly signed app. Credentials belong in GitHub Secrets, never in source files or the application.

## Outputs

| Platform | Packages | Update path |
| --- | --- | --- |
| Windows x64 | NSIS setup `.exe` | In-app download and installer restart |
| macOS universal (Intel + Apple Silicon) | `.dmg` and `.zip` | Signed ZIP used by in-app updater |
| Linux x64 | `.AppImage` and `.deb` | AppImage in-app updates; install a newer DEB manually |

Versioned filenames prevent overwriting earlier installers. Preserve `latest.yml`, `latest-mac.yml`, `latest-linux.yml`, and `.blockmap` files alongside the installers. The workflow uploads them together to the draft. Do not publish a partial release.

For a build of only the current machine's OS:

```powershell
bun run app:local 1.0.1
```

This requires the repository setting too, because its update feed is embedded. Local builds do not publish or create a GitHub release. macOS production signing is enforced by `--ci`; unsigned local Mac builds are for development and are not a validated auto-update distribution.

Preview without building or dispatching:

```powershell
bun run app 1.0.1 --dry-run
```

Versions must increase. `release.json` advances only after success; `package.json` stays the source baseline and the selected version is injected into packaged metadata. The remote workflow also rejects an existing release tag. Failed builds leave the last successful version unchanged. If a run succeeded remotely but artifact download failed, download its artifacts with `gh run download RUN_ID` rather than creating the version again.

## Installed-user behavior

Use **App → Check for updates**. The app also checks after startup and every six hours. It asks before downloading and again before restarting to install. “Later” keeps the current app running. No downgrade or prerelease updates are enabled. No update installs silently on exit. Update files are handled by `electron-updater`, including its integrity and platform signature validation.

An existing old `PgLens.exe` cannot gain an updater remotely: users must install the new NSIS/DMG/AppImage build once. Re-running a newer Windows installer upgrades the same application ID. Keep the app ID (`com.pglens.desktop`), product name, and release repository stable.

Connections for installed apps are saved under Electron's per-user `userData/data`, separate from program files. If a legacy adjacent workspace is detected, `data/connections.json` is copied once without overwriting existing saved settings. If the old portable folder is elsewhere, move its connection file into the new per-user data directory manually. Never distribute your own connection file. Database tracker SQL upgrades remain an explicit action in Setup Triggers; application updates do not alter customers' databases automatically.

## Validation and current setup status

Run `bun run test:release` and `bun run typecheck`. The 11 release/updater logic tests and both TypeScript checks passed in the development environment. Tests use a fake updater; they do not prove a real signed update installation.

The new updater dependency could not be downloaded in this environment, and no GitHub repository or Apple signing credentials have been supplied. Consequently the three-platform workflow, real installer upgrade, and new updater-enabled binaries have **not** been built or verified here. Previously generated `release-updated/PgLens.exe` is the earlier cell-highlighting build and does not include this updater work.

Before distribution, publish two successive signed test versions and verify update installation, restart, displayed version, and saved connections on Windows, macOS, and Linux AppImage. Also verify a newer DEB installation manually.

References: [electron-builder multi-platform builds](https://www.electron.build/v26/docs/features/multi-platform-build/), [auto-update setup](https://www.electron.build/docs/features/auto-update/).
