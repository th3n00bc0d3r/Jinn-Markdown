'use strict';
// Shared by the smaller checks: starts the real app with its dialogs stubbed.
const { app, dialog, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

module.exports = function harness(body) {
  const out = path.resolve(process.argv.at(-1));
  fs.mkdirSync(out, { recursive: true });
  app.setPath('userData', path.join(out, 'profile'));
  process.argv = [process.argv[0], '.'];
  const t = { out, failed: 0, asked: 0, answer: 2, open: [], saveTo: '', errors: 0 };
  t.wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
  t.until = async (fn, ms = 12000) => {
    for (const end = Date.now() + ms; Date.now() < end; await t.wait(80)) if (await fn()) return true;
    return false;
  };
  t.check = (name, ok, detail = '') => { if (!ok) t.failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`); };
  dialog.showErrorBox = (title, m) => { t.errors++; console.log('ERRORBOX', title, m); };
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: t.open });
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: t.saveTo });
  dialog.showMessageBox = async () => { t.asked++; return { response: t.answer }; };
  setTimeout(() => { console.log('FAIL timed out'); app.exit(1); }, 70000);
  app.on('web-contents-created', (_e, wc) => wc.on('console-message', (e) => {
    if (e.level === 'error' && !/inline event handler/.test(e.message)) console.log('CONSOLE', e.message.slice(0, 300));
  }));
  require('../src/main.js');
  app.whenReady().then(async () => {
    await t.until(() => BrowserWindow.getAllWindows().length);
    t.w = BrowserWindow.getAllWindows()[0];
    t.js = (code) => t.w.webContents.executeJavaScript(code);
    t.cmd = (...a) => t.w.webContents.send('command', ...a);
    t.type = async (text) => {
      t.w.webContents.focus();
      await t.js(`${t.S}.focus()`);
      for (const c of text) t.w.webContents.sendInputEvent({ type: 'char', keyCode: c });
    };
    t.S = `document.querySelector('.tab-page:not([hidden]) .vditor-ir > .vditor-reset')`;
    t.check('app starts', await t.until(() => t.js(`document.documentElement.dataset.ready === 'true'`).catch(() => false), 20000));
    await body(t);
    console.log(t.failed ? `${t.failed} FAILED` : 'ALL PASSED');
    app.exit(t.failed ? 1 : 0);
  }).catch((e) => { console.log('FAIL', e); app.exit(1); });
};
