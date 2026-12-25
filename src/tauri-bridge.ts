import type { PgLensWindowBridge, UpdateNotice, WindowBounds } from './electron';

interface TauriInternals {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  transformCallback?(callback: (payload: unknown) => void, once?: boolean): number;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && typeof window.__TAURI_INTERNALS__?.invoke === 'function';
}

export async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const internals = window.__TAURI_INTERNALS__;
  if (!internals?.invoke) {
    throw new Error('Tauri runtime is not available');
  }
  return internals.invoke<T>(cmd, args);
}

function listenTauriEvent<T>(eventName: string, callback: (payload: T) => void): () => void {
  const internals = window.__TAURI_INTERNALS__;
  if (!internals?.invoke || !internals?.transformCallback) {
    return () => {};
  }
  let unlistenId: number | null = null;
  let disposed = false;
  const handlerId = internals.transformCallback((raw: unknown) => {
    const evt = raw as { payload?: T };
    callback((evt && 'payload' in evt ? evt.payload : raw) as T);
  });

  void internals
    .invoke<number>('plugin:event|listen', {
      event: eventName,
      target: { kind: 'Any' },
      handler: handlerId,
    })
    .then((id) => {
      if (disposed) {
        void internals.invoke('plugin:event|unlisten', { event: eventName, eventId: id });
      } else {
        unlistenId = id;
      }
    })
    .catch(() => undefined);

  return () => {
    disposed = true;
    if (unlistenId !== null) {
      void internals.invoke('plugin:event|unlisten', { event: eventName, eventId: unlistenId });
    }
  };
}

export async function initTauriWindowBridge(): Promise<void> {
  if (!isTauriRuntime() || window.pglensWindow) return;

  const [platform, version] = await Promise.all([
    tauriInvoke<string>('app_platform').catch(() => 'win32'),
    tauriInvoke<string>('app_version').catch(() => ''),
  ]);

  const bridge: PgLensWindowBridge = {
    isDesktop: true,
    platform,
    minimize: () => {
      void tauriInvoke('win_minimize');
    },
    toggleMaximize: () => tauriInvoke<boolean>('win_toggle_maximize'),
    close: () => {
      void tauriInvoke('win_close');
    },
    isMaximized: () => tauriInvoke<boolean>('win_is_maximized'),
    getBounds: () => tauriInvoke<WindowBounds | null>('win_get_bounds').catch(() => null),
    setBounds: (bounds) => {
      void tauriInvoke('win_set_bounds', { bounds });
    },
    onMaximizeChange: (cb) => listenTauriEvent<boolean>('pglens:win-maximize-changed', cb),
    getVersion: async () => version || tauriInvoke<string>('app_version'),
    checkForUpdates: () => {
      void tauriInvoke<UpdateNotice | null>('app_check_updates')
        .then((notice) => {
          if (!notice) {
            window.alert(`You are using the latest version (v${version || '1.0.4'}).`);
          }
        })
        .catch((err) => {
          window.alert(`Could not check for updates right now. ${err instanceof Error ? err.message : String(err)}`);
        });
    },
    getPendingUpdate: () => tauriInvoke<UpdateNotice | null>('app_pending_update').catch(() => null),
    openUpdateDownload: (url) => {
      void tauriInvoke('app_open_update_download', { url });
    },
    onUpdateAvailable: (cb) => listenTauriEvent<UpdateNotice>('pglens:update-available', cb),
  };

  window.pglensWindow = bridge;
}
