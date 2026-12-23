import test from 'node:test';
import assert from 'node:assert/strict';

// The seal trainer keeps its recordings in the browser.
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
const { SealTrainer, SealStabilizer, SequenceEngine, classifyRules, featurize } = await import('../js/seals.js');
const { SEALS, SEAL_RULES, JUTSUS } = await import('../js/config.js');

const SIZE = 130;
const recording = (v) => Array.from({ length: SIZE }, (_, i) => v + (i % 3) * 0.01);

test('every jutsu is made of seals that exist', () => {
  const ids = new Set(SEALS.map((s) => s.id));
  for (const j of JUTSUS) for (const s of j.seals) assert.ok(ids.has(s), `${j.id} uses ${s}`);
  for (const s of Object.values(SEAL_RULES)) assert.ok(ids.has(s), `a hand shape gives ${s}`);
});

test('making its seals in order casts each jutsu', () => {
  for (const j of JUTSUS.filter((x) => x.seals.length)) {
    const e = new SequenceEngine();
    e.lenient = false;
    let cast = null;
    j.seals.forEach((s, i) => {
      cast = e.push(s, 1000 + i * 500) || cast;
    });
    assert.ok(cast, `${j.id} is cast`);
    assert.deepEqual(cast.seals.slice(-1), j.seals.slice(-1));
  }
});

test('waiting too long starts the seals over', () => {
  const j = JUTSUS.filter((x) => x.seals.length > 1).sort((a, b) => b.seals.length - a.seals.length)[0];
  const e = new SequenceEngine();
  j.seals.slice(0, -1).forEach((s, i) => e.push(s, 1000 + i));
  assert.notEqual(e.push(j.seals.at(-1), 1000 + e.timeout * 2)?.id, j.id);
});

test('a seal counts once while it is held, and again after letting go', () => {
  const s = new SealStabilizer();
  let now = 0;
  const show = (label, ms) => {
    const got = [];
    for (const end = now + ms; now < end; now += 33) {
      const r = s.update(label, now);
      if (r) got.push(r);
    }
    return got;
  };
  const seal = SEALS[0].id;
  assert.deepEqual(show(seal, 100), [], 'a glimpse is not enough');
  assert.deepEqual(show(seal, 2000), [seal]);
  show(null, 900);
  assert.deepEqual(show(seal, 900), [seal]);
});

test('two hands close together make a seal, far apart they do not', () => {
  const [pair, seal] = Object.entries(SEAL_RULES)[0],
    [a, b] = pair.split('+');
  const hand = (token, x) => ({ token, size: 100, palm: { x, y: 0 } });
  assert.equal(classifyRules([hand(a, 0), hand(b, 120)]), seal);
  assert.equal(classifyRules([hand(a, 0), hand(b, 900)]), null);
  assert.equal(classifyRules([hand(a, 0)]), null);
});

test('hands are read the same wherever they are and however large', () => {
  const hand = (x, k) => ({
    size: 100 * k,
    screenW: 1280,
    palm: { x, y: 300 },
    pts: Array.from({ length: 21 }, (_, i) => ({ x: x + i * 4 * k, y: 300 + (i % 5) * 9 * k, z: 0 })),
  });
  const f = featurize([hand(200, 1)]);
  assert.equal(f.length, SIZE);
  featurize([hand(300, 2)]).forEach((v, i) => assert.ok(Math.abs(v - f[i]) < 1e-5));
  assert.equal(featurize([]), null);
});

test('a file of recordings is cleaned before it is used, and a wrong file changes nothing', () => {
  const t = new SealTrainer(),
    seal = SEALS[0].id;
  t.import(JSON.stringify({ [seal]: [recording(1), recording(1), [1, 2, 3], recording('x')], notASeal: [recording(1)] }));
  assert.equal(t.count(seal), 2);
  assert.deepEqual(t.trainedIds, [seal]);
  for (const wrong of ['{}', '[]', '{"idle":[[1]]}', 'not json']) assert.throws(() => t.import(wrong));
  assert.equal(t.count(seal), 2);
  assert.equal(new SealTrainer().count(seal), 2, 'and it is still there next time');
});
