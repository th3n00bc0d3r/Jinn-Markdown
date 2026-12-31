'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, net, protocol, session, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { isDefault, SETTINGS_URL } = require('./default-app.js');

const ROOT = path.join(__dirname, '..');
const APP_DIRS = { ui: __dirname, vditor: path.join(ROOT, 'node_modules', 'vditor') };
const MD_EXT = new Set(['.md', '.markdown', '.mdown', '.mkd', '.txt']);
const IMAGE_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
const MIME = {
  ...IMAGE_MIME, '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
};
const CSP = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:", "img-src 'self' jinn-doc: https: data: blob:", "connect-src 'self'",
  "worker-src 'self' blob:", 'base-uri jinn-doc:', "form-action 'none'",
].join('; ');

protocol.registerSchemesAsPrivileged([
  { scheme: 'jinn', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'jinn-doc', privileges: { standard: true, secure: true } },
]);

let win = null;
const docs = new Map(); // tab id -> { path, eol, bom, mtime }, or null for an untitled tab
let lastId = 0;
let folder = null;
let pendingPath = null;
let closing = false;

const isMarkdown = (p) => MD_EXT.has(path.extname(p).toLowerCase());
const isInside = (dir, p) => {
  const rel = path.relative(dir, p);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};
const fileArg = (argv) => argv.slice(1).find((a) => !a.startsWith('-') && isMarkdown(a)) || null;

/* ---------- protocols ---------- */

function registerProtocols() {
  protocol.handle('jinn', async (req) => {
    const [, top, ...rest] = decodeURIComponent(new URL(req.url).pathname).split('/');
    const base = APP_DIRS[top];
    const file = base && path.resolve(base, rest.join('/'));
    if (!file || !isInside(base, file)) return new Response('Not found', { status: 404 });
    try {
      return new Response(await fs.readFile(file), {
        headers: {
          'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
          'content-security-policy': CSP,
        },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });

  // Images referenced by a document. Nothing but image files is ever served.
  protocol.handle('jinn-doc', async (req) => {
    const image = await readDocImage(req.url);
    return image
      ? new Response(image.bytes, { headers: { 'content-type': image.type } })
      : new Response('Not found', { status: 404 });
  });
}

async function readDocImage(url) {
  try {
    const file = path.normalize(decodeURIComponent(new URL(url).pathname).replace(/^\/([a-z]:)/i, '$1'));
    const type = IMAGE_MIME[path.extname(file).toLowerCase()];
    if (!type || file.startsWith('\\\\')) return null;
    return { type, bytes: await fs.readFile(file) };
  } catch {
    return null;
  }
}

/** Image bytes for an export: a file beside the document, or a web image it links to. */
async function imageData(url) {
  if (/^jinn-doc:/i.test(url)) return readDocImage(url);
  if (!/^https:/i.test(url)) return null;
  try {
    const res = await net.fetch(url, { signal: AbortSignal.timeout(10000) });
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    return res.ok && type.startsWith('image/') ? { type, bytes: Buffer.from(await res.arrayBuffer()) } : null;
  } catch {
    return null;
  }
}

/* ---------- documents ---------- */

const baseUrl = (dir) =>
  'jinn-doc://local/' + dir.split(path.sep).filter(Boolean).map(encodeURIComponent).join('/').replace(/%3A/gi, ':') + '/';

const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
const tabWith = (file) => [...docs].find(([, d]) => d && samePath(d.path, file))?.[0];

function addTab(meta) {
  docs.set(++lastId, meta);
  return lastId;
}

function describe(id, text) {
  const doc = docs.get(id);
  return {
    id,
    path: doc?.path ?? null,
    name: doc ? path.basename(doc.path) : 'Untitled',
    base: doc ? baseUrl(path.dirname(doc.path)) : null,
    text,
  };
}

async function readDoc(file) {
  const full = path.resolve(file);
  const open = tabWith(full);
  if (open) return { id: open }; // the window switches to the tab that has it
  try {
    const bytes = await fs.readFile(full);
    let raw;
    try {
      raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new Error('This file is not UTF-8 text. Opening it could damage its contents.');
    }
    const bom = raw.startsWith('\uFEFF');
    const id = addTab({ path: full, eol: raw.includes('\r\n') ? '\r\n' : '\n', bom, mtime: (await fs.stat(full)).mtimeMs });
    app.addRecentDocument(full);
    return describe(id, raw.slice(bom ? 1 : 0).replace(/\r\n/g, '\n'));
  } catch (err) {
    dialog.showErrorBox('Could not open file', `${full}\n\n${err.message}`);
    return null;
  }
}

async function readDocs(files) {
  const list = [];
  for (const f of files) list.push(await readDoc(f));
  return list.filter(Boolean);
}

async function saveDoc(id, text, saveAs, auto) {
  if (!docs.has(id)) return null;
  const doc = docs.get(id);
  let target = doc?.path;
  if (auto && !target) return null;
  if (!target || saveAs) {
    const heading = /^#{1,6}\s+(.+)$/m.exec(text)?.[1].replace(/[<>:"/\\|?*`\x00-\x1f]/g, '').trim().slice(0, 60);
    const res = await dialog.showSaveDialog(win, {
      defaultPath: target || path.join(folder || app.getPath('documents'), `${heading || 'Untitled'}.md`),
      filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }],
    });
    if (res.canceled) return null;
    target = res.filePath;
    const other = tabWith(target);
    if (other && other !== id) {
      dialog.showErrorBox('Could not save file', `${path.basename(target)} is open in another tab. Close that tab first, or choose another name.`);
      return null;
    }
  } else {
    const now = await fs.stat(target).catch(() => null);
    if (auto && now?.mtimeMs !== doc.mtime) return { conflict: true };
    if (now && now.mtimeMs !== doc.mtime) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning', buttons: ['Overwrite', 'Cancel'], defaultId: 1, cancelId: 1,
        message: `${path.basename(target)} was changed by another program.`,
        detail: 'Overwriting will discard those changes.',
      });
      if (response !== 0) return null;
    }
  }
  const { eol = '\n', bom = false } = doc || {};
  try {
    await fs.writeFile(target, (bom ? '\uFEFF' : '') + text.replace(/\r?\n/g, eol), 'utf8');
    docs.set(id, { path: target, eol, bom, mtime: (await fs.stat(target)).mtimeMs });
    app.addRecentDocument(target);
    return describe(id, text);
  } catch (err) {
    if (auto) return { conflict: true };
    dialog.showErrorBox('Could not save file', `${target}\n\n${err.message}`);
    return null;
  }
}

