import {
  app,
  BrowserWindow,
  protocol,
  session,
  shell,
} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  APP_PROTOCOL,
  APP_START_URL,
  getCacheControlHeader,
  getMimeType,
  isAppInternalUrl,
  isSafeExternalUrl,
  resolveStaticAssetRequest,
} from './security';

const APP_DISPLAY_NAME = 'LexiFlow2';
const WINDOWS_APP_USER_MODEL_ID = 'com.lexiflow2.desktop';
const WARM_PAPER_BACKGROUND = '#F8F4EC';

// Register privileged scheme before `ready` so IndexedDB, Fetch API, and BrowserRouter
// operate on a stable, secure origin (`app://lexiflow2`) across restarts and updates.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_PROTOCOL,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: false,
    },
  },
]);

app.setName(APP_DISPLAY_NAME);
if (process.platform === 'win32') {
  app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID);
}

const DIST_DIR = path.resolve(__dirname, '../dist');
const ICON_PATH = path.resolve(
  __dirname,
  '../electron/resources',
  process.platform === 'win32' ? 'icon.ico' : 'icon.png',
);

let mainWindow: BrowserWindow | null = null;

function registerAppProtocolHandler(): void {
  protocol.handle(APP_PROTOCOL, async (request) => {
    const resolution = resolveStaticAssetRequest(DIST_DIR, request.url);
    if (resolution.kind === 'error') {
      return new Response(resolution.message, {
        status: resolution.status,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    try {
      const content = await fs.readFile(resolution.filePath);
      const headers = new Headers({
        'Content-Type': getMimeType(resolution.filePath),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': getCacheControlHeader(DIST_DIR, resolution),
      });

      if (request.method.toUpperCase() === 'HEAD') {
        return new Response(null, {status: 200, headers});
      }
      return new Response(new Uint8Array(content), {status: 200, headers});
    } catch {
      return new Response('Failed to read application resource', {
        status: 500,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
  });
}

function configureSessionSecurity(): void {
  const defaultSession = session.defaultSession;
  defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  defaultSession.setPermissionCheckHandler(() => false);
}

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    title: APP_DISPLAY_NAME,
    width: 1280,
    height: 820,
    minWidth: 380,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: WARM_PAPER_BACKGROUND,
    icon: ICON_PATH,
    webPreferences: {
      // Strictly isolated renderer: LexiFlow2 uses pure web APIs (IndexedDB, Blob, File)
      // and exposes zero Node.js APIs or preload bridges.
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
    },
  });

  window.webContents.setWindowOpenHandler(({url}) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return {action: 'deny'};
  });

  window.webContents.on('will-navigate', (event, url) => {
    if (!isAppInternalUrl(url)) {
      event.preventDefault();
      if (isSafeExternalUrl(url)) {
        void shell.openExternal(url);
      }
    }
  });

  window.webContents.on('will-redirect', (event, url) => {
    if (!isAppInternalUrl(url)) {
      event.preventDefault();
      if (isSafeExternalUrl(url)) {
        void shell.openExternal(url);
      }
    }
  });

  window.once('ready-to-show', () => {
    window.show();
  });

  window.on('closed', () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
  });

  void window.loadURL(APP_START_URL);
  return window;
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) {
      return;
    }
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.focus();
  });

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => {
      event.preventDefault();
    });
  });

  void app.whenReady().then(() => {
    configureSessionSecurity();
    registerAppProtocolHandler();
    mainWindow = createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
