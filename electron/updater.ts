import fs from 'node:fs';
import path from 'node:path';
import electron from 'electron';
import { createReleaseNotifier, type ReleaseNotice } from './update-controller.js';

function mapPlatform(p: NodeJS.Platform): 'windows' | 'macos' | 'linux' {
  if (p === 'darwin') return 'macos';
  if (p === 'linux') return 'linux';
  return 'windows';
}

function platformLabel(p: 'windows' | 'macos' | 'linux'): string {
  if (p === 'macos') return 'macOS';
  if (p === 'linux') return 'Linux';
  return 'Windows';
}

function readReleaseConfig(): { repository: string; updateApiUrl?: string } {
  const candidates = [
    path.join(electron.app.getAppPath(), 'release.json'),
    path.join(process.resourcesPath ?? '', 'release.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as {
        repository?: string;
        updateApiUrl?: string;
      };
      if (parsed.repository?.trim()) {
        return {
          repository: parsed.repository.trim(),
          updateApiUrl: parsed.updateApiUrl?.trim() || undefined,
        };
      }
    } catch {
      // fall through to default repo
    }
  }
  return { repository: 'ammar3040/pglen' };
}

export function setupUpdates(
  _prepareToRestart: () => Promise<void>,
  onUpdateAvailable?: (notice: ReleaseNotice) => void,
) {
  const { app, dialog, Notification, shell } = electron;
  const platform = mapPlatform(process.platform);
  const label = platformLabel(platform);
  const cfg = readReleaseConfig();
  let lastManualCheck = false;

  const openDownload = (url: string) => {
    try {
      const u = new URL(url);
      if (u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost'))) {
        void shell.openExternal(u.toString());
      }
    } catch {
      // ignore invalid URL
    }
  };

  const notifier = createReleaseNotifier({
    currentVersion: app.getVersion(),
    platform,
    repository: cfg.repository,
    updateApiUrl: cfg.updateApiUrl,
    onNotify: (notice) => {
      onUpdateAvailable?.(notice);
      if (Notification.isSupported()) {
        try {
          const note = new Notification({
            title: `PgLens v${notice.version} is available`,
            body: `Click to download the latest ${label} installer directly in your browser.`,
          });
          note.on('click', () => openDownload(notice.downloadUrl));
          note.show();
        } catch {
          // ignore notification permission errors
        }
      }
      if (lastManualCheck) {
        void dialog
          .showMessageBox({
            type: 'info',
            title: 'PgLens update available',
            message: `PgLens v${notice.version} is ready for ${label}.`,
            detail: notice.fileName
              ? `Open your browser to download ${notice.fileName}?`
              : 'Open your browser to download the latest version for your OS?',
            buttons: [`Download v${notice.version}`, 'Later'],
            defaultId: 0,
            cancelId: 1,
          })
          .then((res) => {
            if (res.response === 0) openDownload(notice.downloadUrl);
          });
      }
    },
    onUpToDate: (version) => {
      void dialog.showMessageBox({
        type: 'info',
        title: 'PgLens updates',
        message: `You are using the latest version (v${version}).`,
      });
    },
    onError: (msg) => {
      void dialog.showMessageBox({
        type: 'info',
        title: 'PgLens updates',
        message: `Could not check for updates right now. ${msg}`,
      });
    },
  });

  const firstCheck = setTimeout(() => {
    lastManualCheck = false;
    void notifier.check(false);
  }, 15_000);
  const periodicCheck = setInterval(() => {
    lastManualCheck = false;
    void notifier.check(false);
  }, 6 * 60 * 60 * 1000);
  firstCheck.unref();
  periodicCheck.unref();
  app.once('before-quit', () => {
    clearTimeout(firstCheck);
    clearInterval(periodicCheck);
  });

  return {
    async check(userInitiated = false) {
      lastManualCheck = userInitiated;
      const result = await notifier.check(userInitiated);
      lastManualCheck = false;
      return result;
    },
    openDownload,
    getLatestNotice: () => notifier.getLatestNotice(),
  };
}
