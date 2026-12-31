'use strict';
// Builds a .docx from the description made by exporter.js.
const D = require('docx');

const INK = '17302E';
const BRASS = '94610F';
const SHADE = 'E9F0EE';
const LINE = 'CBD9D6';
const STEP = 440; // indent per list level, in twentieths of a point
const TEXT_WIDTH = 9026; // A4 less one-inch margins
const shading = { type: D.ShadingType.CLEAR, fill: SHADE, color: 'auto' };

/* ---------- equations ---------- */

const mathRun = (text) => new D.MathRun(text);
const one = (n) => mathNodes([n]);

function mathNodes(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    const k = n.kids || [];
    const sign = ['sub', 'sup', 'subsup', 'under', 'over', 'underover'].includes(n.op) && plain(k[0]);
    if (sign === '∑' || sign === '∫') {
      const hasLower = n.op.startsWith('sub') || n.op.startsWith('under');
      const upper = /sup$|over$/.test(n.op) ? k.at(-1) : null;
      const rest = list.slice(i + 1); // what is being summed or integrated
      const Big = sign === '∑' ? D.MathSum : D.MathIntegral;
      out.push(new Big({
        children: rest.length ? mathNodes(rest) : [mathRun(' ')],
        ...(hasLower && { subScript: one(k[1]) }),
        ...(upper && { superScript: one(upper) }),
      }));
      return out;
    }
    switch (n.op) {
      case 'text': if (n.text) out.push(mathRun(n.text)); break;
      case 'row': out.push(...mathNodes(k)); break;
      case 'sup': out.push(new D.MathSuperScript({ children: one(k[0]), superScript: one(k[1]) })); break;
      case 'sub': out.push(new D.MathSubScript({ children: one(k[0]), subScript: one(k[1]) })); break;
      case 'subsup': out.push(new D.MathSubSuperScript({ children: one(k[0]), subScript: one(k[1]), superScript: one(k[2]) })); break;
      case 'frac': out.push(new D.MathFraction({ numerator: one(k[0]), denominator: one(k[1]) })); break;
      case 'sqrt': out.push(new D.MathRadical({ children: mathNodes(k) })); break;
      case 'root': out.push(new D.MathRadical({ children: one(k[0]), degree: one(k[1]) })); break;
      case 'under': out.push(new D.MathLimitLower({ children: one(k[0]), limit: one(k[1]) })); break;
      case 'over': out.push(new D.MathLimitUpper({ children: one(k[0]), limit: one(k[1]) })); break;
      case 'underover':
        out.push(new D.MathLimitUpper({ children: [new D.MathLimitLower({ children: one(k[0]), limit: one(k[1]) })], limit: one(k[2]) }));
        break;
      default: throw new Error(`Unknown maths: ${n.op}`);
    }
  }
  return out;
}

const plain = (n) => (!n ? '' : n.op === 'text' ? n.text.trim() : n.op === 'row' ? n.kids.map(plain).join('') : '');

const equation = ({ tree, tex }) => (tree
  ? new D.Math({ children: mathNodes([tree]) })
  : new D.TextRun({ text: tex, font: 'Consolas', size: 20 }));

/* ---------- text ---------- */

function textRun(r) {
  return new D.TextRun({
    text: r.text, bold: r.bold, italics: r.italics, strike: r.strike,
    superScript: r.sup, subScript: r.sub,
    ...(r.underline && { underline: {} }),
    ...(r.mark && { shading: { type: D.ShadingType.CLEAR, fill: 'F3D58C', color: 'auto' } }),
    ...(r.code && { font: 'Consolas', size: 20, shading }),
    ...(r.link && { style: 'Hyperlink' }),
  });
}

function runs(list, noteIds) {
  return list.map((r) => {
    if (r.br) return new D.TextRun({ break: 1 });
    if (r.math) return equation(r.math);
    if (r.note) return noteIds.has(r.note) ? new D.FootnoteReferenceRun(noteIds.get(r.note)) : new D.TextRun('');
    if (r.picture) {
      const { type, bytes, width, height, alt } = r.picture;
      return new D.ImageRun({
        type, data: Buffer.from(bytes), transformation: { width, height },
        altText: { name: alt || 'Image', title: alt, description: alt },
      });
    }
    return r.link ? new D.ExternalHyperlink({ link: r.link, children: [textRun(r)] }) : textRun(r);
  });
}

function codeRuns(list) {
  const out = [];
  for (const r of list) {
    r.text.replace(/\t/g, '    ').split('\n').forEach((text, i) => {
      if (i || text) out.push(new D.TextRun({ text, color: r.color, font: 'Consolas', size: 19, ...(i && { break: 1 }) }));
    });
  }
  return out;
}

/* ---------- blocks ---------- */

const HEADINGS = [1, 2, 3, 4, 5, 6].map((n) => D.HeadingLevel[`HEADING_${n}`]);
const ALIGN = { center: D.AlignmentType.CENTER, right: D.AlignmentType.RIGHT, end: D.AlignmentType.RIGHT };

