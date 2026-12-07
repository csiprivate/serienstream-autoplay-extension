# SerienStream Autoplay

> **Hands-free binge-watching for `serienstream.to`, `s.to`, and `aniworld.to` — automatic next-episode playback, IntroDB intro/recap/outro skipping, and persistent PiP-Binge across episodes for Chrome & Firefox (Manifest V3).**

[![Release](https://img.shields.io/github/v/release/csiprivate/serienstream-autoplay-extension?style=flat-square&color=6366f1)](https://github.com/csiprivate/serienstream-autoplay-extension/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/csiprivate/serienstream-autoplay-extension/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/csiprivate/serienstream-autoplay-extension/actions/workflows/ci.yml)
![Browsers](https://img.shields.io/badge/browsers-Chrome%20%7C%20Edge%20%7C%20Brave%20%7C%20Firefox%20140%2B-8b5cf6?style=flat-square)
![Dependencies](https://img.shields.io/badge/dependencies-zero-22c55e?style=flat-square)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

![SerienStream Autoplay Demo](assets/demo.gif)

---

## Why SerienStream Autoplay?

Most scripts in this space are Tampermonkey userscripts that only handle basic VOE auto-next or anime-only AniSkip timestamps. **SerienStream Autoplay** is a standalone Manifest V3 extension with real TV series intro skipping and uninterrupted Picture-in-Picture across episode transitions:

| Capability | Typical Userscripts | SerienStream Autoplay |
| --- | --- | --- |
| **Setup** | Requires Tampermonkey / Violentmonkey + script paste | **Standalone MV3 extension** (prebuilt `.zip` & Mozilla-signed `.xpi`) |
| **Intro & Recap Skipping** | Anime-only (AniSkip) or hardcoded seconds | **IntroDB + IMDb/TVMaze** for regular TV series & anime (+ Undo toast) |
| **PiP Across Episodes** | Closes Picture-in-Picture when navigating | **Persistent PiP-Binge** swaps the next episode inside the same window |
| **Ad Pop-ups Between Episodes** | Full page reloads & manual clicks trigger pop-up overlays | **PiP-Binge loads the next player directly in the background** — virtually no ad clicks between episodes |
| **Season Rollovers** | Often stops at season finale | **Automatic `S+1 E01` rollover** with link verification |
| **Browser Support** | Often Chromium/VOE-centric | **Chrome, Edge, Brave & Firefox 140+** with hoster & language memory |
| **Tracking & Bloat** | Mixed | **Zero telemetry, zero external runtime dependencies** |

---

## Installation

### Chrome / Edge / Brave (Manifest V3)

1. Download **`serienstream-autoplay-chrome-v1.1.0.zip`** from the [Latest Release](https://github.com/csiprivate/serienstream-autoplay-extension/releases/latest) and extract it.
2. Open `chrome://extensions/` (or `edge://extensions/` / `brave://extensions/`) and enable **Developer mode** in the top right.
3. Click **Load unpacked** and select the extracted folder (the one containing `manifest.json`).
4. *(Optional)* Pin the extension icon from the toolbar puzzle menu for quick status & controls.

### Firefox 140+ (Manifest V3 — Mozilla-Signed)

1. Download **`serienstream-autoplay-firefox-v1.1.0.xpi`** from the [Latest Release](https://github.com/csiprivate/serienstream-autoplay-extension/releases/latest) *(or open the [direct `.xpi` link](https://github.com/csiprivate/serienstream-autoplay-extension/releases/download/v1.1.0/serienstream-autoplay-firefox-v1.1.0.xpi) in Firefox)*.
2. If Firefox saves the file instead of prompting immediately, open `about:addons` → click the **⚙️ Gear icon** → **Install Add-on From File…** → select `serienstream-autoplay-firefox-v1.1.0.xpi` *(or drag & drop the `.xpi` onto the Firefox window)* and click **Add**.
   *(Officially signed by Mozilla for **permanent** installation in standard Firefox. For unsigned local dev builds, use `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…**.)*

---

## Features

<p align="center">
  <img src="assets/popup-preview.png" alt="SerienStream Autoplay Popup UI" width="340" />
</p>

- **Auto Next Episode:** Detects the end of an episode (1.5s tolerance + configurable outro offset) with a cancelable countdown overlay and automatic season rollovers (`Season S+1, Episode 1`). Works even when a page has no native Next Episode button.
- **Intro, Recap & Outro Skipping via IntroDB:** Resolves the series title or on-page IMDb link (`v2.sg.media-imdb.com` / `api.tvmaze.com`) and fetches timestamps from `api.introdb.app`. Automatically skips intros and recaps with a **6-second Undo toast**, and shows a manual skip pill only while inside an intro.
- **Persistent PiP-Binge / Pop-out Binge (`Shift + P`):** Opens a floating player window and fetches the next episode in the background, swapping the hoster player directly into the **same window** with automatic playback. Because you skip navigating episode pages and clicking hoster buttons manually, you bypass page click-traps and practically never have to dismiss pop-up ads between episodes *(note: not a network adblocker — still pairs cleanly with uBlock Origin)*.
- **Autoplay, Hoster & Language Memory:** Remembers your last clicked hoster and audio/subtitle language (or locks to a preference like VOE / German / English / German Sub) and starts playback automatically.
- **Theater Mode (`Shift + T`):** Expands the video player across the entire browser viewport and persists across episodes (pair with `F11` for distraction-free fullscreen).
- **Custom Mirror Domains & Binge Limit:** Add extra domains directly in the popup and optionally pause autoplay after *N* consecutive episodes.

---

## Browser Compatibility

| Feature | Chrome / Edge / Brave | Firefox 140+ |
| --- | --- | --- |
| Auto Next Episode & Season Rollover | Full support | Full support |
| IntroDB Intro / Recap / Outro Skip | Full support | Full support |
| Persistent Multi-Episode Binge Window | **Document PiP** (`⧉ PiP-Binge`) | **Pop-out Binge Window** (`⧉ Pop-out Binge`) |
| Native Browser Video PiP | Auto-PiP on tab switch | Native Firefox PiP button |
| Theater Mode, Hoster/Language Memory | Full support | Full support |

> **Firefox tip:** If Firefox blocks the Pop-out Binge window on the first click, click **Allow pop-ups** once for that domain.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Shift + N` | Go to next episode immediately |
| `Shift + P` | Open PiP-Binge / Pop-out Binge window |
| `Shift + S` | Skip intro manually (`+85s` default) |
| `Shift + T` | Toggle Theater Mode (`Esc` exits) |

---

## Privacy & Notes

- **Autoplay with Audio:** If your browser blocks unmuted autoplay on a newly loaded page, playback starts muted and displays a one-click unmute pill at the top of the player.
- **Read-Only External Lookups:** To look up intro/outro timestamps, the background worker sends only the series title/IMDb ID, season, and episode number to `v2.sg.media-imdb.com`, `api.tvmaze.com`, and `api.introdb.app`.
- **Zero Telemetry:** No analytics, no tracking, no external servers. All preferences are stored locally via `chrome.storage`.

---

## Development & Building

Requires Node.js (only for syntax checks, tests, and building release archives — the extension itself has **zero runtime dependencies**).

```bash
npm run check   # Validate both manifests & JS syntax
npm test        # Run unit tests
npm run build   # Build unsigned local dist/serienstream-autoplay-chrome-v1.1.0.zip & ...-firefox-v1.1.0.xpi
```

---

<details>
<summary>🇩🇪 Deutsche Kurzübersicht (SerienStream / s.to / AniWorld Autoplay)</summary>

**SerienStream Autoplay** ist eine kostenlose Browser-Erweiterung (Chrome, Edge, Brave & Firefox) für `serienstream.to`, `s.to` und `aniworld.to`:

- **Automatisch nächste Folge & Staffelwechsel:** Startet nach Episodenende automatisch die nächste Episode – inklusive Wechsel zur nächsten Staffel (`Staffel S+1, Folge 1`).
- **Intro, Recap & Outro überspringen (IntroDB):** Überspringt Serien-Intros automatisch anhand von IntroDB-Timestamps (inkl. 6-Sekunden-„Undo“-Button) – funktioniert auch bei normalen Serien, nicht nur bei Anime.
- **PiP-Binge / Pop-out-Fenster (kaum noch Werbung wegklicken):** Lädt die nächste Folge im Hintergrund direkt ins selbe schwebende Bild-im-Bild- bzw. Pop-out-Fenster und startet automatisch — dadurch entfallen Seitenwechsel und lästige Pop-up-Klicks zwischen den Episoden fast komplett *(kein klassischer Netzwerk-Adblocker, ergänzt uBlock Origin aber ideal)*.
- **Hoster- & Sprach-Merkfunktion:** Merkt sich z. B. VOE und Deutsch/Englisch/GerSub automatisch für alle folgenden Episoden.
- **Schnell-Installation:** Fertige `.zip` (Chrome/Edge/Brave) oder **offiziell Mozilla-signierte `.xpi`** (permanente Installation im normalen Firefox über `about:addons` → ⚙️ → *Add-on aus Datei installieren…*) unter [Releases](https://github.com/csiprivate/serienstream-autoplay-extension/releases/latest) herunterladen – kein Tampermonkey nötig.

</details>

## License

[MIT](LICENSE)
