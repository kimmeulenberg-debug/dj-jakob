import { describe, expect, it } from 'vitest';
import { activeLineIndex, lineProgress, parseLrc, wordProgress } from './lrc';

describe('parseLrc', () => {
  it('parseert regels met tijden en sorteert ze', () => {
    const lines = parseLrc('[ti:Test]\n[00:10.50]Tweede\n[00:05.00]Eerste\ngeen tijd');
    expect(lines.map((l) => l.text)).toEqual(['Eerste', 'Tweede']);
    expect(lines[0].time).toBe(5);
    expect(lines[0].end).toBe(10.5);
  });

  it('ondersteunt meerdere tijdstempels per regel en offset', () => {
    const lines = parseLrc('[offset:500]\n[00:01.00][00:03.00]Refrein');
    expect(lines).toHaveLength(2);
    expect(lines[0].time).toBeCloseTo(1.5);
    expect(lines[1].time).toBeCloseTo(3.5);
  });

  it('ondersteunt woord-tijdstempels', () => {
    const [line] = parseLrc('[00:01.00]<00:01.00>Twin<00:01.50>kle <00:02.00>ster');
    expect(line.words?.map((w) => w.text)).toEqual(['Twin', 'kle', 'ster']);
    expect(line.words?.[2].time).toBe(2);
  });

  it('beperkt een regel na een lange pauze', () => {
    const lines = parseLrc('[00:00.00]A\n[01:00.00]B', 4);
    expect(lines[0].end).toBe(8);
  });
});

describe('afspeelhulpen', () => {
  const lines = parseLrc('[00:02.00]A\n[00:06.00]B');
  it('vindt de actieve regel', () => {
    expect(activeLineIndex(lines, 1)).toBe(-1);
    expect(activeLineIndex(lines, 2)).toBe(0);
    expect(activeLineIndex(lines, 5.9)).toBe(0);
    expect(activeLineIndex(lines, 100)).toBe(1);
  });
  it('berekent voortgang', () => {
    expect(lineProgress(lines[0], 4)).toBeCloseTo(0.5);
    expect(lineProgress(lines[0], 99)).toBe(1);
  });
  it('berekent woordvoortgang', () => {
    const [l] = parseLrc('[00:00.00]<00:00.00>a <00:01.00>b');
    expect(wordProgress(l, 0, 0.5)).toBeCloseTo(0.5);
  });
});
