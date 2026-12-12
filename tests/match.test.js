import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contestOutcome, contestArena, contestState, contestUpdate, contestScore } from '../src/contest.js';
import { royaleState, royaleUpdate, royaleRanks, royalePoints, royaleLayout } from '../src/royale.js';
import { craceOutcome, playRoyale, boutOutcome, playMatch, playMatches, standings, roundRobinPairs, normalizeFighter, boutJob, JUDGE_MARGIN, raceOutcome } from '../src/match.js';
import { SAMPLES } from '../src/samples.js';
import { motorJoints, normalize } from '../src/model/creature.js';
import { evaluate, Simulation } from '../src/physics/simulate.js';
import { bodyLength } from '../src/physics/build.js';
import { SAMPLES3D } from '../src/3d/samples3d.js';
import { motorJoints as mj3, normalize3d } from '../src/3d/creature3d.js';
import { initPhysics, Simulation3D, evaluate3dSync, bodyLength3d } from '../src/3d/physics3d.js';
import { randomGenome } from '../src/ga/ga.js';
import { Rng } from '../src/rng.js';

const fighter = (c, seed, name = c.name, mj = motorJoints) => ({ name, creature: c, genome: randomGenome(mj(c).length, new Rng(seed)), strength: 1 });
const runSync2d = async (jobs) => jobs.map((j) => evaluate(j.creature, j.genome, j.options));

test('1 本の結果：押し出し・転倒・同時・判定', () => {
  assert.deepEqual(boutOutcome({ duel: 'win', duelHow: 'out' }), { result: 'win', how: 'out' });
  assert.deepEqual(boutOutcome({ duel: 'lose', duelHow: 'down' }), { result: 'lose', how: 'down' });
  assert.deepEqual(boutOutcome({ duel: 'draw' }), { result: 'draw', how: 'both' });
  assert.deepEqual(boutOutcome({ duel: null, duelEdge: 0.3 }), { result: 'win', how: 'judge' });
  assert.deepEqual(boutOutcome({ duel: null, duelEdge: -0.3 }), { result: 'lose', how: 'judge' });
  assert.deepEqual(boutOutcome({ duel: null, duelEdge: JUDGE_MARGIN / 2 }), { result: 'draw', how: 'draw' });
  assert.equal(boutOutcome({ exploded: true, duel: 'win' }).result, 'draw');
});

test('2 本勝負：左右を入れ替え、1 勝 1 敗なら延長の 3 本目（間合いを広げ、時間 1.5 倍）', async () => {
  const a = { name: 'a' };
  const b = { name: 'b' };
  const seen = [];
  // いつも左が押し出しで勝つ → 1 勝 1 敗 → 3 本目は青が左なので青の勝ち
  const fake = async (jobs) => jobs.map((j) => (seen.push(j), { duel: 'win', duelHow: 'out', steps: 60 }));
  const r = await playMatch(a, b, { duration: 10 }, fake);
  assert.equal(r.bouts.length, 3);
  assert.deepEqual(r.bouts.map((x) => x.left), ['a', 'b', 'a']);
  assert.deepEqual(r.bouts.map((x) => x.winner), ['a', 'b', 'a']);
  assert.equal(seen[2].options.spacing, 2);
  assert.equal(seen[2].options.duration, 15);
  assert.equal(r.winner, 'a');
  // 2 本とも同じ側が勝てば延長なし
  // 1 本目は左（青）の勝ち、2 本目は左（赤）の負け → 青の 2 勝
  const r2 = await playMatch(a, b, {}, async (jobs) => jobs.map((_, k) => ({ duel: k === 0 ? 'win' : 'lose', duelHow: 'down', steps: 1 })));
  assert.equal(r2.bouts.length, 2);
  assert.equal(r2.winner, 'a');
  // 延長も引き分けなら引き分け
  const r3 = await playMatch(a, b, {}, async (jobs) => jobs.map(() => ({ duel: null, duelEdge: 0, steps: 600 })));
  assert.equal(r3.bouts.length, 3);
  assert.equal(r3.winner, null);
});

