import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLES } from '../src/samples.js';
import { motorJoints, normalize } from '../src/model/creature.js';
import { buildWorld } from '../src/physics/build.js';
import { Simulation, evaluate } from '../src/physics/simulate.js';
import { GeneticAlgorithm, randomGenome } from '../src/ga/ga.js';
import { Rng } from '../src/rng.js';

const quad = SAMPLES[0];

test('組み立て：骨は剛体、関節は RevoluteJoint、一番低い点が地面の高さ', () => {
  const b = buildWorld(quad);
  assert.equal(b.bones.length, quad.bones.length);
  assert.equal(b.joints.length, quad.joints.length);
  assert.equal(b.motors.length, motorJoints(quad).length);
  let minY = Infinity;
  for (const { body } of b.bones) {
    for (let f = body.getFixtureList(); f; f = f.getNext()) {
      const shape = f.getShape();
      for (const v of shape.m_vertices) minY = Math.min(minY, body.getWorldPoint(v).y);
    }
  }
  assert.ok(minY >= 0 && minY < 0.05, `minY=${minY}`);
});

test('自己衝突しない設定（同じ負のグループ）', () => {
  const b = buildWorld(quad);
  for (const { body } of b.bones) {
    assert.ok(body.getFixtureList().getFilterGroupIndex() < 0);
  }
});

test('同じ体と遺伝子なら同じ適応度（決定的）', () => {
  const g = randomGenome(motorJoints(quad).length, new Rng(3));
  const a = evaluate(quad, g);
  const b = evaluate(quad, g);
  assert.deepEqual(a, b);
  assert.ok(Number.isFinite(a.fitness));
});

test('既定の試行時間は 600 ステップ', () => {
  // 振幅 0（じっとしている）ならコアは接地せず最後まで走る
  const g = Array(motorJoints(quad).length * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));
  const r = evaluate(quad, g);
  assert.equal(r.steps, 600);
  assert.ok(Math.abs(r.distance) < 0.5);
});

test('遺伝子の長さが合わなければ例外', () => {
  assert.throws(() => new Simulation(quad, [0.5, 1, 0]));
});

test('コアが地面に触れたら終了し、前進距離は半分になる', () => {
  // コアが一番下にある体：置いた瞬間に接地する
  const flat = normalize({
    nodes: [{ id: 'n1', x: 0, y: 0 }, { id: 'n2', x: 100, y: 0 }, { id: 'n3', x: 150, y: -60 }],
    bones: [{ id: 'b1', from: 'n1', to: 'n2' }, { id: 'b2', from: 'n2', to: 'n3' }],
    core: 'b1',
  });
  const sim = new Simulation(flat, [1, 0.5, 0]);
  const r = sim.run();
  assert.ok(r.coreTouched);
  assert.ok(r.steps < 600);
  assert.equal(r.fitness, r.distance > 0 ? r.distance * 0.5 : r.distance);
});

test('爆発したら適応度 0', () => {
  const sim = new Simulation(quad, randomGenome(motorJoints(quad).length, new Rng(1)));
  sim.built.core.setLinearVelocity({ x: 1e6, y: 0 });
  for (let i = 0; i < 10 && sim.step(); i++);
  assert.ok(sim.exploded);
  assert.equal(sim.fitness, 0);
});

test('一瞬だけ速く回っても爆発にはしない', () => {
  const sim = new Simulation(quad, randomGenome(motorJoints(quad).length, new Rng(1)));
  sim.step();
  sim.built.bones[1].body.setAngularVelocity(400);
  sim.step();
  assert.ok(!sim.exploded);
});

test('GA で四つ足の適応度が伸びる', async () => {
  const ga = new GeneticAlgorithm(motorJoints(quad).length, { populationSize: 24, seed: 7 });
  for (let i = 0; i < 6; i++) await ga.step(async (pop) => pop.map((g) => evaluate(quad, g).fitness));
  const h = ga.history;
  assert.ok(h[h.length - 1].best > h[0].best, h.map((x) => x.best.toFixed(2)).join(','));
  assert.ok(h[h.length - 1].avg > h[0].avg);
});
