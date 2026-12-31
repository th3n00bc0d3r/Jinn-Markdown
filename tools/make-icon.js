'use strict';
// Draws the app icon: a wisp of smoke forming a "J" over a brass ember.
// Run: npx electron tools/make-icon.js
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<rect x="16" y="16" width="480" height="480" rx="104" fill="#12403c"/>
<path d="M330 96 C278 134 322 186 316 262 C310 358 262 404 196 396 C146 390 122 352 134 312" fill="none" stroke="#e8f3f0" stroke-width="50" stroke-linecap="round"/>
<circle cx="226" cy="128" r="30" fill="#dba64a"/></svg>`;

app.disableHardwareAcceleration();
app.setPath('userData', path.join(app.getPath('temp'), 'jinn-icon'));
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 512, height: 512, show: false });
  await w.loadURL('about:blank');
  const url = await w.webContents.executeJavaScript(`new Promise((ok, no) => {
    const i = new Image(); i.onerror = no;
    i.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 512;
      c.getContext('2d').drawImage(i, 0, 0); ok(c.toDataURL('image/png')); };
    i.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}'; })`);
  const png = Buffer.from(url.split(',')[1], 'base64');
  fs.mkdirSync(path.join(__dirname, '../build'), { recursive: true });
  for (const p of ['../src/icon.png', '../build/icon.png']) fs.writeFileSync(path.join(__dirname, p), png);
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
