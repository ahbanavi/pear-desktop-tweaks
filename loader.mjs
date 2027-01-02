// Runs first in Pear Desktop: injects hotkeys.js into the music.youtube.com page, sets YouTube
// Music's own icon on the window and the tray, then starts the original app, which install.ps1 renamed from app.asar to pear-app.asar.
import { app, nativeImage, screen, session, webContents } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const asar = path.join(process.resourcesPath, 'pear-app.asar');

const log = (text) => {
  try {
    writeFileSync(path.join(app.getPath('userData'), 'hotkeys.log'), `${new Date().toISOString()} ${text}\n`);
  } catch { /* the log is only a convenience */ }
};

let trayIcon = 'not replaced';
let lyrics = 'not loaded';
let castDevices = () => ['not loaded'];

// Nothing here may stop the app itself from starting.
try {
  let playlists = '[]'; // without the file, only the playlist keys are missing
  try {
    playlists = JSON.stringify(JSON.parse(readFileSync(path.join(here, 'playlists.json'), 'utf8')));
  } catch { /* no file, or not valid JSON */ }
  const script = `window.pearPlaylists = ${playlists};\n${readFileSync(path.join(here, 'hotkeys.js'), 'utf8')}`;
  app.on('web-contents-created', (_event, contents) => {
    // The Dynamic Background theme's slow rule, see preload.cjs. hotkeys.js sets the attribute.
    const insertCSS = contents.insertCSS.bind(contents);
    contents.insertCSS = (css, options) => insertCSS(
      css.replaceAll('ytmusic-app-layout:has(ytmusic-search-box[opened])', 'ytmusic-app-layout[pear-search-open]'),
      options,
    );
    // Offline. YouTube Music opens from its own stored copy, but Pear swaps the whole window for its
    // "Internet disconnected?" page when anything on the page fails to load, even a hidden frame. So it
    // only hears about the page itself. And only the home page is stored: when another page cannot
    // load, such as the last song at the start, the home page opens instead.
    const on = contents.on.bind(contents);
    contents.on = (name, listener) => on(name, name !== 'did-fail-load' ? listener : (...args) => {
      const [, code, , url, isMainFrame] = args;
      if (!isMainFrame) return;
      const { origin, pathname } = URL.parse(url) ?? {};
      if (code !== -3 && origin === 'https://music.youtube.com' && pathname !== '/') contents.loadURL(`${origin}/`).catch(() => {});
      else listener(...args);
    });
    contents.on('dom-ready', () => {
      if (!contents.getURL().startsWith('https://music.youtube.com/')) return;
      contents.executeJavaScript(script).then(
        (result) => log(`loaded: ${result}; tray icon ${trayIcon}; Better Lyrics ${lyrics}; cast devices: ${castDevices().join(', ') || 'none found'}`),
        (error) => log(`failed: ${error}`),
      );
    });
  });
} catch (error) {
  log(`not loaded: ${error}`);
}

try {
  app.on('browser-window-created', (_event, window) => window.setIcon(path.join(here, 'icons', 'app.ico')));

  // The app loads its two tray pictures by path, so those two paths get ours instead.
  const trayFiles = { 'tray.png': 'playing', 'tray-paused.png': 'paused' };
  const createFromPath = nativeImage.createFromPath;
  nativeImage.createFromPath = (file) => {
    const state = trayFiles[path.basename(file)];
    if (state) {
      const size = 16 * screen.getPrimaryDisplay().scaleFactor;
      const own = createFromPath(path.join(here, 'icons', `tray-${state}-${[16, 20, 24, 32].find((s) => s >= size) ?? 48}.png`));
      if (!own.isEmpty()) {
        trayIcon = `replaced at ${size} px`;
        return own;
      }
    }
    return createFromPath(file);
  };
} catch (error) {
  log(`icons not set: ${error}`);
}

// preload.cjs keeps the In-App Menu plugin from slowing the page down. After it comes the official
// Better Lyrics extension, unmodified: its lyrics service allows only that one.
app.whenReady().then(async () => {
  session.defaultSession.registerPreloadScript({ type: 'frame', filePath: path.join(here, 'preload.cjs') });
  const extension = await session.defaultSession.extensions.loadExtension(path.join(here, 'better-lyrics'));
  lyrics = extension.version;
  // A page that was already there has started without the extension.
  for (const contents of webContents.getAllWebContents()) {
    if (contents.getURL().startsWith('https://music.youtube.com/')) contents.reload();
  }
}).catch((error) => { lyrics = `failed: ${error}`; });

app.whenReady().then(async () => {
  const { startCast } = await import('./cast.mjs');
  castDevices = startCast();
}).catch((error) => { castDevices = () => [`failed: ${error}`]; });

app.setAppPath(asar);
const { main } = JSON.parse(readFileSync(path.join(asar, 'package.json'), 'utf8'));
await import(pathToFileURL(path.join(asar, main)).href);
