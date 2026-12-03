# SerienStream Autoplay

Chrome-Erweiterung (Manifest V3) für automatisches Wechseln zur nächsten Folge, Intro-Überspringen und durchgehenden Bild-in-Bild-Modus auf `serienstream.to`, `s.to`, `aniworld.to` sowie optionalen eigenen Domains.

## Funktionen

- **Automatisch nächste Folge:** Erkennt das Episodenende (inkl. 1,5s Toleranz sowie optionalem Abspann-Offset) und wechselt selbstständig zur nächsten Episode – inklusive Staffelwechsel (`Staffel S+1, Folge 1`). Funktioniert auch auf Seiten ohne eigenen „Nächste Folge“-Button.
- **Intro, Rückblick & Abspann via IntroDB:** Ermittelt anhand von Serientitel (deutsch/englisch) oder IMDb-Link die passenden Zeitstempel über `api.introdb.app`, überspringt Intros automatisch und bietet für 6 Sekunden einen „Rückgängig“-Button. Ein manueller Skip-Button erscheint nur innerhalb des Intros bzw. kurz am Anfang und blendet sich danach automatisch wieder aus.
- **PiP-Binge (durchgehendes Bild-in-Bild):** Über **`⧉ PiP-Binge`** (oder `Shift + P`) öffnet sich ein Document-Picture-in-Picture-Fenster. Beim Episodenwechsel wird die nächste Folge im Hintergrund geladen und direkt in dasselbe PiP-Fenster eingehängt, sodass es nicht zugeht. Zusätzlich wird natives Chrome-Auto-PiP beim Tabwechsel unterstützt.
- **Auto-Play & Hoster/Sprache:** Merkt sich den zuletzt genutzten Hoster und die Sprache (oder verwendet eine feste Vorgabe wie VOE / Deutsch) und startet die Wiedergabe automatisch.
- **Kino-Modus:** Vergrößert den Videoplayer über das gesamte Browserfenster und bleibt beim Folgenwechsel aktiv (kombiniert mit `F11` für echtes Vollbild).
- **Konfigurierbare Domains & Binge-Limit:** Zusätzliche Mirror-Domains und ein optionales Episoden-Limit lassen sich direkt im Popup einstellen.

## Installation

1. Repository klonen oder herunterladen und entpacken.
2. In Chrome (oder Edge / Brave) `chrome://extensions/` öffnen und oben rechts den **Entwicklermodus** aktivieren.
3. Auf **Entpackte Erweiterung laden** klicken und den Ordner `serienstream-autoplay-extension` (in dem die `manifest.json` liegt) auswählen.
4. Optional das Icon über das Puzzle-Symbol in der Symbolleiste anpinnen.

## Tastenkürzel

| Kürzel | Aktion |
| --- | --- |
| `Shift + N` | Sofort zur nächsten Folge wechseln |
| `Shift + P` | PiP-Binge-Fenster öffnen |
| `Shift + S` | Intro manuell überspringen |
| `Shift + T` | Kino-Modus umschalten (`Esc` beendet ihn) |

## Hinweise

- **Autoplay mit Ton:** Wenn der Browser beim Laden einer neuen Seite das automatische Abspielen mit Ton blockiert, startet das Video stumm und zeigt oben im Player eine Schaltfläche zum Entstummen an. In den Website-Einstellungen des Video-Hosters lässt sich Ton dauerhaft zulassen.
- **Externe Anfragen & Datenschutz:** Zum Abrufen von Intro-/Abspann-Zeitstempeln fragt der Background-Worker ausschließlich lesend `v2.sg.media-imdb.com`, `api.tvmaze.com` und `api.introdb.app` mit Serientitel/IMDb-ID, Staffel und Folge ab. Es gibt keine Telemetrie und kein Tracking; Einstellungen werden lokal in `chrome.storage` gespeichert.

## Entwicklung & Tests

Voraussetzung: Node.js (nur für Syntax-Checks und Unit-Tests, die Erweiterung selbst hat keine Laufzeit-Abhängigkeiten).

```bash
npm run check
npm test
```

## Lizenz

[MIT](LICENSE)
