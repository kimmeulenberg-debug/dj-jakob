import { useState } from 'react';
import { api } from '../api';
import { audioDuration } from '../audioDuration';
import { LyricsPicker } from './LyricsPicker';

export function UploadForm({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [lrc, setLrc] = useState('');
  const [duration, setDuration] = useState(0);
  const [picking, setPicking] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setError('');
    try {
      await api.addSong(new FormData(form));
      form.reset();
      setTitle('');
      setArtist('');
      setLrc('');
      setDuration(0);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card upload" onSubmit={submit}>
      <h3>Nummer toevoegen</h3>
      <div className="grid2">
        <label>
          Titel
          <input name="title" required placeholder="Bijv. Altijd wat te doen" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Artiest
          <input name="artist" placeholder="Bijv. Doe Maar" value={artist} onChange={(e) => setArtist(e.target.value)} />
        </label>
      </div>
      <label>
        Backing track (mp3, m4a, wav, ogg)
        <input
          name="audio"
          type="file"
          accept="audio/*"
          required
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) audioDuration(f).then(setDuration);
          }}
        />
      </label>
      <label>
        Songtekst (.lrc) — optioneel
        <input name="lrcFile" type="file" accept=".lrc,.txt" />
      </label>
      <label>
        …plak de LRC-tekst, of zoek hem online
        <textarea name="lrc" rows={4} value={lrc} onChange={(e) => setLrc(e.target.value)} placeholder={'[00:12.00]Eerste regel\n[00:16.50]Tweede regel'} />
      </label>
      <button type="button" className="btn" disabled={!title.trim()} onClick={() => setPicking(true)}>
        🔎 Zoek songtekst online
      </button>
      {picking && (
        <LyricsPicker
          title={title}
          artist={artist}
          duration={duration}
          onClose={() => setPicking(false)}
          onPick={(l) => {
            setLrc(l);
            setPicking(false);
          }}
        />
      )}
      {error && <p className="error">{error}</p>}
      <button className="btn primary" disabled={busy}>
        {busy ? 'Uploaden…' : 'Toevoegen aan bibliotheek'}
      </button>
    </form>
  );
}
