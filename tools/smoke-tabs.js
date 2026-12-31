'use strict';
// Tab behaviour. Run: npx electron tools/smoke-tabs.js <empty folder>
const fs = require('node:fs');
const path = require('node:path');
require('./harness.js')(async (t) => {
  const { check, until, js, cmd, type, S } = t;
  const [a, b] = ['a', 'b'].map((n) => path.join(t.out, `${n}.md`));
  fs.writeFileSync(a, `# Alpha\n\n${'Paragraph of text.\n\n'.repeat(80)}`);
  fs.writeFileSync(b, '# Beta\n');
  const names = () => js(`[...document.querySelectorAll('.tab [role=tab]')].map(x => x.textContent).join()`);
  const active = () => js(`document.querySelector('.tab.active [role=tab]').textContent`);

  t.open = [a, b]; cmd('open');
  check('opens several files, replacing the blank tab', await until(async () => await names() === 'a.md,b.md'), await names());
  t.open = [a]; cmd('open');
  check('opening an open file switches to it', await until(async () => await active() === 'a.md') && await names() === 'a.md,b.md');
  check('shows only the active document', await js(`${S}.textContent.includes('Alpha') && document.querySelectorAll('.tab-page:not([hidden])').length === 1`));

  await type('Edit');
  check('edit marks only that tab', await until(async () => await names() === '• a.md,b.md'), await names());
  await js(`${S}.scrollTop = 900`);
  cmd('step-tab', 1); await until(async () => await active() === 'b.md');
  cmd('step-tab', 1); await until(async () => await active() === '• a.md');
  check('switching keeps text and scroll', await js(`${S}.textContent.includes('Edit') && Math.abs(${S}.scrollTop - 900) < 5`), await js(`${S}.scrollTop`));
  cmd('format', 'undo');
  check('switching keeps undo history', await until(async () => await names() === 'a.md,b.md'), await names());

  await type('Again'); await until(async () => (await names()).startsWith('•'));
  t.answer = 2; cmd('close-tab'); await until(() => t.asked === 1); await t.wait(200);
  check('cancel keeps the tab', await names() === '• a.md,b.md', `${await names()} asked=${t.asked}`);
  cmd('step-tab', 1); await until(async () => await active() === 'b.md');
  await type('More'); await until(async () => await names() === '• a.md,• b.md');
  cmd('save'); await until(() => fs.readFileSync(b, 'utf8').includes('More'));
  check('save writes only the active tab', !fs.readFileSync(a, 'utf8').includes('Again') && await until(async () => await names() === '• a.md,b.md'));

  t.saveTo = a; cmd('save-as'); await until(() => t.errors === 1);
  check('cannot save over a file open in another tab', t.errors === 1 && fs.readFileSync(a, 'utf8').startsWith('# Alpha'));
  await t.wait(200);
  cmd('close-tab');
  check('closing a clean tab does not ask', await until(async () => await names() === '• a.md') && t.asked === 1);
  check('other tab still works', await js(`[...document.querySelectorAll('.tab-page:not([hidden]) .vditor-toolbar use')].every(u => u.getBBox().width > 0)`));
  t.answer = 1; cmd('close-tab');
  check('discarding the last tab leaves a blank one', await until(async () => await names() === 'Untitled') && t.asked === 2);
  check('discard does not write', !fs.readFileSync(a, 'utf8').includes('Again'));

  await type('One'); await until(async () => await names() === '• Untitled');
  t.answer = 2; t.asked = 0; cmd('close'); await until(() => t.asked === 1); await t.wait(200);
  check('closing the window asks, and cancel keeps it', !t.w.isDestroyed() && await names() === '• Untitled');
  t.open = [b]; cmd('open'); await until(async () => await names() === '• Untitled,b.md');
  fs.writeFileSync(path.join(t.out, 'tabs.png'), (await t.w.webContents.capturePage()).toPNG());
});
