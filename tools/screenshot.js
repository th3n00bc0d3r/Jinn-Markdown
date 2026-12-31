'use strict';
// Retakes the README pictures. Run: npx electron tools/screenshot.js <empty folder>
const { nativeTheme } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
require('./harness.js')(async (t) => {
  const F = '```';
  const files = {
    'Trail notes.md': `# Ridge trail notes\n\nA short survey of the **north ridge**, walked in *two mornings*. Water is easy to find; shade is not.[^1]\n\n## Before you go\n\n- [x] Check the forecast\n- [x] Fill both bottles\n- [ ] Tell someone your route\n\n## Distances\n\n| Stage | Distance | Climb |\n| :--- | ---: | ---: |\n| Car park to spring | 3.2 km | 180 m |\n| Spring to saddle | 2.6 km | 340 m |\n\n${F}mermaid\ngraph LR\n  A[Car park] --> B[Spring] --> C[Saddle] --> D[Summit]\n${F}\n\n[^1]: Except before nine in the morning.\n`,
    'Pace.md': `# Working out your pace\n\nWalking time grows with distance $d$ and climb $h$:\n\n$$\nt = \\frac{d}{5} + \\frac{h}{600}\n$$\n\n${F}js\n// Hours for a stage, from kilometres and metres climbed.\nfunction hours(distance, climb) {\n  return distance / 5 + climb / 600;\n}\n${F}\n\n> Add a third again if you are carrying a tent.\n`,
  };
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(t.out, name), text);
  t.open = Object.keys(files).map((n) => path.join(t.out, n));
  const shot = async (name) => {
    await t.wait(1500);
    fs.writeFileSync(path.join(__dirname, '../docs', name), (await t.w.webContents.capturePage()).toPNG());
  };
  t.w.setAlwaysOnTop(true); // a covered window stops painting
  nativeTheme.themeSource = 'dark';
  t.cmd('open');
  await t.until(() => t.js(`document.title.startsWith('Pace.md') && document.querySelectorAll('.tab').length === 2`));
  await shot('dark.png');
  nativeTheme.themeSource = 'light';
  t.cmd('step-tab', 1);
  await t.until(() => t.js(`document.title.startsWith('Trail')`));
  await shot('light.png');
});
