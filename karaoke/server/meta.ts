import path from 'node:path';

export interface TrackMeta {
  title: string;
  artist: string;
  duration: number; // seconden, 0 = onbekend
}

/** "01 - Doe Maar - Smoorverliefd.mp3" -> { artist: 'Doe Maar', title: 'Smoorverliefd' } */
export function namesFromFilename(file: string): { title: string; artist: string } {
  let base = path.basename(file, path.extname(file)).replace(/_/g, ' ').trim();
  base = base.replace(/^\d{1,3}\s*[-.)]\s*/, ''); // tracknummer vooraan
  const parts = base.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
  return { artist: '', title: base };
}

/** Vergelijkingssleutel om dubbele nummers te herkennen en titels te matchen. */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ') // (live), [remastered]
    .replace(/\b(feat|ft)\.?\s.*$/, ' ')
    .replace(/[^a-z0-9]+/g, '');
}

export const songKey = (artist: string, title: string) => `${normalize(artist)}|${normalize(title)}`;

/** Leest titel/artiest/duur uit ID3-tags; valt terug op de bestandsnaam. */
export async function readMeta(file: string, originalName = file): Promise<TrackMeta> {
  const fromName = namesFromFilename(originalName);
  try {
    const mm = (await import('music-metadata')) as unknown as {
      parseFile: (f: string, o?: { duration?: boolean }) => Promise<{ common: { title?: string; artist?: string }; format: { duration?: number } }>;
    };
    const m = await mm.parseFile(file, { duration: true });
    return {
      title: m.common.title?.trim() || fromName.title,
      artist: m.common.artist?.trim() || fromName.artist || 'Onbekend',
      duration: m.format.duration ?? 0,
    };
  } catch {
    return { ...fromName, artist: fromName.artist || 'Onbekend', duration: 0 };
  }
}
