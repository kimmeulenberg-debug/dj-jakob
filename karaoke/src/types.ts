export interface Song {
  id: string;
  title: string;
  artist: string;
  audioUrl: string;
  lrc: string;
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