/* ---------- settings and crash recovery ---------- */

const userFile = (name) => path.join(app.getPath('userData'), name);
const settings = { autosave: false, askDefault: true };

async function loadSettings() {
  try {
    const saved = JSON.parse(await fs.readFile(userFile('settings.json'), 'utf8'));
    settings.autosave = saved.autosave === true;
    settings.askDefault = saved.askDefault !== false;
  } catch { /* first run */ }
}

const saveSettings = () =>
  fs.writeFile(userFile('settings.json'), JSON.stringify(settings)).catch((err) => console.error(err));

/** Ticks the menu item when .md files open with this app. */
async function showDefaultState() {
  const item = Menu.getApplicationMenu()?.getMenuItemById('default-app');
  if (item) item.checked = await isDefault();
}

async function askToBeDefault() {
  if (!app.isPackaged || !settings.askDefault || !win || await isDefault()) return;
  const { response, checkboxChecked } = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Open Settings', 'Not now'], defaultId: 0, cancelId: 1, noLink: true,
    message: 'Make Jinn-Markdown your default app for Markdown files?',
    detail: 'Windows Settings will open. Choose Jinn-Markdown for .md there.',
    checkboxLabel: "Don't ask again",
  });
  if (checkboxChecked) {
    settings.askDefault = false;
    await saveSettings();
  }
  if (response === 0) await shell.openExternal(SETTINGS_URL);
}

function setAutosave(on) {
  settings.autosave = on;
  win?.webContents.send('command', 'autosave', on);
  saveSettings();
}

// Unsaved text from every tab is kept in one file. Writes are queued so they land in order.
const drafts = new Map(); // tab id -> { path, eol, bom, mtime, text }
let draftQueue = Promise.resolve();

function writeDrafts() {
  draftQueue = draftQueue.then(async () => {
    if (!drafts.size) return fs.rm(userFile('recovery.json'), { force: true });
    const tmp = userFile('recovery.tmp');
    await fs.writeFile(tmp, JSON.stringify([...drafts.values()]));
    await fs.rename(tmp, userFile('recovery.json'));
  }).catch((err) => console.error('Drafts not saved:', err.message));
  return draftQueue;
}

