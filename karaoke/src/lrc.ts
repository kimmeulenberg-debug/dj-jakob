export interface LrcWord {
  time: number; // seconden
  text: string;
}

export interface LrcLine {
  time: number;
  end: number;
  text: string;
  /** Alleen gevuld bij 'enhanced LRC' met <mm:ss.xx> per woord. */
  words?: LrcWord[];
}

const toSeconds = (m: string, s: string) => Number(m) * 60 + Number(s.replace(',', '.'));
const LINE_TAG = /\[(\d{1,3}):(\d{1,2}(?:[.,]\d{1,3})?)\]/g;
const WORD_TAG = /<(\d{1,3}):(\d{1,2}(?:[.,]\d{1,3})?)>/g;

/**
 * Parseert LRC-tekst. Ondersteunt meerdere tijdstempels per regel,
 * [offset:ms] en 'enhanced' woord-tijdstempels. Regels zonder tijd worden genegeerd.
 */
export function parseLrc(source: string, defaultLineLength = 4): LrcLine[] {
  const offsetMatch = source.match(/\[offset:\s*(-?\d+)\s*\]/i);
  const offset = offsetMatch ? Number(offsetMatch[1]) / 1000 : 0;

  const lines: LrcLine[] = [];
  for (const raw of source.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(LINE_TAG)];
    if (stamps.length === 0) continue;
    const body = raw.replace(LINE_TAG, '').trim();

    let words: LrcWord[] | undefined;
    let text = body;
    if (WORD_TAG.test(body)) {
      WORD_TAG.lastIndex = 0;
      words = [];
      const parts = body.split(WORD_TAG);
      // split met capture groups: [tekst0, m, s, tekst1, m, s, ...]
      for (let i = 1; i < parts.length; i += 3) {
        const word = (parts[i + 2] ?? '').trim();
        if (word) words.push({ time: toSeconds(parts[i], parts[i + 1]) + offset, text: word });
      }
      text = words.map((w) => w.text).join(' ');
      if (words.length === 0) words = undefined;
    }
    WORD_TAG.lastIndex = 0;

    for (const st of stamps) {
      lines.push({
        time: toSeconds(st[1], st[2]) + offset,
        end: 0,
        text,
        words: words && words.length ? words : undefined,
      });
    }
  }

  lines.sort((a, b) => a.time - b.time);
  for (let i = 0; i < lines.length; i++) {
    const next = lines[i + 1];
    // Een lange pauze: de regel loopt maximaal defaultLineLength*2 seconden.
    const cap = lines[i].time + defaultLineLength * 2;
    lines[i].end = next ? Math.min(next.time, cap) : lines[i].time + defaultLineLength;
  }
  return lines;
}

/** Index van de regel die op tijd `t` actief is (-1 vóór de eerste regel). */
export function activeLineIndex(lines: LrcLine[], t: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** Voortgang 0..1 binnen een regel. */
export function lineProgress(line: LrcLine, t: number): number {
  const span = Math.max(0.001, line.end - line.time);
  return Math.min(1, Math.max(0, (t - line.time) / span));
}

/** Voortgang 0..1 van één woord, gebaseerd op het starttijdstip van het volgende woord. */
export function wordProgress(line: LrcLine, index: number, t: number): number {
  const words = line.words!;
  const start = words[index].time;
  const end = words[index + 1]?.time ?? line.end;
  return Math.min(1, Math.max(0, (t - start) / Math.max(0.001, end - start)));
}
