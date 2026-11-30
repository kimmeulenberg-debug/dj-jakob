import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import type { AppState, LiveState, Song } from './types';

/**
 * Houdt de state live gesynchroniseerd via server-sent events (met fallback op polling).
 * De (grote) lijst met nummers wordt alleen opnieuw opgehaald als die echt verandert.
 */
export function useAppState() {
  const [songs, setSongs] = useState<Song[]>([]);
  const [live, setLive] = useState<Pick<AppState, 'queue' | 'current'>>({ queue: [], current: null });
  const [connected, setConnected] = useState(false);
  const rev = useRef(0);

  useEffect(() => {
    let stopped = false;
    let poll: ReturnType<typeof setInterval> | undefined;

    const apply = (s: LiveState) => {
      if (stopped) return;
      setLive({ queue: s.queue, current: s.current });
      if (s.songsRev !== rev.current) {
        rev.current = s.songsRev;
        api.songs().then((list) => !stopped && setSongs(list)).catch(() => (rev.current = 0));
      }
    };

    const startPolling = () => {
      if (poll) return;
      poll = setInterval(
        () =>
          api
            .live()
            .then(apply)
            .catch(() => setConnected(false)),
        3000,
      );
    };

    const es = new EventSource('/api/events');
    es.onopen = () => {
      setConnected(true);
      if (poll) clearInterval(poll), (poll = undefined);
    };
    es.onmessage = (e) => apply(JSON.parse(e.data));
    es.onerror = () => {
      setConnected(false);
      startPolling();
    };

    return () => {
      stopped = true;
      es.close();
      if (poll) clearInterval(poll);
    };
  }, []);

  const state: AppState = { songs, queue: live.queue, current: live.current };
  return { state, connected };
}
