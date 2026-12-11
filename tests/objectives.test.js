import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { ScoreTracker, objectiveOf, OBJECTIVE_KEYS } from '../src/objectives.js';
import { arenaFor } from '../src/arena.js';
import { SAMPLES } from '../src/samples.js';
import { motorJoints } from '../src/model/creature.js';
import { buildWorld } from '../src/physics/build.js';
import { Simulation, evaluate } from '../src/physics/simulate.js';
import { SAMPLES3D } from '../src/3d/samples3d.js';
import { motorJoints as motorJoints3d } from '../src/3d/creature3d.js';
import { initPhysics, Simulation3D, evaluate3dSync } from '../src/3d/physics3d.js';
import { randomGenome } from '../src/ga/ga.js';
import { Rng } from '../src/rng.js';

before(async () => {
  await initPhysics();
});

test('得点：前進・向き自由・跳躍・背伸び', () => {
  const path = [{ x: 1, y: 1.5, z: 0 }, { x: -2, y: 1.2, z: 4 }];
  const run = (k) => {
    const t = new ScoreTracker(k, { x: 0, y: 1, z: 0 }, 4);
    path.forEach((p) => t.update(p));
    return t.score;
  };
  assert.equal(run('distance'), -2);
  assert.equal(run('roam'), Math.hypot(-2, 4));
  assert.ok(Math.abs(run('jump') - 0.5) < 1e-12);
  // 平均は試行全体（4 ステップ）で割る：途中で終わった分は 0
  assert.ok(Math.abs(run('stand') - (0.5 + 0.2) / 4) < 1e-12);
});

test('目標の指定がなければ前進距離、知らない名前も前進距離', () => {
  assert.equal(objectiveOf({}), 'distance');
  assert.equal(objectiveOf({ objective: 'xxx' }), 'distance');
  assert.equal(objectiveOf({ objective: 'jump' }), 'jump');
  assert.equal(new ScoreTracker('xxx', { x: 0, y: 0 }, 1).objective, 'distance');
});

test('筋力の倍率は最大トルクにそのまま掛かる（2D・3D）', () => {
  const q = SAMPLES[0];
  const t1 = buildWorld(q, 1).motors.map((m) => m.joint.getMaxMotorTorque());
  const t2 = buildWorld(q, 2.5).motors.map((m) => m.joint.getMaxMotorTorque());
  t1.forEach((v, i) => assert.ok(Math.abs(t2[i] - v * 2.5) < 1e-9));

  const q3 = SAMPLES3D[0];
  const g = Array(motorJoints3d(q3).length * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));
  const a = new Simulation3D(q3, g, { strength: 1 });
  const b = new Simulation3D(q3, g, { strength: 0.5 });
  a.built.motors.forEach((m, i) => assert.ok(Math.abs(b.built.motors[i].maxTorque - m.maxTorque * 0.5) < 1e-9));
  a.dispose();
  b.dispose();
});

test('どの目標でも決定的で、適応度は得点（＋コア接地のペナルティ）', () => {
  const q = SAMPLES[0];
  const rng = new Rng(3);
  const genome = randomGenome(motorJoints(q).length, rng);
  for (const objective of OBJECTIVE_KEYS) {
    const opts = { objective, duration: 3 };
    const r1 = evaluate(q, genome, opts);
    const r2 = evaluate(q, genome, opts);
    assert.equal(r1.fitness, r2.fitness);
    const expect = r1.coreTouched && r1.score > 0 ? r1.score * 0.5 : r1.score;
    assert.ok(Math.abs(r1.fitness - expect) < 1e-12, objective);
    if (objective === 'jump') assert.ok(r1.fitness >= 0);
    if (objective === 'roam') assert.ok(r1.score >= Math.abs(r1.distance) - 1e-12);
  }
  const q3 = SAMPLES3D[2];
  const g3 = randomGenome(motorJoints3d(q3).length, new Rng(5));
  for (const objective of OBJECTIVE_KEYS) {
    const r1 = evaluate3dSync(q3, g3, { objective, duration: 2 });
    const r2 = evaluate3dSync(q3, g3, { objective, duration: 2 });
    assert.equal(r1.fitness, r2.fitness, objective);
  }
});

test('弱い筋力ではジャンプが低くなる（2D 四つ足、同じ遺伝子）', () => {
  const q = SAMPLES[0];
  const genome = randomGenome(motorJoints(q).length, new Rng(11));
  const hi = (strength) => {
    const s = new Simulation(q, genome, { objective: 'jump', duration: 4, strength });
    s.run();
    return s.score;
  };
  assert.ok(hi(0.3) < hi(2), `${hi(0.3)} vs ${hi(2)}`);
});

