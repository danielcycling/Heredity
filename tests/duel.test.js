import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLES } from '../src/samples.js';
import { motorJoints } from '../src/model/creature.js';
import { Simulation, evaluate } from '../src/physics/simulate.js';
import { SAMPLES3D } from '../src/3d/samples3d.js';
import { motorJoints as motorJoints3d } from '../src/3d/creature3d.js';
import { initPhysics, Simulation3D, evaluate3dSync } from '../src/3d/physics3d.js';
import { GeneticAlgorithm, randomGenome } from '../src/ga/ga.js';
import { Rng } from '../src/rng.js';
import { SPARRING, scarecrowCandidates, stillGenome, createScarecrow, pickOpponents, cleanScarecrow } from '../src/ga/sparring.js';

before(async () => {
  await initPhysics();
});

const q = SAMPLES[0];
const q3 = SAMPLES3D[0];
const still = (n) => Array(n * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));

test('2 体は土俵の中心をはさんで左右対称に、離れて置かれる（2D・3D）', () => {
  const s = new Simulation(q, still(motorJoints(q).length), { objective: 'duel' });
  const a = s.centerOfMass();
  const b = s.centerOfMass(s.built.opp.bones);
  assert.ok(a.x < 0 && b.x > 0 && Math.abs(a.x + b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6);
  assert.ok(Math.abs(a.x) < s.built.arena.ring);
  // 体どうしは重ならない（A のいちばん前より B のいちばん後ろが右）
  const xsA = s.built.bones.map((x) => x.body.getPosition().x);
  const xsB = s.built.opp.bones.map((x) => x.body.getPosition().x);
  assert.ok(Math.max(...xsA) < Math.min(...xsB));

  const s3 = new Simulation3D(q3, still(motorJoints3d(q3).length), { objective: 'duel' });
  const a3 = s3.centerOfMass();
  const b3 = s3.centerOfMass(s3.built.opp.bodyList);
  assert.ok(a3.x < 0 && Math.abs(a3.x + b3.x) < 1e-6 && Math.abs(a3.z + b3.z) < 1e-6);
  s3.dispose();
});

test('同じ遺伝子どうしなら、最初は左右対称に動く（3D は x・z 軸の関節の向きも反転）', () => {
  const n = motorJoints3d(q3).length;
  const g = Array.from({ length: n * 3 }, (_, i) => [0.8, 0.7, 1.3][i % 3]);
  const s = new Simulation3D(q3, g, { objective: 'duel', opponent: g });
  for (let i = 0; i < 15; i++) s.step();
  const a = s.centerOfMass();
  const b = s.centerOfMass(s.built.opp.bodyList);
  assert.ok(Math.abs(a.x + b.x) < 0.005 && Math.abs(a.y - b.y) < 0.005 && Math.abs(a.z + b.z) < 0.005, `${a.x + b.x} ${a.y - b.y} ${a.z + b.z}`);
  s.dispose();
});

test('2 体はぶつかり合う（2D・3D）', () => {
  const s = new Simulation(q, still(motorJoints(q).length), { objective: 'duel', duration: 2 });
  s.step();
  for (const { body } of s.built.opp.bones) body.setLinearVelocity({ x: -6, y: 0 });
  s.run();
  assert.ok(s.centerOfMass().x < -3, `押されて左へ: ${s.centerOfMass().x}`);

  const s3 = new Simulation3D(q3, still(motorJoints3d(q3).length), { objective: 'duel', duration: 2 });
  const x0 = s3.centerOfMass().x;
  s3.step();
  for (const body of s3.built.opp.bodyList) body.setLinvel({ x: -5, y: 0, z: 0 }, true);
  for (let i = 0; i < 30; i++) s3.step();
  assert.ok(s3.centerOfMass().x < x0 - 0.2, `押されて左へ: ${s3.centerOfMass().x}`);
  s3.dispose();
});

test('相手を土俵の外へ出せば勝ち（10 点以上）、自分が出れば負け', () => {
  const n = motorJoints(q).length;
  const win = new Simulation(q, still(n), { objective: 'duel', duration: 3 });
  win.step();
  for (const { body } of win.built.opp.bones) body.setPosition({ x: body.getPosition().x + 30, y: body.getPosition().y });
  const r = win.run();
  assert.equal(r.duel, 'win');
  assert.ok(r.fitness >= 10);

  const lose = new Simulation(q, still(n), { objective: 'duel', duration: 3 });
  lose.step();
  for (const { body } of lose.built.bones) body.setPosition({ x: body.getPosition().x - 30, y: body.getPosition().y });
  const r2 = lose.run();
  assert.equal(r2.duel, 'lose');
  assert.ok(r2.fitness <= -10);
});

test('相手の一覧と戦った平均が適応度（2D・3D）', () => {
  const n = motorJoints(q).length;
  const rng = new Rng(3);
  const g = randomGenome(n, rng);
  const opps = [randomGenome(n, rng), randomGenome(n, rng)];
  const each = opps.map((opponent) => evaluate(q, g, { objective: 'duel', opponent, duration: 3 }).fitness);
  const avg = evaluate(q, g, { objective: 'duel', opponents: opps, duration: 3 });
  assert.ok(Math.abs(avg.fitness - (each[0] + each[1]) / 2) < 1e-9);

  const n3 = motorJoints3d(q3).length;
  const g3 = randomGenome(n3, rng);
  const o3 = [randomGenome(n3, rng), randomGenome(n3, rng)];
  const e3 = o3.map((opponent) => evaluate3dSync(q3, g3, { objective: 'duel', opponent, duration: 2 }).fitness);
  const a3 = evaluate3dSync(q3, g3, { objective: 'duel', opponents: o3, duration: 2 });
  assert.ok(Math.abs(a3.fitness - (e3[0] + e3[1]) / 2) < 1e-9);
});

test('かかし：大きく動く候補のうち、動かない体を一番押せたものを選ぶ', async () => {
  const n = motorJoints(q).length;
  const cands = scarecrowCandidates(n, 5);
  assert.equal(cands.length, SPARRING.candidates);
  for (const g of cands) for (let i = 0; i < g.length; i += 3) assert.ok(g[i] >= SPARRING.minAmplitude && g[i] <= 1);
  assert.deepEqual(scarecrowCandidates(n, 5), cands); // 同じシードなら同じ
  const sc = await createScarecrow(n, 5, async (gs, opp) => {
    assert.deepEqual(opp, stillGenome(n));
    return gs.map((_, k) => (k === 7 ? 3 : 0));
  });
  assert.deepEqual(sc, cands[7]);
  assert.equal(cleanScarecrow(sc, n), sc);
  assert.equal(cleanScarecrow([1, 2], n), null);
  assert.equal(cleanScarecrow(null, n), null);
});

test('かかしは動かない相手を押せる（実際の物理で）', async () => {
  const n = motorJoints(q).length;
  const sc = await createScarecrow(n, 1, async (gs, opponent) => gs.map((g) => evaluate(q, g, { objective: 'duel', opponent }).fitness));
  assert.ok(evaluate(q, sc, { objective: 'duel', opponent: stillGenome(n) }).fitness > 0);
});

test('対決の相手選び：かかし＋集団から 3 体、重複なし・最強を含む・同じ状態なら同じ相手', async () => {
  const n = motorJoints(q).length;
  const ga = new GeneticAlgorithm(n, { populationSize: 10, seed: 5 });
  const sc = scarecrowCandidates(n, 1)[0];
  const first = pickOpponents(ga, sc);
  assert.equal(first.length, 1 + SPARRING.rivals);
  assert.deepEqual(first[0], sc);
  assert.deepEqual(pickOpponents(ga, sc), first);
  assert.equal(pickOpponents(ga).length, SPARRING.rivals); // かかしなし
  await ga.step(async (pop) => pop.map((_, i) => i));
  const next = pickOpponents(ga, sc);
  assert.deepEqual(next[1], ga.bestEver.bestGenome);
  for (let i = 0; i < next.length; i++) for (let j = i + 1; j < next.length; j++) assert.notDeepEqual(next[i], next[j]);
});

test('2D の左右反転した相手は、同じ遺伝子ならほぼ鏡写しに動く', () => {
  const n = motorJoints(q).length;
  const g = randomGenome(n, new Rng(8));
  // 土俵の外で勝負がつかないよう、ぶつかる前の 0.5 秒だけ見る
  const s = new Simulation(q, g, { objective: 'duel', duration: 0.5 });
  while (s.step());
  const a = s.centerOfMass();
  const b = s.centerOfMass(s.built.opp.bones);
  assert.ok(Math.abs(a.x + b.x) < 0.1 && Math.abs(a.y - b.y) < 0.1, `${a.x} ${b.x} ${a.y} ${b.y}`);
});

test('相手を土俵の外へ遠くまで飛ばすほど高い点（上限なし）', async () => {
  const { ScoreTracker } = await import('../src/objectives.js');
  const R = 2;
  const run = (bPath, aPath = bPath.map(() => 0.5)) => {
    const t = new ScoreTracker('duel', { x: 0, y: 0 }, 600, { ring: R });
    bPath.forEach((d, k) => t.update({ x: 0, y: 0 }, { duel: { a: { d: aPath[k], down: false }, b: { d, down: false } } }));
    return t;
  };
  const near = run([1, 2.1, 2.2]);
  const far = run([1, 2.1, 4, 6, 5]); // 一番遠い 6m で測る
  assert.equal(near.duelResult, 'win');
  assert.ok(Math.abs(far.duelFly - 4) < 1e-9);
  assert.ok(Math.abs(far.score - near.score - 10 * (6 - 2.2) / R) < 1e-9);
  const huge = run([1, 2.1, 40]);
  assert.ok(huge.score > 190); // 上限なし
  // 負けたときは自分が飛ばされた距離ぶん低い
  const lost = run([0.5, 0.5, 0.5], [1, 3, 8]);
  assert.equal(lost.duelResult, 'lose');
  assert.ok(lost.score < -10 - 10 * (8 - 2) / R + 10.01);
});

test('勝負がついても 1.5 秒は続けて、相手がどこまで飛ぶかを測る（時間切れをこえても）', () => {
  const n = motorJoints(q).length;
  const g = still(n);
  for (const at of [10, 595]) {
    const s = new Simulation(q, g, { objective: 'duel', duration: 10 });
    for (let i = 0; i < at; i++) s.step();
    // 相手を土俵の外へ置き、外向きに投げる
    for (const { body } of s.built.opp.bones) {
      const p = body.getPosition();
      body.setPosition({ x: p.x + s.built.arena.ring + 1, y: p.y });
      body.setLinearVelocity({ x: 5, y: 2 });
    }
    while (s.step());
    const r = s.result();
    assert.equal(r.duel, 'win');
    assert.equal(r.duelHow, 'out');
    assert.equal(r.steps, r.duelAt + 90);
    assert.ok(r.duelFly > 1);
    assert.ok(r.fitness > 10 + (10 * r.duelFly) / s.built.arena.ring - 1e-9);
  }
});

test('3D でも勝負がついたあと 1.5 秒続けて飛んだ距離を測る', async () => {
  await initPhysics();
  const n = motorJoints3d(q3).length;
  const s = new Simulation3D(q3, still(n), { objective: 'duel', duration: 3 });
  s.step();
  for (const body of s.built.opp.bodyList) {
    const p = body.translation();
    body.setTranslation({ x: p.x + s.built.arena.ring + 1, y: p.y, z: p.z }, true);
    body.setLinvel({ x: 4, y: 2, z: 0 }, true);
  }
  while (s.step());
  const r = s.result();
  assert.equal(r.duel, 'win');
  assert.equal(r.steps, r.duelAt + 90);
  assert.ok(r.duelFly > 1);
  s.dispose();
});
