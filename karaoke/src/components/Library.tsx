import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { Song } from '../types';
import { audioDuration } from '../audioDuration';
import { LyricsPicker } from './LyricsPicker';

interface Props {
  songs: Song[];
  singer: string;
  onError: (msg: string) => void;
}

export function Library({ songs, singer, onError }: Props) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'missing' | 'review'>('all');
  const [limit, setLimit] = useState(100);
  const [flash, setFlash] = useState<string | null>(null);
  const [picking, setPicking] = useState<{ song: Song; duration: number } | null>(null);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let list = needle ? songs.filter((s) => `${s.title} ${s.artist}`.toLowerCase().includes(needle)) : songs;
    if (filter === 'missing') list = list.filter((s) => s.lyricsStatus === 'none');
    if (filter === 'review') list = list.filter((s) => s.lyricsStatus === 'review');
    return [...list].sort((a, b) => a.title.localeCompare(b.title, 'nl'));
  }, [songs, q, filter]);

  useEffect(() => setLimit(100), [q, filter]);
  const missing = useMemo(() => songs.filter((s) => s.lyricsStatus === 'none').length, [songs]);
  const review = useMemo(() => songs.filter((s) => s.lyricsStatus === 'review').length, [songs]);

  async function add(song: Song) {
    try {
      await api.enqueue(song.id, singer);
      setFlash(song.id);
      setTimeout(() => setFlash(null), 1200);
    } catch (e) {
      onError((e as Error).message);
    }
  }

  async function findLyrics(song: Song) {
    setPicking({ song, duration: await audioDuration(song.audioUrl) });
  }

  async function remove(song: Song) {
    if (!confirm(`“${song.title}” definitief verwijderen?`)) return;
    try {
      await api.deleteSong(song.id);
    } catch (e) {
      onError((e as Error).message);
    }
  }

  return (
    <section className="card">
      <div className="row between">
        <h3>Bibliotheek ({songs.length})</h3>
        <input className="search" type="search" placeholder="🔍 Zoek op titel of artiest" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="row chips">
        <button className={`chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>
          Alles
        </button>
        <button className={`chip ${filter === 'missing' ? 'on' : ''}`} onClick={() => setFilter('missing')}>
          Zonder tekst ({missing})
        </button>
        <button className={`chip ${filter === 'review' ? 'on' : ''}`} onClick={() => setFilter('review')}>
          Controleren ({review})
        </button>
      </div>
      {filtered.length === 0 ? (
        <p className="muted">{songs.length === 0 ? 'Nog geen nummers. Voeg er hieronder een toe.' : 'Geen resultaten.'}</p>
      ) : (
        <ul className="list">
          {filtered.slice(0, limit).map((s) => (
            <li key={s.id}>
              <div className="grow">
                <b>{s.title}</b>
                <div className="muted">
                  {s.artist}
                  {s.lyricsStatus === 'ok' || s.lyricsStatus === 'manual'
                    ? ' · 🎶 tekst'
                    : s.lyricsStatus === 'review'
                      ? ' · ⚠ tekst controleren (🔎)'
                      : ' · geen tekst'}
                </div>
              </div>
              <button className="btn primary" onClick={() => add(s)}>
                {flash === s.id ? '✓ Toegevoegd' : `＋ Wachtrij${singer ? ` (${singer})` : ''}`}
              </button>
              <button className="btn ghost" onClick={() => findLyrics(s)} aria-label={`Zoek songtekst voor ${s.title}`} title="Songtekst zoeken">
                🔎
              </button>
              <button className="btn ghost" onClick={() => remove(s)} aria-label={`Verwijder ${s.title}`}>
                🗑
              </button>
            </li>
          ))}
        </ul>
      )}
      {filtered.length > limit && (
        <button className="btn" onClick={() => setLimit((l) => l + 200)}>
          Toon meer ({filtered.length - limit} nog)
        </button>
      )}
      {picking && (
        <LyricsPicker
          title={picking.song.title}
          artist={picking.song.artist}
          duration={picking.duration}
          onClose={() => setPicking(null)}
          onPick={async (lrc) => {
            try {
              await api.setLyrics(picking.song.id, lrc);
              setPicking(null);
            } catch (e) {
              onError((e as Error).message);
            }
          }}
        />
      )}
    </section>
  );
}
