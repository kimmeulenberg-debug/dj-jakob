import { useState } from 'react';
import { api } from '../api';

export function UploadForm({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setError('');
    try {
      await api.addSong(new FormData(form));
      form.reset();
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
          <input name="title" required placeholder="Bijv. Altijd wat te doen" />
        </label>
        <label>
          Artiest
          <input name="artist" placeholder="Bijv. Doe Maar" />
        </label>
      </div>
      <label>
        Backing track (mp3, m4a, wav, ogg)
        <input name="audio" type="file" accept="audio/*" required />
      </label>
      <label>
        Songtekst (.lrc) — optioneel
        <input name="lrcFile" type="file" accept=".lrc,.txt" />
      </label>
      <label>
        …of plak de LRC-tekst
        <textarea name="lrc" rows={4} placeholder={'[00:12.00]Eerste regel\n[00:16.50]Tweede regel'} />
      </label>
      {error && <p className="error">{error}</p>}
      <button className="btn primary" disabled={busy}>
        {busy ? 'Uploaden…' : 'Toevoegen aan bibliotheek'}
      </button>
    </form>
  );
}
