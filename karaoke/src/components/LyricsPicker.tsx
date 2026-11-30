import { useEffect, useState } from 'react';
import { api, type LyricsHit } from '../api';
import { parseLrc } from '../lrc';

interface Props {
  title: string;
  artist: string;
  /** Duur van jouw audiobestand; de beste match staat bovenaan. */
  duration?: number;
  onPick: (lrc: string) => void;
  onClose: () => void;
}

export function LyricsPicker({ title: t0, artist: a0, duration = 0, onPick, onClose }: Props) {
  const [title, setTitle] = useState(t0);
  const [artist, setArtist] = useState(a0);
  const [hits, setHits] = useState<LyricsHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function search() {
    setBusy(true);
    setError('');
    try {
      const res = await api.searchLyrics(title, artist);
      if (duration) res.sort((x, y) => Math.abs(x.duration - duration) - Math.abs(y.duration - duration));
      setHits(res);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (t0.trim()) void search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal card" role="dialog" aria-label="Songtekst zoeken" onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <h3>🔎 Songtekst zoeken</h3>
          <button className="btn ghost" onClick={onClose} aria-label="Sluiten">
            ✕
          </button>
        </div>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <input className="grow" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Titel" />
          <input className="grow" value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="Artiest (optioneel)" />
          <button className="btn primary" disabled={busy || !title.trim()}>
            Zoek
          </button>
        </form>
        {busy && <p className="muted">Zoeken…</p>}
        {error && <p className="error">{error}</p>}
        {hits && hits.length === 0 && !busy && <p className="muted">Geen gesynchroniseerde tekst gevonden. Probeer een andere schrijfwijze.</p>}
        <ul className="list hits">
          {hits?.map((h) => {
            const diff = duration ? Math.round(h.duration - duration) : null;
            const lines = parseLrc(h.lrc);
            return (
              <li key={h.id}>
                <div className="grow">
                  <b>{h.title}</b> — {h.artist}
                  <div className="muted">
                    {h.album && `${h.album} · `}
                    {Math.floor(h.duration / 60)}:{String(Math.round(h.duration % 60)).padStart(2, '0')}
                    {diff !== null && (Math.abs(diff) <= 3 ? ' · ✓ past bij jouw track' : ` · ${diff > 0 ? '+' : ''}${diff}s t.o.v. jouw track`)}
                    {` · ${lines.length} regels`}
                  </div>
                  <div className="muted preview">{lines.slice(0, 2).map((l) => l.text).join(' / ')}</div>
                </div>
                <button className="btn primary" onClick={() => onPick(h.lrc)}>
                  Gebruik
                </button>
              </li>
            );
          })}
        </ul>
        <p className="muted">Bron: LRCLIB. Controleer dat de tekst bij jouw versie van het nummer past; verschuif zo nodig met <code>[offset:ms]</code>.</p>
      </div>
    </div>
  );
}
