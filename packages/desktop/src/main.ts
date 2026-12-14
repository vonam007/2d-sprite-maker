import fs from 'node:fs/promises';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  shell,
} from 'electron';
import { startServer } from '@sprite-maker/server';

interface DesktopSettings {
  workspaceDir?: string;
}

type RunningServer = Awaited<ReturnType<typeof startServer>>;

let mainWindow: BrowserWindow | null = null;
let serverHandle: RunningServer | null = null;
let currentWorkspaceDir = '';

function settingsFilePath(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

async function loadSettings(): Promise<DesktopSettings> {
  try {
    const raw = await fs.readFile(settingsFilePath(), 'utf8');
    return JSON.parse(raw) as DesktopSettings;
  } catch {
    return {};
  }
}

async function saveSettings(settings: DesktopSettings): Promise<void> {
  await fs.mkdir(path.dirname(settingsFilePath()), { recursive: true });
  await fs.writeFile(settingsFilePath(), JSON.stringify(settings, null, 2), 'utf8');
}

function resolveIconPath(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app.asar', 'build/icon.png');
  }
  return path.resolve(__dirname, '../build/icon.png');
}

function buildStdioMcpConfig(workspaceDir: string) {
  const stdioScript = app.isPackaged
    ? path.join(process.resourcesPath, 'mcp-stdio.cjs')
    : path.join(__dirname, 'mcp-stdio.cjs');

  if (app.isPackaged) {
    return {
      command: process.execPath,
      args: [stdioScript],
      env: {
        ELECTRON_RUN_AS_NODE: '1',
        SPRITE_MAKER_DATA_DIR: workspaceDir,
      },
    };
  }

  return {
    command: 'node',
    args: [stdioScript],
    env: {
      SPRITE_MAKER_DATA_DIR: workspaceDir,
    },
  };
}

async function startEmbeddedServer(workspaceDir: string): Promise<RunningServer> {
  if (serverHandle) {
    await serverHandle.close();
    serverHandle = null;
  }
  currentWorkspaceDir = workspaceDir;
  const webDistDir = path.join(__dirname, 'web');
  serverHandle = await startServer({
    port: 0,
    host: '127.0.0.1',
    dataDir: workspaceDir,
    webDistDir,
    seedDemo: true,
    writeRuntimeFile: true,
  });
  return serverHandle;
}

async function chooseWorkspaceFolder(): Promise<string | null> {
  const result = await dialog.showOpenDialog(mainWindow!, {
    title: 'Choose SpriteForge Workspace Folder (Sync via Drive/OneDrive/iCloud/Git)',
    defaultPath: currentWorkspaceDir,
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const chosen = result.filePaths[0];
  await saveSettings({ workspaceDir: chosen });
  const srv = await startEmbeddedServer(chosen);
  if (mainWindow && !mainWindow.isDestroyed()) {
    await mainWindow.loadURL(`http://127.0.0.1:${srv.port}/`);
  }
  return chosen;
}

function buildAppMenu() {
  const isMac = process.platform === 'darwin';
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Change Workspace Folder...',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: () => {
            void chooseWorkspaceFolder();
          },
        },
        {
          label: 'Open Workspace Folder',
          click: () => {
            void shell.openPath(currentWorkspaceDir);
          },
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow() {
  const settings = await loadSettings();
  const defaultWorkspace = path.join(app.getPath('userData'), 'workspace');
  const workspaceDir = settings.workspaceDir || defaultWorkspace;

  const srv = await startEmbeddedServer(workspaceDir);
  buildAppMenu();

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#0b0d12',
    title: 'SpriteForge Studio',
    icon: resolveIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  await mainWindow.loadURL(`http://127.0.0.1:${srv.port}/`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  ipcMain.handle('desktop:get-info', () => ({
    isDesktop: true,
    platform: process.platform,
    arch: process.arch,
    version: app.getVersion(),
    workspaceDir: currentWorkspaceDir,
    serverPort: serverHandle?.port ?? 0,
    mcpConfig: {
      mcpServers: {
        'sprite-maker': buildStdioMcpConfig(currentWorkspaceDir),
      },
    },
  }));

  ipcMain.handle('desktop:choose-workspace', async () => {
    return chooseWorkspaceFolder();
  });

  ipcMain.handle('desktop:open-workspace', async () => {
    await shell.openPath(currentWorkspaceDir);
  });

  app.whenReady().then(() => {
    void createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  let quitting = false;
  app.on('before-quit', (e) => {
    if (quitting || !serverHandle) return;
    e.preventDefault();
    quitting = true;
    void serverHandle
      .close()
      .catch(() => {})
      .finally(() => {
        serverHandle = null;
        app.quit();
      });
  });
}
