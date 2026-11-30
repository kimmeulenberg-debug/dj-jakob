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

## Een hele map importeren (met automatische teksten)
```bash
cd karaoke && npm install
npm run import -- "/pad/naar/mijn-muziek" --url https://jouw-site.onrender.com --password JOUW_WACHTWOORD
```
- Leest alle audiobestanden in de map en submappen. Titel en artiest komen uit de ID3-tags, anders uit de bestandsnaam (`Artiest - Titel.mp3`).
- Een `.lrc` met dezelfde naam naast het audiobestand wordt gebruikt. Anders zoekt de server een tekst op LRCLIB, op titel, artiest en **duur**. Alleen een duidelijke match (zelfde titel, duur binnen 3 s) wordt automatisch gekoppeld.
- Bij twijfel wordt niets ingevuld. Die nummers staan in de app onder **Controleren** (kies zelf via 🔎); nummers zonder resultaat onder **Zonder tekst**.
- Opnieuw draaien is veilig: bestaande nummers worden overgeslagen. Na afloop staat er een `import-rapport-….json`.
- Teksten achteraf zoeken voor wat al in de bibliotheek staat: `npm run import -- --lyrics-only --url … --password …`.
- Zonder `--url` importeert het script naar `http://localhost:3001`. Opties: `--no-lyrics`, `--concurrency 2`.
- Maximaal 100 MB per bestand. LRCLIB wordt met ca. 4 verzoeken per seconde aangesproken.

## Online zetten (Render)
1. Zet de branch met deze map op `main` (of pas `branch` aan in `render.yaml`).
2. Render: **New > Blueprint** en kies de repo. `render.yaml` (in de root) maakt de service met een opslagschijf op `/data`.
3. Vul `KARAOKE_PASSWORD` in. Elke bezoeker krijgt dan een wachtwoordvenster (gebruikersnaam is vrij). Zonder wachtwoord kan iedereen met de link nummers uploaden en verwijderen.
4. Optioneel: koppel een eigen domein, bijvoorbeeld `karaoke.djjakob.nl` (CNAME naar het Render-adres).

Docker lokaal: `docker build -t karaoke . && docker run -p 3001:3001 -v karaoke-data:/data karaoke`.
Let op: gratis plannen hebben geen permanente schijf; geüploade nummers verdwijnen daar bij elke herstart.
