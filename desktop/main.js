const { app, BrowserWindow, dialog, globalShortcut, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_SERVER_URL = 'http://your-server-host:8080';
const DESKTOP_CSS = `
  html, body { min-width: 0 !important; min-height: 0 !important; }
  body { margin: 0 !important; padding: 0 !important; overflow-x: hidden !important; }
  main { width: 100% !important; max-width: none !important; margin: 0 !important; padding: clamp(2px, 1.2vw, 5px) !important; }
  .head, .home-detail, .home-art { display: none !important; }
  .mode, body:not([data-screen="home"]) .mode, body[data-screen="home"] .mode {
    display: grid !important; grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
    gap: 3px !important; margin: 0 0 5px !important; padding: 2px !important; border-radius: 6px !important;
  }
  .mode button, body[data-screen="home"] .mode button {
    display: block !important; min-height: 27px !important; height: 27px !important;
    padding: 2px !important; border: 0 !important; border-radius: 4px !important;
    font-size: clamp(8px, 2.55vw, 11px) !important; text-align: center !important;
    white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important;
    box-shadow: none !important;
  }
  .mode-name, body[data-screen="home"] .mode-name { font: 600 clamp(8px, 2.55vw, 11px)/1.2 sans-serif !important; }
  body[data-screen="home"] { min-height: 0 !important; padding: 0 !important; background: #f2f3ef !important; }
  body[data-screen="home"] main { max-width: none !important; padding: 5px !important; }
  body[data-screen="home"] .mode { gap: 3px !important; background: #e6e9e5 !important; padding: 2px !important; }
  body[data-screen="home"] .mode button { min-height: 27px !important; padding: 2px !important; }
  .layout, body[data-screen="home"] .layout {
    display: flex !important; flex-direction: column !important; gap: 2px !important;
  }
  .layout > section, .layout > .side { width: 100% !important; min-width: 0 !important; padding: 0 !important; }
  .board-shell { width: 100% !important; max-width: none !important; margin: 0 auto !important; border-radius: 2px !important; box-shadow: none !important; }
  .playopts, .toolrow, .settings, .actions { gap: clamp(2px, 1vw, 4px) !important; margin: clamp(2px, 1vw, 4px) 0 !important; }
  button, select { min-width: 0 !important; max-width: 100% !important; min-height: clamp(20px, 6.3vw, 27px) !important; padding: 2px clamp(2px, 1.4vw, 6px) !important; font-size: clamp(8px, 2.55vw, 11px) !important; white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }
  .group button { min-height: clamp(20px, 6vw, 26px) !important; padding: 2px clamp(2px, 1.4vw, 6px) !important; }
  .hint { font-size: clamp(8px, 2.3vw, 10px) !important; margin: 2px 0 4px !important; }
  #playtools { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
  #playtools button { min-height: clamp(21px, 6.5vw, 28px) !important; padding: 2px !important; }
  .settings { padding: 4px 0 !important; }
  #rank { max-width: 88px !important; }
  .actionline { gap: 5px !important; margin-top: 3px !important; }
  .turn { font-size: clamp(8px, 2.55vw, 11px) !important; }
  .territory-slot { min-height: 0 !important; font-size: clamp(8px, 2.55vw, 11px) !important; }
  #output { max-height: 84px !important; overflow: auto !important; font-size: clamp(8px, 2.55vw, 11px) !important; }
  .result { margin-top: 4px !important; padding-top: 4px !important; }
  .result .movelist, .result .resultnote { display: none !important; }
  #puzzlePanel { margin: 2px 0 !important; }
  #puzzlePanel h2, #puzzlePanel small { display: none !important; }
  #puzzlePanel .toolrow { flex-wrap: nowrap !important; }
  #problemNo { width: 4em !important; min-height: 27px !important; }
  #puzzleMessage { margin: 3px 0 !important; font-size: clamp(8px, 2.3vw, 10px) !important; }
  #library { padding: 2px 0 !important; font-size: clamp(8px, 2.55vw, 11px) !important; }
  #library select { max-width: 145px !important; min-height: 27px !important; }
  #lessonActions { margin: 3px 0 !important; }
  #lessonActions .toolrow { gap: 3px !important; margin: 2px 0 !important; }
  #lessonText { max-height: 48px !important; overflow: auto !important; font-size: clamp(8px, 2.3vw, 10px) !important; line-height: 1.35 !important; }
  #studyRates { display: none !important; }
  @media (max-width: 260px) {
    .mode, body:not([data-screen="home"]) .mode, body[data-screen="home"] .mode {
      grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    }
    .mode button, body[data-screen="home"] .mode button { height: 23px !important; min-height: 23px !important; }
    #puzzlePanel .toolrow:first-of-type { display: grid !important; grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
    #puzzleLevel { display: none !important; }
    #puzzlePanel .toolrow:first-of-type > * { min-width: 0 !important; }
    #puzzlePanel .toolrow:first-of-type select, #problemNo { width: 100% !important; }
    #puzzlePanel .toolrow:nth-of-type(2) { display: grid !important; grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
    #puzzlePanel .toolrow:nth-of-type(2) button { width: 100% !important; }
    #playtools { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
  }
  @media (min-width: 600px) { .layout { display: flex !important; } }
`;

let mainWindow;
let pinned = true;
let serverUrl;

function normalizeServerUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Server URL must use HTTP or HTTPS');
  return url.toString().replace(/\/$/, '');
}

