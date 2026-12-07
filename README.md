<p align="center"><img src="icons/icon128.png" width="96" height="96" alt="Kirikae icon"></p>

# Kirikae

**Pick a recently used Chrome tab by looking at screenshots of the pages you had open.**

*Kirikae* (切り替え) means "switching" in Japanese.

[日本語版 README](README.ja.md)

![Kirikae overlay](docs/screenshot.png)

## Features

- Hold <kbd>Ctrl</kbd> and press your shortcut to open an overlay of the tabs in the current window, most recently used first (up to 10). The previous tab is preselected.
- Keep pressing the shortcut to move through the list; release <kbd>Ctrl</kbd> to switch.
- A quick tap jumps straight to the previous tab without showing the overlay.
- Dedicated stay-open pickers with the same UI for pinned tabs (left-to-right in the current window) and bookmarks bar sites (switches to an open tab if present, otherwise opens a new tab).
- Thumbnails of each tab, kept in memory only.
- No network requests, no analytics, no accounts.

## Install

Install [Kirikae from the Chrome Web Store](https://chromewebstore.google.com/detail/kirikae/iklcfbkecdpdimpemlcpbpfciekpmdml).

To load it from this repository as an unpacked extension:

1. Clone this repository (or download it as a ZIP and unzip it).
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the repository folder.

## Set the shortcut

Starting with 1.0.1, Kirikae uses these shortcuts on a fresh install. Open `chrome://extensions/shortcuts` to change them or assign any shortcut that Chrome left unassigned because of a conflict.

| Command | Default shortcut |
|---|---|
| Next tab in recently used order | <kbd>Ctrl</kbd>+<kbd>Q</kbd> |
| Previous tab in recently used order | <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Q</kbd> |
| Open pinned tabs list | Any key (e.g. <kbd>Alt</kbd>+<kbd>P</kbd>) |
| Open bookmarks bar list | Any key (e.g. <kbd>Alt</kbd>+<kbd>B</kbd>) |

On macOS, choose the <kbd>Control</kbd> key (not <kbd>Command</kbd>).

### Using Ctrl+Tab (optional)

Chrome does not let you pick <kbd>Ctrl</kbd>+<kbd>Tab</kbd> on the shortcuts page, but you can set it from DevTools:

1. Open `chrome://extensions/shortcuts`.
2. Open DevTools (<kbd>⌘</kbd><kbd>⌥</kbd><kbd>J</kbd> on macOS, <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>J</kbd> elsewhere) and run:

```js
const extensionId = "iklcfbkecdpdimpemlcpbpfciekpmdml"; // Chrome Web Store version
for (const [commandName, keybinding] of [["cycle-forward", "Ctrl+Tab"], ["cycle-backward", "Ctrl+Shift+Tab"]]) {
  chrome.developerPrivate.updateExtensionCommand({ extensionId, commandName, keybinding });
}
```

For an unpacked install, use `pmfcgdghobdnhnokmaaefbbefdombgmk` as the extension ID. This replaces Chrome's own <kbd>Ctrl</kbd>+<kbd>Tab</kbd> (next tab in strip order). Use <kbd>⌘</kbd><kbd>⌥</kbd><kbd>→</kbd> / <kbd>←</kbd> (macOS) or <kbd>Ctrl</kbd>+<kbd>PgDn</kbd> / <kbd>PgUp</kbd> to move in strip order. Removing the extension removes the binding.

## Usage

| Action | Result |
|---|---|
| Hold <kbd>Ctrl</kbd>, press the shortcut | Open the overlay with the previous tab selected; each press moves to the next tab |
| Hold <kbd>Ctrl</kbd>, press the reverse shortcut | Move backward |
| Release <kbd>Ctrl</kbd> | Switch to the selected tab |
| Quick tap | Switch to the previous tab without the overlay |
| <kbd>Esc</kbd> | Close without switching |
| Arrow keys, mouse click | Move the selection, switch to the clicked tab |
| Pinned tabs / Bookmarks shortcut | Open a stay-open picker (press again to close). Pick with arrows, <kbd>1</kbd>–<kbd>9</kbd>, click, or <kbd>Enter</kbd>; <kbd>Esc</kbd> to close |

## Limitations

- Chrome extensions can only draw on regular web pages. On the New Tab page, `chrome://` pages, the Chrome Web Store and the PDF viewer, MRU switching does not show the overlay and switches 0.6 seconds after the last press, while the pinned tabs and bookmarks pickers open as a toolbar action popup instead of a separate window.
- Browser UI such as the side panel, toolbar and tab strip cannot be covered. The overlay covers the page area only.
- If Kirikae cannot tell whether <kbd>Ctrl</kbd> is still held (for example while typing in the address bar, or right after installing), it shows the overlay and switches 0.9 seconds after the last press, or as soon as it sees <kbd>Ctrl</kbd> released.
- The overlay is shown in the top layer, so it appears above a page's modal dialogs. While a modal dialog is open, mouse clicks on the overlay don't work; keyboard does.
- A thumbnail is taken about 0.5 seconds after a tab becomes visible. Tabs you only glanced at, or haven't opened since Chrome started, show their icon instead.
- Tested on Chrome for macOS. Windows and Linux are untested.

## Privacy and permissions

Kirikae makes no network requests. Thumbnails are stored in `chrome.storage.session`, which lives in memory and is cleared when Chrome quits.

| Permission | Why |
|---|---|
| `tabs` | Read tab titles and URLs to build the list, and switch tabs |
| `bookmarks` | Read direct sites in the bookmarks bar for the bookmarks picker |
| `storage` | Keep thumbnails in memory and a short diagnostic log |
| `scripting` | Add the overlay script to tabs that were open before installation |
| `favicon` | Show site icons from Chrome's local cache |
| Access to all sites | Draw the overlay on the page and take thumbnails of the visible tab |

The overlay script does not read page content. It only listens for the <kbd>Ctrl</kbd>, arrow, <kbd>Enter</kbd> and <kbd>Esc</kbd> keys.

## Troubleshooting

Kirikae keeps the last 50 switch events in `chrome.storage.local` under `diag`. Only the URL scheme and the path taken are recorded, not URLs.

To read it, open `chrome://extensions`, click **Service worker** under Kirikae, and run `(await chrome.storage.local.get('diag')).diag` in the console.

| `path` | Meaning |
|---|---|
| `overlay` | Overlay shown, switched on <kbd>Ctrl</kbd> release |
| `overlay-timed` | Overlay shown, switched after a timeout (state of <kbd>Ctrl</kbd> unknown) |
| `quick` | Quick tap, switched without the overlay |
| `direct` | The page can't show an overlay; switched after a timeout (`why` gives the reason) |

After editing the source, click the reload button on `chrome://extensions`. Mixing old and new files can break the overlay.

## Development

```sh
npm install
npx playwright install chromium
npm test
```

The tests load the extension into Playwright's Chromium and drive it through a test hook on the service worker (`globalThis.__kirikaeTest`).

| File | Role |
|---|---|
| `manifest.json` | Manifest V3. `key` pins the extension ID for unpacked installs. Remove it before uploading to the Chrome Web Store. |
| `background.js` | MRU ordering, switching, thumbnails, keep-alive |
| `content.js` | Shows the overlay on the page and detects <kbd>Ctrl</kbd> release |
| `ui.js` | Renders the overlay |
| `picker.html` / `picker.js` | Action popup fallback for pickers on restricted pages (`chrome://`, etc.) |
| `_locales/` | English and Japanese strings |

## License

[MIT](LICENSE)