test('取組は左の選手の体・筋力と、右の選手の体・遺伝子・筋力で組む', () => {
  const L = { creature: { id: 'L' }, genome: [1], strength: 0.5 };
  const R = { creature: { id: 'R' }, genome: [2], strength: 2 };
  const j = boutJob(L, R, { env: 'water', duration: 7, spacing: 2 });
  assert.equal(j.creature, L.creature);
  assert.deepEqual(j.options, { objective: 'duel', duration: 7, env: 'water', spacing: 2, strength: 0.5, opponent: [2], oppCreature: R.creature, oppStrength: 2 });
});

test('順位表：勝ち点 → 直接対決 → きれいな勝ち', () => {
  const fs = ['A', 'B', 'C'].map((name) => ({ name }));
  const win = (w, how = 'out') => ({ winner: w, bouts: [{ winner: w, how }] });
  const matches = [
    { i: 0, j: 1, result: win('b') }, // B > A
    { i: 0, j: 2, result: win('a', 'judge') }, // A > C（判定）
    { i: 1, j: 2, result: win('b') }, // C > B
  ];
  // 3 人とも 3 点の 3 すくみ。直接対決も同じなので、きれいな勝ち（B・C は 1、A は判定勝ちのみ）→ 名前
  const rows = standings(fs, matches);
  assert.deepEqual(rows.map((r) => r.points), [3, 3, 3]);
  assert.deepEqual(rows.map((r) => r.name), ['B', 'C', 'A']);
  const two = standings(fs.slice(0, 2), [{ i: 0, j: 1, result: { winner: null, bouts: [] } }]);
  assert.deepEqual(two.map((r) => [r.points, r.rank]), [[1, 1], [1, 1]]);
  assert.equal(roundRobinPairs(4).length, 6);
});

test('選手データの確認：遺伝子が体と合わなければ例外', () => {
  const kit = { normalize, motorCount: (c) => motorJoints(c).length, dim: '2d' };
  const f = fighter(SAMPLES[0], 1);
  const ok = normalizeFighter({ ...f, strength: 1.5, objective: 'jump' }, kit);
  assert.equal(ok.strength, 1.5);
  assert.equal(ok.objective, 'jump');
  assert.throws(() => normalizeFighter({ ...f, genome: f.genome.slice(1) }, kit), /遺伝子/);
  assert.throws(() => normalizeFighter({ ...f, genome: f.genome.map(() => NaN) }, kit), /遺伝子/);
});

test('違う体どうしで対決できる（2D）：土俵は大きい方の体長 × 2、重ならずに置く', async () => {
  const a = fighter(SAMPLES[0], 1);
  const b = fighter(SAMPLES[2], 2);
  const s = new Simulation(a.creature, a.genome, boutJob(a, b, { env: 'normal', duration: 3 }).options);
  assert.ok(Math.abs(s.built.arena.ring - Math.max(1.5, 2 * Math.max(bodyLength(a.creature), bodyLength(b.creature)))) < 1e-9);
  const xsA = s.built.bones.map((x) => x.body.getPosition().x);
  const xsB = s.built.opp.bones.map((x) => x.body.getPosition().x);
  assert.ok(Math.max(...xsA) < Math.min(...xsB));
  assert.equal(s.oppGenes.length, motorJoints(b.creature).length);
  const ms = await playMatches([a, b, fighter(SAMPLES[1], 3)], roundRobinPairs(3), { duration: 3 }, runSync2d);
  assert.equal(ms.length, 3);
  for (const m of ms) assert.ok(m.result.bouts.length >= 2);
  // 同じ条件なら同じ結果
  const again = await playMatches([a, b, fighter(SAMPLES[1], 3)], roundRobinPairs(3), { duration: 3 }, runSync2d);
  assert.deepEqual(again.map((m) => m.result), ms.map((m) => m.result));
});

test('違う体どうしで対決できる（3D）', async () => {
  await initPhysics();
  const a = fighter(SAMPLES3D[0], 1, 'q', mj3);
  const b = fighter(SAMPLES3D[3], 2, 'h', mj3);
  const s = new Simulation3D(a.creature, a.genome, boutJob(a, b, { env: 'normal', duration: 2 }).options);
  assert.ok(Math.abs(s.built.arena.ring - Math.max(1.5, 2 * Math.max(bodyLength3d(a.creature), bodyLength3d(b.creature)))) < 1e-9);
  const ca = s.centerOfMass();
  const cb = s.centerOfMass(s.built.opp.bodyList);
  assert.ok(ca.x < 0 && cb.x > 0);
  s.dispose();
  const r = await playMatch(a, b, { duration: 2 }, async (jobs) => jobs.map((j) => evaluate3dSync(j.creature, j.genome, j.options)));
  assert.ok(r.bouts.length >= 2);
  const kit = { normalize: normalize3d, motorCount: (c) => mj3(c).length, dim: '3d' };
  assert.equal(normalizeFighter(a, kit).genome.length, a.genome.length);
});

