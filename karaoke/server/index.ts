import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import type { AppState, QueueItem, Song } from '../src/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR ?? path.join(ROOT, 'data');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.PORT ?? 3001);

fs.mkdirSync(MEDIA_DIR, { recursive: true });

interface DB {
  songs: Song[];
  queue: QueueItem[];
  current: QueueItem | null;
}

function load(): DB {
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) as DB;
  } catch {
    return { songs: [], queue: [], current: null };
  }
}

let db = load();

function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
  broadcast();
}

const uid = () => crypto.randomBytes(6).toString('hex');
const state = (): AppState => ({ songs: db.songs, queue: db.queue, current: db.current });

// ---- Server-sent events: houdt alle schermen (tv, telefoon) gelijk ----
const clients = new Set<express.Response>();
function broadcast() {
  const payload = `data: ${JSON.stringify(state())}\n\n`;
  for (const res of clients) res.write(payload);
}

const AUDIO_EXT = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.opus', '.aac', '.flac', '.webm']);

const upload = multer({
  storage: multer.diskStorage({
    destination: MEDIA_DIR,
    filename: (_req, file, cb) => cb(null, uid() + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, AUDIO_EXT.has(path.extname(file.originalname).toLowerCase())),
});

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

app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  res.write(`data: ${JSON.stringify(state())}\n\n`);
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

// ---- Songteksten zoeken via LRCLIB (gratis, community-gedreven). Alleen titel/artiest gaan mee. ----
const LRCLIB = process.env.LRCLIB_URL ?? 'https://lrclib.net';

interface LrclibHit {
  id: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  syncedLyrics?: string | null;
}

app.get('/api/lyrics/search', async (req, res) => {
  const title = String(req.query.title ?? '').trim();
  const artist = String(req.query.artist ?? '').trim();
  if (!title) return res.status(400).json({ error: 'Vul eerst een titel in.' });
  try {
    const url = new URL('/api/search', LRCLIB);
    url.searchParams.set('track_name', title);
    if (artist && artist !== 'Onbekend') url.searchParams.set('artist_name', artist);
    const r = await fetch(url, { headers: { 'User-Agent': 'dj-jakob-karaoke/0.1' }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`LRCLIB antwoordde met ${r.status}`);
    const hits = (await r.json()) as LrclibHit[];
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
app.post(
  '/api/songs',
  upload.fields([
    { name: 'audio', maxCount: 1 },
    { name: 'lrcFile', maxCount: 1 },
  ]),
  (req, res) => {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    const audio = files?.audio?.[0];
    if (!audio) return res.status(400).json({ error: 'Een audiobestand (mp3, m4a, wav, ...) is verplicht.' });
    const title = String(req.body.title ?? '').trim();
    if (!title) {
      fs.rmSync(audio.path, { force: true });
      return res.status(400).json({ error: 'Titel is verplicht.' });
    }
    let lrc = String(req.body.lrc ?? '');
    const lrcFile = files?.lrcFile?.[0];
    if (lrcFile) {
      lrc = fs.readFileSync(lrcFile.path, 'utf8');
      fs.rmSync(lrcFile.path, { force: true });
    }
    const song: Song = {
      id: uid(),
      title,
      artist: String(req.body.artist ?? '').trim() || 'Onbekend',
      audioUrl: `/media/${audio.filename}`,
      lrc,
      createdAt: Date.now(),
    };
    db.songs.push(song);
    save();
    res.status(201).json(song);
  },
);

app.put('/api/songs/:id', (req, res) => {
  const song = db.songs.find((s) => s.id === req.params.id);
  if (!song) return res.status(404).json({ error: 'Nummer niet gevonden.' });
  if (typeof req.body.title === 'string' && req.body.title.trim()) song.title = req.body.title.trim();
  if (typeof req.body.artist === 'string') song.artist = req.body.artist.trim() || 'Onbekend';
  if (typeof req.body.lrc === 'string') song.lrc = req.body.lrc;
  if (typeof req.body.offset === 'number' && Number.isFinite(req.body.offset)) song.offset = Math.max(-30, Math.min(30, req.body.offset));
  save();
  res.json(song);
});

app.delete('/api/songs/:id', (req, res) => {
  const song = db.songs.find((s) => s.id === req.params.id);
  if (!song) return res.status(404).json({ error: 'Nummer niet gevonden.' });
  db.songs = db.songs.filter((s) => s.id !== song.id);
  db.queue = db.queue.filter((q) => q.songId !== song.id);
  if (db.current?.songId === song.id) db.current = null;
  fs.rmSync(path.join(MEDIA_DIR, path.basename(song.audioUrl)), { force: true });
  save();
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
