'use strict';
// Windows only lets the user choose a default app, in Settings. This reads the
// current choice and builds the link to the right Settings page.
const { execFile } = require('node:child_process');
const path = require('node:path');

const PROG_ID = 'JinnMarkdown.Document'; // must match fileAssociations in package.json
const SETTINGS_URL = 'ms-settings:defaultapps?registeredAppUser=Jinn-Markdown'; // name from build/installer.nsh
const CHOICE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.md';

function readRegistry(key, value) {
  const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
  return new Promise((resolve) => {
    execFile(reg, ['query', key, ...(value ? ['/v', value] : ['/ve'])], { windowsHide: true }, (err, out) => {
      resolve(err ? null : /REG_SZ\s+(.+?)\s*$/m.exec(out)?.[1] ?? null);
    });
  });
}

/** Whether .md files open with this app. The user's own choice outranks what installers register. */
async function isDefault(read = readRegistry) {
  const current = await read(`${CHOICE}\\UserChoiceLatest\\ProgId`, 'ProgId')
    || await read(`${CHOICE}\\UserChoice`, 'ProgId')
    || await read('HKCU\\Software\\Classes\\.md');
  return current === PROG_ID;
}

module.exports = { isDefault, PROG_ID, SETTINGS_URL };