test('順位表：勝ち点が同じ 2 人は、きれいな勝ちの数より直接対決が先', () => {
  const fs = ['A', 'B', 'C', 'D'].map((name) => ({ name }));
  const w = (x, how) => ({ winner: x, bouts: [{ winner: x, how }] });
  const rows = standings(fs, [
    { i: 0, j: 1, result: w('b', 'judge') }, // B > A（判定）
    { i: 0, j: 2, result: w('a', 'out') }, // A > C
    { i: 0, j: 3, result: w('a', 'out') }, // A > D
    { i: 1, j: 2, result: w('b', 'out') }, // C > B
    { i: 1, j: 3, result: w('a', 'judge') }, // B > D（判定）
    { i: 2, j: 3, result: { winner: null, bouts: [] } },
  ]);
  // A・B は 6 点。きれいな勝ちは A が多いが、直接対決で B が上
  assert.deepEqual(rows.map((r) => [r.name, r.points, r.rank]), [['B', 6, 1], ['A', 6, 2], ['C', 4, 3], ['D', 1, 4]]);
});

test('サッカー：前半・後半の合計得点、同点なら延長（先に 1 点）', async () => {
  const a = { name: 'a' };
  const b = { name: 'b' };
  const seen = [];
  // いつも左が 2 点、右が 1 点 → 合計 3−3 → 延長は青が左で 1−0
  const fake = async (jobs) => jobs.map((j) => (seen.push(j), j.options.goldenGoal
    ? { goals: { a: 1, b: 0 }, goalLog: [{ step: 30, side: 'a' }], steps: 30 }
    : { goals: { a: 2, b: 1 }, goalLog: [], steps: 1200 }));
  const [m] = await playMatches([a, b], [[0, 1]], { mode: 'football', duration: 20 }, fake);
  assert.equal(seen[0].options.objective, 'football');
  assert.equal(m.result.bouts.length, 3);
  assert.deepEqual(m.result.bouts[1].goals, { a: 1, b: 2 });
  assert.equal(seen[2].options.goldenGoal, true);
  assert.equal(seen[2].options.duration, 30);
  assert.equal(m.result.winner, 'a');
  assert.deepEqual(m.result.tb, { a: 0, b: 0 }); // 延長の点は得失点差に数えない
});

test('レース：先にゴールした方、どちらもゴールしなければ距離で判定', async () => {
  assert.deepEqual(raceOutcome({ finishAt: 100, steps: 100 }, { finishAt: 120, steps: 120 }), { winner: 'a', how: 'finish', at: 100 });
  assert.equal(raceOutcome({ finishAt: -1, distance: 9 }, { finishAt: 300, distance: 15 }).winner, 'b');
  assert.equal(raceOutcome({ finishAt: 100, exploded: true }, { finishAt: -1, distance: 1 }).winner, 'b');
  assert.equal(raceOutcome({ finishAt: -1, distance: 5 }, { finishAt: -1, distance: 3 }).winner, 'a');
  assert.equal(raceOutcome({ finishAt: -1, distance: 5 }, { finishAt: -1, distance: 5.01 }).winner, null);
  const fake = async (jobs) => jobs.map((j) => ({ finishAt: -1, distance: j.creature === 'A' ? 4 : 2, steps: 1800 }));
  const ms = await playMatches([{ name: 'a', creature: 'A' }, { name: 'b', creature: 'B' }], [[0, 1]], { mode: 'race', duration: 30, course: 'slope' }, fake);
  assert.equal(ms[0].result.winner, 'a');
  assert.equal(ms[0].result.bouts[0].course, 'slope');
});

test('サッカーとレースが実際の物理で最後まで動く（2D）', async () => {
  const f = [fighter(SAMPLES[0], 1, 'x'), fighter(SAMPLES[1], 2, 'y')];
  for (const mode of ['football', 'race']) {
    const ms = await playMatches(f, [[0, 1]], { mode, duration: 3 }, runSync2d);
    assert.ok(ms[0].result.bouts.length >= 1, mode);
    const rows = standings(f, ms);
    assert.equal(rows.length, 2);
  }
});

