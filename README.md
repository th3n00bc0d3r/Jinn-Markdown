# Jinn-Markdown

A desktop Markdown editor that formats text in place as you type. Works offline. Free and open source.

![Jinn-Markdown editing a document with a task list and table](docs/light.png)

![Dark theme, showing an equation and highlighted code](docs/dark.png)

## Install

Download the Windows installer from the [latest release](https://github.com/th3n00bc0d3r/Jinn-Markdown/releases/latest).
It is not code-signed, so Windows SmartScreen may ask you to confirm.

## Features

- Tables, task lists, footnotes, front matter, code highlighting, KaTeX math, Mermaid diagrams
- Outline and folder sidebar, find, source view, focus and typewriter modes, light and dark themes
- Find and replace, optional auto-save, and recovery of unsaved work after a crash
- Tabs, each with its own undo history
- Export to Word (native equations and footnotes), PDF and self-contained HTML; pasted images are saved to `assets/` beside the document
- Can be your default app for `.md` files: File > Default App for Markdown Files
- Custom styling: View > Edit Custom CSS

## Development

Needs Node.js.

    npm install
    npm start                                  # run
    npx electron tools/smoke.js <empty folder> # end-to-end check
    npx electron tools/smoke-tabs.js <empty folder>
    npx electron tools/smoke-export.js <empty folder>
    npx electron tools/smoke-recovery.js crash <empty folder>    # crash recovery check, part 1
    npx electron tools/smoke-recovery.js restore <same folder>   # part 2
    node tools/test-default-app.js
    npm run dist                               # build the Windows installer into dist/

If `npm start` reports that Electron is missing, run `node node_modules/electron/install.js`.

Built with [Electron](https://www.electronjs.org/), [Vditor](https://github.com/Vanessa219/vditor) and [docx](https://github.com/dolanmiu/docx) (all MIT).

## License

[MIT](LICENSE). Bundled components keep their own licenses: see [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
