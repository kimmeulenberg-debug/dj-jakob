export interface Song {
  id: string;
  title: string;
  artist: string;
  audioUrl: string;
  /** ok = automatisch gevonden, manual = zelf toegevoegd, review = kandidaten maar niet zeker, none = geen tekst */
  lyricsStatus: 'ok' | 'manual' | 'review' | 'none';
  duration?: number;
  /** Tekstverschuiving in seconden; positief = tekst eerder tonen. */
  offset?: number;
  createdAt: number;
}

export interface QueueItem {
  id: string;
  songId: string;
  singer: string;
  addedAt: number;
}

export interface AppState {
  songs: Song[];
  queue: QueueItem[];
  current: QueueItem | null;
}

/** Wat de server live (SSE) pusht: de lijst met nummers wordt alleen opgehaald als songsRev verandert. */
export interface LiveState {
  queue: QueueItem[];
  current: QueueItem | null;
  songsRev: number;
}

export interface SongFull extends Song {
  lrc: string;
}
