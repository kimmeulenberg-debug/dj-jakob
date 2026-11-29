/*
 * DJ Jakob Track Analyzer — analysekern
 * Draait in een Web Worker (browser) of in Node (tests). Geen dependencies.
 *
 *  analyze(samples, sampleRate, opts) -> key (+Camelot), BPM, energy, cue points, waveform
 *  keyCompat / compatibleKeys           -> Camelot-regels
 *  suggestNext / buildSet               -> setplanner
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DJCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TARGET_SR = 22050;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const clamp01 = (x) => clamp(x, 0, 1);

  /* ------------------------------------------------------------------ FFT */
  const fftCache = {};
  function getFFT(n) {
    if (fftCache[n]) return fftCache[n];
    const levels = Math.round(Math.log2(n));
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      cos[i] = Math.cos((2 * Math.PI * i) / n);
      sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    const rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let x = i, r = 0;
      for (let j = 0; j < levels; j++) { r = (r << 1) | (x & 1); x >>= 1; }
      rev[i] = r;
    }
    const win = new Float64Array(n);
    for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    function fft(re, im) {
      for (let i = 0; i < n; i++) {
        const j = rev[i];
        if (j > i) {
          let t = re[i]; re[i] = re[j]; re[j] = t;
          t = im[i]; im[i] = im[j]; im[j] = t;
        }
      }
      for (let size = 2; size <= n; size <<= 1) {
        const half = size >> 1, step = n / size;
        for (let i = 0; i < n; i += size) {
          for (let j = i, k = 0; j < i + half; j++, k += step) {
            const l = j + half;
            const tre = re[l] * cos[k] + im[l] * sin[k];
            const tim = -re[l] * sin[k] + im[l] * cos[k];
            re[l] = re[j] - tre; im[l] = im[j] - tim;
            re[j] += tre; im[j] += tim;
          }
        }
      }
    }
    return (fftCache[n] = { fft, win });
  }

  /* --------------------------------------------------------------- Camelot */
  const MAJOR_CAMELOT = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1]; // per tonica (C=0)
  const MINOR_CAMELOT = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];
  const NOTE_MAJOR = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const NOTE_MINOR = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];

  function keyInfo(tonic, mode) {
    const minor = mode === 'minor';
    const number = (minor ? MINOR_CAMELOT : MAJOR_CAMELOT)[tonic];
    const letter = minor ? 'A' : 'B';
    return { tonic, mode, number, letter, camelot: number + letter, name: (minor ? NOTE_MINOR : NOTE_MAJOR)[tonic] };
  }

  function parseCamelot(s) {
    const m = /^(\d{1,2})([AB])$/i.exec(String(s).trim());
    if (!m) return null;
    const number = parseInt(m[1], 10);
    if (number < 1 || number > 12) return null;
    return { number, letter: m[2].toUpperCase() };
  }

  const wrap12 = (n) => ((n - 1) % 12 + 12) % 12 + 1;

  /** Hoe goed passen twee keys bij elkaar? score 0..1 */
  function keyCompat(a, b) {
    const ka = typeof a === 'string' ? parseCamelot(a) : a;
    const kb = typeof b === 'string' ? parseCamelot(b) : b;
    if (!ka || !kb) return { score: 0.3, kind: 'unknown', label: 'Key onbekend' };
    const delta = ((kb.number - ka.number) % 12 + 12) % 12; // 0..11
    const sameLetter = ka.letter === kb.letter;
    if (sameLetter && delta === 0) return { score: 1, kind: 'same', label: 'Zelfde key' };
    if (sameLetter && (delta === 1 || delta === 11))
      return { score: 0.9, kind: 'adjacent', label: delta === 1 ? 'Naburig (+1)' : 'Naburig (−1)' };
    if (!sameLetter && delta === 0) return { score: 0.85, kind: 'relative', label: 'Relatief majeur/mineur' };
    if (sameLetter && (delta === 2 || delta === 10))
      return { score: 0.55, kind: 'risky', label: delta === 2 ? 'Stemmingslift (+2)' : 'Stemmingsdaling (−2)' };
    if (sameLetter && delta === 7) return { score: 0.5, kind: 'risky', label: 'Energy boost (+7)' };
    if (!sameLetter && (delta === 1 || delta === 11)) return { score: 0.4, kind: 'risky', label: 'Diagonaal (gewaagd)' };
    return { score: 0.1, kind: 'clash', label: 'Botst waarschijnlijk' };
  }

  /** Lijst veilige (en optioneel gewaagde) vervolg-keys vanaf een Camelot-code */
  function compatibleKeys(camelot, includeRisky) {
    const k = parseCamelot(camelot);
    if (!k) return [];
    const other = k.letter === 'A' ? 'B' : 'A';
    const out = [
      { camelot: k.number + k.letter, ...keyCompat(k, k) },
      { camelot: wrap12(k.number + 1) + k.letter, ...keyCompat(k, { number: wrap12(k.number + 1), letter: k.letter }) },
      { camelot: wrap12(k.number - 1) + k.letter, ...keyCompat(k, { number: wrap12(k.number - 1), letter: k.letter }) },
      { camelot: k.number + other, ...keyCompat(k, { number: k.number, letter: other }) },
    ];
    if (includeRisky) {
      for (const d of [2, -2, 7]) {
        const kk = { number: wrap12(k.number + d), letter: k.letter };
        out.push({ camelot: kk.number + kk.letter, ...keyCompat(k, kk) });
      }
    }
    return out;
  }

  /* ----------------------------------------------------- Toonsoort-detectie */
  // Temperley (2005) key profiles, goed bruikbaar voor elektronische muziek
  const PROFILE_MAJOR = [5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0];
  const PROFILE_MINOR = [5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0];

  function pearson(a, b) {
    let ma = 0, mb = 0;
    for (let i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; }
    ma /= 12; mb /= 12;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < 12; i++) {
      const x = a[i] - ma, y = b[i] - mb;
      num += x * y; da += x * x; db += y * y;
    }
    return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
  }

  /** Peaks (frequentie, gewicht) uit één FFT-frame */
  function framePeaks(re, im, N, sr, fLo, fHi, out) {
    const binHz = sr / N;
    const kLo = Math.max(2, Math.floor(fLo / binHz)), kHi = Math.min(N / 2 - 2, Math.ceil(fHi / binHz));
    let mean = 0;
    const mag = out.mag;
    for (let k = kLo - 1; k <= kHi + 1; k++) { mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]); }
    for (let k = kLo; k <= kHi; k++) mean += mag[k];
    mean /= (kHi - kLo + 1);
    const thr = mean * 2.0;
    let n = 0;
    for (let k = kLo; k <= kHi; k++) {
      const m = mag[k];
      if (m > thr && m > mag[k - 1] && m >= mag[k + 1]) {
        // parabolische interpolatie voor nauwkeurige frequentie
        const a = Math.log(mag[k - 1] + 1e-12), b = Math.log(m + 1e-12), c = Math.log(mag[k + 1] + 1e-12);
        const denom = a - 2 * b + c;
        const p = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
        out.f[n] = (k + clamp(p, -0.5, 0.5)) * binHz;
        out.w[n] = Math.sqrt(m);
        n++;
      }
    }
    return n;
  }

  function detectKey(x, sr) {
    const N = 8192;
    const { fft, win } = getFFT(N);
    const total = Math.floor((x.length - N) / 4096) + 1;
    if (total < 4) return null;
    const hop = Math.max(4096, Math.floor((x.length - N) / 1500));
    const frames = Math.floor((x.length - N) / hop) + 1;
    const re = new Float64Array(N), im = new Float64Array(N);
    const peaks = { mag: new Float64Array(N / 2 + 2), f: new Float64Array(2048), w: new Float64Array(2048) };

    const fill = (t) => {
      const off = t * hop;
      for (let i = 0; i < N; i++) { re[i] = x[off + i] * win[i]; im[i] = 0; }
      fft(re, im);
    };

    // pass 1: stemming (tuning) schatten uit een deel van de frames
    let sx = 0, sy = 0;
    const stride1 = Math.max(1, Math.floor(frames / 150));
    for (let t = 0; t < frames; t += stride1) {
      fill(t);
      const n = framePeaks(re, im, N, sr, 80, 2500, peaks);
      for (let i = 0; i < n; i++) {
        const m = 69 + 12 * Math.log2(peaks.f[i] / 440);
        const dev = m - Math.round(m);
        sx += peaks.w[i] * Math.cos(2 * Math.PI * dev);
        sy += peaks.w[i] * Math.sin(2 * Math.PI * dev);
      }
    }
    const tuning = Math.atan2(sy, sx) / (2 * Math.PI); // in semitonen, -0.5..0.5

    // pass 2: chroma
    const chroma = new Float64Array(12);
    const fc = new Float64Array(12);
    for (let t = 0; t < frames; t++) {
      fill(t);
      const n = framePeaks(re, im, N, sr, 80, 2500, peaks);
      if (!n) continue;
      fc.fill(0);
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const m = 69 + 12 * Math.log2(peaks.f[i] / 440) - tuning;
        const pc = ((Math.round(m) % 12) + 12) % 12;
        fc[pc] += peaks.w[i];
        sum += peaks.w[i];
      }
      if (sum > 0) for (let i = 0; i < 12; i++) chroma[i] += fc[i] / sum;
    }

    // correlatie met alle 24 profielen
    const results = [];
    const rot = new Float64Array(12);
    for (const [mode, prof] of [['major', PROFILE_MAJOR], ['minor', PROFILE_MINOR]]) {
      for (let tonic = 0; tonic < 12; tonic++) {
        for (let i = 0; i < 12; i++) rot[i] = prof[(i - tonic + 12) % 12];
        results.push({ tonic, mode, r: pearson(chroma, rot) });
      }
    }
    results.sort((a, b) => b.r - a.r);
    const best = results[0], second = results[1];
    const confidence = Math.round(100 * clamp01(0.5 * (best.r - 0.3) / 0.5 + 0.5 * Math.min(1, (best.r - second.r) / 0.1)));
    const key = keyInfo(best.tonic, best.mode);
    return {
      ...key,
      confidence,
      correlation: best.r,
      tuningCents: Math.round(tuning * 100),
      alternatives: results.slice(1, 4).map((r) => ({ ...keyInfo(r.tonic, r.mode), correlation: r.r })),
    };
  }

  /* ------------------------------------------- Spectrale analyse (onset+banden) */
  const SPEC_N = 2048, SPEC_HOP = 512, NB = 32;

  function spectralPass(x, sr, onProgress) {
    const N = SPEC_N, hop = SPEC_HOP;
    const { fft, win } = getFFT(N);
    const frames = Math.floor((x.length - N) / hop) + 1;
    const fMin = 40, fMax = 10000, binHz = sr / N;
    const ratio = Math.pow(fMax / fMin, 1 / NB);
    const bandOfBin = new Int16Array(N / 2 + 1).fill(-1);
    for (let k = 1; k <= N / 2; k++) {
      const f = k * binHz;
      if (f < fMin || f >= fMax) continue;
      bandOfBin[k] = Math.min(NB - 1, Math.floor(Math.log(f / fMin) / Math.log(ratio)));
    }
    const coarseOfBand = new Uint8Array(NB);
    for (let b = 0; b < NB; b++) {
      const fc = fMin * Math.pow(ratio, b + 0.5);
      coarseOfBand[b] = fc < 150 ? 0 : fc < 500 ? 1 : fc < 2500 ? 2 : 3;
    }
    const re = new Float64Array(N), im = new Float64Array(N);
    const bandPow = new Float64Array(NB), prev = new Float64Array(NB);
    const env = new Float32Array(frames);
    const coarse = new Float32Array(frames * 4);
    for (let t = 0; t < frames; t++) {
      const off = t * hop;
      for (let i = 0; i < N; i++) { re[i] = x[off + i] * win[i]; im[i] = 0; }
      fft(re, im);
      bandPow.fill(0);
      for (let k = 1; k <= N / 2; k++) {
        const b = bandOfBin[k];
        if (b >= 0) bandPow[b] += re[k] * re[k] + im[k] * im[k];
      }
      let flux = 0;
      for (let b = 0; b < NB; b++) {
        const p = bandPow[b] / N;
        const l = Math.log1p(p);
        const d = l - prev[b];
        if (d > 0) flux += d;
        prev[b] = l;
        coarse[t * 4 + coarseOfBand[b]] += p;
      }
      env[t] = flux;
      if (onProgress && (t & 2047) === 0) onProgress(t / frames);
    }
    return { env, coarse, frames, fps: sr / hop };
  }

  function normalizeEnv(env, fps) {
    const n = env.length, w = Math.round(fps);
    const pre = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + env[i];
    const out = new Float32Array(n);
    let s2 = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - w), b = Math.min(n, i + w + 1);
      const mean = (pre[b] - pre[a]) / (b - a);
      const v = Math.max(0, env[i] - mean);
      out[i] = v; s2 += v * v;
    }
    const std = Math.sqrt(s2 / n) || 1;
    for (let i = 0; i < n; i++) out[i] /= std;
    // lichte smoothing
    const sm = new Float32Array(n);
    for (let i = 1; i < n - 1; i++) sm[i] = 0.25 * out[i - 1] + 0.5 * out[i] + 0.25 * out[i + 1];
    return sm;
  }

  function combScore(env, P, phase) {
    const n = env.length - 1;
    let s = 0, c = 0;
    for (let t = phase; t < n; t += P) {
      const i = t | 0, f = t - i;
      s += env[i] * (1 - f) + env[i + 1] * f;
      c++;
    }
    return c ? s / c : 0;
  }

  function bestPhase(env, P, step) {
    let best = -1, bp = 0;
    for (let ph = 0; ph < P; ph += step) {
      const s = combScore(env, P, ph);
      if (s > best) { best = s; bp = ph; }
    }
    return { score: best, phase: bp };
  }

  function estimateTempo(envN, fps, hint) {
    const n = envN.length;
    const maxLag = Math.ceil(fps * 4) + 3;
    const acf = new Float64Array(maxLag + 2);
    for (let lag = 0; lag <= maxLag; lag++) {
      let s = 0;
      for (let i = 0; i < n - lag; i++) s += envN[i] * envN[i + lag];
      acf[lag] = s / (n - lag);
    }
    const acfAt = (x) => {
      if (x >= maxLag) return 0;
      const i = Math.floor(x), f = x - i;
      return acf[i] * (1 - f) + acf[i + 1] * f;
    };
    let lo = 70, hi = 180;
    if (hint) { lo = hint * 0.97; hi = hint * 1.03; }
    let best = 0, bestBpm = hint || 120;
    for (let bpm = lo; bpm <= hi; bpm += 0.25) {
      const L = (fps * 60) / bpm;
      const prior = hint ? 1 : Math.exp(-0.5 * Math.pow(Math.log2(bpm / 126) / 0.6, 2));
      const s = ((acfAt(L) + 0.5 * acfAt(2 * L) + 0.25 * acfAt(4 * L)) / (acf[0] || 1)) * prior;
      if (s > best) { best = s; bestBpm = bpm; }
    }
    // verfijnen met kamfilter over de hele track
    let rBest = -1, rBpm = bestBpm, rPhase = 0;
    for (let bpm = bestBpm - 1.5; bpm <= bestBpm + 1.5; bpm += 0.02) {
      const P = (fps * 60) / bpm;
      const r = bestPhase(envN, P, 1);
      if (r.score > rBest) { rBest = r.score; rBpm = bpm; rPhase = r.phase; }
    }
    // fijnslijpen
    let fBest = -1, fBpm = rBpm, fPhase = rPhase;
    for (let bpm = rBpm - 0.03; bpm <= rBpm + 0.03; bpm += 0.004) {
      const P = (fps * 60) / bpm;
      for (let ph = rPhase - 1.2; ph <= rPhase + 1.2; ph += 0.2) {
        const p2 = ((ph % P) + P) % P;
        const s = combScore(envN, P, p2);
        if (s > fBest) { fBest = s; fBpm = bpm; fPhase = p2; }
      }
    }
    let mean = 0;
    for (let i = 0; i < n; i++) mean += envN[i];
    mean /= n || 1;
    const ratio = fBest / (mean || 1);
    let bpm = fBpm;
    if (Math.abs(bpm - Math.round(bpm)) < 0.08) bpm = Math.round(bpm);
    return { bpm, phase: fPhase, confidence: clamp01((ratio - 1.2) / 2.2), fBpm };
  }

  /* ------------------------------------------------------------- Energy & rest */
  function loudnessDb(x, sr) {
    const block = Math.round(sr * 0.5);
    const vals = [];
    for (let s = 0; s + block <= x.length; s += block) {
      let sum = 0;
      for (let i = s; i < s + block; i++) sum += x[i] * x[i];
      vals.push(Math.sqrt(sum / block));
    }
    if (!vals.length) return -60;
    vals.sort((a, b) => a - b);
    const top = vals.slice(Math.floor(vals.length * 0.4));
    const med = top[Math.floor(top.length / 2)];
    return 20 * Math.log10(med + 1e-9);
  }

  function onsetsPerSecond(envN, fps) {
    let c = 0;
    for (let i = 1; i < envN.length - 1; i++) {
      if (envN[i] > 0.8 && envN[i] >= envN[i - 1] && envN[i] > envN[i + 1]) c++;
    }
    return c / (envN.length / fps);
  }

  function waveformPeaks(x, buckets) {
    const out = new Uint8Array(buckets);
    const per = x.length / buckets;
    let max = 1e-6;
    const raw = new Float32Array(buckets);
    for (let b = 0; b < buckets; b++) {
      const s = Math.floor(b * per), e = Math.min(x.length, Math.floor((b + 1) * per));
      let m = 0, sum = 0;
      for (let i = s; i < e; i++) { const v = Math.abs(x[i]); if (v > m) m = v; sum += v; }
      raw[b] = 0.5 * m + 0.5 * (e > s ? (sum / (e - s)) * 2.2 : 0);
      if (raw[b] > max) max = raw[b];
    }
    for (let b = 0; b < buckets; b++) out[b] = Math.round(255 * Math.pow(clamp01(raw[b] / max), 0.8));
    return out;
  }

  const median = (arr) => {
    if (!arr.length) return 0;
    const s = Array.from(arr).sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  const percentile = (arr, p) => {
    if (!arr.length) return 0;
    const s = Array.from(arr).sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(s.length * p))];
  };

  /* ------------------------------------------------- Grid, maten en cue points */
  const ONSET_LATENCY = SPEC_N / 2 / TARGET_SR; // wordt in de test gecontroleerd

  function buildGridAndCues(spec, tempo, sr, duration) {
    const { coarse, frames, fps } = spec;
    const P = (fps * 60) / tempo.bpm;
    const secPerFrame = SPEC_HOP / sr;
    const beatSec = 60 / tempo.bpm;
    // De kamfilter geeft een fase in [0,P); een beat vlak vóór 0 s (track begint op de eerste kick)
    // zou anders een beat te laat beginnen.
    let phase = tempo.phase;
    if (phase * secPerFrame + ONSET_LATENCY - beatSec >= -0.03) phase -= P;
    const beatTime = (k) => Math.max(0, (phase + k * P) * secPerFrame + ONSET_LATENCY);
    const nBeats = Math.max(0, Math.floor((frames - 1 - phase) / P) - 1);
    if (nBeats < 32) return { grid: null, cues: [], sections: null };

    // vermogen per beat in 4 banden
    const bf = new Float64Array(nBeats * 4);
    for (let k = 0; k < nBeats; k++) {
      const a = Math.max(0, Math.round(phase + k * P)), b = Math.max(a + 1, Math.round(phase + (k + 1) * P));
      for (let t = a; t < b && t < frames; t++) for (let j = 0; j < 4; j++) bf[k * 4 + j] += coarse[t * 4 + j];
      const len = b - a;
      for (let j = 0; j < 4; j++) bf[k * 4 + j] /= len;
    }
    const total = (k) => bf[k * 4] + bf[k * 4 + 1] + bf[k * 4 + 2] + bf[k * 4 + 3];

    // begin van de muziek
    const tot = new Float64Array(nBeats);
    for (let k = 0; k < nBeats; k++) tot[k] = total(k);
    const ref = percentile(tot, 0.8);
    let startBeat = 0;
    while (startBeat < nBeats - 1 && tot[startBeat] < ref * 0.01) startBeat++;

    // downbeat: waar verandert de muziek het sterkst per 4 beats?
    const medTot = median(tot) || 1;
    const eps = medTot * 1e-3;
    const weights = [1, 0.7, 0.5, 0.5];
    const S = [0, 0, 0, 0];
    let dSum = 0, dCount = 0;
    for (let j = 4; j + 4 <= nBeats; j++) {
      let d = 0;
      for (let b = 0; b < 4; b++) {
        let pre = 0, post = 0;
        for (let i = 1; i <= 4; i++) { pre += bf[(j - i) * 4 + b]; post += bf[(j + i - 1) * 4 + b]; }
        d += weights[b] * Math.abs(Math.log((post / 4 + eps) / (pre / 4 + eps)));
      }
      S[j % 4] += d; dSum += d; dCount++;
    }
    const maxS = Math.max(...S);
    S[startBeat % 4] += 0.25 * maxS; // muziek begint meestal op een maatbegin
    let off = 0;
    for (let o = 1; o < 4; o++) if (S[o] > S[off]) off = o;
    const meanS = (S[0] + S[1] + S[2] + S[3]) / 4 || 1;
    const downbeatConfidence = clamp01((S[off] / meanS - 1) / 0.6);

    const barCount = Math.floor((nBeats - off) / 4);
    const b0 = Math.max(0, Math.ceil((startBeat - off - 1) / 4));
    const barTime = (a) => beatTime(off + 4 * a);
    const nBars = barCount - b0;
    const grid = { bpm: tempo.bpm, t0: barTime(b0), barSec: 4 * beatSec, bars: nBars, downbeatConfidence };
    if (nBars < 12) return { grid, cues: [{ type: 'start', label: 'Start', time: grid.t0, bar: 0 }], sections: null };

    // per maat: laag vermogen en totaal
    const low = new Float64Array(nBars), tmid = new Float64Array(nBars), totalBar = new Float64Array(nBars);
    for (let i = 0; i < nBars; i++) {
      for (let q = 0; q < 4; q++) {
        const k = off + 4 * (b0 + i) + q;
        low[i] += bf[k * 4] + 0.25 * bf[k * 4 + 1];
        totalBar[i] += total(k);
      }
      tmid[i] = totalBar[i];
    }
    const useLow = median(low) >= 0.03 * median(totalBar);
    const metric = useLow ? low : totalBar;
    const level = percentile(metric, 0.75);
    const full = Array.from(metric, (v) => v >= 0.3 * level);

    // runs bepalen en korte onderbrekingen samenvoegen
    const toRuns = () => {
      const runs = [];
      for (let i = 0; i < full.length; i++) {
        if (runs.length && runs[runs.length - 1].full === full[i]) runs[runs.length - 1].end = i + 1;
        else runs.push({ full: full[i], start: i, end: i + 1 });
      }
      return runs;
    };
    for (let pass = 0; pass < 2; pass++) {
      const runs = toRuns();
      for (let r = 1; r < runs.length - 1; r++) {
        const run = runs[r];
        if (run.end - run.start < 4) for (let i = run.start; i < run.end; i++) full[i] = !run.full;
      }
    }
    const runs = toRuns();

    const snap = (bar) => {
      const near = Math.round(bar / 8) * 8;
      if (Math.abs(near - bar) <= 1 && near >= 0 && near < nBars) return { bar: near, phrase: true };
      return { bar, phrase: bar % 8 === 0 };
    };
    const cues = [];
    const add = (type, label, bar, prio) => {
      const s = snap(bar);
      cues.push({ type, label, bar: s.bar, phrase: s.phrase, time: barTime(b0 + s.bar), prio });
    };
    add('start', 'Start', 0, 0);

    const first = runs[0], last = runs[runs.length - 1];
    const introLen = !first.full ? first.end - first.start : 0;
    if (introLen >= 4 && runs.length > 1) add('intro_end', 'Intro einde', first.end, 1);

    let nBreak = 0;
    for (let r = 1; r < runs.length - 1; r++) {
      const run = runs[r];
      if (run.full) continue;
      const len = run.end - run.start;
      if (len < 4) continue;
      nBreak++;
      add('breakdown', 'Breakdown', run.start, nBreak === 1 ? 2 : 6);
      add('drop', 'Drop', run.end, nBreak === 1 ? 3 : 7);
      if (len >= 16) add('buildup', 'Opbouw', run.end - 8, nBreak === 1 ? 5 : 8);
    }

    // mix-out
    if (!last.full && last.end - last.start >= 4 && runs.length > 1) {
      add('mix_out', 'Mix-out', last.start, 4);
    } else {
      const bar = Math.max(0, 8 * Math.floor((nBars - 16) / 8));
      add('mix_out', 'Mix-out', bar, 4);
    }

    cues.sort((a, b) => a.prio - b.prio);
    const kept = cues.slice(0, 8).sort((a, b) => a.time - b.time);
    kept.forEach((c, i) => { c.id = i; delete c.prio; });
    const sections = runs.map((r) => ({ full: r.full, from: barTime(b0 + r.start), to: barTime(b0 + r.end) }));
    return { grid, cues: kept, sections };
  }

  /* ------------------------------------------------------------------ analyse */
  function analyze(samples, sr, opts) {
    opts = opts || {};
    const progress = opts.onProgress || function () {};
    if (!samples || samples.length < sr * 20) throw new Error('Track te kort (minimaal 20 seconden)');
    const duration = samples.length / sr;

    // heel lange tracks: neem het middelste stuk voor key/BPM
    const maxAnalysis = sr * 60 * 12;
    let x = samples;
    let shift = 0;
    if (x.length > maxAnalysis) {
      shift = Math.floor((x.length - maxAnalysis) / 2);
      x = x.subarray(shift, shift + maxAnalysis);
    }

    progress('Toonsoort', 0.05);
    const key = detectKey(x, sr);
    progress('Tempo', 0.35);
    const spec = spectralPass(x, sr, (f) => progress('Tempo', 0.35 + 0.35 * f));
    const envN = normalizeEnv(spec.env, spec.fps);
    const tempo = estimateTempo(envN, spec.fps, opts.bpmHint);
    progress('Cue points', 0.8);
    const gc = shift ? { grid: null, cues: [], sections: null } : buildGridAndCues(spec, tempo, sr, duration);

    const loud = loudnessDb(x, sr);
    const ops = onsetsPerSecond(envN, spec.fps);
    const lowShare = (() => {
      let l = 0, t = 0;
      const step = Math.max(1, Math.floor(spec.frames / 2000));
      for (let i = 0; i < spec.frames; i += step) {
        l += spec.coarse[i * 4];
        t += spec.coarse[i * 4] + spec.coarse[i * 4 + 1] + spec.coarse[i * 4 + 2] + spec.coarse[i * 4 + 3];
      }
      return t > 0 ? l / t : 0;
    })();
    const L = clamp01((loud + 22) / 14);
    const D = clamp01((ops - 1.5) / 6);
    const B = clamp01(lowShare / 0.6);
    const T = clamp01((tempo.bpm - 75) / 65);
    const score = 0.38 * L + 0.22 * D + 0.2 * B + 0.2 * T;
    const energy = clamp(Math.round(1 + 9 * score), 1, 10);

    progress('Klaar', 1);
    return {
      duration,
      bpm: Math.round(tempo.bpm * 100) / 100,
      bpmConfidence: Math.round(100 * tempo.confidence),
      key: key ? { camelot: key.camelot, name: key.name, mode: key.mode, number: key.number, letter: key.letter, tonic: key.tonic } : null,
      keyConfidence: key ? key.confidence : 0,
      keyAlternatives: key ? key.alternatives.map((a) => ({ camelot: a.camelot, name: a.name })) : [],
      tuningCents: key ? key.tuningCents : 0,
      energy,
      loudnessDb: Math.round(loud * 10) / 10,
      grid: gc.grid,
      cues: gc.cues,
      sections: gc.sections,
      waveform: waveformPeaks(samples, 600),
    };
  }

  /* ---------------------------------------------------------------- Planner */
  function bpmCompat(a, b) {
    if (!a || !b) return { score: 0.3, diffPct: 0, label: 'BPM onbekend' };
    const direct = Math.abs(a - b) / a;
    const half = Math.min(Math.abs(a - 2 * b) / a, Math.abs(2 * a - b) / (2 * a));
    let d = direct, mode = '';
    if (half < direct) { d = half; mode = ' (half/dubbel tempo)'; }
    let score = d <= 0.02 ? 1 : d <= 0.04 ? 0.8 : d <= 0.06 ? 0.55 : d <= 0.08 ? 0.3 : 0.05;
    if (mode) score *= 0.7;
    return { score, diffPct: d * 100, label: (d * 100).toFixed(1) + '% verschil' + mode };
  }

  function targetCurve(kind, n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : i / (n - 1);
      let e;
      if (kind === 'opbouw') e = 3 + 6 * t;
      else if (kind === 'vlak') e = 7;
      else if (kind === 'golven') e = 6 + 3 * Math.sin(t * Math.PI * 4 - Math.PI / 2) * (0.6 + 0.4 * t);
      else e = t < 0.7 ? 3 + (6 * t) / 0.7 : 9 - 3 * ((t - 0.7) / 0.3); // warm-up → piek → afkoeling
      out.push(clamp(e, 1, 10));
    }
    return out;
  }

  /** Volgende-track suggesties voor één track */
  function suggestNext(current, library, opts) {
    opts = opts || {};
    const dir = opts.direction || 'any';
    const out = [];
    for (const t of library) {
      if (t.id === current.id || !t.key || !current.key) continue;
      const k = keyCompat(current.key, t.key);
      const b = bpmCompat(current.bpm, t.bpm);
      const de = t.energy - current.energy;
      let eScore;
      if (dir === 'up') eScore = de >= 1 && de <= 2 ? 1 : de === 0 ? 0.6 : de > 2 ? 0.5 : 0.1;
      else if (dir === 'down') eScore = de <= -1 && de >= -2 ? 1 : de === 0 ? 0.6 : de < -2 ? 0.5 : 0.1;
      else eScore = 1 - Math.min(1, Math.abs(de) / 4);
      const score = 0.5 * k.score + 0.3 * b.score + 0.2 * eScore;
      out.push({ id: t.id, score, key: k, bpm: b, energyDelta: de });
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, opts.limit || 8);
  }

  /** Bouw een set met beam search */
  function buildSet(tracks, opts) {
    opts = opts || {};
    const usable = tracks.filter((t) => t.key && t.bpm);
    const length = Math.min(opts.length || 12, usable.length);
    if (!length) return [];
    const maxJump = opts.maxBpmJump != null ? opts.maxBpmJump : 0.06;
    const allowRisky = !!opts.allowRisky;
    const beamWidth = opts.beam || 24;
    const targets = targetCurve(opts.curve || 'piek', length);
    const fit = (t, i) => 1 - Math.min(1, Math.abs(t.energy - targets[i]) / 5);

    let beam;
    if (opts.startId != null && usable.some((t) => t.id === opts.startId)) {
      const idx = usable.findIndex((t) => t.id === opts.startId);
      beam = [{ seq: [idx], used: new Set([idx]), score: fit(usable[idx], 0) }];
    } else {
      beam = usable
        .map((t, idx) => ({ seq: [idx], used: new Set([idx]), score: fit(t, 0) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, beamWidth);
    }
    // buren per track (harmonisch + tempo-passend), eenmalig berekend; voorkomt doodlopende sets
    const okPair = (a, b) => {
      const k = keyCompat(a.key, b.key), bp = bpmCompat(a.bpm, b.bpm);
      return bp.diffPct / 100 <= maxJump && (allowRisky ? k.score >= 0.4 : k.score >= 0.5);
    };
    const neighbours = usable.map((a, i) => {
      const out = [];
      for (let j = 0; j < usable.length; j++) if (j !== i && okPair(a, usable[j])) out.push(j);
      return out;
    });
    for (let pos = 1; pos < length; pos++) {
      const next = [];
      const last = pos === length - 1;
      for (const st of beam) {
        const prev = usable[st.seq[st.seq.length - 1]];
        const cands = [];
        for (let j = 0; j < usable.length; j++) {
          if (st.used.has(j)) continue;
          const t = usable[j];
          const k = keyCompat(prev.key, t.key);
          const b = bpmCompat(prev.bpm, t.bpm);
          const ok = b.diffPct / 100 <= maxJump && (allowRisky ? k.score >= 0.4 : k.score >= 0.5);
          cands.push({ j, k, b, ok, inc: 0.4 * k.score + 0.25 * b.score + 0.35 * fit(t, pos) });
        }
        let pool = cands.filter((c) => c.ok);
        if (!pool.length) pool = cands;
        pool.sort((a, b) => b.inc - a.inc);
        pool = pool.slice(0, 40);
        if (!last) {
          // sla kandidaten zonder vervolg over (tenzij er niets anders is)
          const alive = pool.filter((c) => c.ok && neighbours[c.j].some((n) => n !== c.j && !st.used.has(n)));
          if (alive.length) pool = alive;
        }
        for (const c of pool) {
          next.push({ seq: st.seq.concat(c.j), used: new Set(st.used).add(c.j), score: st.score + c.inc });
        }
      }
      if (!next.length) break;
      next.sort((a, b) => b.score - a.score);
      beam = next.slice(0, beamWidth);
    }
    const best = beam[0];
    return best.seq.map((idx, i) => {
      const t = usable[idx];
      const prev = i ? usable[best.seq[i - 1]] : null;
      return {
        id: t.id,
        target: Math.round(targets[i] * 10) / 10,
        key: prev ? keyCompat(prev.key, t.key) : null,
        bpm: prev ? bpmCompat(prev.bpm, t.bpm) : null,
      };
    });
  }

  return {
    TARGET_SR,
    analyze,
    detectKey,
    keyInfo,
    parseCamelot,
    keyCompat,
    compatibleKeys,
    bpmCompat,
    suggestNext,
    buildSet,
    targetCurve,
  };
});