function setDraft(id, text) {
  if (text === null) {
    if (!drafts.delete(id)) return undefined;
  } else {
    if (!docs.has(id)) return undefined;
    drafts.set(id, { ...docs.get(id), text });
  }
  return writeDrafts();
}

async function recoverDrafts() {
  let found;
  try {
    // Version 0.2.0 stored a single draft rather than a list.
    found = [JSON.parse(await fs.readFile(userFile('recovery.json'), 'utf8'))].flat().filter((d) => typeof d?.text === 'string');
  } catch {
    return [];
  }
  if (!found.length) return [];
  const names = found.map((d) => (d.path ? path.basename(d.path) : 'Untitled'));
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Restore', 'Discard'], defaultId: 0, cancelId: 0, noLink: true,
    message: `Restore unsaved changes to ${found.length === 1 ? names[0] : `${found.length} documents`}?`,
    detail: `Jinn-Markdown closed before they were saved.${found.length > 1 ? `\n\n${names.join('\n')}` : ''}`,
  });
  if (response === 1) {
    await writeDrafts(); // no drafts are registered yet, so this removes the file
    return [];
  }
  return found.map(({ text, ...meta }) => {
    const id = addTab(meta.path ? meta : null);
    drafts.set(id, { ...meta, text }); // stays on disk until saved or discarded
    return describe(id, text);
  });
}

async function listFolder() {
  if (!folder) return null;
  let budget = 3000;
  const walk = async (dir, depth) => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const dirs = [];
    const files = [];
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || --budget < 0) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory() && depth < 8) {
        const children = await walk(full, depth + 1);
        if (children.length) dirs.push({ name: e.name, children });
      } else if (e.isFile() && isMarkdown(e.name)) {
        files.push({ name: e.name, path: full });
      }
    }
    return [...dirs, ...files];
  };
  return { name: path.basename(folder) || folder, children: await walk(folder, 0) };
}

/* ---------- export ---------- */

async function exportHtml({ title, body }) {
  const read = (...p) => fs.readFile(path.join(...p), 'utf8');
  let css = await read(__dirname, 'export.css');
  if (body.includes('class="hljs') || body.includes(' hljs')) {
    css += await read(APP_DIRS.vditor, 'dist/js/highlight.js/styles/github.min.css').catch(() => '');
  }
  if (body.includes('katex')) {
    const dir = path.join(APP_DIRS.vditor, 'dist/js/katex');
    let katex = await read(dir, 'katex.min.css');
    for (const name of new Set(katex.match(/fonts\/[\w-]+\.woff2/g) || [])) {
      const data = await fs.readFile(path.join(dir, name)).catch(() => null);
      if (data) katex = katex.replaceAll(name, `data:font/woff2;base64,${data.toString('base64')}`);
    }
    css += katex;
  }
  const safeTitle = title.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  return `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${safeTitle}</title>\n<style>${css}</style>\n</head>\n<body>\n<main class="doc">${body}</main>\n</body>\n</html>\n`;
}

async function printPdf() {
  // Page margins are painted with the window's background colour.
  const color = win.getBackgroundColor();
  win.setBackgroundColor('#ffffff');
  try {
    return await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4', generateDocumentOutline: true });
  } finally {
    win.setBackgroundColor(color);
  }
}

async function exportDoc(id, { kind, title, body, model }) {
  const doc = docs.get(id);
  if (!['pdf', 'html', 'docx'].includes(kind)) return null;
  const stem = doc ? path.basename(doc.path, path.extname(doc.path)) : 'Untitled';
  const dir = doc ? path.dirname(doc.path) : app.getPath('documents');
  const res = await dialog.showSaveDialog(win, {
    defaultPath: path.join(dir, `${stem}.${kind}`),
    filters: [{ name: { pdf: 'PDF', html: 'Web page', docx: 'Word document' }[kind], extensions: [kind] }],
  });
  if (res.canceled) return null;
  try {
    let data;
    if (kind === 'pdf') data = await printPdf();
    else if (kind === 'docx') data = await require('./word.js').buildDocx({ ...model, title: title || stem });
    else data = await exportHtml({ title: title || stem, body });
    await fs.writeFile(res.filePath, data);
    return path.basename(res.filePath);
  } catch (err) {
    const locked = err.code === 'EBUSY' || err.code === 'EPERM';
    dialog.showErrorBox('Export failed', locked ? 'The file is open in another program. Close it there and try again.' : err.message);
    return null;
  }
}

