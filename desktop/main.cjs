// us!! for Windows: the same game as the phone app in its own window. Game files are served from inside the app over a
// private app:// address (a secure origin, so voice chat works); it only goes online to sync with the other player.
const { app, BrowserWindow, ipcMain, protocol, net, session, shell } = require('electron');
const path = require('node:path'), fs = require('node:fs'), { pathToFileURL } = require('node:url');
const ROOT = app.isPackaged ? path.join(process.resourcesPath, 'game') : path.join(__dirname, '..', 'dist');
const HOME = 'app://us/index.html', TEST = process.argv.includes('--smoke');

if (TEST) app.setPath('userData', fs.mkdtempSync(path.join(app.getPath('temp'), 'us-smoke-')));
else if (!app.requestSingleInstanceLock()) app.quit();
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);

let win;
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
ipcMain.on('quit', () => app.quit());

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const file = path.normalize(path.join(ROOT, decodeURIComponent(new URL(req.url).pathname)));
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  const ours = (wc) => (wc?.getURL() ?? '').startsWith('app://us/');
  const allowed = ['media', 'fullscreen', 'notifications', 'clipboard-sanitized-write'];
  session.defaultSession.setPermissionRequestHandler((wc, p, cb) => cb(ours(wc) && allowed.includes(p)));
  session.defaultSession.setPermissionCheckHandler((wc, p) => ours(wc) && allowed.includes(p));

  win = new BrowserWindow({
    width: 1280, height: 720, minWidth: 844, minHeight: 440, show: false, backgroundColor: '#fbeff4', autoHideMenuBar: true, title: 'us!!',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.removeMenu();
  win.webContents.on('before-input-event', (_e, i) => { if (i.type === 'keyDown' && i.key === 'F11') win.setFullScreen(!win.isFullScreen()); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://us/')) e.preventDefault(); });
  if (!TEST) { win.once('ready-to-show', () => { win.maximize(); win.show(); }); win.loadURL(HOME); return; }
  // --smoke: load without showing a window, report what is on the page, exit
  const errs = []; win.webContents.on('console-message', (e) => { if (e.level === 'error') errs.push(e.message); });
  win.loadURL(HOME).then(() => setTimeout(async () => {
    const r = await win.webContents.executeJavaScript('({ desktop: !!window.usDesktop, secure: isSecureContext, text: document.body.innerText.slice(0, 200), gl: !!document.createElement("canvas").getContext("webgl2") })');
    fs.writeFileSync(process.argv[process.argv.indexOf('--smoke') + 1], JSON.stringify({ ...r, errs }, null, 1)); app.quit();
  }, 5000));
});
