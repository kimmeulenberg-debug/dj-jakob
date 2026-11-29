# Track Analyzer + Borrelspeler

Analyseert tracks op toonsoort (Camelot), BPM, energy en cue points, bouwt harmonische sets
en speelt een wachtlijst van 20 tracks af met automix over twee decks.
Alles draait lokaal in de browser; er wordt niets geüpload.

## Gebruiken
- Met server (aanbevolen, analyse draait in een Web Worker): `python3 -m http.server 8123` in deze map, open http://localhost:8123
- Of open `index.html` direct (werkt ook; analyse draait dan op de hoofdthread en kan de pagina kort laten haperen).

## Bijwerken
`bash update.sh` in deze map haalt de nieuwste versie op. Eigen bestanden in de map blijven staan; de vorige versie komt in `.backup/`.
Daarna: Cmd+Shift+R in de browser en je tracks opnieuw inslepen.

## Borrelspeler
1. Sleep tracks in de pagina en wacht tot ze geanalyseerd zijn.
2. Zet tracks in de **wachtlijst** (max. 20) met de **+** knop, of laat de app aanvullen met passende tracks.
3. Zet **Automix** aan. De eerste track start; de volgende wordt ingemixt vanaf de **mix-out** van de huidige.
   - tempo van de nieuwe track wordt gesynct (max. ±6%) en glijdt na de mix terug naar het eigen tempo
   - de nieuwe track begint op een maatgrens, op zijn eigen startcue
   - bass-swap halverwege, equal-power crossfade van de rest, zachte limiter tegen clipping
   - bij een botsende key wordt de overgang korter; past het tempo niet, dan volgt een korte fade
4. **Mix nu** mixt direct in op de volgende maatgrens; ▶ in de wachtlijst mixt die track in.
5. **Pauze** pauzeert beide decks (en de geplande mix); **Stop** stopt alles. Laat het scherm aan staan; de app vraagt een wake-lock aan.

Het audiobestand moet in de pagina geladen zijn om af te spelen. Na herladen blijft de analyse bewaard, maar sleep de bestanden opnieuw in.

## Tests
- `node test/run-tests.js` — analyse en planner op synthetische tracks (geen dependencies)
- `node test/browser-mix-test.js` — rendert een overgang offline in Chromium en meet kick-uitlijning, volume en clipping (vereist Playwright)

## Bestanden
- `index.html` interface · `dj-core.js` analyse en planner · `player.js` afspeelmotor en automix · `dj-worker.js` Web Worker · `test/` tests
