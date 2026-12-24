import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import electron from 'electron';
import { createUpdateController, type Updater } from './update-controller.js';

export function setupUpdates(prepareToRestart: () => Promise<void>) {
  const { app, dialog } = electron;
  const message = async (detail: string) => { await dialog.showMessageBox({ type: 'info', title: 'PgLens updates', message: detail }); };
  if (!app.isPackaged || !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) {
    return { check: async () => message('Updates are available in release builds configured with a GitHub repository.') };
  }
  if (process.platform === 'linux' && !process.env.APPIMAGE) {
    return { check: async () => message('For this Linux package, install the new .deb from the release page. Use the AppImage build for in-app updates.') };
  }
  // Use the established updater's downloaded-file and platform signature validation.
  const { autoUpdater } = createRequire(import.meta.url)('electron-updater') as { autoUpdater: Updater };
  const controller = createUpdateController(autoUpdater, {
    message,
    confirm: async (text, action) => (await dialog.showMessageBox({ type: 'question', title: 'PgLens updates', message: text,
      buttons: [action, 'Later'], defaultId: 1, cancelId: 1 })).response === 0,
    prepareToRestart,
  });
  const firstCheck = setTimeout(() => { void controller.check(); }, 30_000);
  const periodicCheck = setInterval(() => { void controller.check(); }, 6 * 60 * 60 * 1000);
  firstCheck.unref(); periodicCheck.unref();
  app.once('before-quit', () => { clearTimeout(firstCheck); clearInterval(periodicCheck); });
  return controller;
}