test('綱引き・ヒル・陣取り：1 本の勝ち負けの決め方', () => {
  const dt = 1 / 60;
  const r = (contest) => ({ contest });
  const base = { result: null, at: -1, edge: 0, kingA: 0, kingB: 0, balls: { a: 0, b: 0 }, mid: 0 };
  assert.deepEqual(contestOutcome('tug', r({ ...base, result: 'win', at: 100 }), dt), { result: 'win', how: 'pull' });
  assert.deepEqual(contestOutcome('tug', r({ ...base, edge: -0.3 }), dt), { result: 'lose', how: 'judge' });
  assert.deepEqual(contestOutcome('tug', r({ ...base, edge: 0.01 }), dt), { result: 'draw', how: 'draw' });
  assert.deepEqual(contestOutcome('hill', r({ ...base, kingA: 120, kingB: 30 }), dt), { result: 'win', how: 'king' });
  // 王様の時間の差が小さいときは近さで判定
  assert.deepEqual(contestOutcome('hill', r({ ...base, kingA: 10, kingB: 5, edge: -0.2 }), dt), { result: 'lose', how: 'judge' });
  assert.deepEqual(contestOutcome('territory', r({ ...base, balls: { a: 2, b: 0 } }), dt), { result: 'win', how: 'balls' });
  assert.deepEqual(contestOutcome('territory', r({ ...base, balls: { a: 1, b: 1 }, edge: 0.2 }), dt), { result: 'win', how: 'judge' });
  assert.deepEqual(contestOutcome('territory', { exploded: true, contest: base }, dt), { result: 'draw', how: 'draw' });
});

test('綱引き・ヒル・陣取り：記録と点数', () => {
  const tug = contestArena('tug', 1, 0.6, '2d');
  const st = contestState();
  contestUpdate(st, 'tug', { mid: -0.2 }, tug, 1);
  assert.equal(st.result, null);
  assert.ok(contestScore(st, 'tug', 600) > 0);
  contestUpdate(st, 'tug', { mid: -tug.tug.D }, tug, 2);
  assert.equal(st.result, 'win');
  assert.ok(contestScore(st, 'tug', 600) > 19);
  const hill = contestArena('hill', 1, 0.6, '2d');
  const sh = contestState();
  for (let i = 1; i <= 10; i++) contestUpdate(sh, 'hill', { a: { r: 0.1, on: true }, b: { r: 0.05, on: i > 5 } }, hill, i);
  assert.equal(sh.kingA, 5);
  assert.equal(sh.kingB, 5);
  const ter = contestArena('territory', 1, 0.6, '2d');
  assert.equal(ter.props.length, 2);
  assert.ok(ter.props[0].x < 0 && ter.props[1].x > 0);
  const tt = contestState();
  contestUpdate(tt, 'territory', { balls: [0.3, 0.5] }, ter, 1);
  assert.deepEqual(tt.balls, { a: 2, b: 0 });
  assert.ok(contestScore(tt, 'territory', 10) > 10);
});

test('綱引き・ヒル・陣取りが実際の物理で最後まで動く（2D・3D）', async () => {
  const f = [fighter(SAMPLES[0], 1, 'x'), fighter(SAMPLES[1], 2, 'y')];
  const f3 = [SAMPLES3D[0], SAMPLES3D[1]].map((c, k) => ({ name: c.name + k, creature: c, genome: randomGenome(mj3(c).length, new Rng(5 + k)), strength: 1 }));
  const run3 = async (jobs) => jobs.map((j) => evaluate3dSync(j.creature, j.genome, j.options));
  for (const mode of ['tug', 'hill', 'territory']) {
    const ms = await playMatches(f, [[0, 1]], { mode, duration: 3 }, runSync2d);
    assert.ok(ms[0].result.bouts.length >= 2, mode);
    assert.ok(ms[0].result.bouts.every((b) => b.contest), mode);
    const m3 = await playMatches(f3, [[0, 1]], { mode, duration: 2 }, run3);
    assert.ok(m3[0].result.bouts.length >= 2, mode);
  }
  // 綱引きは背中合わせで、綱でつながっている
  const sim = new Simulation(SAMPLES[0], f[0].genome, { objective: 'tug', duration: 1, opponent: f[0].genome });
  assert.ok(sim.built.rope);
  assert.ok(sim.centerOfMass().x < 0 && sim.centerOfMass(sim.built.opp.bones).x > 0);
});

