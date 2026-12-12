import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { ScoreTracker, objectiveOf, objectivesFor, OBJECTIVE_KEYS } from '../src/objectives.js';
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
  const arena = { boxFallY: 1 };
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

const SIZE = { front: 0.5, length: 1, height: 0.8, width: 0.5 };

test('地形の目標はどれも配置を作れて、コースは体の前から始まる', () => {
  for (const k of ['hurdles', 'ceiling', 'gaps', 'slope', 'bumpy', 'beam', 'dropoff']) {
    for (const dim of ['2d', '3d']) {
      const a = arenaFor(k, SIZE, dim);
      assert.ok(a, k);
      const items = [...a.terrain, ...a.fixtures];
      assert.ok(items.length > 0, k);
      for (const o of items) assert.ok([o.x, o.y, o.w, o.h, o.d].every(Number.isFinite), k);
    }
  }
  // ハードルと天井は体より前
  assert.ok(arenaFor('hurdles', SIZE).fixtures.every((f) => f.x > SIZE.front));
  const ceil = arenaFor('ceiling', SIZE).fixtures[0];
  assert.ok(ceil.x - ceil.w / 2 > SIZE.front && ceil.y - ceil.h / 2 < SIZE.height);
  // 溝はだんだん広くなる
  const g = arenaFor('gaps', SIZE).terrain;
  const widths = g.slice(1).map((t, i) => t.x - t.w / 2 - (g[i].x + g[i].w / 2));
  for (let i = 1; i < widths.length; i++) assert.ok(widths[i] > widths[i - 1]);
  // 下り段差は低くなっていく
  const d = arenaFor('dropoff', SIZE).terrain;
  for (let i = 1; i < d.length; i++) assert.ok(d[i].h < d[i - 1].h);
  // でこぼこ道は毎回同じ
  assert.deepEqual(arenaFor('bumpy', SIZE, '3d'), arenaFor('bumpy', SIZE, '3d'));
});

test('坂の板は上面がつながっていて、だんだん急になる', () => {
  const t = arenaFor('slope', SIZE).terrain;
  for (let i = 1; i < t.length; i++) assert.ok(t[i].angle > t[i - 1].angle);
  const top = (o, side) => ({
    x: o.x + side * (o.w / 2) * Math.cos(o.angle) - (o.h / 2) * Math.sin(o.angle),
    y: o.y + side * (o.w / 2) * Math.sin(o.angle) + (o.h / 2) * Math.cos(o.angle),
  });
  for (let i = 1; i < t.length; i++) {
    const a = top(t[i - 1], 1);
    const b = top(t[i], -1);
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 0.4, `${i}`);
  }
});

test('高台のコースでは体が台の上に置かれ、落ちたら試行が終わる（2D・3D）', () => {
  const q = SAMPLES[0];
  const g = Array(motorJoints(q).length * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));
  const s = new Simulation(q, g, { objective: 'gaps', duration: 3 });
  const base = s.built.arena.base;
  assert.ok(base > 0 && s.built.bones.every((b) => b.body.getPosition().y > base));
  // 落下の判定：重心が fallBelow より下になったら終わる（ここでは判定の高さを上げて確かめる）
  assert.ok(s.built.arena.fallBelow < s.centerOfMass().y);
  s.built.arena.fallBelow = s.centerOfMass().y + 1;
  s.run();
  assert.ok(s.fell, '落下');
  assert.ok(s.stepCount < 10);

  const q3 = SAMPLES3D[0];
  const g3 = Array(motorJoints3d(q3).length * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));
  const s3 = new Simulation3D(q3, g3, { objective: 'beam', duration: 2 });
  const base3 = s3.built.arena.base;
  assert.ok(s3.centerOfMass().y > base3);
  // 平均台の手前の台の上で、じっとしていれば落ちない
  s3.run();
  assert.ok(!s3.fell);
  s3.dispose();
});

test('地形が多くてもコアの接地を正しく判定する（3D でこぼこ道）', () => {
  const h = SAMPLES3D[3]; // 人間はじっとしていると倒れる
  const g = Array(motorJoints3d(h).length * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));
  const r = evaluate3dSync(h, g, { objective: 'bumpy', duration: 6 });
  assert.ok(r.coreTouched, JSON.stringify(r));
});

