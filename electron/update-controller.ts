export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowDowngrade: boolean;
  allowPrerelease: boolean;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(silent?: boolean, runAfter?: boolean): void;
  on(event: string, listener: (...args: any[]) => void): unknown;
}
export interface UpdateUI {
  message(text: string): Promise<void>;
  confirm(text: string, action: string): Promise<boolean>;
  prepareToRestart(): Promise<void>;
}

export function createUpdateController(updater: Updater, ui: UpdateUI) {
  let busy = false;
  let manual = false;
  let downloaded = false;
  let availableVersion: string | null = null;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowDowngrade = false;
  updater.allowPrerelease = false;
  const install = async () => {
    if (await ui.confirm('The update is ready. Restart PgLens to install it? Your saved connections will be kept.', 'Restart and install')) {
      await ui.prepareToRestart();
      updater.quitAndInstall(false, true);
    }
  };
  updater.on('error', (error: Error) => { console.warn('PgLens update failed:', error.message); });
  updater.on('update-not-available', () => {
    if (manual) void ui.message('You are using the latest published version.');
  });
  updater.on('update-downloaded', () => { downloaded = true; });
  updater.on('update-available', (info: { version: string }) => { availableVersion = info.version; });
  return {
    async check(userInitiated = false) {
      if (busy) { if (userInitiated) await ui.message('An update check or download is already running.'); return; }
      busy = true;
      manual = userInitiated;
      try {
        if (downloaded) { await install(); return; }
        availableVersion = null;
        await updater.checkForUpdates();
        if (availableVersion && await ui.confirm(`PgLens ${availableVersion} is available. Download the update?`, 'Download')) {
          manual = true;
          await updater.downloadUpdate();
          if (downloaded) await install();
        }
      } catch (error) {
        if (manual) await ui.message(`Could not update PgLens. Your current version is unchanged. ${error instanceof Error ? error.message : String(error)}`);
      } finally { busy = false; manual = false; }
    },
  };
}
