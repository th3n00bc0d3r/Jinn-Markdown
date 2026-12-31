'use strict';
// End-to-end check of the real app with file dialogs stubbed.
// Run: npx electron tools/smoke.js <empty output folder>
const { app, dialog, nativeTheme, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const out = path.resolve(process.argv.at(-1));
fs.mkdirSync(out, { recursive: true });
app.setPath('userData', path.join(out, 'profile'));
process.argv = [process.argv[0], '.']; // the app must not see our arguments

const sample = path.join(out, 'sample.md');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC';
fs.writeFileSync(path.join(out, 'dot.png'), Buffer.from(PNG, 'base64'));
const text = ['---', 'title: Sample', '---', '', '# Field notes', '', 'Some **bold** and *italic* text, `code`, and a [link](https://example.com).[^1]', '',
  '## Tasks', '', '- [x] Done', '- [ ] Not yet', '', '| Name | Count |', '| --- | --- |', '| Lamp | 3 |', '',
  '```js', 'const wish = 3;', '```', '', '$$', 'E = mc^2', '$$', '', '```mermaid', 'graph LR', '  A[Lamp] --> B[Smoke]', '```', '',
  '![dot](dot.png)', '', '> A quote.', '', '[^1]: A footnote.', ''].join('\r\n');
fs.writeFileSync(sample, text);

let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 12000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await fn()) return true;
  return false;
}

let answer = 2;
dialog.showErrorBox = (t, m) => console.log('ERRORBOX', t, m);
dialog.showOpenDialog = async (_w, o) => ({ canceled: false, filePaths: [o.properties.includes('openDirectory') ? out : sample] });
let saveTo = '';
dialog.showSaveDialog = async () => ({ canceled: false, filePath: saveTo });
let asked = 0;
dialog.showMessageBox = async () => { asked++; return { response: answer }; };