/* ---------- IPC ---------- */

const customCssPath = () => userFile('custom.css');

function registerIpc() {
  const handle = (name, fn) =>
    ipcMain.handle(name, (e, ...args) => {
      if (!win || e.sender !== win.webContents) throw new Error('Unexpected sender');
      return fn(...args);
    });

  handle('start', async () => {
    const css = await fs.readFile(customCssPath(), 'utf8').catch(() => '');
    const recovered = await recoverDrafts();
    if (!recovered.length) setTimeout(() => askToBeDefault().catch((err) => console.error(err)), 1500);
    return {
      css,
      autosave: settings.autosave,
      recovered: recovered.length > 0,
      docs: recovered.length ? recovered : await takePending(),
      pending: !!pendingPath, // a file was also passed on the command line
    };
  });
  handle('draft', (id, text) => (closing ? undefined : setDraft(id, text === null ? null : String(text))));
  handle('forget', (id) => { docs.delete(id); return setDraft(id, null); });
  handle('image-data', imageData);
  handle('take-pending', takePending);
  handle('new', () => describe(addTab(null), ''));
  handle('open-dialog', async () => {
    const res = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Markdown', extensions: [...MD_EXT].map((x) => x.slice(1)) }],
    });
    return res.canceled ? [] : readDocs(res.filePaths);
  });
  handle('open-path', (p) =>
    typeof p === 'string' && folder && isMarkdown(p) && isInside(folder, path.resolve(p)) ? readDocs([p]) : []);
  handle('open-folder', async () => {
    const res = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    if (res.canceled) return null;
    folder = res.filePaths[0];
    return listFolder();
  });
  handle('list-folder', listFolder);
  handle('save', (id, text, saveAs, auto) => saveDoc(id, String(text), !!saveAs, !!auto));
  handle('export', exportDoc);
  handle('save-image', async (id, name, bytes) => {
    const doc = docs.get(id);
    if (!doc) return null;
    const ext = path.extname(name).toLowerCase();
    if (!IMAGE_MIME[ext]) return null;
    const stem = path.basename(name, path.extname(name)).replace(/[^\w-]+/g, '-').slice(0, 40) || 'image';
    const dir = path.join(path.dirname(doc.path), 'assets');
    await fs.mkdir(dir, { recursive: true });
    for (let i = 0; ; i++) {
      const file = `${stem}${i ? `-${i}` : ''}${ext}`;
      try {
        await fs.writeFile(path.join(dir, file), Buffer.from(bytes), { flag: 'wx' }); // never overwrite
        return `assets/${file}`;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
  });
  handle('ask-save', async (id) => {
    const doc = docs.get(id);
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', buttons: ['Save', "Don't save", 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
      message: `Save changes to ${doc ? path.basename(doc.path) : 'Untitled'}?`,
    });
    return ['save', 'discard', 'cancel'][response];
  });
  handle('open-link', (url) => {
    if (/^(https?|mailto):/i.test(url)) return shell.openExternal(url);
  });
  handle('close-now', async () => { closing = true; drafts.clear(); await writeDrafts(); win.close(); });
}

async function takePending() {
  const p = pendingPath;
  pendingPath = null;
  return p ? readDocs([p]) : [];
}

/* ---------- menu ---------- */

