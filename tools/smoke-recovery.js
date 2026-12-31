'use strict';
// Crash recovery check. Run twice with the same empty folder:
//   npx electron tools/smoke-recovery.js crash <folder>     types, then dies without closing
//   npx electron tools/smoke-recovery.js restore <folder>   must bring the text back
const { app, dialog, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const [phase, dir] = process.argv.slice(-2);
const out = path.resolve(dir);
const file = path.join(out, 'crash.md');
const draft = path.join(out, 'profile', 'recovery.json');
fs.mkdirSync(out, { recursive: true });
app.setPath('userData', path.join(out, 'profile'));
if (phase === 'crash') fs.writeFileSync(file, 'Original\n');
process.argv = phase === 'crash' ? [process.argv[0], file] : [process.argv[0], '.'];

let failed = 0;
const check = (name, ok) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${phase}: ${name}`); };
async function until(fn) {
  for (const end = Date.now() + 15000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn()) return true;
  return false;
}
let asked = 0;
dialog.showMessageBox = async () => { asked++; return { response: 0 }; };
setTimeout(() => { console.log('FAIL timed out'); app.exit(1); }, 50000);
require('../src/main.js');

app.whenReady().then(async () => {
  await until(() => BrowserWindow.getAllWindows().length);
  const w = BrowserWindow.getAllWindows()[0];
  const js = (code) => w.webContents.executeJavaScript(code).catch(() => false);
  const S = `document.querySelector('.tab-page:not([hidden]) .vditor-ir > .vditor-reset')`;
  check('starts', await until(() => js(`document.documentElement.dataset.ready === 'true'`)));
  if (phase === 'crash') {
    check('opens file from command line', await js(`${S}.textContent.includes('Original')`));
    w.webContents.focus(); await js(`${S}.focus()`);
    for (const c of 'Unsaved') w.webContents.sendInputEvent({ type: 'char', keyCode: c });
    check('draft written', await until(() => fs.existsSync(draft) && fs.readFileSync(draft, 'utf8').includes('Unsaved')));
    // A second, never-saved document must survive too.
    w.webContents.send('command', 'new');
    await until(() => js(`document.querySelectorAll('.tab').length === 2 && document.title.startsWith('Untitled')`));
    w.webContents.focus(); await js(`${S}.focus()`);
    for (const c of 'Loose') w.webContents.sendInputEvent({ type: 'char', keyCode: c });
    check('both drafts written', await until(() => { const d = fs.readFileSync(draft, 'utf8'); return d.includes('Unsaved') && d.includes('Loose'); }));
    app.exit(failed ? 1 : 0); // skips the close handler, like a crash
  } else {
    check('offers to restore once', asked === 1);
    check('both tabs are back', await js(`document.querySelectorAll('.tab').length === 2 && ${S}.textContent.includes('Loose')`));
    w.webContents.send('command', 'step-tab', -1);
    await until(() => js(`document.title.includes('crash.md')`));
    check('text is back and unsaved', await js(`${S}.textContent.includes('Unsaved') && document.title.startsWith('•')`));
    check('file untouched until saved', fs.readFileSync(file, 'utf8') === 'Original\n');
    w.webContents.send('command', 'save');
    check('saves to the original file', await until(() => fs.readFileSync(file, 'utf8').includes('Unsaved')));
    check('only the saved draft is removed', await until(() => { const d = fs.readFileSync(draft, 'utf8'); return !d.includes('Unsaved') && d.includes('Loose'); }));
    app.exit(failed ? 1 : 0);
  }
});
