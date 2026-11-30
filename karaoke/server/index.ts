import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import type { AppState, LiveState, QueueItem, Song } from '../src/types';
import { namesFromFilename, normalize, readMeta, songKey } from './meta';
import { pickMatch, type Hit, type LyricsStatus } from './lyrics';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR ?? path.join(ROOT, 'data');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const LRC_DIR = path.join(DATA_DIR, 'lrc');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.PORT ?? 3001);
const LRCLIB = process.env.LRCLIB_URL ?? 'https://lrclib.net';

fs.mkdirSync(MEDIA_DIR, { recursive: true });
fs.mkdirSync(LRC_DIR, { recursive: true });

interface DB {
  songs: Song[];
  queue: QueueItem[];
  current: QueueItem | null;
}

const lrcPath = (id: string) => path.join(LRC_DIR, `${id}.lrc`);
const readLrc = (id: string) => (fs.existsSync(lrcPath(id)) ? fs.readFileSync(lrcPath(id), 'utf8') : '');

function load(): DB {
  let raw: DB & { songs: (Song & { lrc?: string })[] };
  try {
    raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    return { songs: [], queue: [], current: null };
  }
  // Migratie: oudere versies bewaarden de tekst in db.json zelf.
  for (const s of raw.songs) {
    if (typeof s.lrc === 'string') {
      if (s.lrc.trim()) fs.writeFileSync(lrcPath(s.id), s.lrc);
      s.lyricsStatus = s.lrc.trim() ? 'manual' : 'none';
      delete s.lrc;
    }
    s.lyricsStatus ??= fs.existsSync(lrcPath(s.id)) ? 'manual' : 'none';
  }
  return raw;
}

let db = load();
let songsRev = 1;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** Schrijft db.json gebundeld weg (bij 2000 imports niet 2000 keer de hele database). */
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
}
function flush() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_FILE);
}
process.on('SIGTERM', () => {
  flush();
  process.exit(0);
});
process.on('SIGINT', () => {
  flush();
  process.exit(0);
});

function save(songsChanged = false) {
  if (songsChanged) songsRev++;
  persist();
  broadcast();
}

const uid = () => crypto.randomBytes(6).toString('hex');
const state = (): AppState => ({ songs: db.songs, queue: db.queue, current: db.current });
const live = (): LiveState => ({ queue: db.queue, current: db.current, songsRev });

// ---- Server-sent events: houdt alle schermen (tv, telefoon) gelijk ----
const clients = new Set<express.Response>();
function broadcast() {
  const payload = `data: ${JSON.stringify(live())}\n\n`;
  for (const res of clients) res.write(payload);
}

const AUDIO_EXT = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.opus', '.aac', '.flac', '.webm']);

const upload = multer({
  storage: multer.diskStorage({
    destination: MEDIA_DIR,
    filename: (_req, file, cb) => cb(null, uid() + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, AUDIO_EXT.has(path.extname(file.originalname).toLowerCase()) || file.fieldname === 'lrcFile'),
});

// ---- Songteksten zoeken via LRCLIB (gratis, community-gedreven). Alleen titel/artiest/duur gaan mee. ----
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let chain: Promise<unknown> = Promise.resolve();
/** Maximaal ca. 4 verzoeken per seconde naar LRCLIB, ook bij een grote import. */
function throttled<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn);
  chain = p.then(() => sleep(250), () => sleep(250));
  return p;
}

async function lrclib(pathname: string, params: Record<string, string>): Promise<Response> {
  const url = new URL(pathname, LRCLIB);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return fetch(url, { headers: { 'User-Agent': 'dj-jakob-karaoke/0.1' }, signal: AbortSignal.timeout(10000) });
}

const knownArtist = (a: string): Record<string, string> => (a && a !== 'Onbekend' ? { artist_name: a } : {});

/** Zoekt automatisch een tekst. Bij twijfel gebeurt er niets ('review' = kandidaten, kies zelf via 🔎). */
async function lookupLyrics(title: string, artist: string, duration: number): Promise<{ status: LyricsStatus; lrc?: string; error?: string }> {
  try {
    return await throttled(async () => {
      if (duration > 0 && knownArtist(artist).artist_name) {
        const r = await lrclib('/api/get', { track_name: title, ...knownArtist(artist), duration: String(Math.round(duration)) });
        if (r.ok) {
          const h = (await r.json()) as Hit;
          if (h.syncedLyrics) return { status: 'ok' as const, lrc: h.syncedLyrics };
        } else if (r.status !== 404) throw new Error(`LRCLIB antwoordde met ${r.status}`);
      }
      const r = await lrclib('/api/search', { track_name: title, ...knownArtist(artist) });
      if (!r.ok) throw new Error(`LRCLIB antwoordde met ${r.status}`);
      return pickMatch((await r.json()) as Hit[], title, duration);
    });
  } catch (e) {
    return { status: 'none', error: (e as Error).message };
  }
}