function buildMenu() {
  const send = (cmd, arg) => () => win?.webContents.send('command', cmd, arg);
  const item = (label, cmd, accelerator, arg) => ({ label, accelerator, click: send(cmd, arg) });
  // The editor handles these keys itself; the menu only displays them.
  const fmt = (label, name, accelerator) => ({ label, accelerator, registerAccelerator: false, click: send('format', name) });
  const theme = (label, source) => ({
    label, type: 'radio', checked: nativeTheme.themeSource === source,
    click: () => { nativeTheme.themeSource = source; },
  });
  const sep = { type: 'separator' };

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '&File', submenu: [
      item('New Tab', 'new', 'Ctrl+N'), item('Open…', 'open', 'Ctrl+O'), item('Open Folder…', 'open-folder', 'Ctrl+Shift+O'),
      sep, item('Save', 'save', 'Ctrl+S'), item('Save As…', 'save-as', 'Ctrl+Shift+S'),
      { label: 'Auto-Save', type: 'checkbox', checked: settings.autosave, click: (mi) => setAutosave(mi.checked) },
      { id: 'default-app', label: 'Default App for Markdown Files…', type: 'checkbox', visible: process.platform === 'win32', click: async () => {
        await showDefaultState(); // clicking toggles the tick; only Windows decides what it should be
        shell.openExternal(SETTINGS_URL);
      } },
      sep, { label: 'Export', submenu: [
        item('PDF…', 'export', 'Ctrl+Shift+E', 'pdf'), item('Word…', 'export', 'Ctrl+Shift+W', 'docx'), item('HTML…', 'export', undefined, 'html'),
      ] },
      sep, item('Close Tab', 'close-tab', 'Ctrl+W'),
      sep, { label: 'Exit', role: 'quit' },
    ] },
    { label: '&Edit', submenu: [
      fmt('Undo', 'undo', 'Ctrl+Z'), fmt('Redo', 'redo', 'Ctrl+Y'), sep,
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      sep, item('Find…', 'find', 'Ctrl+F'), item('Replace…', 'replace', 'Ctrl+H'),
    ] },
    { label: 'F&ormat', submenu: [
      fmt('Bold', 'bold', 'Ctrl+B'), fmt('Italic', 'italic', 'Ctrl+I'), fmt('Strikethrough', 'strike', 'Ctrl+D'),
      fmt('Inline Code', 'inline-code', 'Ctrl+G'), fmt('Link', 'link', 'Ctrl+K'), sep,
      fmt('Bullet List', 'list', 'Ctrl+L'), fmt('Numbered List', 'ordered-list', 'Ctrl+Shift+L'),
      fmt('Task List', 'check', 'Ctrl+J'), fmt('Quote', 'quote', 'Ctrl+;'), sep,
      fmt('Code Block', 'code', 'Ctrl+U'), fmt('Table', 'table', 'Ctrl+M'), fmt('Horizontal Rule', 'line', 'Ctrl+Shift+H'),
    ] },
    { label: '&View', submenu: [
      item('Sidebar', 'sidebar', 'Ctrl+\\'), item('Format Bar', 'formatbar', 'Ctrl+Shift+B'),
      item('Markdown Source', 'source', 'Ctrl+/'), sep,
      item('Next Tab', 'step-tab', 'Ctrl+Tab', 1), item('Previous Tab', 'step-tab', 'Ctrl+Shift+Tab', -1), sep,
      item('Focus Mode', 'focus', 'F8'), item('Typewriter Mode', 'typewriter', 'F9'), sep,
      { label: 'Theme', submenu: [theme('Match System', 'system'), theme('Light', 'light'), theme('Dark', 'dark')] },
      { label: 'Edit Custom CSS', click: async () => {
        await fs.writeFile(customCssPath(), '/* Loaded when Jinn-Markdown starts. */\n', { flag: 'wx' }).catch(() => {});
        shell.showItemInFolder(customCssPath());
      } },
      sep, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' },
    ] },
  ]));
}

/* ---------- lifecycle ---------- */

function createWindow() {
  closing = false;
  win = new BrowserWindow({
    width: 1180, height: 800, minWidth: 560, minHeight: 400, show: false, title: 'Jinn-Markdown',
    icon: path.join(__dirname, 'icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#10201f' : '#f7faf9',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('render-process-gone', () => { closing = true; });
  win.on('close', (e) => {
    if (closing) return;
    e.preventDefault();
    win.webContents.send('command', 'close');
  });
  win.on('focus', showDefaultState); // also catches coming back from Settings
  win.on('closed', () => { win = null; });
  win.loadURL('jinn://app/ui/index.html');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv, cwd) => {
    const p = fileArg(argv);
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    if (p) {
      pendingPath = path.resolve(cwd, p);
      win.webContents.send('command', 'open-pending');
    }
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(async () => {
    await loadSettings();
    // The editor engine would send PlantUML blocks to a public server. Keep documents local.
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['*://*.plantuml.com/*'] }, (_d, cb) => cb({ cancel: true }));
    pendingPath = fileArg(process.argv);
    registerProtocols();
    registerIpc();
    buildMenu();
    createWindow();
  });
}