test('2D では 3D 専用の目標（平均台）を選べない', () => {
  assert.ok(!objectivesFor('2d').includes('beam'));
  assert.ok(objectivesFor('3d').includes('beam'));
  assert.ok(objectivesFor('2d').includes('gaps'));
});

const still2 = (c) => Array(motorJoints(c).length * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));
const still3 = (c) => Array(motorJoints3d(c).length * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));

test('物の目標はどれも 2D・3D で組み立てられる', () => {
  for (const objective of ['kickup', 'sumo', 'fetch', 'goal', 'dominoes', 'carry']) {
    const s = new Simulation(SAMPLES[0], still2(SAMPLES[0]), { objective, duration: 0.5 });
    assert.ok(s.built.props.length > 0, objective);
    s.run();
    const s3 = new Simulation3D(SAMPLES3D[0], still3(SAMPLES3D[0]), { objective, duration: 0.5 });
    assert.ok(s3.built.props.length > 0, objective);
    s3.run();
    s3.dispose();
  }
});

test('押し相撲の箱は体重の半分', () => {
  const s = new Simulation(SAMPLES[0], still2(SAMPLES[0]), { objective: 'sumo' });
  const m = s.built.bones.reduce((a, b) => a + b.body.getMass(), 0);
  assert.ok(Math.abs(s.built.props[0].body.getMass() - m / 2) < 1e-6);
  const s3 = new Simulation3D(SAMPLES3D[0], still3(SAMPLES3D[0]), { objective: 'sumo' });
  const m3 = s3.built.bodyList.reduce((a, b) => a + b.mass(), 0);
  assert.ok(Math.abs(s3.built.props[0].body.mass() / m3 - 0.5) < 1e-3);
  s3.dispose();
});

test('ボールを上げる・持ち帰る・ゴールに入れると得点になる（2D）', () => {
  const q = SAMPLES[0];
  const kick = new Simulation(q, still2(q), { objective: 'kickup', duration: 2 });
  kick.step();
  kick.built.props[0].body.setLinearVelocity({ x: 0, y: 5 });
  kick.run();
  assert.ok(kick.score > 1, `kickup ${kick.score}`);

  const fetch = new Simulation(q, still2(q), { objective: 'fetch', duration: 2 });
  fetch.step();
  fetch.built.props[0].body.setLinearVelocity({ x: -3, y: 0 });
  fetch.run();
  assert.ok(fetch.score > 0.5, `fetch ${fetch.score}`);

  const goal = new Simulation(q, still2(q), { objective: 'goal', duration: 2 });
  const g = goal.built.arena.goal;
  goal.step();
  goal.built.props[0].body.setPosition({ x: (g.x0 + g.x1) / 2, y: g.y1 / 2 });
  goal.run();
  assert.ok(goal.fitness >= 10, `goal ${goal.fitness}`);
});

test('ドミノを 1 枚倒すと 1 点以上、じっとしていれば 0 点', () => {
  const q = SAMPLES[0];
  const idle = evaluate(q, still2(q), { objective: 'dominoes', duration: 2 });
  assert.ok(idle.score < 0.05, `idle ${idle.score}`);
  const s = new Simulation(q, still2(q), { objective: 'dominoes', duration: 2 });
  s.step();
  const last = s.built.props[s.built.props.length - 1].body;
  last.setAngularVelocity(-4);
  s.run();
  assert.ok(s.score >= 1, `dominoes ${s.score}`);
});

test('荷物運び：荷物はコアの上に乗り、地面に落ちたら試行が終わる（2D・3D）', () => {
  const q = SAMPLES[0];
  const s = new Simulation(q, still2(q), { objective: 'carry', duration: 3 });
  const core = s.built.core.getPosition();
  const box = s.built.props[0].body.getPosition();
  assert.ok(box.y > core.y && Math.abs(box.x - core.x) < 0.01);
  s.run();
  assert.ok(!s.dropped, 'じっとしていれば落ちない');
  const s2 = new Simulation(q, still2(q), { objective: 'carry', duration: 3 });
  s2.step();
  s2.built.props[0].body.setPosition({ x: box.x - 50, y: 0.5 });
  s2.run();
  assert.ok(s2.dropped && s2.stepCount < 120);

  const q3 = SAMPLES3D[0];
  const s3 = new Simulation3D(q3, still3(q3), { objective: 'carry', duration: 2 });
  s3.run();
  assert.ok(!s3.dropped, '3D: じっとしていれば落ちない');
  s3.dispose();
  const s4 = new Simulation3D(q3, still3(q3), { objective: 'carry', duration: 2 });
  s4.step();
  s4.built.props[0].body.setTranslation({ x: -30, y: 0.5, z: 0 }, true);
  s4.run();
  assert.ok(s4.dropped, '3D: 落とした');
  s4.dispose();
});

