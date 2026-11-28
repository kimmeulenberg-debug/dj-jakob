# Track Analyzer

Analyseert tracks op toonsoort (Camelot), BPM, energy en cue points en bouwt harmonische sets.
Alles draait lokaal in de browser; er wordt niets geüpload.

## Gebruiken
- Met server (aanbevolen, analyse draait in een Web Worker):  `python3 -m http.server 8000` in deze map, open http://localhost:8000
- Of open `index.html` direct (werkt ook; analyse draait dan op de hoofdthread en kan de pagina kort laten haperen).

## Tests
`node test/run-tests.js` (synthetische tracks, geen dependencies)

## Bestanden
- `index.html` interface · `dj-core.js` analyse en planner · `dj-worker.js` Web Worker · `test/` tests