test('箱落とし：近づいた度合いで 0〜10 点、落とせば 10〜20 点（早いほど高い）', () => {
  const arena = { fallY: 1 };
  const t = new ScoreTracker('topple', { x: 0, y: 0.5 }, 100, arena);
  t.update({ x: 0, y: 0.5 }, { props: [{ x: 3, y: 1.2 }], reach: 2 });
  assert.equal(t.score, 0);
  t.update({ x: 1, y: 0.5 }, { props: [{ x: 3, y: 1.2 }], reach: 1 });
  assert.ok(Math.abs(t.score - 9.99 * 0.5) < 1e-9);
  t.update({ x: 0, y: 0.5 }, { props: [{ x: 3, y: 1.2 }], reach: 1.5 }); // 離れても最短で数える
  assert.ok(Math.abs(t.score - 9.99 * 0.5) < 1e-9);
  t.update({ x: 1, y: 0.5 }, { props: [{ x: 3.2, y: 0.9 }], reach: 0 }); // 4 ステップ目で落ちた
  assert.ok(Math.abs(t.score - (10 + 10 * (1 - 4 / 100))) < 1e-9);
  t.update({ x: 1, y: 0.5 }, { props: [{ x: 3.2, y: 2 }], reach: 0 }); // あとで上がっても記録は残る
  assert.ok(t.score > 19);
});

test('置き場所は体の大きさに合わせる', () => {
  const small = arenaFor('topple', { front: 0.2, length: 0.4, height: 0.3, width: 0.2 });
  const big = arenaFor('topple', { front: 1, length: 2, height: 2, width: 0.6 });
  assert.ok(small.fixtures[0].x > 0.2 && big.fixtures[0].x > 1);
  assert.ok(big.fixtures[0].h > small.fixtures[0].h);
  assert.equal(small.props[0].y > small.fixtures[0].h, true); // 箱は台の上
  const st = arenaFor('stairs', { front: 0, length: 1, height: 1, width: 0.3 });
  for (let i = 1; i < st.terrain.length; i++) assert.ok(st.terrain[i].h > st.terrain[i - 1].h);
  assert.equal(arenaFor('distance', { front: 0, length: 1, height: 1, width: 1 }), null);
});

test('ボール運び：ボールを前へ動かすと得点になる（2D・3D）', () => {
  const q = SAMPLES[0];
  const g = Array(motorJoints(q).length * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));
  const s = new Simulation(q, g, { objective: 'soccer', duration: 2 });
  assert.equal(s.built.props.length, 1);
  s.step();
  s.built.props[0].body.setLinearVelocity({ x: 3, y: 0 });
  s.run();
  assert.ok(s.score > 0.5, `score=${s.score}`);

  const q3 = SAMPLES3D[0];
  const g3 = Array(motorJoints3d(q3).length * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));
  const s3 = new Simulation3D(q3, g3, { objective: 'soccer', duration: 2 });
  s3.step();
  s3.built.props[0].body.setLinvel({ x: 3, y: 0, z: 0 }, true);
  s3.run();
  assert.ok(s3.score > 0.5, `score=${s3.score}`);
  s3.dispose();
});

test('箱を押し落とすと 10 点以上（2D・3D）', () => {
  const q = SAMPLES[0];
  const g = Array(motorJoints(q).length * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));
  const s = new Simulation(q, g, { objective: 'topple', duration: 3 });
  s.step();
  s.built.props[0].body.setLinearVelocity({ x: 4, y: 0 });
  s.run();
  assert.ok(s.fitness >= 10, `fitness=${s.fitness}`);

  const q3 = SAMPLES3D[0];
  const g3 = Array(motorJoints3d(q3).length * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));
  const s3 = new Simulation3D(q3, g3, { objective: 'topple', duration: 3 });
  s3.step();
  s3.built.props[0].body.setLinvel({ x: 4, y: 0, z: 0 }, true);
  s3.run();
  assert.ok(s3.fitness >= 10, `fitness=${s3.fitness}`);
  s3.dispose();
});

test('階段：じっとしている生き物は段差にかからず、得点はほぼ 0', () => {
  const q = SAMPLES[0];
  const g = Array(motorJoints(q).length * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));
  const r = evaluate(q, g, { objective: 'stairs', duration: 2 });
  assert.ok(Math.abs(r.fitness) < 0.1 && !r.coreTouched, JSON.stringify(r));
});