function loadServerUrl() {
  const arg = process.argv.find((item) => item.startsWith('--server='));
  if (arg) return normalizeServerUrl(arg.slice('--server='.length));

  const settingsPath = path.join(app.getPath('userData'), 'settings.json');
  if (!fs.existsSync(settingsPath)) {
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, JSON.stringify({ serverUrl: DEFAULT_SERVER_URL }, null, 2));
  }
  try {
    return normalizeServerUrl(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).serverUrl || DEFAULT_SERVER_URL);
  } catch (error) {
    dialog.showErrorBox('配置文件无法读取', `${settingsPath}\n\n${error.message}`);
    return DEFAULT_SERVER_URL;
  }
}

function isAppUrl(value) {
  try { return new URL(value).origin === new URL(serverUrl).origin; }
  catch { return false; }
}

async function applyCompactView() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  await mainWindow.webContents.insertCSS(DESKTOP_CSS);
  await mainWindow.webContents.executeJavaScript(`
    if (document.body.dataset.screen === 'home') {
      document.querySelector('#modeFree')?.click();
    }
  `);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 430,
    height: 570,
    minWidth: 200,
    minHeight: 200,
    show: false,
    title: '围棋助手 · GPU',
    autoHideMenuBar: true,
    alwaysOnTop: true,
    backgroundColor: '#f2f3ef',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.setAlwaysOnTop(true, 'floating');
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAppUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });
  mainWindow.webContents.on('did-finish-load', () => {
    applyCompactView().catch((error) => console.error('Could not apply compact view:', error));
  });
  mainWindow.on('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });

  mainWindow.loadURL(serverUrl).catch((error) => {
    dialog.showErrorBox(
      '无法连接围棋服务器',
      `请确认电脑能访问 ${serverUrl}，并检查服务器上的 GoAssistant 服务。\n\n${error.message}`,
    );
  });
}

app.whenReady().then(() => {
  app.setName('GoAssistant');
  app.setAppUserModelId('local.alphago.desktop');
  serverUrl = loadServerUrl();
  createWindow();

  globalShortcut.register('CommandOrControl+Shift+G', () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) mainWindow.hide();
    else {
      mainWindow.show();
      mainWindow.focus();
      mainWindow.setAlwaysOnTop(pinned, 'floating');
    }
  });
  globalShortcut.register('CommandOrControl+Shift+T', () => {
    if (!mainWindow) return;
    pinned = !pinned;
    mainWindow.setAlwaysOnTop(pinned, 'floating');
  });
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