const killer = setTimeout(() => { console.log('FAIL timed out'); app.exit(1); }, 75000);
app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') console.log('CONSOLE', e.message.slice(0, 300)); });
});
require('../src/main.js');

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'light';
  await until(() => BrowserWindow.getAllWindows().length);
  const w = BrowserWindow.getAllWindows()[0];
  const js = (code) => w.webContents.executeJavaScript(code);
  const cmd = (...a) => w.webContents.send('command', ...a);
  const shot = async (name) => fs.writeFileSync(path.join(out, name), (await w.webContents.capturePage()).toPNG());
  const S = `document.querySelector('.tab-page:not([hidden]) .vditor-ir > .vditor-reset')`;

  check('app starts', await until(() => js(`document.documentElement.dataset.ready === 'true'`).catch(() => false), 20000));
  cmd('open');
  check('opens a file', await until(() => js(`${S}.textContent.includes('Field notes')`)));
  check('relative image loads', await until(() => js(`[...${S}.querySelectorAll('img')].some(i => i.naturalWidth === 10)`)));
  check('mermaid renders', await until(() => js(`!!${S}.querySelector('.language-mermaid svg')`)));
  check('math renders', await until(() => js(`!!${S}.querySelector('.katex')`)));
  check('outline lists headings', await js(`[...document.querySelectorAll('#outline .row')].map(b => b.textContent).join() === 'Field notes,Tasks'`));
  check('opening leaves the file clean', await js(`!document.title.startsWith('•')`));
  cmd('save'); await wait(300);
  check('saving an unedited file leaves it byte-identical', fs.readFileSync(sample, 'utf8') === text);
  cmd('open-folder');
  check('folder tree lists file', await until(() => js(`!!document.querySelector('#files [data-path][aria-current]')`)));
  await wait(500); await shot('light.png');

  // Type through real key events.
  w.focus(); w.webContents.focus();
  await js(`(() => { const p = [...${S}.children].find(e => e.textContent.includes('Some')); const r = document.createRange();
    r.setStart(p.firstChild, 0); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); ${S}.focus(); })()`);
  for (const c of 'Typed ') { w.webContents.sendInputEvent({ type: 'char', keyCode: c }); await wait(20); }
  check('typing marks it edited', await until(() => js(`document.title.startsWith('•')`)));

  cmd('close-tab'); await until(() => asked); await wait(200);
  check('cancel keeps the edited file', asked === 1 && await js(`${S}.textContent.includes('Typed')`));
  cmd('save'); await until(() => fs.readFileSync(sample, 'utf8').includes('Typed Some'));
  const saved = fs.readFileSync(sample, 'utf8');
  check('save writes the edit', saved.includes('Typed Some'), saved.slice(0, 200));
  check('save keeps CRLF', !/[^\r]\n/.test(saved));
  check('save keeps content', ['title: Sample', '- [x] Done', 'const wish = 3;', 'E = mc^2', 'A[Lamp] --> B[Smoke]', '](dot.png)', '[^1]: A footnote.'].every((s) => saved.includes(s)), saved);
  await wait(300);

  check('toolbar icons draw', await js(`[...document.querySelectorAll('.tab-page:not([hidden]) .vditor-toolbar svg use')].length > 10 && [...document.querySelectorAll('.tab-page:not([hidden]) .vditor-toolbar svg use')].every(u => u.getBBox().width > 0)`));
  const place = (from, to) => js(`(() => { const p = [...${S}.children].find(e => e.textContent.includes('Typed')); const r = document.createRange();
    r.setStart(p.firstChild, ${from}); r.setEnd(p.firstChild, ${to}); const s = getSelection(); s.removeAllRanges(); s.addRange(r); ${S}.focus(); })()`);
  await place(0, 5); cmd('format', 'bold');
  await until(() => js(`document.title.startsWith('•')`)); cmd('save');
  check('Format menu applies bold', await until(() => fs.readFileSync(sample, 'utf8').includes('**Typed** Some')), fs.readFileSync(sample, 'utf8').slice(0, 120));
  cmd('focus'); await wait(200);
  check('focus mode dims other blocks', await js(`[...${S}.children].filter(e => getComputedStyle(e).opacity === '1').length === 1`));
  cmd('focus');

  cmd('source'); check('source view', await until(() => js(`!document.querySelector('.tab-page:not([hidden]) .source').hidden && document.querySelector('.tab-page:not([hidden]) .source').value.includes('# Field notes')`)));
  cmd('source'); await until(() => js(`document.querySelector('.tab-page:not([hidden]) .source').hidden`));
  check('source round trip stays clean', await js(`!document.title.startsWith('•')`));
  cmd('find'); await wait(100);
  await js(`(() => { const i = document.getElementById('find-input'); i.value = 'lamp'; i.dispatchEvent(new Event('input')); })()`);
  check('find counts matches', await js(`/^1 of [1-9]/.test(document.getElementById('find-count').textContent)`));
  await js(`document.getElementById('find-close').click()`);

  for (const kind of ['html', 'pdf']) {
    saveTo = path.join(out, `sample.${kind}`);
    cmd('export', kind);
    check(`exports ${kind}`, await until(() => fs.existsSync(saveTo) && fs.statSync(saveTo).size > 5000, 20000));
    await until(() => js(`document.getElementById('message').textContent.startsWith('Exported')`));
    await wait(100);
  }
  const html = fs.readFileSync(path.join(out, 'sample.html'), 'utf8');
  check('html has rendered diagram and math, no app links', html.includes('<svg') && html.includes('katex') && !html.includes('jinn://') && !html.includes('<script'));

  const diagram = () => js(`${S}.querySelector('.language-mermaid svg')?.outerHTML || ''`);
  const [lightDiagram, title] = [await diagram(), await js('document.title')];
  nativeTheme.themeSource = 'dark';
  check('diagram is redrawn for the dark theme', await until(async () => { const d = await diagram(); return d && d.replace(/mermaid[\w-]+/g, '') !== lightDiagram.replace(/mermaid[\w-]+/g, ''); }));
  check('changing theme does not edit the document', await js('document.title') === title);
  await wait(400); await shot('dark.png');
  // Replace, with a document long enough to need scrolling.
  cmd('replace'); await until(() => js(`!document.getElementById('replace-row').hidden`));
  const field = (id, v) => js(`(() => { const i = document.getElementById('${id}'); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input')); })()`);
  const src = (code) => js(`(() => { const s = document.querySelector('.tab-page:not([hidden]) .source'); ${code} })()`);
  await src(`s.value += '\\n' + 'filler\\n\\n'.repeat(200) + 'zebra $1 zebra\\n'; s.dispatchEvent(new Event('input'));`);
  await field('find-input', 'ZEBRA'); await field('replace-input', '$& zebra');
  check('find scrolls to a far match', await src('return s.scrollTop > 1000'));
  await js(`document.getElementById('findbar').requestSubmit()`);
  check('find keeps the keyboard in the find bar', await js(`document.getElementById('findbar').contains(document.activeElement)`));
  await js(`document.getElementById('find-prev').click(); document.getElementById('replace-one').click()`);
  check('replace one is literal and moves on', await src(`return s.value.includes('$& zebra $1 zebra') && s.value.slice(s.selectionStart - 3, s.selectionEnd) === '$1 zebra'`), await src('return s.value.slice(-40)'));
  await field('replace-input', 'horse'); await js(`document.getElementById('replace-all').click()`);
  check('replace all', await src(`return s.value.includes('$& horse $1 horse') && !s.value.includes('zebra')`));
  await src(`s.focus(); document.execCommand('undo');`);
  check('replace all can be undone', await src(`return s.value.includes('$& zebra $1 zebra')`));
  await js(`document.getElementById('find-close').click()`);
  cmd('source'); await until(() => js(`document.querySelector('.tab-page:not([hidden]) .source').hidden`));
  check('replacements reach the formatted view', await js(`${S}.textContent.includes('zebra $1 zebra')`));
  const draft = path.join(out, 'profile', 'recovery.json');
  check('unsaved text is drafted', await until(() => fs.existsSync(draft) && fs.readFileSync(draft, 'utf8').includes('zebra')));
  check('drafting does not touch the file', !fs.readFileSync(sample, 'utf8').includes('zebra'));
  cmd('autosave', true);
  check('auto-save writes the file', await until(() => fs.readFileSync(sample, 'utf8').includes('zebra')));
  check('saving removes the draft', await until(() => !fs.existsSync(draft)));

  // Auto-save must stop, without asking, when another program changed the file.
  fs.writeFileSync(sample, 'elsewhere'); asked = 0;
  await js(`${S}.focus()`); w.webContents.sendInputEvent({ type: 'char', keyCode: 'y' });
  check('auto-save pauses on outside changes', await until(() => js(`document.getElementById('message').textContent.startsWith('Auto-save paused')`)) && asked === 0 && fs.readFileSync(sample, 'utf8') === 'elsewhere');
  cmd('autosave', false); await wait(100);

  // External modification must be noticed.
  fs.writeFileSync(sample, 'changed elsewhere'); asked = 0; answer = 1;
  await js(`${S}.focus()`); w.webContents.sendInputEvent({ type: 'char', keyCode: 'z' });
  await until(() => js(`document.title.startsWith('•')`)); cmd('save'); await until(() => asked); await wait(200);
  check('refuses to silently overwrite outside changes', asked === 1 && fs.readFileSync(sample, 'utf8') === 'changed elsewhere');

  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  clearTimeout(killer);
  app.exit(failed ? 1 : 0);
}).catch((e) => { console.log('FAIL', e); app.exit(1); });