function applyLyrics(song: Song, result: { status: LyricsStatus; lrc?: string }) {
  if (result.lrc) fs.writeFileSync(lrcPath(song.id), result.lrc);
  song.lyricsStatus = result.status;
}

const app = express();

// Gezondheidscheck voor hosting (zonder wachtwoord)
app.get('/healthz', (_req, res) => res.send('ok'));

// Optioneel: zet KARAOKE_PASSWORD om de hele app achter een wachtwoord te zetten (HTTP Basic Auth, elke gebruikersnaam).
const PASSWORD = process.env.KARAOKE_PASSWORD;
if (PASSWORD) {
  const expected = Buffer.from(PASSWORD);
  app.use((req, res, next) => {
    const header = req.headers.authorization ?? '';
    const given = Buffer.from(Buffer.from(header.replace(/^Basic /i, ''), 'base64').toString().split(':').slice(1).join(':'));
    if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) return next();
    res.set('WWW-Authenticate', 'Basic realm="DJ Jakob Karaoke"').status(401).send('Wachtwoord vereist');
  });
}

app.use(express.json());
app.use('/media', express.static(MEDIA_DIR));

app.get('/api/state', (_req, res) => res.json(state()));
app.get('/api/songs', (_req, res) => res.json(db.songs));
app.get('/api/live', (_req, res) => res.json(live()));

app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  res.write(`data: ${JSON.stringify(live())}\n\n`);
  clients.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(res);
  });
});

