import fs from 'node:fs';
import path from 'node:path';
import electron, { type BrowserWindow as BrowserWindowType } from 'electron';
import { setupUpdates } from './updater.js';

const { app, BrowserWindow, Menu, shell } = electron;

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

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    { label: 'App', submenu: [
      { label: `PgLens ${app.getVersion()}`, enabled: false },
      { label: 'Check for updates…', click: () => { void updates.check(true); } },
      { role: 'quit' },
    ] },
    { role: 'editMenu' },
  ]));

  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const iconPath = path.join(resolved.rootDir, 'electron', iconFile);
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#0C1112',
    title: 'PgLens',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const targetUrl = devUiUrl || started.url;
  const allowedOrigin = new URL(targetUrl).origin;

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
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    updates = setupUpdates(async () => {
      if (stopServer) await stopServer();
      stopServer = null;
      shuttingDown = true;
    });
    void boot().catch((err) => {
      console.error('Failed to launch PgLens:', err);
      app.quit();
    });
  });
  app.on('activate', () => {
    if (!mainWindow) void (async () => {
      if (stopServer) await stopServer();
      stopServer = null;
      await boot();
    })().catch((error) => console.error('Could not reopen PgLens:', error));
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
