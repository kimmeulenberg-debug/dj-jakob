/* Draai met: node analyzer/test/run-tests.js */
'use strict';
const assert = require('assert');
const DJ = require('../dj-core.js');
const { synth, CLUB } = require('./synth.js');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '\n     ', e.message); failed++; }
}
const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg || ''} verwacht ${b}±${tol}, kreeg ${a}`);

console.log('Camelot-regels');
test('8A → 8A, 7A, 9A, 8B zijn veilig', () => {
  const keys = DJ.compatibleKeys('8A').map((k) => k.camelot).sort();
  assert.deepStrictEqual(keys, ['7A', '8A', '8B', '9A']);
});
test('wiel loopt rond (12A → 1A, 1B → 12B)', () => {
  assert(DJ.compatibleKeys('12A').some((k) => k.camelot === '1A'));
  assert(DJ.compatibleKeys('1B').some((k) => k.camelot === '12B'));
});
test('8A → 12A is geen harmonische keuze', () => assert(DJ.keyCompat('8A', '12A').score < 0.3));
test('keyInfo: A mineur = 8A, C majeur = 8B, F# mineur = 11A', () => {
  assert.strictEqual(DJ.keyInfo(9, 'minor').camelot, '8A');
  assert.strictEqual(DJ.keyInfo(0, 'major').camelot, '8B');
  assert.strictEqual(DJ.keyInfo(6, 'minor').camelot, '11A');
});
test('bpmCompat: 124 → 126 ok, 124 → 140 niet', () => {
  assert(DJ.bpmCompat(124, 126).score >= 0.8);
  assert(DJ.bpmCompat(124, 140).score < 0.1);
});

console.log('Analyse van synthetische tracks');
const cases = [
  { name: 'A mineur, 124 BPM', opts: { bpm: 124, prog: 'Am' }, key: '8A' },
  { name: 'C majeur, 128 BPM', opts: { bpm: 128, prog: 'C' }, key: '8B' },
  { name: 'F# mineur, 118 BPM', opts: { bpm: 118, prog: 'Fsm' }, key: '11A' },
  { name: 'A mineur, 140 BPM', opts: { bpm: 140, prog: 'Am' }, key: '8A' },
  { name: 'A mineur, 124 BPM, +30 cent verstemd', opts: { bpm: 124, prog: 'Am', detuneCents: 30 }, key: '8A' },
];
for (const c of cases) {
  const t = synth({ ...c.opts, sections: CLUB });
  const t0 = Date.now();
  const r = DJ.analyze(t.samples, t.sr);
  const ms = Date.now() - t0;
  console.log(`   [${c.name}] key=${r.key.camelot} (${r.key.name}, ${r.keyConfidence}%) bpm=${r.bpm} energy=${r.energy} ${ms}ms`);
  test(`${c.name}: key ${c.key}`, () => assert.strictEqual(r.key.camelot, c.key));
  test(`${c.name}: BPM ±0.1`, () => near(r.bpm, c.opts.bpm, 0.1, 'bpm'));
  test(`${c.name}: grid-start ±40 ms`, () => near(r.grid.t0, 0, 0.04, 't0'));
}

console.log('Cue points (clubtrack, 124 BPM)');
{
  const t = synth({ bpm: 124, prog: 'Am', sections: CLUB });
  const r = DJ.analyze(t.samples, t.sr);
  const bar = 60 / 124 * 4;
  const byType = (ty) => r.cues.filter((c) => c.type === ty);
  console.log('   cues:', r.cues.map((c) => `${c.label}@bar${c.bar}`).join(', '));
  test('Start op maat 0', () => near(byType('start')[0].bar, 0, 0, 'start'));
  test('Intro einde op maat 8', () => near(byType('intro_end')[0].bar, 8, 1));
  test('Breakdown op maat 40', () => near(byType('breakdown')[0].bar, 40, 1));
  test('Drop op maat 56', () => near(byType('drop')[0].bar, 56, 1));
  test('Mix-out op maat 88', () => near(byType('mix_out')[0].bar, 88, 1));
  test('cue-tijden kloppen met maatlengte (±50 ms)', () => {
    near(byType('drop')[0].time, 56 * bar, 0.05, 'drop tijd');
    near(byType('mix_out')[0].time, 88 * bar, 0.05, 'mix-out tijd');
  });
}
{
  // track met stilte vooraf: muziek begint na 2,1 s → start-cue moet daar op landen
  const t = synth({ bpm: 126, prog: 'Am', sections: CLUB, startOffsetSec: 2.1 });
  const r = DJ.analyze(t.samples, t.sr);
  test('stilte vooraf: grid-start ≈ 2,1 s', () => near(r.grid.t0, 2.1, 0.06, 't0'));
}
{
  const t = synth({ bpm: 124, prog: 'Am', sections: CLUB });
  const r = DJ.analyze(t.samples, t.sr, { bpmHint: 62 * 2 });
  test('BPM-hint 124 geeft 124', () => near(r.bpm, 124, 0.1));
}
test('te korte track geeft duidelijke fout', () => {
  assert.throws(() => DJ.analyze(new Float32Array(22050 * 5), 22050), /te kort/);
});

console.log('Setplanner');
{
  const lib = [];
  const keys = ['8A', '9A', '7A', '8B', '10A', '3B', '5A', '9B', '8A', '9A', '10B', '7B', '6A', '11A'];
  keys.forEach((k, i) => lib.push({ id: i, key: { camelot: k, ...DJ.parseCamelot(k) }, bpm: 122 + (i % 5), energy: 2 + (i % 8) }));
  const set = DJ.buildSet(lib, { length: 8, curve: 'opbouw' });
  test('set heeft gevraagde lengte, geen dubbele tracks', () => {
    assert.strictEqual(set.length, 8);
    assert.strictEqual(new Set(set.map((s) => s.id)).size, 8);
  });
  test('alle overgangen zijn harmonisch (score ≥ 0.5)', () => {
    for (const s of set.slice(1)) assert(s.key.score >= 0.5, `${s.key.label}`);
  });
  const next = DJ.suggestNext(lib[0], lib, { limit: 3 });
  test('suggestNext geeft beste match eerst', () => assert(next[0].score >= next[2].score && next[0].key.score >= 0.85));
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
process.exit(failed ? 1 : 0);