// ---- Netwerkinfo (voor de QR-code op het podium) ----
app.get('/api/info', (_req, res) => {
  const lanIps = Object.values(os.networkInterfaces())
    .flat()
    .filter((i): i is os.NetworkInterfaceInfo => !!i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
  res.json({ lanIps, port: PORT });
});

app.get('/api/lyrics/search', async (req, res) => {
  const title = String(req.query.title ?? '').trim();
  const artist = String(req.query.artist ?? '').trim();
  if (!title) return res.status(400).json({ error: 'Vul eerst een titel in.' });
  try {
    const hits = await throttled(async () => {
      const r = await lrclib('/api/search', { track_name: title, ...knownArtist(artist) });
      if (!r.ok) throw new Error(`LRCLIB antwoordde met ${r.status}`);
      return (await r.json()) as Hit[];
    });
    res.json(
      hits
        .filter((h) => h.syncedLyrics)
        .slice(0, 15)
        .map((h) => ({
          id: h.id,
          title: h.trackName ?? '',
          artist: h.artistName ?? '',
          album: h.albumName ?? '',
          duration: h.duration ?? 0,
          lrc: h.syncedLyrics as string,
        })),
    );
  } catch (e) {
    res.status(502).json({ error: `Songteksten zoeken lukt nu niet (${(e as Error).message}).` });
  }
});

// ---- Catalogus ----
const keys = () => new Set(db.songs.map((s) => songKey(s.artist, s.title)));

app.post(
  '/api/songs',
  upload.fields([
    { name: 'audio', maxCount: 1 },
    { name: 'lrcFile', maxCount: 1 },
  ]),
  async (req, res) => {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const audio = files?.audio?.[0];
    const lrcFile = files?.lrcFile?.[0];
    const cleanup = () => {
      if (audio) fs.rmSync(audio.path, { force: true });
      if (lrcFile) fs.rmSync(lrcFile.path, { force: true });
    };
    if (!audio) {
      cleanup();
      return res.status(400).json({ error: 'Een audiobestand (mp3, m4a, wav, ...) is verplicht.' });
    }

    // Titel/artiest: ingevuld > ID3-tags > bestandsnaam
    // multer leest bestandsnamen als latin1; zet ze terug naar UTF-8 (Bløf, café, ...)
    const originalName = Buffer.from(audio.originalname, 'latin1').toString('utf8');
    const meta = await readMeta(audio.path, originalName);
    const fromName = namesFromFilename(originalName);
    const title = String(req.body.title ?? '').trim() || meta.title || fromName.title;
    const artist = String(req.body.artist ?? '').trim() || meta.artist || 'Onbekend';
    if (!title) {
      cleanup();
      return res.status(400).json({ error: 'Titel is verplicht.' });
    }
    if (keys().has(songKey(artist, title))) {
      cleanup();
      return res.status(409).json({ error: `“${title}” van ${artist} staat al in de bibliotheek.`, duplicate: true });
    }

    const song: Song = {
      id: uid(),
      title,
      artist,
      audioUrl: `/media/${audio.filename}`,
      createdAt: Date.now(),
      duration: Math.round(meta.duration),
      lyricsStatus: 'none',
    };

    let lrc = String(req.body.lrc ?? '');
    if (lrcFile) {
      lrc = fs.readFileSync(lrcFile.path, 'utf8');
      fs.rmSync(lrcFile.path, { force: true });
    }
    if (lrc.trim()) applyLyrics(song, { status: 'manual', lrc });
    else if (req.body.autoLyrics === '1' || req.body.autoLyrics === 'true') applyLyrics(song, await lookupLyrics(title, artist, meta.duration));

    db.songs.push(song);
    save(true);
    res.status(201).json(song);
  },
);

app.get('/api/songs/:id', (req, res) => {
  const song = db.songs.find((s) => s.id === req.params.id);
  if (!song) return res.status(404).json({ error: 'Nummer niet gevonden.' });
  res.json({ ...song, lrc: readLrc(song.id) });
});

app.put('/api/songs/:id', (req, res) => {
  const song = db.songs.find((s) => s.id === req.params.id);
  if (!song) return res.status(404).json({ error: 'Nummer niet gevonden.' });
  if (typeof req.body.title === 'string' && req.body.title.trim()) song.title = req.body.title.trim();
  if (typeof req.body.artist === 'string') song.artist = req.body.artist.trim() || 'Onbekend';
  if (typeof req.body.lrc === 'string') {
    if (req.body.lrc.trim()) applyLyrics(song, { status: 'manual', lrc: req.body.lrc });
    else {
      fs.rmSync(lrcPath(song.id), { force: true });
      song.lyricsStatus = 'none';
    }
  }
  if (typeof req.body.offset === 'number' && Number.isFinite(req.body.offset)) song.offset = Math.max(-30, Math.min(30, req.body.offset));
  save(true);
  res.json(song);
});

// Zoekt achteraf automatisch een tekst voor één nummer (voor bestaande bibliotheken).
app.post('/api/songs/:id/auto-lyrics', async (req, res) => {
  const song = db.songs.find((s) => s.id === req.params.id);
  if (!song) return res.status(404).json({ error: 'Nummer niet gevonden.' });
  if (!song.duration) {
    const file = path.join(MEDIA_DIR, path.basename(song.audioUrl));
    song.duration = Math.round((await readMeta(file)).duration);
  }
  const result = await lookupLyrics(song.title, song.artist, song.duration);
  if (result.error) return res.status(502).json({ error: result.error });
  applyLyrics(song, result);
  save(true);
  res.json(song);
});

app.delete('/api/songs/:id', (req, res) => {
  const song = db.songs.find((s) => s.id === req.params.id);
  if (!song) return res.status(404).json({ error: 'Nummer niet gevonden.' });
  db.songs = db.songs.filter((s) => s.id !== song.id);
  db.queue = db.queue.filter((q) => q.songId !== song.id);
  if (db.current?.songId === song.id) db.current = null;
  fs.rmSync(path.join(MEDIA_DIR, path.basename(song.audioUrl)), { force: true });
  fs.rmSync(lrcPath(song.id), { force: true });
  save(true);
  res.status(204).end();
});

// ---- Wachtrij ----
app.post('/api/queue', (req, res) => {
  const song = db.songs.find((s) => s.id === req.body.songId);
  if (!song) return res.status(404).json({ error: 'Nummer niet gevonden.' });
  const item: QueueItem = {
    id: uid(),
    songId: song.id,
    singer: String(req.body.singer ?? '').trim() || 'Zanger',
    addedAt: Date.now(),
  };
  db.queue.push(item);
  save();
  res.status(201).json(item);
});

app.delete('/api/queue/:id', (req, res) => {
  db.queue = db.queue.filter((q) => q.id !== req.params.id);
  save();
  res.status(204).end();
});

// Verplaats een item in de wachtrij: { direction: 'up' | 'down' | 'top' }
app.post('/api/queue/:id/move', (req, res) => {
  const i = db.queue.findIndex((q) => q.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'Niet in de wachtrij.' });
  const [item] = db.queue.splice(i, 1);
  const dir = req.body.direction;
  const target = dir === 'top' ? 0 : dir === 'up' ? Math.max(0, i - 1) : Math.min(db.queue.length, i + 1);
  db.queue.splice(target, 0, item);
  save();
  res.json(db.queue);
});

// Volgende zanger: haalt het eerste item uit de wachtrij en maakt het 'current'.
app.post('/api/next', (_req, res) => {
  db.current = db.queue.shift() ?? null;
  save();
  res.json(state());
});

app.post('/api/stop', (_req, res) => {
  db.current = null;
  save();
  res.json(state());
});

// ---- Productie: bouw van de client serveren ----
const DIST = path.join(ROOT, 'dist');
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get('*', (_req, res) => res.sendFile(path.join(DIST, 'index.html')));
}

app.listen(PORT, () => console.log(`Karaoke-server draait op http://localhost:${PORT}`));
