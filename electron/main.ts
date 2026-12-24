import fs from 'node:fs';
import path from 'node:path';
import electron, { type BrowserWindow as BrowserWindowType, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { setupUpdates } from './updater.js';

const { app, BrowserWindow, ipcMain, Menu, shell } = electron;

function resolvePaths() {
  const exeDir = path.dirname(app.getPath('exe'));
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;

  const candidates = app.isPackaged
    ? [
        ...(portableDir ? [path.resolve(portableDir, '..'), path.resolve(portableDir)] : []),
        path.resolve(exeDir, '..', '..'),
        path.resolve(exeDir, '..'),
      ]
    : [path.resolve(app.getAppPath())];

  const workspaceRoot = candidates.find(
    (dir) => !dir.endsWith('.asar') && fs.existsSync(path.join(dir, 'sql', '001_jd_inspector_install.sql')),
  );

  const rootDir = app.isPackaged ? process.resourcesPath : workspaceRoot ?? process.resourcesPath;
  const dataDir = app.isPackaged ? path.join(app.getPath('userData'), 'data') : path.join(rootDir, 'data');
  // Store installed-app settings outside versioned binaries; migrate legacy portable settings once.
  if (app.isPackaged && workspaceRoot) {
    const legacy = path.join(workspaceRoot, 'data', 'connections.json');
    const destination = path.join(dataDir, 'connections.json');
    if (fs.existsSync(legacy) && !fs.existsSync(destination)) {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.copyFileSync(legacy, destination, fs.constants.COPYFILE_EXCL);
    }
  }
  const distDir = path.join(app.getAppPath(), 'dist');

  return { rootDir, dataDir, distDir };
}

const resolved = resolvePaths();
process.env.JD_INSPECTOR_ROOT_DIR = resolved.rootDir;
process.env.JD_INSPECTOR_DATA_DIR = resolved.dataDir;

let mainWindow: BrowserWindowType | null = null;
let stopServer: (() => Promise<void>) | null = null;
let updates: ReturnType<typeof setupUpdates>;
let allowedOrigin = '';
let ipcRegistered = false;

function isTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  if (!mainWindow || event.sender !== mainWindow.webContents) return false;
  if (!allowedOrigin) return false;
  try {
    const senderUrl = event.senderFrame?.url ?? '';
    return new URL(senderUrl).origin === allowedOrigin;
  } catch {
    return false;
  }
}

function registerWindowIpc() {
  if (ipcRegistered) return;
  ipcRegistered = true;

  ipcMain.on('pglens:win-minimize', (event) => {
    if (!isTrustedSender(event)) return;
    mainWindow?.minimize();
  });

  ipcMain.handle('pglens:win-toggle-maximize', (event) => {
    if (!isTrustedSender(event) || !mainWindow) return false;
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false);
    } else if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return mainWindow.isMaximized() || mainWindow.isFullScreen();
  });

  ipcMain.on('pglens:win-close', (event) => {
    if (!isTrustedSender(event)) return;
    mainWindow?.close();
  });

  ipcMain.handle('pglens:win-is-maximized', (event) => {
    if (!isTrustedSender(event) || !mainWindow) return false;
    return mainWindow.isMaximized() || mainWindow.isFullScreen();
  });

  ipcMain.handle('pglens:win-get-bounds', (event) => {
    if (!isTrustedSender(event) || !mainWindow) return null;
    return mainWindow.getBounds();
  });

  ipcMain.on(
    'pglens:win-set-bounds',
    (event, bounds: { x?: unknown; y?: unknown; width?: unknown; height?: unknown }) => {
      if (!isTrustedSender(event) || !mainWindow || mainWindow.isMaximized() || mainWindow.isFullScreen()) {
        return;
      }
      if (!bounds || typeof bounds !== 'object') return;
      const { x, y, width, height } = bounds;
      if (
        typeof x !== 'number' ||
        typeof y !== 'number' ||
        typeof width !== 'number' ||
        typeof height !== 'number' ||
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(width) ||
        !Number.isFinite(height)
      ) {
        return;
      }
      const nextWidth = Math.max(980, Math.round(width));
      const nextHeight = Math.max(660, Math.round(height));
      mainWindow.setBounds({
        x: Math.round(x),
        y: Math.round(y),
        width: nextWidth,
        height: nextHeight,
      });
    },
  );

  ipcMain.handle('pglens:app-version', (event) => {
    if (!isTrustedSender(event)) return '';
    return app.getVersion();
  });

  ipcMain.on('pglens:app-check-updates', (event) => {
    if (!isTrustedSender(event)) return;
    void updates?.check(true);
  });

  ipcMain.handle('pglens:app-pending-update', (event) => {
    if (!isTrustedSender(event)) return null;
    return updates?.getLatestNotice() ?? null;
  });

  ipcMain.on('pglens:app-open-update', (event, url: unknown) => {
    if (!isTrustedSender(event) || typeof url !== 'string') return;
    updates?.openDownload(url);
  });
}

