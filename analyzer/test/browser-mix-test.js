/*
 * Rendert een automix-overgang offline in Chromium en meet de kwaliteit.
 * Vereist Playwright:  NODE_PATH=$(npm root -g) node analyzer/test/browser-mix-test.js
 */
'use strict';
const { chromium } = require('playwright');
const path = require('path');
const root = path.join(__dirname, '..');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('about:blank');
  await page.addScriptTag({ path: path.join(root, 'dj-core.js') });
  await page.addScriptTag({ path: path.join(root, 'player.js') });
  await page.evaluate(() => { window.module = { exports: {} }; });
  await page.addScriptTag({ path: path.join(root, 'test', 'synth.js') });

  const result = await page.evaluate(async () => {
    const { synth } = window.module.exports;
    const SR = 44100;
    const full = [{ bars: 44, kick: 1, hat: 1, bass: 1, chords: 1 }];
    const mk = (o) => {
      const a = synth({ ...o, sr: 22050, sections: full });
      const b = synth({ ...o, sr: SR, sections: full });
      const an = DJCore.analyze(a.samples, 22050);
      return { an, play: b.samples };
    };
    const A = mk({ bpm: 124, prog: 'Am' });
    const B = mk({ bpm: 127, prog: 'C' });
    const tr = (name, id, x) => ({ id, name, duration: x.an.duration, bpm: x.an.bpm, key: x.an.key, grid: x.an.grid, cues: x.an.cues });
    const trA = tr('A', 1, A), trB = tr('B', 2, B);

    const mkBuf = (ctx, samples) => { const b = ctx.createBuffer(1, samples.length, SR); b.copyToChannel(samples, 0); return b; };
    const total = (plan) => Math.ceil((plan.Ta + plan.dur + 6) * SR);

    // plan ophalen
    const probeCtx = new OfflineAudioContext(2, SR, SR);
    const probe = new DJPlayer.Engine({ ctx: probeCtx });
    probe.decks[0].setBuffer(trA, mkBuf(probeCtx, A.play));
    probe.decks[0].start(0, trA.cues.find((c) => c.type === 'start').time, 1);
    const plan = probe.plan(probe.decks[0], trB, { bars: 8 });
    const forced = probe.plan(probe.decks[0], trB, { bars: 8, forceNow: true });

    async function render(mode) {
      const ctx = new OfflineAudioContext(2, total(plan), SR);
      const e = new DJPlayer.Engine({ ctx });
      const [dA, dB] = e.decks;
      dA.setBuffer(trA, mkBuf(ctx, A.play));
      dB.setBuffer(trB, mkBuf(ctx, B.play));
      const startA = trA.cues.find((c) => c.type === 'start').time;
      if (mode === 'mix') {
        dA.start(0, startA, 1);
        e.cur = dA;
        const p = e.plan(dA, trB, { bars: 8 });
        e.commit(p, dA, dB);
      } else if (mode === 'A') {
        dA.start(0, startA, 1);
      } else {
        dB.start(plan.Ta, plan.bPos, plan.rB);
      }
      const out = await ctx.startRendering();
      return out.getChannelData(0);
    }
    const mix = await render('mix'), onlyA = await render('A'), onlyB = await render('B');

    // kicks detecteren (laagdoorlaat + envelope + pieken)
    function kicks(x, t0, t1) {
      const lp = new Float32Array(x.length);
      const a = 1 - Math.exp(-2 * Math.PI * 150 / SR);
      let y = 0;
      for (let i = 0; i < x.length; i++) { y += a * (x[i] - y); lp[i] = Math.abs(y); }
      const w = Math.round(0.01 * SR);
      const env = new Float32Array(x.length);
      let s = 0;
      for (let i = 0; i < x.length; i++) { s += lp[i]; if (i >= w) s -= lp[i - w]; env[i] = s / w; }
      const i0 = Math.round(t0 * SR), i1 = Math.round(t1 * SR);
      const step = 44; // 1 ms resolutie
      const ds = [];
      let mx = 0;
      for (let i = i0; i < i1; i += step) { ds.push(env[i]); mx = Math.max(mx, env[i]); }
      const R = 120; // een kick per ~240 ms is het maximum
      const times = [];
      for (let k = R; k < ds.length - R; k++) {
        const v = ds[k];
        if (v < 0.3 * mx) continue;
        let isMax = true;
        for (let j = k - R; j <= k + R; j++) if (ds[j] > v || (ds[j] === v && j < k)) { isMax = false; break; }
        if (isMax) times.push((i0 + k * step) / SR);
      }
      return times;
    }
    const w0 = plan.Ta + 1, w1 = plan.Ta + plan.dur - 1;
    const kA = kicks(onlyA, w0, w1), kB = kicks(onlyB, w0, w1);
    const offsets = kB.map((t) => Math.min(...kA.map((u) => Math.abs(u - t))) * 1000);

    // loudness-verloop (RMS per 0,5 s)
    const rms = (x, t) => { const a = Math.round(t * SR), n = Math.round(0.5 * SR); let s = 0; for (let i = a; i < a + n; i++) s += x[i] * x[i]; return Math.sqrt(s / n); };
    const db = (v) => 20 * Math.log10(v + 1e-9);
    const bodyA = db(rms(mix, plan.Ta - 6)), bodyB = db(rms(mix, plan.Ta + plan.dur + 3));
    const wins = [];
    for (let t = plan.Ta; t < plan.Ta + plan.dur; t += 0.5) wins.push(db(rms(mix, t)));
    let peak = 0;
    for (let i = 0; i < mix.length; i++) peak = Math.max(peak, Math.abs(mix[i]));

    return {
      plan: { ...plan, Ta: +plan.Ta.toFixed(3), dur: +plan.dur.toFixed(3) },
      forcedOk: forced.Ta - 0 >= 1 && Math.abs(((forced.outPos - trA.grid.t0) / trA.grid.barSec) % 1) < 1e-6 || Math.abs(((forced.outPos - trA.grid.t0) / trA.grid.barSec) % 1 - 1) < 1e-6,
      kicksA: kA.length, kicksB: kB.length,
      offsets: offsets.map((v) => +v.toFixed(1)), offMaxMs: Math.max(...offsets), offMeanMs: offsets.reduce((s, v) => s + v, 0) / offsets.length,
      bodyA, bodyB, minWin: Math.min(...wins), maxWin: Math.max(...wins), peak,
      bpmA: trA.bpm, bpmB: trB.bpm,
    };
  });

  console.log(JSON.stringify(result, null, 1));
  const lowBody = Math.min(result.bodyA, result.bodyB), highBody = Math.max(result.bodyA, result.bodyB);
  const checks = [
    ['sync + uitgelijnd', result.plan.sync && result.plan.aligned && result.plan.bars === 8],
    ['tempo-factor ≈ 124/127', Math.abs(result.plan.rB - 124 / 127) < 0.002],
    ['forceNow landt op een maatgrens', result.forcedOk],
    ['kicks beide tracks gevonden (≥10)', result.kicksA >= 10 && result.kicksB >= 10],
    ['kicks vallen binnen 10 ms op elkaar (gemiddeld)', result.offMeanMs < 10],
    ['kicks vallen binnen 20 ms op elkaar (maximaal)', result.offMaxMs < 20],
    ['geen volumedip > 3 dB onder het laagste niveau', result.minWin > lowBody - 3],
    ['geen piek > 3 dB boven het hoogste niveau', result.maxWin < highBody + 3],
    ['geen clipping', result.peak <= 1.0],
    ['geen page-errors', errors.length === 0],
  ];
  let fail = 0;
  for (const [n, ok] of checks) { console.log(ok ? '  ✓' : '  ✗', n); if (!ok) fail++; }
  if (errors.length) console.log(errors);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
