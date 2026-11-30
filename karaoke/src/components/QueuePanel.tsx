import { api } from '../api';
import type { AppState } from '../types';

export function QueuePanel({ state, onError }: { state: AppState; onError: (m: string) => void }) {
  const byId = new Map(state.songs.map((s) => [s.id, s]));
  const run = (p: Promise<unknown>) => p.catch((e) => onError((e as Error).message));
  const cur = state.current && byId.get(state.current.songId);

  return (
    <section className="card">
      <div className="row between">
        <h3>Wachtrij ({state.queue.length})</h3>
        <button className="btn primary" onClick={() => run(api.next())} disabled={state.queue.length === 0}>
          ⏭ Volgende zanger
        </button>
      </div>

      {state.current && cur && (
        <div className="now">
          <span className="badge">NU</span>
          <div className="grow">
            <b>{state.current.singer}</b> — {cur.title}
            <div className="muted">{cur.artist}</div>
          </div>
          <button className="btn ghost" onClick={() => run(api.stop())}>
            ⏹ Stop
          </button>
        </div>
      )}

      {state.queue.length === 0 ? (
        <p className="muted">De wachtrij is leeg. Kies een nummer uit de bibliotheek.</p>
      ) : (
        <ol className="list numbered">
          {state.queue.map((q, i) => {
            const s = byId.get(q.songId);
            return (
              <li key={q.id}>
                <div className="grow">
                  <b>{q.singer}</b> — {s?.title ?? '(verwijderd)'}
                  <div className="muted">{s?.artist}</div>
                </div>
                <button className="btn ghost" disabled={i === 0} onClick={() => run(api.move(q.id, 'up'))} aria-label="Omhoog">
                  ↑
                </button>
                <button className="btn ghost" disabled={i === state.queue.length - 1} onClick={() => run(api.move(q.id, 'down'))} aria-label="Omlaag">
                  ↓
                </button>
                <button className="btn ghost" onClick={() => run(api.dequeue(q.id))} aria-label="Verwijder uit wachtrij">
                  ✕
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
