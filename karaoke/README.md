# DJ Jakob Karaoke

Karaoke-webapp (React + Node/TypeScript) met meelopende songtekst, bibliotheek, zoeken en een gedeelde wachtrij.

## Starten
```bash
cd karaoke
npm install
npm run dev        # client op :5173, server op :3001
npm run seed       # optioneel: voegt een rechtenvrij demonummer toe
```
Productie: `npm run build && npm start` (alles op http://localhost:3001).

## Gebruik
- **Podium** (`#/podium`): open op de laptop/tv die muziek + tekst afspeelt (volledig scherm via ⛶).
- **Afstandsbediening** (`#/`): telefoons voegen nummers toe aan de wachtrij, herordenen en starten de volgende zanger.
  Alle schermen blijven live gesynchroniseerd (server-sent events).
- **QR-code**: het podium toont een QR-code naar de afstandsbediening (automatisch met het lokale netwerkadres van de server), zodat gasten direct kunnen meedoen.
- **Songteksten zoeken**: 🔎 haalt gesynchroniseerde teksten op via LRCLIB (alleen titel/artiest gaan mee; `LRCLIB_URL` aanpasbaar).
- **Eigen nummers**: upload een audiobestand + `.lrc`. Ondersteund: regel-tijdstempels `[mm:ss.xx]`,
  woord-tijdstempels `<mm:ss.xx>` (enhanced LRC) en `[offset:ms]`.

Opslag: `data/db.json` + `data/media/` (via `DATA_DIR` aan te passen). Alleen eigen of gelicentieerde muziek uploaden.

## Online zetten (Render)
1. Zet de branch met deze map op `main` (of pas `branch` aan in `render.yaml`).
2. Render: **New > Blueprint** en kies de repo. `render.yaml` (in de root) maakt de service met een opslagschijf op `/data`.
3. Vul `KARAOKE_PASSWORD` in. Elke bezoeker krijgt dan een wachtwoordvenster (gebruikersnaam is vrij). Zonder wachtwoord kan iedereen met de link nummers uploaden en verwijderen.
4. Optioneel: koppel een eigen domein, bijvoorbeeld `karaoke.djjakob.nl` (CNAME naar het Render-adres).

Docker lokaal: `docker build -t karaoke . && docker run -p 3001:3001 -v karaoke-data:/data karaoke`.
Let op: gratis plannen hebben geen permanente schijf; geüploade nummers verdwijnen daar bij elke herstart.
