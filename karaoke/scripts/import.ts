/**
 * Importeert een map met audiobestanden in de karaoke-app en zoekt automatisch teksten erbij.
 *
 *   npm run import -- <map> [--url https://jouw-site.onrender.com] [--password ...] [--no-lyrics] [--concurrency 2]
 *   npm run import -- --lyrics-only [--url ...] [--password ...]    (alleen teksten zoeken voor bestaande nummers)
 *
 * - Titel/artiest komen uit ID3-tags, anders uit de bestandsnaam ("Artiest - Titel.mp3").
 * - Een .lrc met dezelfde naam naast het audiobestand wordt gebruikt; anders zoekt de server op LRCLIB.
 * - Bij twijfel wordt GEEN tekst ingevuld; die nummers staan in de app onder "Controleren".
 * - Opnieuw draaien is veilig: nummers die er al zijn worden overgeslagen.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readMeta, songKey } from '../server/meta';

const AUDIO_EXT = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.opus', '.aac', '.flac', '.webm']);
const MAX_BYTES = 100 * 1024 * 1024;

function parseArgs(argv: string[]) {
  const o = { dir: '', url: 'http://localhost:3001', password: process.env.KARAOKE_PASSWORD ?? '', lyrics: true, lyricsOnly: false, concurrency: 2 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') o.url = argv[++i];
    else if (a === '--password') o.password = argv[++i];
    else if (a === '--no-lyrics') o.lyrics = false;
    else if (a === '--lyrics-only') o.lyricsOnly = true;
    else if (a === '--concurrency') o.concurrency = Math.max(1, Number(argv[++i]) || 2);
    else if (!a.startsWith('--')) o.dir = a;
  }
  o.url = o.url.replace(/\/$/, '');
  return o;
}

const opt = parseArgs(process.argv.slice(2));
const headers: Record<string, string> = opt.password ? { Authorization: 'Basic ' + Buffer.from(`karaoke:${opt.password}`).toString('base64') } : {};

interface SongRow {
  id: string;
  title: string;
  artist: string;
  lyricsStatus: 'ok' | 'manual' | 'review' | 'none';
}

async function getSongs(): Promise<SongRow[]> {
  const r = await fetch(`${opt.url}/api/songs`, { headers });
  if (r.status === 401) throw new Error('Wachtwoord onjuist of ontbreekt (--password).');
  if (!r.ok) throw new Error(`Server antwoordde ${r.status} op /api/songs`);
  return r.json();
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (AUDIO_EXT.has(path.extname(e.name).toLowerCase())) out.push(p);
  }
  return out.sort();
}

async function pool<T>(items: T[], n: number, fn: (item: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    }),
  );
}

const report = { gestart: new Date().toISOString(), toegevoegd: [] as string[], overgeslagen: [] as string[], mislukt: [] as string[], metTekst: [] as string[], controleren: [] as string[], zonderTekst: [] as string[] };
const label = (a: string, t: string) => `${a} - ${t}`;

async function main() {
  const existing = await getSongs();

  if (opt.lyricsOnly) {
    const todo = existing.filter((s) => s.lyricsStatus === 'none');
    console.log(`${todo.length} nummers zonder tekst, zoeken…`);
    await pool(todo, 1, async (s, i) => {
      const r = await fetch(`${opt.url}/api/songs/${s.id}/auto-lyrics`, { method: 'POST', headers });
      const row = r.ok ? ((await r.json()) as SongRow) : null;
      const status = row?.lyricsStatus ?? 'fout';
      console.log(`[${i + 1}/${todo.length}] ${label(s.artist, s.title)}  ${status === 'ok' ? '✓ tekst' : status === 'review' ? '⚠ controleren' : status === 'none' ? '– geen tekst' : '✗ fout'}`);
      if (status === 'ok') report.metTekst.push(label(s.artist, s.title));
      else if (status === 'review') report.controleren.push(label(s.artist, s.title));
      else if (status === 'none') report.zonderTekst.push(label(s.artist, s.title));
      else report.mislukt.push(label(s.artist, s.title));
    });
    return;
  }

  if (!opt.dir || !fs.existsSync(opt.dir)) throw new Error('Geef een bestaande map op: npm run import -- ./mijn-map');
  const files = walk(path.resolve(opt.dir));
  console.log(`${files.length} audiobestanden gevonden in ${opt.dir}. Bibliotheek heeft nu ${existing.length} nummers.`);
  const known = new Set(existing.map((s) => songKey(s.artist, s.title)));
  let done = 0;

  await pool(files, opt.concurrency, async (file) => {
    const n = ++done;
    const tag = `[${n}/${files.length}]`;
    const name = path.relative(opt.dir, file);
    let key = '';
    try {
      const meta = await readMeta(file);
      key = songKey(meta.artist, meta.title);
      if (known.has(key)) {
        console.log(`${tag} ${name}  = bestaat al`);
        report.overgeslagen.push(name);
        return;
      }
      if (fs.statSync(file).size > MAX_BYTES) throw new Error('groter dan 100 MB');
      known.add(key); // voorkomt dubbele uploads binnen dezelfde run

      for (let attempt = 1; ; attempt++) {
        try {
          const form = new FormData();
          form.set('audio', await fs.openAsBlob(file), path.basename(file));
          const sidecar = file.replace(/\.[^.]+$/, '.lrc');
          if (fs.existsSync(sidecar)) form.set('lrcFile', await fs.openAsBlob(sidecar), path.basename(sidecar));
          else if (opt.lyrics) form.set('autoLyrics', '1');
          const r = await fetch(`${opt.url}/api/songs`, { method: 'POST', body: form, headers });
          if (r.status === 409) {
            report.overgeslagen.push(name);
            console.log(`${tag} ${name}  = bestaat al`);
            return;
          }
          if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${r.status}`);
          const song = (await r.json()) as SongRow;
          const l = label(song.artist, song.title);
          report.toegevoegd.push(l);
          if (song.lyricsStatus === 'ok' || song.lyricsStatus === 'manual') report.metTekst.push(l);
          else if (song.lyricsStatus === 'review') report.controleren.push(l);
          else report.zonderTekst.push(l);
          const t = song.lyricsStatus === 'ok' ? '✓ tekst gevonden' : song.lyricsStatus === 'manual' ? '✓ eigen .lrc' : song.lyricsStatus === 'review' ? '⚠ controleren' : '– geen tekst';
          console.log(`${tag} ${l}  ${t}`);
          return;
        } catch (e) {
          if (attempt >= 3) throw e;
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
      }
    } catch (e) {
      if (key) known.delete(key);
      console.log(`${tag} ${name}  ✗ ${(e as Error).message}`);
      report.mislukt.push(`${name}: ${(e as Error).message}`);
    }
  });
}

main()
  .catch((e) => {
    console.error('Fout:', (e as Error).message);
    process.exitCode = 1;
  })
  .finally(() => {
    const file = `import-rapport-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
    fs.writeFileSync(file, JSON.stringify(report, null, 2));
    console.log(
      `\nKlaar: ${report.toegevoegd.length} toegevoegd, ${report.overgeslagen.length} overgeslagen, ${report.mislukt.length} mislukt.\n` +
        `Tekst: ${report.metTekst.length} gevonden, ${report.controleren.length} te controleren, ${report.zonderTekst.length} zonder.\nRapport: ${file}`,
    );
  });
