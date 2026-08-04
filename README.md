# Fullscreen Notes for YouTube

Take **timestamped notes on YouTube videos without leaving fullscreen.** The note
overlay is injected inside the player element, so it stays visible even in
fullscreen. Notes are saved per-video and export to Markdown.

> **Not affiliated with, endorsed by, or sponsored by YouTube or Google LLC.**
> "YouTube" is a trademark of Google LLC and is used here only to describe what
> this extension works with.

## Features

- **Capture timestamped notes** with a single hotkey — no need to exit fullscreen.
- **Draggable note box** that remembers where you put it.
- **Hide overlay** for distraction-free fullscreen viewing — collapses to a small
  "Notes" pill you can click (or `Shift`+`H`) to bring back.
- **Notes panel** you can toggle, with click-to-seek timestamps.
- **Edit and delete** notes inline, or manage them from the toolbar popup.
- **Export to Markdown** — copy to clipboard or download a `.md` file.
- **Configurable capture key** (set it from the popup).
- **Theme-aware and keyboard-accessible** (focus states, ARIA labels, light/dark).
- **Dependency-free at runtime** — plain vanilla JS, no frameworks, no trackers.

## Hotkeys

| Key | Action |
| --- | --- |
| `N` | Capture a note at the current timestamp (configurable) |
| `Shift` + `N` | Toggle the notes panel |
| `Shift` + `H` | Hide the overlay (collapse to the pill) / show it again |
| `Enter` / `Esc` | Save / cancel while typing a note |

Keys typed into a note field are shielded from YouTube's own shortcuts, so, for
example, the spacebar types a space instead of pausing the video.

## Install from source (developer mode)

1. Clone this repo.
2. Open `chrome://extensions` and enable **Developer mode** (top-right).
3. Click **Load unpacked** and select the project folder.
4. Open a `https://www.youtube.com/watch?v=…` page with a full load and press `N`.

## Development

Everything ships as plain files — there's no build step. The test tooling is the
only dependency and is dev-only (never bundled into the extension).

```bash
npm install          # dev dependencies (jsdom, Playwright)
npm test             # unit + integration (node:test + jsdom)
npm run test:e2e     # end-to-end in real Chromium (Playwright)
npm run test:all     # everything
node scripts/make-icons.js   # regenerate icons/ from assets/icon.svg
```

### Layout

| File | Role |
| --- | --- |
| `manifest.json` | MV3 manifest |
| `lib.js` | Pure, unit-tested helpers shared by the content script and popup |
| `content.js` | The in-player overlay (capture, panel, drag, hotkeys) |
| `popup.js` / `popup.html` | Toolbar popup: per-video export, delete, hotkey config |
| `overlay.css` | Overlay styles (theme-aware) |
| `tests/` | `unit/`, `integration/` (jsdom), `e2e/` (Playwright) |

## Privacy

All notes are stored locally in `chrome.storage.local` on your machine. The
extension makes no network requests and collects no data.

## Contributing

Issues and pull requests are welcome. Please run `npm run test:all` before
opening a PR.

## License

[MIT](./LICENSE) © 2026 Ryan Ding.

All code in this repository is original work. The extension bundles no
third-party runtime code.
