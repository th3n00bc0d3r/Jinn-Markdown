# Jinn-Markdown progress

Last updated: 2027-01-01. Current version: 0.4.0

## Done

### 0.4.0 (2027-01-01)

- [x] Asks at startup to become the default app for Markdown files, with a "Don't ask again" checkbox
- [x] File > Default App for Markdown Files, ticked when it is the default
- [x] Listed under Settings > Default apps in Windows

### 0.3.1 (2026-12-31)

- [x] Open source under the MIT license, with third-party notices included in the installer
- [x] Checked that the installer runs
- [x] Diagrams change colour with the theme

### 0.3.0 (2026-12-31)

- [x] Tabs: open several documents, each with its own undo history, scroll position, auto-save and crash draft
- [x] Word export (`Ctrl+Shift+W`): headings, lists, tables, code, links, images, diagrams, native equations and footnotes
- [x] HTML export embeds local images, so the file can be moved or emailed on its own
- [x] Exports leave out front matter and use its `title` as the document title
- [x] The cursor stays put after undoing every change

### 0.2.0 (2026-12-31)

- [x] Moved the project to `Desktop\Jinn-Markdown`
- [x] Crash recovery: unsaved text is drafted about a second after you stop typing, and offered back at the next start
- [x] Auto-save (File > Auto-Save, off by default). Pauses if another program changes the file
- [x] Find and replace (`Ctrl+H`), in source view, with undo
- [x] Find in source view scrolls to the match and no longer risks typing over it
- [x] Fixed the double bar beside quotes in PDF export

### 0.1.0 (2026-12-31)

- [x] Live-formatting editor: tables, task lists, footnotes, front matter, code, math, Mermaid
- [x] Outline, folder sidebar, find, source view, focus and typewriter modes
- [x] Light and dark themes, custom CSS
- [x] PDF and HTML export
- [x] Prompts before losing unsaved edits or overwriting outside changes
- [x] Windows installer

## To do

- [ ] Epub export
- [ ] Matrices as native Word equations
- [ ] Reopen the last session's tabs at startup
- [ ] Code signing, so Windows SmartScreen does not warn

## Not tested yet

- [ ] Pasting and dropping images
- [ ] Typewriter mode

## Known behaviour

- In Word export, matrices and other complex maths layouts appear as their TeX source.
- Saving an edited file tidies its Markdown (for example, table columns are realigned). Files you have not edited are never rewritten.
- Replace opens source view, because that is where every match is plain text.
