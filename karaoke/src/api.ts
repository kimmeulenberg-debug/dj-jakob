import type { AppState, LiveState, QueueItem, Song, SongFull } from './types';

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const msg = await res.json().then((j) => j.error).catch(() => res.statusText);
    throw new Error(msg || res.statusText);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export interface LyricsHit {
  id: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  lrc: string;
}

export const api = {
  info: () => req<{ lanIps: string[]; port: number }>('/api/info'),
  searchLyrics: (title: string, artist: string) =>
    req<LyricsHit[]>(`/api/lyrics/search?title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}`),
  setOffset: (id: string, offset: number) => req<Song>(`/api/songs/${id}`, json('PUT', { offset })),
  setLyrics: (id: string, lrc: string) => req<Song>(`/api/songs/${id}`, json('PUT', { lrc })),
  state: () => req<AppState>('/api/state'),
  songs: () => req<Song[]>('/api/songs'),
  song: (id: string) => req<SongFull>(`/api/songs/${id}`),
  live: () => req<LiveState>('/api/live'),
  autoLyrics: (id: string) => req<Song>(`/api/songs/${id}/auto-lyrics`, { method: 'POST' }),
  addSong: (form: FormData) => req<Song>('/api/songs', { method: 'POST', body: form }),
  deleteSong: (id: string) => req<void>(`/api/songs/${id}`, { method: 'DELETE' }),
  enqueue: (songId: string, singer: string) => req<QueueItem>('/api/queue', json('POST', { songId, singer })),
  dequeue: (id: string) => req<void>(`/api/queue/${id}`, { method: 'DELETE' }),
  move: (id: string, direction: 'up' | 'down' | 'top') => req<QueueItem[]>(`/api/queue/${id}/move`, json('POST', { direction })),
  next: () => req<AppState>('/api/next', json('POST')),
  stop: () => req<AppState>('/api/stop', json('POST')),
};
