import { useEffect, useState } from 'react';
import { api } from './api';
import type { AppState } from './types';

const EMPTY: AppState = { songs: [], queue: [], current: null };

/** Houdt de state live gesynchroniseerd via server-sent events (met fallback op polling). */
export function useAppState() {
  const [state, setState] = useState<AppState>(EMPTY);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let es: EventSource | null = null;
    let poll: ReturnType<typeof setInterval> | undefined;
    let stopped = false;

    const startPolling = () => {
      if (poll) return;
      poll = setInterval(() => api.state().then(setState).catch(() => setConnected(false)), 3000);
    };

    es = new EventSource('/api/events');
    es.onopen = () => {
      setConnected(true);
      if (poll) clearInterval(poll), (poll = undefined);
    };
    es.onmessage = (e) => !stopped && setState(JSON.parse(e.data));
    es.onerror = () => {
      setConnected(false);
      startPolling();
    };

    return () => {
      stopped = true;
      es?.close();
      if (poll) clearInterval(poll);
    };
  }, []);

  return { state, connected };
}
