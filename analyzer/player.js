/*
 * DJ Jakob Track Analyzer — afspeelmotor met twee decks en automix
 *
 * - Sample-nauwkeurig plannen via Web Audio (AudioBufferSourceNode.start(when, offset))
 * - Automix: de volgende track start op de mix-out cue van de huidige track, op een maatgrens,
 *   met tempo-sync, bass-swap (low-shelf) en een equal-power crossfade.
 * - Werkt met een gewone AudioContext (live) en met een OfflineAudioContext (tests).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DJPlayer = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LOOKAHEAD = 15;     // seconden voor de mix waarop we de overgang inplannen
  const TICK_MS = 250;
  const CROSSOVER_HZ = 200; // scheiding bas / rest voor de bass-swap
  const MAX_SYNC = 0.06;    // max. tempoverschil dat we wegstemmen (±6%)
  const RAMP_STEPS = 48;    // tempo glijdt na de mix terug naar het eigen tempo
  const RAMP_STEP_SEC = 0.5;

  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const cueOf = (tr, type) => (tr && tr.cues ? tr.cues.find((c) => c.type === type) : null);
  const keyScore = (a, b) => {
    if (typeof DJCore === 'undefined' || !a || !b) return 1;
    return DJCore.keyCompat(a, b).score;
  };

  function makeCurves(n) {
    const up = new Float32Array(n), down = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1);
      up[i] = Math.sin((x * Math.PI) / 2);   // equal power
      down[i] = Math.cos((x * Math.PI) / 2);
    }
    return { up, down };
  }
  const CURVES = makeCurves(512);

  /* ------------------------------------------------------------------ Deck */
  class Deck {
    constructor(engine, name) {
      this.engine = engine;
      this.name = name;
      const ctx = engine.ctx;
      // Linkwitz-Riley crossover (2x Butterworth in serie) op 200 Hz: bas en rest los te regelen
      const biq = (type) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = CROSSOVER_HZ; f.Q.value = Math.SQRT1_2; return f; };
      this.input = ctx.createGain();
      this.lowGain = ctx.createGain();
      this.highGain = ctx.createGain();
      this.gain = ctx.createGain();
      const l1 = biq('lowpass'), l2 = biq('lowpass'), h1 = biq('highpass'), h2 = biq('highpass');
      this.input.connect(l1); l1.connect(l2); l2.connect(this.lowGain); this.lowGain.connect(this.gain);
      this.input.connect(h1); h1.connect(h2); h2.connect(this.highGain); this.highGain.connect(this.gain);
      this.gain.connect(engine.master);
      this.reset();
    }
    reset() {
      this.buffer = null;
      this.track = null;
      this.src = null;
      this.segs = [];
      this.playing = false;
      this.ended = false;
      this.stopAt = null;
      this.loadingId = null;
      this.loadPromise = null;
    }
    clear() {
      if (this.src) {
        try { this.src.onended = null; this.src.stop(); } catch (e) { /* al gestopt */ }
        try { this.src.disconnect(); } catch (e) { /* ignore */ }
      }
      const t = this.engine.ctx.currentTime;
      for (const g of [this.lowGain, this.highGain, this.gain]) { g.gain.cancelScheduledValues(0); g.gain.setValueAtTime(1, t); }
      this.reset();
    }
    setBuffer(track, buffer) {
      this.buffer = buffer;
      this.track = track;
    }
    start(when, offset, rate) {
      const ctx = this.engine.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.buffer;
      src.playbackRate.value = rate;
      offset = Math.max(0, offset);
      src.connect(this.input);
      src.start(when, offset);
      this.src = src;
      this.segs = [{ t: when, pos: offset, rate }];
      this.playing = true;
      this.ended = false;
      src.onended = () => { if (this.src === src) this.ended = true; };
    }
    /** positie (in seconden van de track) op ctx-tijd t */
    posAt(t) {
      const s = this.segs;
      if (!s.length) return 0;
      if (t <= s[0].t) return s[0].pos;
      let seg = s[0];
      for (const x of s) { if (x.t <= t) seg = x; else break; }
      return seg.pos + (t - seg.t) * seg.rate;
    }
    rateAt(t) {
      const s = this.segs;
      if (!s.length) return 1;
      let seg = s[0];
      for (const x of s) { if (x.t <= t) seg = x; else break; }
      return seg.rate;
    }
    /** ctx-tijd waarop de positie pos bereikt wordt */
    timeAt(pos) {
      const s = this.segs;
      for (let i = 0; i < s.length; i++) {
        const nextT = i + 1 < s.length ? s[i + 1].t : Infinity;
        const endPos = s[i].pos + (nextT - s[i].t) * s[i].rate;
        if (pos <= endPos || i === s.length - 1) return s[i].t + (pos - s[i].pos) / s[i].rate;
      }
      return 0;
    }
    addRateSeg(t, rate) {
      const last = this.segs[this.segs.length - 1];
      this.segs.push({ t, pos: last.pos + (t - last.t) * last.rate, rate });
      this.src.playbackRate.setValueAtTime(rate, t);
    }
    /** zet een eventueel nog lopende tempo-glijding vast vanaf tijd t */
    freezeRateAt(t) {
      if (!this.src) return;
      const r = this.rateAt(t);
      this.segs = this.segs.filter((x) => x.t <= t);
      this.src.playbackRate.cancelScheduledValues(t);
      this.src.playbackRate.setValueAtTime(r, t);
    }
  }

  /* ----------------------------------------------------------------- Engine */
  class Engine {
    /**
     * opts.ctx      optioneel (OfflineAudioContext voor tests)
     * opts.getNext  () => track | null  — volgende track uit de wachtlijst
     * opts.onEvent  (type, data) => void  — 'start' | 'change' | 'error'
     */
    constructor(opts) {
      opts = opts || {};
      const offline = !!opts.ctx;
      this.ctx = opts.ctx || new (self.AudioContext || self.webkitAudioContext)();
      const ctx = this.ctx;
      this.master = ctx.createGain();
      this.master.gain.value = 0.9;
      this.comp = ctx.createDynamicsCompressor(); // vangt pieken af tijdens de overgang
      this.comp.threshold.value = -6;
      this.comp.knee.value = 3;
      this.comp.ratio.value = 20;
      this.comp.attack.value = 0.001;
      this.comp.release.value = 0.12;
      // zachte clipper als laatste vangnet: lineair tot 0,8 en daarboven afgerond naar max. 1,0
      this.limiter = ctx.createWaveShaper();
      const curve = new Float32Array(2049);
      for (let i = 0; i < curve.length; i++) {
        const x = (i / 1024) - 1, a = Math.abs(x);
        curve[i] = a <= 0.8 ? x : Math.sign(x) * (0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2));
      }
      this.limiter.curve = curve;
      this.limiter.oversample = '2x';
      this.master.connect(this.comp);
      this.comp.connect(this.limiter);
      this.limiter.connect(ctx.destination);
      this.decks = [new Deck(this, 'A'), new Deck(this, 'B')];
      this.cur = null;
      this.pending = null;
      this.automix = false;
      this.mixBars = 16;
      this.userPaused = false;
      this.busy = false;
      this.nextInfo = null;
      this.getNext = opts.getNext || (() => null);
      this.onEvent = opts.onEvent || (() => {});
      this.timer = offline ? null : setInterval(() => this.tick(), TICK_MS);
    }

    emit(type, data) { try { this.onEvent(type, data || {}); } catch (e) { /* UI-fout mag audio niet stoppen */ } }
    setVolume(v) { this.master.gain.value = clamp(v, 0, 1); }
    other(deck) { return this.decks[0] === deck ? this.decks[1] : this.decks[0]; }

    async ensureRunning() {
      if (this.ctx.state === 'suspended' && !this.userPaused) await this.ctx.resume();
    }
    async togglePause() {
      if (this.ctx.state === 'running') { this.userPaused = true; await this.ctx.suspend(); }
      else { this.userPaused = false; await this.ctx.resume(); }
      this.emit('change');
    }

    async decode(file) {
      const data = await file.arrayBuffer();
      return this.ctx.decodeAudioData(data);
    }

    /** decodeer een track naar een deck zodat hij klaarstaat */
    prepare(deck, track) {
      if (deck.track && deck.track.id === track.id && deck.buffer) return Promise.resolve(true);
      if (deck.loadingId === track.id && deck.loadPromise) return deck.loadPromise;
      deck.clear();
      deck.loadingId = track.id;
      const p = (async () => {
        try {
          const buffer = await this.decode(track.file);
          if (deck.loadingId !== track.id) return false;
          deck.setBuffer(track, buffer);
          return true;
        } catch (e) {
          this.emit('error', { track, message: 'Kon "' + track.name + '" niet laden' });
          return false;
        } finally {
          if (deck.loadingId === track.id) { deck.loadingId = null; deck.loadPromise = null; }
          this.emit('change');
        }
      })();
      deck.loadPromise = p;
      this.emit('change');
      return p;
    }

    /** start een track direct (zonder mix); stopt wat er speelt */
    async playFresh(track) {
      if (this.busy) return false;
      this.busy = true;
      try {
        await this.ensureRunning();
        const deck = this.cur ? this.other(this.cur) : this.decks[0];
        const old = this.cur;
        this.pending = null;
        if (old) old.clear();
        this.other(deck).clear();
        const ok = await this.prepare(deck, track);
        if (!ok) { this.emit('failed', { track }); return false; }
        const start = cueOf(track, 'start');
        deck.start(this.ctx.currentTime + 0.12, start ? start.time : 0, 1);
        this.cur = deck;
        this.emit('start', { track });
        this.emit('change');
        return true;
      } catch (e) {
        this.emit('error', { track, message: 'Afspelen mislukt: ' + (e && e.message ? e.message : e) });
        this.emit('failed', { track });
        return false;
      } finally { this.busy = false; }
    }

    /** mix de gegeven track nu in (op de eerstvolgende maatgrens) */
    async mixNow(track) {
      if (!this.cur || this.pending) return false;
      const from = this.cur, to = this.other(from);
      const ok = await this.prepare(to, track);
      if (!ok || this.cur !== from || this.pending) return false;
      try {
        this.commit(this.plan(from, track, { forceNow: true, bars: this.mixBars }), from, to);
      } catch (e) {
        to.clear();
        this.emit('error', { track, message: 'Mixen mislukt: ' + (e && e.message ? e.message : e) });
        this.emit('failed', { track });
        return false;
      }
      return true;
    }

    stopAll() {
      this.pending = null;
      this.cur = null;
      this.automix = false;
      for (const d of this.decks) d.clear();
      this.emit('change');
    }

    seek(deck, pos) {
      if (this.pending || !deck.buffer || !deck.src) return false;
      const t = this.ctx.currentTime;
      const rate = deck.rateAt(t);
      try { deck.src.onended = null; deck.src.stop(); deck.src.disconnect(); } catch (e) { /* ignore */ }
      deck.start(t + 0.02, clamp(pos, 0, deck.buffer.duration - 0.5), rate);
      return true;
    }

    /* ---------------------------------------------------------------- planner */
    /**
     * Berekent (zonder bijwerkingen) hoe de overgang van `from` naar `nextTrack` gaat.
     */
    plan(from, nextTrack, o) {
      o = o || {};
      const ctx = this.ctx, A = from.track, B = nextTrack;
      const now = ctx.currentTime;
      const gA = A.grid, gB = B.grid;
      const bars = o.bars || 16;

      let outPos;
      if (o.forceNow) {
        const p = from.posAt(now + 1.0);
        outPos = gA ? gA.t0 + Math.ceil((p - gA.t0) / gA.barSec - 1e-6) * gA.barSec : p;
      } else {
        const c = cueOf(A, 'mix_out');
        if (c) outPos = c.time;
        else if (gA) {
          const n = Math.floor((A.duration - 2 - gA.t0) / gA.barSec - bars);
          outPos = gA.t0 + Math.max(0, n) * gA.barSec;
        } else outPos = Math.max(0, A.duration - 12);
      }
      const Ta = from.timeAt(outPos);
      if (!o.forceNow && Ta < now + 0.3) return this.plan(from, nextTrack, { ...o, forceNow: true });

      const rA = from.rateAt(Ta);
      const availSec = Math.max(0, (A.duration - outPos) / rA);
      const barEff = gA ? gA.barSec / rA : null;

      // tempo-sync van de nieuwe track op de huidige
      let rB = 1, sync = false;
      if (gA && gB && A.bpm && B.bpm) {
        const want = (A.bpm * rA) / B.bpm;
        if (Math.abs(want - 1) <= MAX_SYNC) { rB = want; sync = true; }
      }

      // lengte van de overgang
      const ks = keyScore(A.key, B.key);
      const clash = ks < 0.5;
      let L = clash ? Math.min(bars, 8) : bars;
      let dur = 0;
      if (sync && barEff) {
        while (L >= 4 && L * barEff > availSec - 0.3) L = L / 2;
        if (L >= 4) dur = L * barEff;
      }
      let aligned = dur > 0;
      if (!dur) {
        L = 0;
        dur = availSec > 2.2 ? Math.min(8, availSec - 0.3) : Math.max(0.8, availSec - 0.1);
      }
      const start = cueOf(B, 'start');
      return {
        Ta, dur, bars: L, rB, sync, aligned, clash, forced: !!o.forceNow, outPos,
        bPos: start ? start.time : 0, barEff, keyScore: ks,
      };
    }

    /** plant de overgang daadwerkelijk in op de audio-klok */
    commit(plan, from, to) {
      const ctx = this.ctx;
      const { Ta, dur } = plan;
      from.freezeRateAt(Ta);

      // nieuwe track: nog stil (bas en rest dicht), start op Ta
      const now = ctx.currentTime;
      for (const g of [to.lowGain, to.highGain]) { g.gain.cancelScheduledValues(0); g.gain.setValueAtTime(0, now); }
      to.start(Ta, plan.bPos, plan.rB);

      // de rest (middentonen/hoge tonen) gaat met een equal-power crossfade
      to.highGain.gain.setValueCurveAtTime(CURVES.up, Ta, dur);
      from.highGain.gain.cancelScheduledValues(Ta);
      from.highGain.gain.setValueAtTime(1, Ta);
      from.highGain.gain.setValueCurveAtTime(CURVES.down, Ta, dur);

      // de bas wisselt in één keer, halverwege de overgang, binnen één beat
      const swap = Ta + dur / 2;
      const beat = plan.barEff && plan.aligned ? plan.barEff / 4 : Math.min(0.5, dur / 8);
      from.lowGain.gain.cancelScheduledValues(Ta);
      from.lowGain.gain.setValueAtTime(1, swap);
      from.lowGain.gain.linearRampToValueAtTime(0, swap + beat);
      to.lowGain.gain.setValueAtTime(0, swap);
      to.lowGain.gain.linearRampToValueAtTime(1, swap + beat);

      from.src.stop(Ta + dur + 0.1);
      from.stopAt = Ta + dur + 0.1;

      // na de mix glijdt de nieuwe track terug naar zijn eigen tempo
      if (plan.sync && Math.abs(plan.rB - 1) > 0.0005) {
        const t0 = Ta + dur;
        for (let i = 1; i <= RAMP_STEPS; i++) {
          to.addRateSeg(t0 + i * RAMP_STEP_SEC, plan.rB + (1 - plan.rB) * (i / RAMP_STEPS));
        }
      }

      this.pending = { from, to, Ta, end: Ta + dur, started: false, plan };
      this.emit('scheduled', { plan, track: to.track });
      this.emit('change');
    }

    /* ------------------------------------------------------------------ tick */
    tick() {
      const ctx = this.ctx, now = ctx.currentTime;
      if (this.userPaused) return;

      // opruimen van uitgefade decks
      for (const d of this.decks) {
        if (d.stopAt != null && now > d.stopAt + 0.2 && d !== this.cur) { d.clear(); this.emit('change'); }
      }
      // overgang gestart / afgerond
      const p = this.pending;
      if (p) {
        if (!p.started && now >= p.Ta) {
          p.started = true;
          this.cur = p.to;
          this.emit('start', { track: p.to.track });
          this.emit('change');
        }
        if (now >= p.end) { this.pending = null; this.emit('change'); }
      }

      const cur = this.cur;
      // niets aan het spelen, wel automix aan: begin met de wachtlijst
      if (!cur) {
        this.nextInfo = null;
        if (this.automix && !this.busy) {
          const next = this.getNext();
          if (next) this.playFresh(next);
        }
        return;
      }
      // track op natuurlijke wijze afgelopen zonder overgang
      if (cur.ended && !this.pending) {
        cur.clear();
        this.cur = null;
        this.emit('change');
        return;
      }
      if (this.pending) return;

      const next = this.getNext();
      if (!next) { this.nextInfo = null; return; }
      const idle = this.other(cur);
      if (idle.src) return; // wacht tot de vorige overgang is opgeruimd
      if (!(idle.track && idle.track.id === next.id && idle.buffer)) {
        if (idle.loadingId !== next.id) this.prepare(idle, next);
        this.nextInfo = null;
        return;
      }
      const plan = this.plan(cur, next, { bars: this.mixBars });
      this.nextInfo = { in: plan.Ta - now, plan };
      if (this.automix && plan.Ta - now <= LOOKAHEAD) {
        try { this.commit(plan, cur, idle); } catch (e) {
          idle.clear();
          this.emit('error', { track: next, message: 'Mixen mislukt: ' + (e && e.message ? e.message : e) });
          this.emit('failed', { track: next });
        }
      }
    }

    /* ----------------------------------------------------------------- state */
    state() {
      const now = this.ctx.currentTime;
      const p = this.pending;
      const decks = this.decks.map((d) => {
        let role = 'free';
        if (p && d === p.to) role = p.started ? 'live' : 'incoming';
        else if (p && d === p.from) role = p.started ? 'outgoing' : 'live';
        else if (d === this.cur) role = 'live';
        else if (d.loadingId) role = 'loading';
        else if (d.track && d.buffer) role = 'cued';
        const pos = d.track && d.src ? clamp(d.posAt(now), 0, d.track.duration) : 0;
        return { name: d.name, track: d.track, role, pos, rate: d.segs.length ? d.rateAt(now) : 1, playing: d.playing };
      });
      let mix = null;
      if (p) {
        const progress = clamp((now - p.Ta) / (p.end - p.Ta), 0, 1);
        mix = { from: this.decks.indexOf(p.from), to: this.decks.indexOf(p.to), progress, started: p.started, startsIn: p.Ta - now, plan: p.plan };
      }
      return { decks, mix, nextIn: this.nextInfo ? this.nextInfo.in : null, paused: this.userPaused, automix: this.automix };
    }
  }

  return { Engine, Deck, LOOKAHEAD };
});
