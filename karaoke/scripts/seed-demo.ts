/**
 * Maakt een rechtenvrij demonummer ("Altijd Wat Te Doen"-stijl is NIET gebruikt):
 * "Twinkle Twinkle Little Star" (publiek domein), als WAV met zelfgegenereerde pianotonen
 * + woord-voor-woord LRC, en uploadt dat naar de lopende server.
 * Gebruik: npm run seed  (server moet draaien op PORT of 3001)
 */
const NOTE: Record<string, number> = { C: 261.63, D: 293.66, E: 329.63, F: 349.23, G: 392.0, A: 440.0 };
const SR = 22050;
const BEAT = 0.55;

// [nootnaam, beats, lettergreep]
const melody: [string, number, string][] = [
  ['C', 1, 'Twin'], ['C', 1, 'kle'], ['G', 1, 'twin'], ['G', 1, 'kle'], ['A', 1, 'lit'], ['A', 1, 'tle'], ['G', 2, 'star'],
  ['F', 1, 'How'], ['F', 1, 'I'], ['E', 1, 'won'], ['E', 1, 'der'], ['D', 1, 'what'], ['D', 1, 'you'], ['C', 2, 'are'],
  ['G', 1, 'Up'], ['G', 1, 'a'], ['F', 1, 'bove'], ['F', 1, 'the'], ['E', 1, 'world'], ['E', 1, 'so'], ['D', 2, 'high'],
  ['G', 1, 'Like'], ['G', 1, 'a'], ['F', 1, 'dia'], ['F', 1, 'mond'], ['E', 1, 'in'], ['E', 1, 'the'], ['D', 2, 'sky'],
];
const LEAD_IN = 4; // seconden stilte vooraf (toont de aftelling)
const lineEnds = new Set([6, 13, 20, 27]); // index van laatste lettergreep per regel

const total = LEAD_IN + melody.reduce((a, m) => a + m[1] * BEAT, 0) + 1;
const samples = new Int16Array(Math.floor(total * SR));
let t = LEAD_IN;
const stamp = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`;
let lrc = '[ti:Twinkle Twinkle Little Star]\n[ar:Traditional]\n';
let lineWords: string[] = [];
let lineStart = 0;

melody.forEach(([n, beats, syl], i) => {
  const dur = beats * BEAT;
  if (lineWords.length === 0) lineStart = t;
  lineWords.push(`<${stamp(t)}>${syl}`);
  const f = NOTE[n];
  for (let k = 0; k < dur * SR; k++) {
    const x = k / SR;
    const env = Math.min(1, x * 40) * Math.exp(-x * 2.2);
    const v = (Math.sin(2 * Math.PI * f * x) + 0.4 * Math.sin(4 * Math.PI * f * x)) * env * 0.35;
    const idx = Math.floor((t + x) * SR);
    if (idx < samples.length) samples[idx] += Math.round(v * 32767);
  }
  t += dur;
  if (lineEnds.has(i)) {
    lrc += `[${stamp(lineStart)}]${lineWords.join(' ')}\n`;
    lineWords = [];
  }
});

function wav(data: Int16Array): Buffer {
  const buf = Buffer.alloc(44 + data.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + data.length * 2, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(data.length * 2, 40);
  Buffer.from(data.buffer).copy(buf, 44);
  return buf;
}

const base = `http://localhost:${process.env.PORT ?? 3001}`;
const form = new FormData();
form.set('title', 'Twinkle Twinkle Little Star');
form.set('artist', 'Traditional (demo)');
form.set('lrc', lrc);
form.set('audio', new Blob([new Uint8Array(wav(samples))], { type: 'audio/wav' }), 'twinkle.wav');
const res = await fetch(`${base}/api/songs`, { method: 'POST', body: form });
console.log(res.status, await res.text());
export {};
