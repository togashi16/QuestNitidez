'use strict';

/*
 * Capturadora 4K para PC (proceso principal de Electron).
 *
 * La captura, la vista y la grabacion corren en la ventana (renderer/), con las APIs de
 * Chromium: getUserMedia usa Media Foundation en Windows (la misma via que la app Camara),
 * la GPU dibuja la imagen y MediaRecorder usa el codificador por hardware de la PC.
 * Aqui solo se guardan archivos, se dan permisos y se maneja la ventana.
 */

const { app, BrowserWindow, ipcMain, session, shell, powerSaveBlocker, systemPreferences, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

// ---------------------------------------------------------------------------
// Configuracion que se aplica antes de arrancar Chromium
// ---------------------------------------------------------------------------

const configPath = () => path.join(app.getPath('userData'), 'config.json');

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), 'utf8')) || {};
  } catch {
    return {};
  }
}

function writeConfig(cfg) {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2));
}

const startupConfig = readConfig();

// El sonido de la capturadora debe empezar sin que haya que hacer clic.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (process.platform === 'win32' && startupConfig.directShow) {
  // Modo de compatibilidad para capturadoras que fallan con Media Foundation.
  app.commandLine.appendSwitch('force-directshow');
  app.commandLine.appendSwitch('disable-features', 'MediaFoundationVideoCapture');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// ---------------------------------------------------------------------------
// Ventana
// ---------------------------------------------------------------------------

let win = null;
let recordingActive = false;
let quitting = false;
let awakeId = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 760,
    minWidth: 640,
    minHeight: 400,
    backgroundColor: '#000000',
    title: 'Capturadora 4K',
    icon: path.join(__dirname, 'icon.png'),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false, // seguir grabando aunque la ventana este minimizada
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Nunca navegar fuera de la app ni abrir ventanas nuevas.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false));

  // Si se cierra grabando, primero se termina de guardar el video.
  win.on('close', (e) => {
    if (quitting || !recordingActive) return;
    e.preventDefault();
    win.webContents.send('app-closing');
    setTimeout(() => {
      quitting = true;
      if (win && !win.isDestroyed()) win.close();
    }, 10000);
  });
  win.on('closed', () => {
    win = null;
  });
}

function isOwnPage(url) {
  return typeof url === 'string' && url.startsWith('file://');
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);

  // Camara/microfono (la capturadora) y pantalla completa: solo para la pagina de la app.
  const allowed = new Set(['media', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(allowed.has(permission) && isOwnPage(details.requestingUrl || wc.getURL()));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => {
    return allowed.has(permission) && (isOwnPage(origin) || origin === 'file:///' || origin === 'null' || !origin);
  });

  if (process.platform === 'darwin') {
    try {
      await systemPreferences.askForMediaAccess('camera');
      await systemPreferences.askForMediaAccess('microphone');
    } catch {
      // Sin acceso: la ventana muestra como darlo.
    }
  }

  createWindow();
});

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.on('window-all-closed', () => app.quit());

app.on('will-quit', () => {
  // Cierra archivos de grabacion que hayan quedado abiertos.
  for (const r of recordings.values()) {
    try {
      fs.closeSync(r.fd);
    } catch {
      // ya estaba cerrado
    }
  }
  recordings.clear();
});

// ---------------------------------------------------------------------------
// Archivos: videos en Videos/Capturadora, fotos en Imagenes/Capturadora
// ---------------------------------------------------------------------------

function outDir(kind) {
  return path.join(app.getPath(kind === 'video' ? 'videos' : 'pictures'), 'Capturadora');
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function safeExt(ext, allowedExts) {
  return allowedExts.includes(ext) ? ext : allowedExts[0];
}

async function createUniqueFile(dir, base, ext) {
  await fs.promises.mkdir(dir, { recursive: true });
  for (let i = 1; i < 1000; i++) {
    const file = path.join(dir, i === 1 ? `${base}.${ext}` : `${base}_${i}.${ext}`);
    try {
      const handle = await fs.promises.open(file, 'wx');
      return { file, handle };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  throw new Error('No se pudo crear el archivo');
}

function toBuffer(data) {
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  throw new Error('Datos invalidos');
}

function isInside(file, dir) {
  const rel = path.relative(dir, path.resolve(file));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

const recordings = new Map();
let nextRecordingId = 1;

ipcMain.handle('rec:open', async (_e, ext) => {
  const { file, handle } = await createUniqueFile(outDir('video'), `Captura_${stamp()}`, safeExt(ext, ['mp4', 'webm']));
  const id = nextRecordingId++;
  recordings.set(id, { file, handle, fd: handle.fd, bytes: 0 });
  return { id, file };
});

ipcMain.handle('rec:write', async (_e, id, data) => {
  const r = recordings.get(id);
  if (!r) throw new Error('La grabacion ya estaba cerrada');
  const buf = toBuffer(data);
  await r.handle.write(buf, 0, buf.length);
  r.bytes += buf.length;
  return r.bytes;
});

ipcMain.handle('rec:close', async (_e, id) => {
  const r = recordings.get(id);
  if (!r) return null;
  recordings.delete(id);
  await r.handle.close();
  if (r.bytes === 0) {
    await fs.promises.unlink(r.file).catch(() => {});
    return null;
  }
  return r.file;
});

ipcMain.handle('pic:save', async (_e, ext, data) => {
  const { file, handle } = await createUniqueFile(outDir('picture'), `Captura_${stamp()}`, safeExt(ext, ['png', 'jpg']));
  try {
    const buf = toBuffer(data);
    await handle.write(buf, 0, buf.length);
  } finally {
    await handle.close();
  }
  return file;
});

ipcMain.handle('open-folder', async (_e, kind) => {
  const dir = outDir(kind === 'video' ? 'video' : 'picture');
  await fs.promises.mkdir(dir, { recursive: true });
  return shell.openPath(dir);
});

ipcMain.handle('show-file', (_e, file) => {
  if (isInside(file, outDir('video')) || isInside(file, outDir('picture'))) shell.showItemInFolder(file);
});

ipcMain.handle('config:get', () => readConfig());

ipcMain.handle('config:set', (_e, patch) => {
  const cfg = { ...readConfig() };
  if (patch && typeof patch.directShow === 'boolean') cfg.directShow = patch.directShow;
  writeConfig(cfg);
  return cfg;
});

ipcMain.handle('app-info', () => ({
  version: app.getVersion(),
  platform: process.platform,
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  directShowActive: process.platform === 'win32' && !!startupConfig.directShow,
  videosDir: outDir('video'),
  picturesDir: outDir('picture'),
}));

ipcMain.on('recording-state', (_e, on) => {
  recordingActive = !!on;
});

ipcMain.on('keep-awake', (_e, on) => {
  if (on && awakeId === null) {
    awakeId = powerSaveBlocker.start('prevent-display-sleep');
  } else if (!on && awakeId !== null) {
    powerSaveBlocker.stop(awakeId);
    awakeId = null;
  }
});

ipcMain.on('set-fullscreen', (_e, on) => {
  if (win) win.setFullScreen(!!on);
});

ipcMain.on('devtools', () => {
  if (win) win.webContents.toggleDevTools();
});

ipcMain.on('relaunch', () => {
  app.relaunch();
  quitting = true;
  app.quit();
});

ipcMain.on('quit-now', () => {
  quitting = true;
  if (win) win.close();
});