test('後ろ歩き・回転・静かに歩く・省エネ歩行の得点', () => {
  const t = new ScoreTracker('backward', { x: 0, y: 1 }, 10);
  t.update({ x: -2, y: 1 });
  assert.equal(t.score, 2);
  // 回転：向きの変化を差し引きで数える（-π〜π をまたいでも続けて数える）
  const sp = new ScoreTracker('spin', { x: 0, y: 1 }, 100);
  for (let i = 0; i <= 40; i++) sp.update({ x: 0, y: 1 }, { heading: Math.atan2(Math.sin(i * 0.2), Math.cos(i * 0.2)) });
  assert.ok(Math.abs(sp.score - (40 * 0.2) / (2 * Math.PI)) < 1e-9);
  const sm = new ScoreTracker('smooth', { x: 0, y: 1 }, 10);
  sm.update({ x: 1, y: 1.2 });
  sm.update({ x: 2, y: 1 });
  assert.ok(Math.abs(sm.score - (2 - 0.4)) < 1e-9);
  const ef = new ScoreTracker('efficient', { x: 0, y: 1 }, 10);
  ef.update({ x: 3, y: 1 }, { work: 20, eref: 10 });
  assert.ok(Math.abs(ef.score - 1) < 1e-9);
});

test('止まる：最後の 1 秒の平均の位置が旗に近いほど高得点', () => {
  const arena = arenaFor('stop', SIZE);
  const run = (xs) => {
    const t = new ScoreTracker('stop', { x: 0, y: 1 }, xs.length, arena);
    xs.forEach((x) => t.update({ x, y: 1 }));
    return t.score;
  };
  const T = arena.target;
  assert.ok(Math.abs(run(Array(20).fill(T)) - 10) < 1e-9);
  assert.ok(run(Array(20).fill(T / 2)) < 6);
  // 最後に旗を通り過ぎて走り抜けると下がる
  assert.ok(run([...Array(18).fill(T), T * 1.5, T * 2]) < run(Array(20).fill(T)));
});

test('起き上がり：さかさまに置かれ、コアが地面に着いても終わらない（2D・3D）', () => {
  const q = SAMPLES[0];
  const s = new Simulation(q, still2(q), { objective: 'rightup', duration: 1 });
  const e = s.env();
  assert.ok(e.upright < -0.99, `upright=${e.upright}`);
  const r = s.run();
  assert.equal(r.steps, 60);
  assert.ok(r.score < 1, `score=${r.score}`);

  const q3 = SAMPLES3D[0];
  const s3 = new Simulation3D(q3, still3(q3), { objective: 'rightup', duration: 1 });
  assert.ok(s3.env().upright < -0.99);
  // 脚が上を向いている（コアより上に節点がある）
  const coreY = s3.built.core.body.translation().y;
  assert.ok(s3.built.bones.some((b) => !b.isCore && b.body.translation().y > coreY));
  const r3 = s3.run();
  assert.equal(r3.steps, 60);
  s3.dispose();
});

test('環境：低重力・水中・風（2D・3D）', () => {
  const q = SAMPLES[0];
  const lg = new Simulation(q, still2(q), { env: 'lowgrav' });
  assert.ok(Math.abs(lg.built.world.getGravity().y - -3) < 1e-9);
  // 風：じっとしていても流される。向かい風なら後ろ、追い風なら前
  const head = evaluate(q, still2(q), { env: 'headwind', duration: 3 });
  const tail = evaluate(q, still2(q), { env: 'tailwind', duration: 3 });
  assert.ok(head.distance < -0.05 && tail.distance > 0.05, `${head.distance} ${tail.distance}`);

  const q3 = SAMPLES3D[0];
  const w = new Simulation3D(q3, still3(q3), { env: 'water' });
  assert.ok(Math.abs(w.built.world.gravity.y - -3) < 1e-9);
  w.dispose();
  // 3D の四つ足は摩擦で踏みとどまるので、転がるボールで確かめる
  const h3 = evaluate3dSync(q3, still3(q3), { objective: 'soccer', env: 'headwind', duration: 3 });
  assert.ok(h3.score < -0.5, `${h3.score}`);
});

