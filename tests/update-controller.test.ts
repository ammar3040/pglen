import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createUpdateController, type Updater } from '../electron/update-controller.js';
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
