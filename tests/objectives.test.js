import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { ScoreTracker, objectiveOf, OBJECTIVE_KEYS } from '../src/objectives.js';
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