test('省エネ歩行：モーターの仕事を数える（2D・3D）', () => {
  const q = SAMPLES[0];
  const g = randomGenome(motorJoints(q).length, new Rng(4));
  const s = new Simulation(q, g, { objective: 'efficient', duration: 2 });
  s.run();
  assert.ok(s.work > 0 && s.eref > 0);
  const q3 = SAMPLES3D[0];
  const g3 = randomGenome(motorJoints3d(q3).length, new Rng(4));
  const s3 = new Simulation3D(q3, g3, { objective: 'efficient', duration: 2 });
  s3.run();
  assert.ok(s3.work > 0 && s3.eref > 0);
  s3.dispose();
  // 動かない遺伝子なら、ほとんど仕事をしない
  const idle = new Simulation(q, still2(q), { objective: 'efficient', duration: 2 });
  idle.run();
  assert.ok(idle.work < s.work * 0.2, `${idle.work} vs ${s.work}`);
});

test('幅跳び：浮いている間に進んだ距離の最大。着地しなかった跳躍は数えない', () => {
  const t = new ScoreTracker('longjump', { x: 0, y: 1 }, 10);
  const steps = [[0, false], [0.1, true], [0.5, true], [0.9, false], [1, true], [1.2, true], [1.3, true]];
  for (const [x, air] of steps) t.update({ x, y: 1 }, { air });
  assert.ok(Math.abs(t.score - 0.8) < 1e-12);
});

test('揺れる床：板が揺れ、生き物が乗れる（2D・3D）', () => {
  const h = SAMPLES[0];
  const g = randomGenome(motorJoints(h).length, new Rng(3));
  const sim = new Simulation(h, g, { objective: 'tilt', duration: 3 });
  assert.equal(sim.built.swings.length, 30);
  const a0 = sim.built.swings.map((s) => s.body.getAngle());
  for (let i = 0; i < 30; i++) sim.step();
  const a1 = sim.built.swings.map((s) => s.body.getAngle());
  assert.ok(a0.some((a, i) => Math.abs(a - a1[i]) > 0.01));
  const r3 = evaluate3dSync(SAMPLES3D[0], randomGenome(motorJoints3d(SAMPLES3D[0]).length, new Rng(3)), { objective: 'tilt', duration: 2 });
  assert.ok(Number.isFinite(r3.fitness) && !r3.exploded);
});

test('氷の上：同じ動きでも進みにくい（2D・3D）', () => {
  const mean = (f) => {
    let s = 0;
    for (let k = 0; k < 6; k++) s += Math.abs(f(new Rng(10 + k)));
    return s / 6;
  };
  const h = SAMPLES[0];
  const n = motorJoints(h).length;
  const d2 = (env) => mean((r) => evaluate(h, randomGenome(n, r), { duration: 5, env }).distance);
  assert.ok(d2('ice') < d2('normal'));
  const h3 = SAMPLES3D[0];
  const n3 = motorJoints3d(h3).length;
  const d3 = (env) => mean((r) => evaluate3dSync(h3, randomGenome(n3, r), { duration: 4, env }).distance);
  assert.ok(d3('ice') < d3('normal'));
});

test('2 段の荷物運び：荷物が 2 つ積まれる', () => {
  const a = arenaFor('carry2', { front: 0.5, back: -0.5, length: 1, height: 0.6, width: 0.4, core: { x: 0, z: 0, top: 0.5, length: 0.8, width: 0.1 } }, '2d');
  assert.equal(a.props.length, 2);
  assert.ok(a.props[1].y > a.props[0].y);
});

test('再生ラベルの適応度は、コア接地の減点や爆発の理由を添える（グラフの値と同じ）', async () => {
  const { fitnessText } = await import('../src/objectives.js');
  const base = { done: true, options: { corePenalty: 0.5 }, exploded: false, coreTouched: false, score: 2, fitness: 2 };
  assert.equal(fitnessText({ ...base, done: false }), '');
  assert.equal(fitnessText(base), '→ 適応度 2.00');
  assert.equal(fitnessText({ ...base, coreTouched: true, fitness: 1 }), '→ 適応度 1.00（コア接地で ×0.5）');
  assert.equal(fitnessText({ ...base, exploded: true, fitness: 0 }), '→ 適応度 0.00（爆発で 0）');
});
