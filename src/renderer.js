'use strict';
/* global Vditor, jinn, Highlight, JinnExport */
(async () => {
  const CDN = 'jinn://app/vditor';
  const $ = (id) => document.getElementById(id);
  const dark = matchMedia('(prefers-color-scheme: dark)');

  /**
   * One entry per open document. Each has its own editor, so undo history,
   * scroll position and auto-save stay separate.
   */
  const tabs = [];
  let tab = null; // the one on screen
  let busy = false;

  const started = await jinn.start();
  let autosave = started.autosave;
  let autoJob = Promise.resolve();

  // A <base> element makes relative image paths resolve beside the document on screen.
  const base = document.createElement('base');
  const setBase = (href) => {
    if (!href) return base.remove();
    base.href = href;
    if (!base.isConnected) document.head.append(base);
  };

  const style = (text = '') => {
    const el = document.createElement('style');
    el.textContent = text;
    document.head.append(el);
    return el;
  };
  style(started.css);
  const focusRule = style();

  const previewOptions = () => ({
    math: { engine: 'KaTeX', inlineDigit: true },
    markdown: { toc: true, mark: true, footnotes: true, sanitize: true, autoSpace: false, fixTermTypo: false },
  });

  function button(label, onClick, className = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = label;
    b.className = className;
    b.addEventListener('click', onClick);
    return b;
  }

  /* ---------- document text ---------- */

  // The engine writes "- [X]  Done"; use the conventional "- [x] Done", leaving code blocks alone.
  function tidy(md) {
    let fence = null;
    return md.split('\n').map((line) => {
      const mark = /^\s*(?:>\s*)*(`{3,}|~{3,})/.exec(line)?.[1];
      if (mark && !fence) fence = mark;
      else if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
      return fence ? line : line.replace(/^(\s*(?:>\s*)*(?:[-*+]|\d+[.)]) )\[([ xX])\] +/, (_, pre, c) => `${pre}[${c.toLowerCase()}] `);
    }).join('\n');
  }
  const editorText = (t) => tidy(t.vditor.getValue());
  const getText = (t) => (t.sourceMode ? t.source.value : editorText(t));
  const isDirty = (t) => getText(t) !== t.baseline;
  const isBlank = (t) => !t.path && !isDirty(t) && !getText(t).trim();

  /* ---------- tabs ---------- */

  async function createTab(doc, recovered) {
    const t = {
      id: doc.id, path: doc.path, name: doc.name, base: doc.base,
      baseline: '', sourceMode: false, scroll: 0, autosavePaused: false, timers: {},
    };
    t.page = document.createElement('div');
    t.page.className = 'tab-page';
    t.page.setAttribute('role', 'tabpanel');
    const editor = document.createElement('div');
    editor.className = 'editor';
    t.source = document.createElement('textarea');
    t.source.className = 'source';
    t.source.setAttribute('aria-label', 'Markdown source');
    t.source.spellcheck = false;
    t.source.hidden = true;
    t.source.addEventListener('input', () => changed(t));
    t.page.append(editor, t.source);
    $('pages').append(t.page);

    t.el = document.createElement('div');
    t.el.className = 'tab';
    t.label = button(doc.name, () => run('show-tab', t));
    t.label.setAttribute('role', 'tab');
    const shut = button('×', () => run('close-tab', t), 'shut');
    shut.title = 'Close tab';
    shut.setAttribute('aria-label', 'Close tab');
    t.el.append(t.label, shut);
    t.el.addEventListener('auxclick', (e) => { if (e.button === 1) run('close-tab', t); });
    $('tabs').append(t.el);

    tabs.push(t);
    show(t); // must be visible first: diagrams need a width to render
    await new Promise((resolve) => {
      t.vditor = new Vditor(editor, {
        cdn: CDN, lang: 'en_US', mode: 'ir', height: '100%', icon: 'material', undoDelay: 200,
        cache: { enable: false },
        theme: dark.matches ? 'dark' : 'classic',
        placeholder: 'Start writing…',
        toolbar: ['headings', 'bold', 'italic', 'strike', 'inline-code', 'link', '|',
          'list', { name: 'ordered-list', hotkey: '⇧⌘L' }, 'check', 'quote', '|',
          'table', 'code', 'line', '|', 'undo', 'redo'],
        preview: {
          ...previewOptions(),
          hljs: { style: dark.matches ? 'github-dark' : 'github' },
          theme: { current: dark.matches ? 'dark' : 'light', path: `${CDN}/dist/css/content-theme` },
        },
        link: { isOpen: false, click: followLink },
        upload: { accept: 'image/*', handler: (files) => insertImages(t, files) },
        input: () => changed(t),
        after: resolve,
      });
    });
    t.editor = editor;
    t.surface = editor.querySelector('.vditor-ir > .vditor-reset');
    t.vditor.vditor.options.typewriterMode = typewriter;
    if (doc.text) t.vditor.setValue(doc.text, true);
    // The engine normalises Markdown, so compare against its own version of the file.
    t.baseline = recovered ? null : editorText(t);
    refresh(t);
    t.vditor.focus();
    return t;
  }

  function show(t) {
    if (tab && tab !== t) {
      tab.scroll = (tab.sourceMode ? tab.source : tab.surface)?.scrollTop || 0;
      if (!$('findbar').hidden) closeFind();
    }
    tab = t;
    for (const x of tabs) {
      x.page.hidden = x !== t;
      x.el.classList.toggle('active', x === t);
      x.label.setAttribute('aria-selected', String(x === t));
    }
    t.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    setBase(t.base);
    $('mode').textContent = t.sourceMode ? 'Source' : '';
    if (!t.vditor) return;
    const view = t.sourceMode ? t.source : t.surface;
    view.focus({ preventScroll: true });
    view.scrollTop = t.scroll;
    refresh(t);
    updateFocus();
    if (t.staleDiagrams) redrawDiagrams(t);
  }

  /** Opens documents returned by the main process, reusing tabs that already hold them. */
  async function openAll(docs, recovered = false) {
    for (const doc of docs) {
      const open = tabs.find((t) => t.id === doc.id);
      if (open) { show(open); continue; }
      const spare = tabs.length === 1 && isBlank(tabs[0]) ? tabs[0] : null;
      await createTab(doc, recovered);
      if (spare) dispose(spare);
    }
    markOpenFile();
  }

  function dispose(t) {
    Object.values(t.timers).forEach(clearTimeout);
    tabs.splice(tabs.indexOf(t), 1);
    // destroy() removes the icon script that all editors share, so hide it for a moment.
    const icons = $('vditorIconScript');
    icons.removeAttribute('id');
    t.vditor.destroy();
    icons.id = 'vditorIconScript';
    t.page.remove();
    t.el.remove();
    jinn.forget(t.id);
  }

  async function closeTab(t) {
    if (!tabs.includes(t)) return;
    if (isDirty(t)) show(t);
    if (!await clearToLeave(t)) return;
    const at = tabs.indexOf(t);
    if (tabs.length === 1) {
      if (isBlank(t)) return;
      await createTab(await jinn.newDoc());
    } else if (t === tab) {
      show(tabs[at + 1] || tabs[at - 1]);
    }
    dispose(t);
    markOpenFile();
  }

  /** Resolves true when it is safe to close the document. */
  async function clearToLeave(t) {
    if (!isDirty(t)) return true;
    const answer = await jinn.askSave(t.id);
    return answer === 'discard' || (answer === 'save' && save(t));
  }

  /* ---------- status ---------- */

  let messageTimer;
  function say(text) {
    $('message').textContent = text;
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => { $('message').textContent = ''; }, 4000);
  }

  function showTitle(t) {
    const name = (isDirty(t) ? '• ' : '') + t.name;
    t.label.textContent = name;
    t.label.title = t.path || t.name;
    if (t !== tab) return;
    $('doc-name').textContent = name;
    $('doc-name').title = t.path || '';
    document.title = `${name} - Jinn-Markdown`;
  }

  function changed(t) {
    clearTimeout(t.timers.change);
    t.timers.change = setTimeout(() => refresh(t), 120);
  }

  /** Undoing everything leaves the editor focused with no cursor, so typing would go nowhere. */
  function ensureCaret({ surface }) {
    const s = getSelection();
    const block = surface.firstElementChild;
    if (document.activeElement !== surface || !block) return;
    if (s.anchorNode !== surface && surface.contains(s.anchorNode)) return;
    s.selectAllChildren(block);
    s.collapseToEnd();
  }

  function refresh(t) {
    showTitle(t);
    keepSafe(t);
    if (t !== tab) return;
    ensureCaret(t);
    const words = getText(t).match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length || 0;
    $('words').textContent = `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}`;
    drawOutline();
    markOpenFile();
    if (!$('findbar').hidden) runFind(false);
  }

  /* ---------- saving, drafts and auto-save ---------- */

  async function save(t, as = false) {
    const text = getText(t);
    if (!as && t.path && text === t.baseline) return true; // untouched files are never rewritten
    const saved = await jinn.save(t.id, text, as);
    if (!saved) return false;
    Object.assign(t, { path: saved.path, name: saved.name, base: saved.base, baseline: text, autosavePaused: false });
    if (t === tab) setBase(t.base);
    showTitle(t);
    keepSafe(t);
    say('Saved');
    if (!$('files').hidden) drawFiles(await jinn.listFolder());
    return true;
  }

  function keepSafe(t) {
    clearTimeout(t.timers.draft);
    clearTimeout(t.timers.auto);
    if (!isDirty(t)) return void jinn.draft(t.id, null);
    t.timers.draft = setTimeout(() => jinn.draft(t.id, isDirty(t) ? getText(t) : null), 800);
    if (autosave && !t.autosavePaused && t.path) t.timers.auto = setTimeout(() => autoSave(t), 2000);
  }

  function autoSave(t) {
    if (busy) { t.timers.auto = setTimeout(() => autoSave(t), 1000); return; }
    autoJob = autoJob.then(async () => {
      if (!tabs.includes(t)) return;
      const text = getText(t);
      if (!autosave || !t.path || text === t.baseline) return;
      const saved = await jinn.save(t.id, text, false, true);
      if (!saved || saved.conflict) {
        t.autosavePaused = true;
        say(`Auto-save paused: ${t.name} changed or cannot be written. Press Ctrl+S to save.`);
        return;
      }
      t.baseline = text;
      showTitle(t);
      if (!isDirty(t)) jinn.draft(t.id, null);
    }).catch((err) => console.error(err));
  }

  function setSourceMode(t, on) {
    if (on === t.sourceMode) return;
    const wasClean = !isDirty(t);
    if (on) {
      t.source.value = editorText(t);
      t.sourceMode = true;
    } else {
      t.vditor.setValue(t.source.value);
      t.sourceMode = false;
      $('replace-row').hidden = true;
    }
    if (wasClean) t.baseline = getText(t); // converting may normalise the text
    t.source.hidden = !on;
    t.editor.hidden = on;
    $('mode').textContent = on ? 'Source' : '';
    (on ? t.source : t.vditor).focus();
    refresh(t);
  }

  /* ---------- sidebar ---------- */

  function hint(text) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = text;
    return p;
  }

  function drawOutline() {
    if (tab.sourceMode) return $('outline').replaceChildren(hint('Leave source view to use the outline.'));
    const items = [...tab.surface.querySelectorAll(':scope > :is(h1,h2,h3,h4,h5,h6)')].map((h) => {
      const copy = h.cloneNode(true);
      copy.querySelectorAll('.vditor-ir__marker').forEach((m) => m.remove());
      const b = button(copy.textContent.trim() || 'Untitled heading', () => h.scrollIntoView({ block: 'start' }), 'row');
      b.style.setProperty('--depth', Number(h.tagName[1]) - 1);
      return b;
    });
    $('outline').replaceChildren(...(items.length ? items : [hint('Headings you add appear here.')]));
  }

  function drawFiles(tree) {
    const pick = button(tree ? 'Open another folder' : 'Open a folder', () => run('open-folder'), 'pick');
    if (!tree) return $('files').replaceChildren(hint('Browse the Markdown files in a folder.'), pick);
    const build = (nodes, depth) => nodes.map((n) => {
      if (n.children) {
        const d = document.createElement('details');
        d.open = depth < 1;
        const s = document.createElement('summary');
        s.textContent = n.name;
        s.style.setProperty('--depth', depth);
        d.append(s, ...build(n.children, depth + 1));
        return d;
      }
      const b = button(n.name, () => run('open-file', n.path), 'row');
      b.dataset.path = n.path;
      b.style.setProperty('--depth', depth);
      return b;
    });
    const rows = build(tree.children, 0);
    const title = document.createElement('h2');
    title.textContent = tree.name;
    $('files').replaceChildren(title, ...(rows.length ? rows : [hint('No Markdown files in this folder.')]), pick);
    markOpenFile();
  }

  function markOpenFile() {
    for (const b of $('files').querySelectorAll('[data-path]')) {
      if (b.dataset.path === tab?.path) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    }
  }

  function showPanel(name) {
    for (const p of ['outline', 'files']) {
      $(p).hidden = p !== name;
      $(`tab-${p}`).setAttribute('aria-selected', String(p === name));
    }
  }
  $('tab-outline').addEventListener('click', () => showPanel('outline'));
  $('tab-files').addEventListener('click', () => showPanel('files'));

  /* ---------- links and images ---------- */

  function followLink(el) {
    const href = el.getAttribute('href') || el.querySelector?.('.vditor-ir__marker--link')?.textContent || el.textContent;
    if (/^(https?|mailto):/i.test(href)) jinn.openLink(href);
  }

  async function insertImages(t, files) {
    if (!t.path) {
      say('Save the document first, then add images.');
      return null;
    }
    for (const f of files) {
      if (!f.type.startsWith('image/')) continue;
      const rel = await jinn.saveImage(t.id, f.name, new Uint8Array(await f.arrayBuffer()));
      if (rel) t.vditor.insertValue(`![${f.name.replace(/\.[^.]+$/, '').replace(/[[\]]/g, '')}](${rel})\n`);
      else say('That image type is not supported.');
    }
    changed(t);
    return null;
  }

  /* ---------- find and replace ---------- */

  let hits = [];
  let hitIndex = -1;
  const literal = (s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), 'giu');

  /** Vertical position of a character in the source view, measured in a hidden copy. */
  function offsetInSource(index) {
    const { source } = tab;
    const copy = document.createElement('div');
    const { font, padding, tabSize } = getComputedStyle(source);
    Object.assign(copy.style, {
      font, padding, tabSize, position: 'absolute', top: 0, visibility: 'hidden', width: `${source.clientWidth}px`,
      whiteSpace: 'pre-wrap', overflowWrap: 'break-word',
    });
    const mark = document.createElement('span');
    mark.textContent = '|';
    copy.append(source.value.slice(0, index), mark);
    $('stage').append(copy);
    const top = mark.offsetTop;
    copy.remove();
    return top;
  }

  function runFind(jump, step = 0) {
    const { source, sourceMode, surface } = tab;
    const typed = $('find-input').value;
    const q = typed.toLowerCase();
    hits = [];
    if (q && sourceMode) {
      for (const m of source.value.matchAll(literal(typed))) hits.push({ start: m.index, end: m.index + m[0].length });
    } else if (q) {
      const walker = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.parentElement.getClientRects().length) continue;
        const text = node.data.toLowerCase();
        for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + q.length)) {
          const r = new Range();
          r.setStart(node, Math.min(i, node.length));
          r.setEnd(node, Math.min(i + q.length, node.length));
          hits.push(r);
        }
      }
    }
    hitIndex = hits.length ? (Math.max(hitIndex, 0) + step + hits.length) % hits.length : -1;
    $('find-count').textContent = q ? (hits.length ? `${hitIndex + 1} of ${hits.length}` : 'No matches') : '';
    CSS.highlights.clear();
    if (!hits.length) return;
    if (sourceMode) {
      if (jump) {
        // The keyboard stays in the find bar, so Enter never types over the match.
        source.setSelectionRange(hits[hitIndex].start, hits[hitIndex].end);
        source.scrollTop = offsetInSource(hits[hitIndex].start) - source.clientHeight / 2;
      }
    } else {
      CSS.highlights.set('find', new Highlight(...hits));
      CSS.highlights.set('find-current', new Highlight(hits[hitIndex]));
      if (jump) hits[hitIndex].startContainer.parentElement.scrollIntoView({ block: 'center' });
    }
  }

  // Replacing works on the Markdown source, where every match is plain text and undo is exact.
  function replaceOne() {
    if (!hits.length || !tab.sourceMode) return;
    const { start, end } = hits[hitIndex];
    const text = $('replace-input').value;
    tab.source.focus();
    tab.source.setSelectionRange(start, end);
    document.execCommand(text ? 'insertText' : 'delete', false, text);
    $('replace-input').focus();
    runFind(false);
    hitIndex = Math.max(hits.findIndex((h) => h.start >= start + text.length), 0);
    runFind(true);
  }

  function replaceAll() {
    const count = hits.length;
    if (!count || !tab.sourceMode) return;
    const text = $('replace-input').value;
    const result = tab.source.value.replace(literal($('find-input').value), () => text);
    tab.source.focus();
    tab.source.select();
    document.execCommand(result ? 'insertText' : 'delete', false, result);
    $('replace-input').focus();
    hitIndex = 0;
    runFind(false);
    say(`Replaced ${count} ${count === 1 ? 'match' : 'matches'}`);
  }

  function openFind(replace) {
    if (replace) setSourceMode(tab, true);
    $('findbar').hidden = false;
    $('replace-row').hidden = !replace;
    $('find-input').focus();
    $('find-input').select();
    runFind(false);
  }

  function closeFind() {
    $('findbar').hidden = true;
    CSS.highlights.clear();
    (tab.sourceMode ? tab.source : tab.vditor).focus();
  }
  $('findbar').addEventListener('submit', (e) => { e.preventDefault(); runFind(true, 1); });
  $('find-prev').addEventListener('click', () => runFind(true, -1));
  $('find-close').addEventListener('click', closeFind);
  $('replace-one').addEventListener('click', replaceOne);
  $('replace-all').addEventListener('click', replaceAll);
  $('replace-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); replaceOne(); }
  });
  $('find-input').addEventListener('input', () => { hitIndex = 0; runFind(true); });
  $('findbar').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeFind(); });

  /* ---------- view modes ---------- */

  let typewriter = false;

  function updateFocus() {
    focusRule.textContent = '';
    if (!document.body.classList.contains('focus-mode') || !tab?.surface) return;
    const { surface } = tab;
    let node = getSelection().anchorNode;
    if (!surface.contains(node) || node === surface) return;
    while (node.parentNode !== surface) node = node.parentNode;
    const n = [...surface.children].indexOf(node) + 1;
    // A style rule, not a class, so the document's own markup is never touched.
    if (n) focusRule.textContent = `.tab-page:not([hidden]) .vditor-ir > .vditor-reset > :not(:nth-child(${n})) { opacity: .32 }`;
  }
  document.addEventListener('selectionchange', updateFocus);

  /** Diagrams have their colours baked in, so they are redrawn when the theme changes. */
  function redrawDiagrams(t) {
    t.staleDiagrams = t !== tab; // hidden tabs have no width to draw into: wait until shown
    if (t.staleDiagrams || !t.surface) return;
    for (const old of t.surface.querySelectorAll('.vditor-ir__preview > .language-mermaid')) {
      const code = old.parentElement.parentElement.querySelector('.vditor-ir__marker--pre > code');
      if (!code) continue;
      const fresh = document.createElement('div');
      fresh.className = 'language-mermaid';
      fresh.textContent = code.textContent;
      old.replaceWith(fresh);
      Vditor.mermaidRender(fresh.parentElement, CDN, dark.matches ? 'dark' : 'classic');
    }
  }

  dark.addEventListener('change', () => {
    const d = dark.matches;
    for (const t of tabs) {
      redrawDiagrams(t);
      t.vditor?.setTheme(d ? 'dark' : 'classic', d ? 'dark' : 'light', d ? 'github-dark' : 'github', `${CDN}/dist/css/content-theme`);
    }
  });

  /* ---------- export ---------- */

  async function exportAs(kind) {
    const box = $('export');
    say('Preparing export…');
    // Front matter is information about the document, not part of it.
    const [, meta = '', text] = /^(?:---\n([\s\S]*?)\n(?:---|\.\.\.)(?:\n|$))?([\s\S]*)$/.exec(getText(tab));
    const title = /^title:[ \t]*(.+)$/m.exec(meta)?.[1].trim().replace(/^(["'])(.*)\1$/, '$2');
    try {
      await new Promise((resolve) => {
        Vditor.preview(box, text, {
          ...previewOptions(), cdn: CDN, lang: 'en_US', mode: 'light', anchor: 0,
          hljs: { style: 'github' }, theme: { current: 'light', path: `${CDN}/dist/css/content-theme` },
          after: resolve,
        });
      });
      await JinnExport.settle(box);
      const payload = { kind, title };
      if (kind === 'docx') payload.model = await JinnExport.wordModel(box);
      if (kind === 'html') {
        await JinnExport.embedImages(box);
        payload.body = box.innerHTML;
      }
      const name = await jinn.exportDoc(tab.id, payload);
      say(name ? `Exported ${name}` : '');
    } finally {
      box.replaceChildren();
      if (dark.matches) Vditor.setCodeTheme('github-dark', CDN);
    }
  }

  /* ---------- commands ---------- */

  const commands = {
    new: async () => { await createTab(await jinn.newDoc()); },
    open: async () => openAll(await jinn.openDialog()),
    'open-file': async (p) => openAll(await jinn.openPath(p)),
    'open-pending': async () => openAll(await jinn.takePending()),
    'open-folder': async () => {
      const tree = await jinn.openFolder();
      if (!tree) return;
      document.body.classList.remove('no-sidebar');
      drawFiles(tree);
      showPanel('files');
    },
    'show-tab': (t) => { if (tabs.includes(t)) show(t); },
    'step-tab': (by) => show(tabs[(tabs.indexOf(tab) + by + tabs.length) % tabs.length]),
    'close-tab': (t) => closeTab(t || tab),
    save: () => save(tab),
    'save-as': () => save(tab, true),
    export: exportAs,
    close: async () => {
      for (const t of [...tabs]) {
        if (!isDirty(t)) continue;
        show(t);
        if (!await clearToLeave(t)) return;
      }
      await jinn.closeNow();
    },
    source: () => setSourceMode(tab, !tab.sourceMode),
    sidebar: () => document.body.classList.toggle('no-sidebar'),
    formatbar: () => document.body.classList.toggle('no-formatbar'),
    focus: () => { document.body.classList.toggle('focus-mode'); updateFocus(); },
    typewriter: () => {
      typewriter = !typewriter;
      for (const t of tabs) t.vditor.vditor.options.typewriterMode = typewriter;
      say(`Typewriter mode ${typewriter ? 'on' : 'off'}`);
    },
    find: () => openFind(false),
    replace: () => openFind(true),
    autosave: (on) => {
      autosave = on;
      say(`Auto-save ${on ? 'on' : 'off'}`);
      for (const t of tabs) { t.autosavePaused = false; keepSafe(t); }
    },
    format: (name) => {
      if (tab.sourceMode) {
        if (name === 'undo' || name === 'redo') document.execCommand(name);
        return;
      }
      tab.vditor.vditor.toolbar.elements[name]?.firstElementChild?.click();
    },
  };

  async function run(cmd, arg) {
    if (busy) return;
    busy = true;
    try {
      await autoJob; // let an auto-save in progress finish first
      await commands[cmd]?.(arg);
    } catch (err) {
      console.error(err);
      say(`Something went wrong: ${err.message}`);
    } finally {
      busy = false;
    }
  }

  drawFiles(null);
  if (started.docs.length) {
    await openAll(started.docs, started.recovered);
    if (started.recovered) say('Unsaved changes restored');
  } else {
    await createTab(await jinn.newDoc());
  }
  jinn.onCommand(run);
  if (started.pending) run('open-pending');
  document.documentElement.dataset.ready = 'true';
})();
