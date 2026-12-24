import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  createReleaseNotifier,
  createUpdateController,
  type ReleaseNotice,
  type Updater,
} from '../electron/update-controller.js';
class FakeUpdater extends EventEmitter implements Updater {
  autoDownload = true; autoInstallOnAppQuit = true; allowDowngrade = true; allowPrerelease = true;
  available = true; failed = false; checks = 0; downloads = 0; installs = 0;
  async checkForUpdates() {
    this.checks++;
    if (this.failed) throw new Error('Offline');
    this.emit(this.available ? 'update-available' : 'update-not-available', { version: '1.0.1' });
  }
  async downloadUpdate() { this.downloads++; this.emit('update-downloaded'); }
  quitAndInstall() { this.installs++; }
}
function fixture(answers: boolean[] = []) {
  const updater = new FakeUpdater();
  const messages: string[] = []; let stopped = 0;
  const controller = createUpdateController(updater, {
    message: async (message) => { messages.push(message); },
    confirm: async () => answers.shift() ?? false,
    prepareToRestart: async () => { stopped++; },
  });
  return { updater, messages, controller, stopped: () => stopped };
}
test('downloads and restarts only after both user choices', async () => {
  const f = fixture([true, true]); await f.controller.check(true);
  assert.equal(f.updater.downloads, 1); assert.equal(f.updater.installs, 1); assert.equal(f.stopped(), 1);
  assert.equal(f.updater.autoDownload, false); assert.equal(f.updater.autoInstallOnAppQuit, false);
  assert.equal(f.updater.allowDowngrade, false); assert.equal(f.updater.allowPrerelease, false);
});
test('declining an update does not download', async () => {
  const f = fixture([false]); await f.controller.check(); assert.equal(f.updater.downloads, 0);
});
test('Later preserves downloaded update for explicit future restart', async () => {
  const f = fixture([true, false, true]); await f.controller.check(true);
  assert.equal(f.updater.installs, 0); await f.controller.check(true);
  assert.equal(f.updater.checks, 1); assert.equal(f.updater.downloads, 1); assert.equal(f.updater.installs, 1);
});
test('offline manual check reports failure without installation', async () => {
  const f = fixture(); f.updater.failed = true; await f.controller.check(true);
  assert.match(f.messages[0]!, /Offline/); assert.equal(f.updater.installs, 0);
});
test('background offline check remains quiet', async () => {
  const f = fixture(); f.updater.failed = true; await f.controller.check(); assert.equal(f.messages.length, 0);
});
test('no new release informs manual user, never downloads', async () => {
  const f = fixture(); f.updater.available = false; await f.controller.check(true);
  assert.match(f.messages[0]!, /latest/); assert.equal(f.updater.downloads, 0);
});
test('overlapping checks do not start multiple downloads', async () => {
  const f = fixture([true, false]); await Promise.all([f.controller.check(), f.controller.check(true)]);
  assert.equal(f.updater.checks, 1); assert.equal(f.updater.downloads, 1);
});

test('release notifier prefers direct installers for windows, macos, and linux via GitHub', async () => {
  const payload = {
    tag_name: 'v1.0.4',
    body: 'Bug fixes\nSHA-256: abc',
    draft: false,
    prerelease: false,
    assets: [
      { name: 'PgLens-1.0.4-win-x64-portable.exe', browser_download_url: 'https://github.com/ammar3040/pglen/releases/download/v1.0.4/PgLens-1.0.4-win-x64-portable.exe' },
      { name: 'PgLens-1.0.4-windows-x64-setup.exe', browser_download_url: 'https://github.com/ammar3040/pglen/releases/download/v1.0.4/PgLens-1.0.4-windows-x64-setup.exe' },
      { name: 'PgLens-1.0.4-mac-universal.zip', browser_download_url: 'https://github.com/ammar3040/pglen/releases/download/v1.0.4/PgLens-1.0.4-mac-universal.zip' },
      { name: 'PgLens-1.0.4-mac-universal.dmg', browser_download_url: 'https://github.com/ammar3040/pglen/releases/download/v1.0.4/PgLens-1.0.4-mac-universal.dmg' },
      { name: 'PgLens-1.0.4-linux-x64.AppImage', browser_download_url: 'https://github.com/ammar3040/pglen/releases/download/v1.0.4/PgLens-1.0.4-linux-x64.AppImage' },
      { name: 'PgLens-1.0.4-linux-x64.deb', browser_download_url: 'https://github.com/ammar3040/pglen/releases/download/v1.0.4/PgLens-1.0.4-linux-x64.deb' },
    ],
  };
  const fakeFetch = (async () => new Response(JSON.stringify(payload), { status: 200 })) as unknown as typeof fetch;

  const expected = {
    windows: 'PgLens-1.0.4-windows-x64-setup.exe',
    macos: 'PgLens-1.0.4-mac-universal.dmg',
    linux: 'PgLens-1.0.4-linux-x64.deb',
  } as const;

  for (const platform of ['windows', 'macos', 'linux'] as const) {
    const notices: ReleaseNotice[] = [];
    const notifier = createReleaseNotifier({
      currentVersion: '1.0.3',
      platform,
      repository: 'ammar3040/pglen',
      fetchImpl: fakeFetch,
      onNotify: (n) => notices.push(n),
    });
    await notifier.check(false);
    await notifier.check(false); // no duplicate background notification
    assert.equal(notices.length, 1);
    assert.equal(notices[0]!.fileName, expected[platform]);
    assert.equal(notices[0]!.version, '1.0.4');
  }
});

test('release notifier uses custom update API and rejects unsafe URLs', async () => {
  const notices: ReleaseNotice[] = [];
  const goodFetch = (async (url: string) => {
    assert.equal(url, 'https://pglens.example/api/release?platform=linux');
    return new Response(
      JSON.stringify({ available: true, version: '1.2.0', downloadUrl: '/api/download?platform=linux', fileName: 'PgLens-1.2.0-linux-x64.deb' }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;

  const notifier = createReleaseNotifier({
    currentVersion: '1.0.3',
    platform: 'linux',
    repository: 'ammar3040/pglen',
    updateApiUrl: 'https://pglens.example/api/release',
    fetchImpl: goodFetch,
    onNotify: (n) => notices.push(n),
  });
  await notifier.check(true);
  assert.equal(notices.length, 1);
  assert.equal(notices[0]!.downloadUrl, 'https://pglens.example/api/download?platform=linux');

  const badNotices: ReleaseNotice[] = [];
  const badFetch = (async () =>
    new Response(
      JSON.stringify({ available: true, version: '2.0.0', downloadUrl: 'javascript:alert(1)' }),
      { status: 200 },
    )) as unknown as typeof fetch;
  const badNotifier = createReleaseNotifier({
    currentVersion: '1.0.3',
    platform: 'windows',
    repository: 'ammar3040/pglen',
    updateApiUrl: 'https://pglens.example/api/release',
    fetchImpl: badFetch,
    onNotify: (n) => badNotices.push(n),
  });
  await badNotifier.check(false);
  assert.equal(badNotices.length, 0);
});