async function boot() {
  // Dynamic import so env vars above take effect before connections.ts resolves paths
  const { startInspectorHttpServer } = await import('../server/app-server.js');
  const { closeAllPools } = await import('../server/connections.js');

  const devUiUrl = process.env.JD_INSPECTOR_DEV_UI_URL;
  const started = await startInspectorHttpServer({
    port: 0,
    distDir: resolved.distDir,
  });

  stopServer = async () => {
    await closeAllPools();
    await new Promise<void>((resolve) => started.server.close(() => resolve()));
  };

  // Remove the in-window App / Edit menu bar on Windows & Linux; keep macOS's native top-bar menu shortcuts.
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: 'appMenu' as const },
        {
          label: 'App',
          submenu: [
            { label: `PgLens ${app.getVersion()}`, enabled: false },
            {
              label: 'Check for updates…',
              click: () => {
                void updates.check(true);
              },
            },
            { role: 'quit' },
          ],
        },
        { role: 'editMenu' },
      ]),
    );
  } else {
    Menu.setApplicationMenu(null);
  }

  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const iconPath = path.join(resolved.rootDir, 'electron', iconFile);
  const preloadPath = path.join(app.getAppPath(), 'electron', 'preload.cjs');

  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 980,
    minHeight: 660,
    frame: false,
    transparent: true,
    hasShadow: false,
    roundedCorners: false,
    thickFrame: false,
    autoHideMenuBar: true,
    backgroundColor: '#00000000',
    title: 'PgLens',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.removeMenu();
  mainWindow.setMenuBarVisibility(false);

  const sendMaxState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send(
      'pglens:win-maximize-changed',
      mainWindow.isMaximized() || mainWindow.isFullScreen(),
    );
  };
  mainWindow.on('maximize', sendMaxState);
  mainWindow.on('unmaximize', sendMaxState);
  mainWindow.on('enter-full-screen', sendMaxState);
  mainWindow.on('leave-full-screen', sendMaxState);

  const targetUrl = devUiUrl || started.url;
  allowedOrigin = new URL(targetUrl).origin;
  registerWindowIpc();

  mainWindow.webContents.setWindowOpenHandler(({ url }: { url: string }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(parsed.toString());
      }
    } catch {
      // ignore malformed URLs
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      if (new URL(url).origin !== allowedOrigin) {
        event.preventDefault();
        const parsed = new URL(url);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          void shell.openExternal(parsed.toString());
        }
      }
    } catch {
      event.preventDefault();
    }
  });

  await mainWindow.loadURL(targetUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const gotLock = app.requestSingleInstanceLock();
if (process.platform === 'win32') {
  app.setAppUserModelId('com.pglens.desktop');
}
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    updates = setupUpdates(
      async () => {
        if (stopServer) await stopServer();
        stopServer = null;
        shuttingDown = true;
      },
      (notice) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('pglens:update-available', notice);
        }
      },
    );
    void boot().catch((err) => {
      console.error('Failed to launch PgLens:', err);
      app.quit();
    });
  });
  app.on('activate', () => {
    if (!mainWindow) {
      void (async () => {
        if (stopServer) await stopServer();
        stopServer = null;
        await boot();
      })().catch((error) => console.error('Could not reopen PgLens:', error));
    }
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

let shuttingDown = false;
app.on('before-quit', (e) => {
  if (!shuttingDown && stopServer) {
    shuttingDown = true;
    e.preventDefault();
    void stopServer().finally(() => app.quit());
  }
});
