import { normalize } from './meta';

export interface Hit {
  id: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  syncedLyrics?: string | null;
}

export type LyricsStatus = 'ok' | 'review' | 'none' | 'manual';

const TOLERANCE = 3; // seconden verschil in duur

/**
 * Kiest uit zoekresultaten alleen een tekst als titel (genormaliseerd) gelijk is en de duur
 * binnen de marge valt. Bij twijfel: 'review' (kandidaten bestaan) of 'none'. Nooit gokken.
 */
export function pickMatch(hits: Hit[], title: string, duration: number): { status: LyricsStatus; lrc?: string } {
  const synced = hits.filter((h) => h.syncedLyrics);
  if (synced.length === 0) return { status: 'none' };
  const wanted = normalize(title);
  const good = synced
    .filter((h) => normalize(h.trackName ?? '') === wanted && (duration <= 0 ? false : Math.abs((h.duration ?? 0) - duration) <= TOLERANCE))
    .sort((a, b) => Math.abs((a.duration ?? 0) - duration) - Math.abs((b.duration ?? 0) - duration));
  if (good.length > 0) return { status: 'ok', lrc: good[0].syncedLyrics as string };
  return { status: 'review' };
}
