'use strict';
// Run: node tools/test-default-app.js
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { isDefault, PROG_ID } = require('../src/default-app.js');
const fake = (o) => async (key) => Object.entries(o).find(([k]) => key.endsWith(k))?.[1] ?? null;
(async () => {
  const other = 'Other.md';
  assert.equal(await isDefault(fake({})), false);
  assert.equal(await isDefault(fake({ 'Classes\\.md': PROG_ID })), true);
  assert.equal(await isDefault(fake({ '\\UserChoice': other, 'Classes\\.md': PROG_ID })), false);
  assert.equal(await isDefault(fake({ 'UserChoiceLatest\\ProgId': PROG_ID, '\\UserChoice': other })), true);
  const root = path.join(__dirname, '..');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).build.fileAssociations[0].name, PROG_ID);
  assert.ok(fs.readFileSync(path.join(root, 'build/installer.nsh'), 'utf8').includes(`".md" "${PROG_ID}"`));
  console.log('ALL PASSED; default on this PC:', await isDefault());
})();