function layout(b) {
  const o = {};
  const left = b.indent * STEP + b.quote * 280;
  if (b.marker && !b.marker.task) {
    o.numbering = { reference: b.marker.ordered ? `list-${b.marker.id}` : 'bullets', level: Math.min(b.marker.level, 8) };
    o.indent = { left, hanging: 340 };
  } else if (left) {
    o.indent = { left, ...(b.marker && { hanging: 340 }) };
  }
  if (b.indent) o.spacing = { after: 60 };
  if (b.quote) o.border = { left: { style: D.BorderStyle.SINGLE, size: 18, space: 8, color: BRASS } };
  return o;
}

function block(b, noteIds) {
  const base = b.type === 'table' ? {} : layout(b);
  switch (b.type) {
    case 'h': return [new D.Paragraph({ ...base, heading: HEADINGS[b.level - 1], children: runs(b.runs, noteIds) })];
    case 'p': return [new D.Paragraph({ ...base, ...(b.center && { alignment: D.AlignmentType.CENTER }), children: runs(b.runs, noteIds) })];
    case 'math': return [new D.Paragraph({ ...base, alignment: D.AlignmentType.CENTER, children: [equation(b.math)] })];
    case 'code': return [new D.Paragraph({ ...base, style: 'CodeBlock', shading, children: codeRuns(b.runs) })];
    case 'hr': return [new D.Paragraph({ ...base, border: { bottom: { style: D.BorderStyle.SINGLE, size: 6, space: 1, color: LINE } }, children: [] })];
    case 'table': {
      const columns = Math.max(...b.rows.map((r) => r.length));
      const left = b.indent * STEP + b.quote * 280;
      const width = Math.floor((TEXT_WIDTH - left) / columns);
      const edge = { style: D.BorderStyle.SINGLE, size: 4, color: LINE };
      return [
        new D.Table({
          width: { size: width * columns, type: D.WidthType.DXA },
          columnWidths: Array(columns).fill(width),
          indent: { size: left, type: D.WidthType.DXA },
          borders: { top: edge, bottom: edge, left: edge, right: edge, insideHorizontal: edge, insideVertical: edge },
          rows: b.rows.map((row) => new D.TableRow({
            tableHeader: row.every((c) => c.head),
            cantSplit: true,
            children: row.map((c) => new D.TableCell({
              width: { size: width, type: D.WidthType.DXA },
              margins: { top: 60, bottom: 60, left: 110, right: 110 },
              ...(c.head && { shading }),
              children: [new D.Paragraph({
                spacing: { after: 0 }, alignment: ALIGN[c.align],
                children: runs(c.runs.map((r) => (c.head && r.text ? { ...r, bold: true } : r)), noteIds),
              })],
            })),
          })),
        }),
        new D.Paragraph({ spacing: { after: 60 }, children: [] }),
      ];
    }
    default: return [];
  }
}

/* ---------- document ---------- */

const levels = (make) => Array.from({ length: 9 }, (_, level) => ({
  level, alignment: D.AlignmentType.LEFT,
  style: { paragraph: { indent: { left: (level + 1) * STEP, hanging: 340 } } },
  ...make(level),
}));

function numbering(content) {
  const config = [{
    reference: 'bullets',
    levels: levels((l) => ({ format: D.LevelFormat.BULLET, text: ['•', '◦', '▪'][l % 3] })),
  }];
  const seen = new Set();
  for (const { marker } of content) {
    if (!marker?.ordered || seen.has(marker.id)) continue;
    seen.add(marker.id);
    config.push({
      reference: `list-${marker.id}`,
      levels: levels((l) => ({
        format: [D.LevelFormat.DECIMAL, D.LevelFormat.LOWER_LETTER, D.LevelFormat.LOWER_ROMAN][l % 3],
        text: `%${l + 1}.`, start: marker.start,
      })),
    });
  }
  return { config };
}

function buildDocx({ content, notes, title }) {
  const noteIds = new Map(Object.keys(notes).map((key, i) => [key, i + 1]));
  const footnotes = {};
  for (const [key, id] of noteIds) {
    footnotes[id] = { children: notes[key].filter((b) => b.runs).map((b) => new D.Paragraph({ children: runs(b.runs, new Map()) })) };
  }
  const heading = (size, before) => ({
    run: { font: 'Cambria', size, bold: true, color: INK },
    paragraph: { spacing: { before, after: 100 }, keepNext: true },
  });
  const doc = new D.Document({
    title, creator: 'Jinn-Markdown',
    styles: {
      default: {
        document: { run: { font: 'Cambria', size: 23, color: INK }, paragraph: { spacing: { after: 160, line: 300 } } },
        heading1: heading(44, 0), heading2: heading(32, 320), heading3: heading(27, 260),
        heading4: heading(24, 220), heading5: heading(23, 200), heading6: heading(23, 200),
        hyperlink: { run: { color: BRASS, underline: {} } },
      },
      paragraphStyles: [{
        id: 'CodeBlock', name: 'Code Block', basedOn: 'Normal', quickFormat: true,
        run: { font: 'Consolas', size: 19 }, paragraph: { spacing: { before: 80, after: 200, line: 264 } },
      }],
    },
    numbering: numbering([...content, ...Object.values(notes).flat()]),
    footnotes,
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } } },
      children: content.flatMap((b) => block(b, noteIds)),
    }],
  });
  return D.Packer.toBuffer(doc);
}

module.exports = { buildDocx };
