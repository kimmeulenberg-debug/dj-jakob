/* Synthetische dance-tracks voor tests: bekende key, BPM en opbouw. */
'use strict';

const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// akkoorden als MIDI-noten
const PROGRESSIONS = {
  // A mineur: Am - Dm - E - Am  → verwacht 8A
  Am: [[57, 60, 64], [62, 65, 69], [52, 56, 59], [57, 60, 64]],
  // C majeur: C - F - G - C → verwacht 8B
  C: [[60, 64, 67], [65, 69, 72], [67, 71, 74], [60, 64, 67]],
  // F# mineur: F#m - Bm - C#7 - F#m → verwacht 11A
  Fsm: [[54, 57, 61], [59, 62, 66], [49, 53, 56], [54, 57, 61]],
};

/**
 * sections: [{bars, kick, hat, bass, chords}] aaneengesloten
 * Retourneert { samples, sr, expected: {bpm, startSec, barSec} }
 */
function synth({ bpm = 124, sr = 22050, prog = 'Am', sections, startOffsetSec = 0, detuneCents = 0, noiseLevel = 0.02 }) {
  const beat = 60 / bpm, bar = beat * 4;
  const totalBars = sections.reduce((s, x) => s + x.bars, 0);
  const n = Math.floor((startOffsetSec + totalBars * bar + 1) * sr);
  const out = new Float32Array(n);
  const chords = PROGRESSIONS[prog];
  const detune = Math.pow(2, detuneCents / 1200);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;

  let barIdx = 0;
  for (const sec of sections) {
    for (let b = 0; b < sec.bars; b++, barIdx++) {
      const t0 = startOffsetSec + barIdx * bar;
      const chord = chords[Math.floor(barIdx / 2) % 4];
      if (sec.chords) {
        // pad: 3 noten met 4 harmonischen, hele maat
        const s0 = Math.floor(t0 * sr), s1 = Math.min(n, Math.floor((t0 + bar) * sr));
        for (const note of chord) {
          const f = midiToHz(note) * detune;
          for (let h = 1; h <= 4; h++) {
            const amp = (0.07 * sec.chords) / h;
            for (let i = s0; i < s1; i++) out[i] += amp * Math.sin((2 * Math.PI * f * h * (i - s0)) / sr);
          }
        }
      }
      for (let q = 0; q < 4; q++) {
        const tb = t0 + q * beat;
        const sb = Math.floor(tb * sr);
        if (sec.kick) {
          const len = Math.floor(0.18 * sr);
          let ph = 0;
          for (let i = 0; i < len && sb + i < n; i++) {
            const t = i / sr;
            const f = 45 + 90 * Math.exp(-t * 35);
            ph += (2 * Math.PI * f) / sr;
            out[sb + i] += 0.8 * sec.kick * Math.sin(ph) * Math.exp(-t * 18);
          }
        }
        if (sec.hat) {
          const so = Math.floor((tb + beat / 2) * sr);
          const len = Math.floor(0.04 * sr);
          for (let i = 0; i < len && so + i < n; i++) out[so + i] += 0.25 * sec.hat * rnd() * Math.exp(-(i / sr) * 90);
        }
        if (sec.bass) {
          const root = midiToHz(chord[0] - 24) * detune;
          const so = Math.floor((tb + beat / 2) * sr);
          const len = Math.floor(beat * 0.4 * sr);
          for (let i = 0; i < len && so + i < n; i++) {
            out[so + i] += 0.3 * sec.bass * Math.sin((2 * Math.PI * root * i) / sr) * Math.exp(-(i / sr) * 6);
          }
        }
      }
    }
  }
  for (let i = 0; i < n; i++) out[i] += noiseLevel * 0.1 * rnd();
  let max = 0;
  for (let i = 0; i < n; i++) max = Math.max(max, Math.abs(out[i]));
  for (let i = 0; i < n; i++) out[i] = (out[i] / max) * 0.9;
  return { samples: out, sr, expected: { bpm, startSec: startOffsetSec, barSec: bar } };
}

/** Standaard clubtrack: 8 intro, 32 full, 16 breakdown, 32 full, 16 outro (= 104 bars) */
const CLUB = [
  { bars: 8, kick: 0, hat: 1, bass: 0, chords: 0.5 },
  { bars: 32, kick: 1, hat: 1, bass: 1, chords: 1 },
  { bars: 16, kick: 0, hat: 0.3, bass: 0, chords: 1.4 },
  { bars: 32, kick: 1, hat: 1, bass: 1, chords: 1 },
  { bars: 16, kick: 0, hat: 1, bass: 0, chords: 0.5 },
];

function writeWav(samples, sr) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return buf;
}

module.exports = { synth, CLUB, writeWav, PROGRESSIONS };
