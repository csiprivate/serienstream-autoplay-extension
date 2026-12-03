# SerienStream Autoplay

Chrome extension (Manifest V3) for automatic next-episode playback, IntroDB intro/recap/outro skipping, and persistent Picture-in-Picture on `serienstream.to`, `s.to`, `aniworld.to`, and custom domains.

## Features

- **Auto Next Episode:** Detects the end of an episode (with a 1.5s tolerance plus configurable outro offset) and advances to the next episode automatically, including season rollovers (`Season S+1, Episode 1`). Works even on pages without a native Next Episode button.
- **Intro, Recap & Outro Skipping via IntroDB:** Resolves the series title (German or English) or on-page IMDb link and fetches timestamps from `api.introdb.app`. Automatically skips intros and recaps with a 6-second Undo toast. The manual skip button only appears during the intro (or briefly at the start) and hides automatically afterward.
- **PiP-Binge (Persistent Picture-in-Picture):** Click **`⧉ PiP-Binge`** (or press `Shift + P`) to open a Document Picture-in-Picture window. On episode transitions, the next episode is fetched in the background and loaded directly into the same PiP window without closing it. Chrome's native Auto-PiP on tab switch is also enabled.
- **Autoplay & Hoster/Language Memory:** Remembers your last used hoster and language (or uses a fixed preference such as VOE / German) and starts playback automatically.
- **Theater Mode:** Expands the player across the browser window and persists across episodes (combine with `F11` for hands-free fullscreen).
- **Custom Domains & Binge Limit:** Configure extra mirror domains and an optional consecutive episode limit from the popup.

## Installation

1. Clone or download and extract this repository.
2. Open `chrome://extensions/` in Chrome (or Edge / Brave) and enable **Developer mode** in the top right.
3. Click **Load unpacked** and select the `serienstream-autoplay-extension` folder (containing `manifest.json`).
4. Optionally pin the extension icon from the toolbar puzzle menu.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Shift + N` | Go to next episode immediately |
| `Shift + P` | Open PiP-Binge window |
| `Shift + S` | Skip intro manually |
| `Shift + T` | Toggle Theater Mode (`Esc` exits) |

## Notes

- **Autoplay with Audio:** If your browser blocks unmuted autoplay on a newly loaded page, playback starts muted and shows an unmute button at the top of the player. You can permanently allow sound for the video hoster in Chrome's site settings.
- **External Requests & Privacy:** To look up intro/outro timestamps, the background service worker makes read-only requests to `v2.sg.media-imdb.com`, `api.tvmaze.com`, and `api.introdb.app` using only the series title/IMDb ID, season, and episode number. There is no telemetry or tracking; settings are stored locally via `chrome.storage`.

## Development & Tests

Requires Node.js (only for syntax checks and unit tests; the extension itself has zero runtime dependencies).

```bash
npm run check
npm test
```

## License

[MIT](LICENSE)
