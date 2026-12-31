'use strict';
// Word, HTML and PDF export. Run: npx electron tools/smoke-export.js <empty folder>
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

/** Reads every entry of a zip file, which is what a .docx is. */
function unzip(buf) {
  const files = {};
  let at = buf.readUInt32LE(buf.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1')) + 16);
  while (buf.readUInt32LE(at) === 0x02014b50) {
    const [method, size] = [buf.readUInt16LE(at + 10), buf.readUInt32LE(at + 20)];
    const [name, extra, comment] = [28, 30, 32].map((o) => buf.readUInt16LE(at + o));
    const local = buf.readUInt32LE(at + 42);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    files[buf.toString('utf8', at + 46, at + 46 + name)] = method ? zlib.inflateRawSync(data) : data;
    at += 46 + name + extra + comment;
  }
  return files;
}

require('./harness.js')(async (t) => {
  const { check, until, js, cmd } = t;
  fs.writeFileSync(path.join(t.out, 'pic.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" fill="#dba64a"/></svg>');
  const src = path.join(t.out, 'report.md');
  fs.writeFileSync(src, String.raw`---
title: "Quarterly report"
---

# Report

Text with **bold**, *italic*, ~~gone~~, ${'`code`'} and a [link](https://example.com).[^n] Inline $a_1 + \sqrt{x}$ math.

1. First
   - Nested bullet
2. Second

A new list:

1. Restarts at one

- [x] Done
- [ ] Not yet

> Quoted text.

| Left | Right |
| :--- | ----: |
| a | 1 |

${'```'}js
function wish(n) {
  return n * 3; // indented
}
${'```'}

$$
\sum_{i=1}^{n} i = \frac{n(n+1)}{2}
$$

$$
\begin{pmatrix} a & b \\ c & d \end{pmatrix}
$$

${'```'}mermaid
graph LR
  A[Lamp] --> B[Smoke]
${'```'}

![A gold bar](pic.svg)

[^n]: The footnote text.
`);
  t.open = [src]; cmd('open');
  await until(() => js(`document.title.startsWith('report.md')`));
  for (const kind of ['docx', 'html', 'pdf']) {
    t.saveTo = path.join(t.out, `report.${kind}`);
    cmd('export', kind);
    check(`exports ${kind}`, await until(() => js(`document.getElementById('message').textContent === 'Exported report.${kind}'`), 20000) && fs.statSync(t.saveTo).size > 3000);
    await t.wait(150);
  }
  const zip = unzip(fs.readFileSync(path.join(t.out, 'report.docx')));
  const xml = String(zip['word/document.xml']);
  const has = (name, ok) => check(`word: ${name}`, ok);
  has('headings', /Heading1/.test(xml));
  has('formatting', /<w:b\/>/.test(xml) && /<w:i\/>/.test(xml) && /<w:strike\/>/.test(xml));
  has('link', /<w:hyperlink /.test(xml) && (String(zip['word/_rels/document.xml.rels'])).includes('https://example.com'));
  has('real footnote', /<w:footnoteReference /.test(xml) && (String(zip['word/footnotes.xml'])).includes('The footnote text.'));
  has('lists and tasks', (xml.match(/<w:numPr>/g) || []).length === 4 && xml.includes('☑') && xml.includes('☐'));
  has('table with alignment', /<w:tbl>/.test(xml) && /<w:jc w:val="(right|end)"\/>/.test(xml));
  has('code keeps indentation', xml.includes('  return') || />  </.test(xml));
  has('native equations', /<m:rad>/.test(xml) && /<m:nary>/.test(xml) && /<m:f>/.test(xml));
  has('matrix falls back to TeX', xml.includes('pmatrix'));
  has('diagram and svg as pictures', Object.keys(zip).filter((f) => /^word\/media\/.+\.png$/.test(f)).length === 2);
  has('front matter left out', !xml.includes('Quarterly report') && (String(zip['docProps/core.xml'])).includes('Quarterly report'));
  const html = fs.readFileSync(path.join(t.out, 'report.html'), 'utf8');
  check('html: self-contained with embedded image', html.includes('src="data:image/svg+xml;base64,') && !/jinn(-doc)?:\/\//.test(html) && !html.includes('<script'));
  check('html: title from front matter', html.includes('<title>Quarterly report</title>'));
  check('export leaves the document clean', await js(`!document.title.startsWith('•')`));
});