test('障害物レース（2 体同時）：同じ世界で走り、先にゴールした方の勝ち', async () => {
  assert.deepEqual(craceOutcome({ finishAt: 100, oppFinishAt: -1, distance: 15, oppDistance: 9, steps: 100 }), { result: 'win', how: 'finish' });
  assert.deepEqual(craceOutcome({ finishAt: -1, oppFinishAt: -1, distance: 3, oppDistance: 5, steps: 600 }), { result: 'lose', how: 'judge' });
  assert.deepEqual(craceOutcome({ finishAt: -1, oppFinishAt: -1, distance: 3, oppDistance: 3, steps: 600 }), { result: 'draw', how: 'draw' });
  const f = [fighter(SAMPLES[0], 1, 'x'), fighter(SAMPLES[1], 2, 'y')];
  const ms = await playMatches(f, [[0, 1]], { mode: 'crace', duration: 3, course: 'hurdles' }, runSync2d);
  const bt = ms[0].result.bouts;
  assert.ok(bt.length >= 2);
  assert.ok(bt.every((b) => b.race && b.course === 'hurdles'));
  // 2D は A が前、B が後ろ（同じ世界）
  const sim = new Simulation(SAMPLES[0], f[0].genome, { objective: 'crace', duration: 1, opponent: f[1].genome, oppCreature: SAMPLES[1] });
  assert.ok(sim.built.opp && sim.built.opp.world === sim.built.world);
  assert.ok(sim.centerOfMass(sim.built.opp.bones).x < sim.centerOfMass().x);
  const r3 = evaluate3dSync(SAMPLES3D[0], randomGenome(mj3(SAMPLES3D[0]).length, new Rng(1)), { objective: 'crace', duration: 1, opponent: randomGenome(mj3(SAMPLES3D[0]).length, new Rng(2)) });
  assert.ok(Number.isFinite(r3.oppDistance));
});

test('バトルロイヤル：順位（あとまで残った方が上、残った体は中心に近い順）と点', () => {
  const st = royaleState(4);
  royaleUpdate(st, [{ d: 0.5 }, { d: 3 }, { d: 0.2 }, { d: 0.1, down: true }], 2, 10);
  assert.deepEqual(st.out, [-1, 10, -1, 10]);
  royaleUpdate(st, [{ d: 0.5 }, { d: 3 }, { d: 0.2 }, { d: 0.1 }], 2, 11);
  const ranks = royaleRanks(st, 2);
  assert.deepEqual(ranks, [2, 3, 1, 3]);
  assert.deepEqual(royalePoints(ranks), [2, 0, 3, 0]);
  const two = royaleLayout([1, 1, 1], '2d');
  assert.equal(two.slots.length, 3);
  assert.ok(!two.slots[0].mirror && two.slots[2].mirror);
  assert.equal(royaleLayout([0.5, 0.5, 0.5, 0.5], '3d').slots.length, 4);
});

test('バトルロイヤルが実際の物理で最後まで動く（2D・3D）、立ち位置をずらして人数ぶん戦う', async () => {
  const f = [0, 1, 2].map((k) => fighter(SAMPLES[k % 2], 10 + k, `p${k}`));
  const res = await playRoyale(f, { duration: 2 }, runSync2d);
  assert.equal(res.rounds.length, 3);
  assert.deepEqual(res.rounds[1].slots, [1, 2, 0]);
  assert.equal(res.rows.reduce((s, r) => s + r.points, 0) <= 3 * 3, true);
  await assert.rejects(playRoyale(f.slice(0, 2), { duration: 1 }, runSync2d));
  const f3 = [0, 1, 2, 3].map((k) => ({ name: `q${k}`, creature: SAMPLES3D[0], genome: randomGenome(mj3(SAMPLES3D[0]).length, new Rng(k)), strength: 1 }));
  const run3 = async (jobs) => jobs.map((j) => evaluate3dSync(j.creature, j.genome, j.options));
  const r3 = await playRoyale(f3, { duration: 1 }, run3);
  assert.equal(r3.rounds.length, 4);
  assert.ok(r3.rounds.every((rd) => rd.ranks.length === 4 && !rd.exploded));
});
