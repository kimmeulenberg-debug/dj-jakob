import { useEffect, useState } from 'react';
import { api } from './api';
import { Library } from './components/Library';
import { QueuePanel } from './components/QueuePanel';
import { Stage } from './components/Stage';
import { UploadForm } from './components/UploadForm';
import { useAppState } from './useAppState';

type View = 'remote' | 'stage';
const viewFromHash = (): View => (location.hash === '#/podium' ? 'stage' : 'remote');

export function App() {
  const { state, connected } = useAppState();
  const [view, setView] = useState<View>(viewFromHash);
  const [singer, setSinger] = useState(() => localStorage.getItem('singer') ?? '');
  const [error, setError] = useState('');

  useEffect(() => {
    const onHash = () => setView(viewFromHash());
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    localStorage.setItem('singer', singer);
  }, [singer]);

  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(''), 5000);
    return () => clearTimeout(id);
  }, [error]);

  const song = state.songs.find((s) => s.id === state.current?.songId) ?? null;
  const nextItem = state.queue[0];
  const nextSong = nextItem && state.songs.find((s) => s.id === nextItem.songId);

  const nav = (
    <nav className="tabs">
      <a href="#/" className={view === 'remote' ? 'active' : ''}>
        📱 Afstandsbediening
      </a>
      <a href="#/podium" className={view === 'stage' ? 'active' : ''}>
        📺 Podium
      </a>
    </nav>
  );

  return (
    <div className={`app view-${view}`}>
      <header className="topbar">
        <h1>
          🎤 DJ Jakob <span>Karaoke</span>
        </h1>
        {nav}
        <span className={`dot ${connected ? 'on' : ''}`} title={connected ? 'Verbonden' : 'Verbinding verbroken'} />
      </header>

      {error && (
        <div className="toast" role="alert">
          {error}
        </div>
      )}

      {view === 'stage' ? (
        <Stage
          song={song}
          item={state.current}
          upNext={nextItem && nextSong ? { singer: nextItem.singer, title: nextSong.title } : null}
          onEnded={() => api.next().catch((e) => setError(e.message))}
          onNext={() => api.next().catch((e) => setError(e.message))}
        />
      ) : (
        <main className="remote-layout">
          <label className="card singer">
            Jouw naam (wordt bij je nummers getoond)
            <input value={singer} onChange={(e) => setSinger(e.target.value)} placeholder="Bijv. Kim" />
          </label>
          <QueuePanel state={state} onError={setError} />
          <Library songs={state.songs} singer={singer} onError={setError} />
          <UploadForm onDone={() => undefined} />
          <p className="muted hint">
            Tip: open <code>#/podium</code> op de laptop of tv die het geluid en de tekst afspeelt. Alle andere apparaten (telefoons) gebruiken
            de afstandsbediening.
          </p>
        </main>
      )}
    </div>
  );
}
