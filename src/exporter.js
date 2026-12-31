'use strict';
/* global jinn, katex */
// Turns the rendered preview into something exportable. Word files are built in
// the main process (word.js) from the plain description produced by wordModel().
window.JinnExport = (() => {
  const MAX_WIDTH = 600; // px that fit between the margins of an A4 page

  /** Diagrams, maths and images finish on their own schedule: wait until nothing changes. */
  async function settle(box) {
    await new Promise((resolve) => {
      let quiet = setTimeout(done, 700);
      const limit = setTimeout(done, 15000);
      const watch = new MutationObserver(() => { clearTimeout(quiet); quiet = setTimeout(done, 700); });
      watch.observe(box, { childList: true, subtree: true, attributes: true });
      function done() { watch.disconnect(); clearTimeout(quiet); clearTimeout(limit); resolve(); }
    });
    await Promise.race([
      Promise.all([...box.querySelectorAll('img')].map((i) => i.decode().catch(() => {}))),
      new Promise((r) => { setTimeout(r, 10000); }),
    ]);
    box.querySelectorAll('.vditor-copy, script').forEach((el) => el.remove());
  }

  const toDataUrl = ({ type, bytes }) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(new Blob([bytes], { type }));
  });

  /** Local images go inside the HTML file, so it can be moved or emailed on its own. */
  async function embedImages(box) {
    for (const img of box.querySelectorAll('img')) {
      if (!img.src.startsWith('jinn-doc:')) continue;
      const data = await jinn.imageData(img.src);
      if (data) img.setAttribute('src', await toDataUrl(data));
    }
  }

  /* ---------- pictures ---------- */

  async function loadImage(url) {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  }

  async function drawPng(source, width, height, scale) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(width * scale));
    c.height = Math.max(1, Math.round(height * scale));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(source, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => { c.toBlob(r, 'image/png'); });
    return new Uint8Array(await blob.arrayBuffer());
  }

  const fit = (w, h) => {
    const k = Math.min(1, MAX_WIDTH / w);
    return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
  };

  async function pictureFromImg(img) {
    const alt = img.alt || '';
    const data = await jinn.imageData(img.src);
    if (!data) return null;
    try {
      const image = await loadImage(await toDataUrl(data));
      const w = image.naturalWidth || 300;
      const h = image.naturalHeight || 150;
      const type = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/bmp': 'bmp' }[data.type];
      // Word cannot be relied on for the other formats, so those become PNG.
      return type
        ? { type, bytes: data.bytes, alt, ...fit(w, h) }
        : { type: 'png', bytes: await drawPng(image, w, h, data.type === 'image/svg+xml' ? 2 : 1), alt, ...fit(w, h) };
    } catch {
      return null;
    }
  }

  async function pictureFromDiagram(el) {
    const canvas = el.querySelector('canvas');
    const alt = 'Diagram';
    if (canvas) {
      const { width, height } = canvas.getBoundingClientRect();
      return { type: 'png', bytes: await drawPng(canvas, width, height, 2), alt, ...fit(width, height) };
    }
    const svg = el.querySelector('svg');
    if (!svg) return null;
    const { width, height } = svg.getBoundingClientRect();
    if (!width || !height) return null;
    const copy = svg.cloneNode(true);
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    copy.setAttribute('width', width);
    copy.setAttribute('height', height);
    const xml = new XMLSerializer().serializeToString(copy);
    const image = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`);
    return { type: 'png', bytes: await drawPng(image, width, height, 2), alt, ...fit(width, height) };
  }

  /* ---------- maths ---------- */

  // MathML to a small tree that word.js turns into native Word equations.
  function mathTree(el) {
    const kids = () => [...el.children].map(mathTree);
    const text = () => el.textContent.replace(/[\u2061-\u2064\u200b]/g, '');
    switch (el.localName) {
      case 'mi': case 'mn': case 'mo': case 'mtext': return { op: 'text', text: text() };
      case 'mspace': return { op: 'text', text: ' ' };
      case 'semantics': return mathTree(el.firstElementChild);
      case 'math': case 'mrow': case 'mstyle': case 'mpadded': return { op: 'row', kids: kids() };
      case 'msup': case 'msub': case 'msubsup': case 'mfrac': case 'mroot':
      case 'munder': case 'mover': case 'munderover': return { op: el.localName.slice(1), kids: kids() };
      case 'msqrt': return { op: 'sqrt', kids: kids() };
      default: throw new Error(`No Word equivalent for ${el.localName}`);
    }
  }

  function readMath(el) {
    const tex = el.getAttribute('data-math') || el.textContent;
    try {
      const holder = document.createElement('div');
      holder.innerHTML = katex.renderToString(tex, { output: 'mathml', displayMode: el.tagName === 'DIV' });
      return { tex, tree: mathTree(holder.querySelector('math')) };
    } catch {
      return { tex }; // matrices and other layouts fall back to their TeX source
    }
  }

  /* ---------- document ---------- */

  const hex = (rgb) => (rgb.match(/\d+/g) || [0, 0, 0]).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('');
  const isMath = (el) => el.classList.contains('language-math');
  const isDiagram = (el) => el.tagName === 'DIV' && /\blanguage-/.test(el.className) && !!el.querySelector('svg, canvas');

  async function wordModel(box) {
    const notes = {};
    let lists = 0;

    async function inline(node, fmt, out) {
      for (const n of node.childNodes) {
        if (n.nodeType === Node.TEXT_NODE) {
          const text = n.data.replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ');
          if (text) out.push({ ...fmt, text });
          continue;
        }
        if (n.nodeType !== Node.ELEMENT_NODE) continue;
        if (isMath(n)) { out.push({ math: readMath(n) }); continue; }
        switch (n.tagName) {
          case 'STRONG': case 'B': await inline(n, { ...fmt, bold: true }, out); break;
          case 'EM': case 'I': await inline(n, { ...fmt, italics: true }, out); break;
          case 'DEL': case 'S': await inline(n, { ...fmt, strike: true }, out); break;
          case 'U': await inline(n, { ...fmt, underline: true }, out); break;
          case 'MARK': await inline(n, { ...fmt, mark: true }, out); break;
          case 'SUB': await inline(n, { ...fmt, sub: true }, out); break;
          case 'CODE': case 'KBD': await inline(n, { ...fmt, code: true }, out); break;
          case 'BR': out.push({ br: true }); break;
          case 'INPUT': out.push({ text: n.checked ? '☑ ' : '☐ ' }); break;
          case 'SUP': {
            const id = n.querySelector('a[href^="#footnotes-def-"]')?.getAttribute('href').slice(15);
            if (id) out.push({ note: id });
            else await inline(n, { ...fmt, sup: true }, out);
            break;
          }
          case 'A': {
            if (n.classList.contains('vditor-footnotes__goto-ref')) break;
            const href = n.getAttribute('href') || '';
            await inline(n, /^(https?|mailto):/i.test(href) ? { ...fmt, link: href } : fmt, out);
            break;
          }
          case 'IMG': {
            const picture = await pictureFromImg(n);
            out.push(picture ? { picture } : { ...fmt, text: `[Image: ${n.alt || n.getAttribute('src')}]` });
            break;
          }
          default: await inline(n, fmt, out);
        }
      }
      return out;
    }

    // Trims the paragraph's outer white space, as a browser would.
    function trimmed(runs) {
      const text = (r) => r && r.text !== undefined;
      while (text(runs[0]) && !runs[0].text.trimStart()) runs.shift();
      while (text(runs.at(-1)) && !runs.at(-1).text.trimEnd()) runs.pop();
      if (text(runs[0])) runs[0].text = runs[0].text.trimStart();
      if (text(runs.at(-1))) runs.at(-1).text = runs.at(-1).text.trimEnd();
      return runs;
    }

    function codeLines(code) {
      const runs = [];
      const walk = (node) => {
        for (const n of node.childNodes) {
          if (n.nodeType === Node.TEXT_NODE) runs.push({ text: n.data, color: hex(getComputedStyle(n.parentElement).color) });
          else walk(n);
        }
      };
      walk(code);
      if (runs.length) runs.at(-1).text = runs.at(-1).text.replace(/\n$/, '');
      return runs;
    }

    // ctx: quote depth, indent level, and the list marker still waiting for its first paragraph.
    async function blocks(parent, ctx, out) {
      let loose = [];
      const paragraph = (extra) => {
        const marker = ctx.marker;
        ctx.marker = null;
        out.push({ quote: ctx.quote, indent: ctx.indent, marker, ...extra });
      };
      const flush = () => {
        const runs = trimmed(loose);
        loose = [];
        if (runs.length) paragraph({ type: 'p', runs });
      };
      for (const n of parent.childNodes) {
        const el = n.nodeType === Node.ELEMENT_NODE ? n : null;
        const tag = el?.tagName;
        const block = el && /^(P|H[1-6]|UL|OL|PRE|TABLE|HR|BLOCKQUOTE|DIV|DETAILS|SECTION|DL|DT|DD|SUMMARY)$/.test(tag);
        if (!block) {
          if (n.nodeType <= 3) await inline({ childNodes: [n] }, {}, loose);
          continue;
        }
        flush();
        if (tag === 'P') {
          const runs = trimmed(await inline(el, {}, []));
          if (runs.length) paragraph({ type: 'p', runs });
        } else if (/^H[1-6]$/.test(tag)) {
          paragraph({ type: 'h', level: Number(tag[1]), runs: trimmed(await inline(el, {}, [])) });
        } else if (tag === 'UL' || tag === 'OL') {
          const list = tag === 'OL' ? { ordered: true, id: ++lists, start: el.start || 1 } : { ordered: false };
          const level = ctx.indent;
          for (const li of el.children) {
            const task = !!li.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox]');
            const inner = { quote: ctx.quote, indent: level + 1, marker: { ...list, task, level } };
            await blocks(li, inner, out);
            if (inner.marker) out.push({ type: 'p', runs: [], ...inner });
          }
        } else if (tag === 'BLOCKQUOTE') {
          await blocks(el, { ...ctx, quote: ctx.quote + 1 }, out);
        } else if (tag === 'PRE') {
          paragraph({ type: 'code', runs: codeLines(el.querySelector('code') || el) });
        } else if (tag === 'HR') {
          paragraph({ type: 'hr' });
        } else if (tag === 'TABLE') {
          const rows = [];
          for (const tr of el.rows) {
            const row = [];
            for (const td of tr.cells) {
              row.push({ head: td.tagName === 'TH', align: getComputedStyle(td).textAlign.replace('-webkit-', ''), runs: trimmed(await inline(td, {}, [])) });
            }
            rows.push(row);
          }
          if (rows.length) out.push({ type: 'table', quote: ctx.quote, indent: ctx.indent, rows });
        } else if (isMath(el)) {
          paragraph({ type: 'math', math: readMath(el) });
        } else if (el.classList.contains('footnotes-defs-div')) {
          for (const li of el.querySelectorAll('li[id^="footnotes-def-"]')) {
            notes[li.id.slice(14)] = await blocks(li, { quote: 0, indent: 0 }, []);
          }
        } else if (isDiagram(el)) {
          const picture = await pictureFromDiagram(el).catch((err) => { console.error(err); return null; });
          paragraph({ type: 'p', center: true, runs: [picture ? { picture } : { text: '[Diagram]' }] });
        } else {
          await blocks(el, ctx, out);
        }
      }
      flush();
      return out;
    }

    const content = await blocks(box, { quote: 0, indent: 0 }, []);
    return { content, notes };
  }

  return { settle, embedImages, wordModel };
})();
