/** Leest de duur (seconden) van een audiobestand of -url; 0 als dat niet lukt. */
export function audioDuration(src: File | string): Promise<number> {
  return new Promise((resolve) => {
    const url = typeof src === 'string' ? src : URL.createObjectURL(src);
    const a = new Audio();
    const done = (d: number) => {
      if (typeof src !== 'string') URL.revokeObjectURL(url);
      resolve(Number.isFinite(d) ? d : 0);
    };
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(a.duration);
    a.onerror = () => done(0);
    a.src = url;
  });
}
