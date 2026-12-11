import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLES3D } from '../src/3d/samples3d.js';
import {
  validate3d, normalize3d, mirrorZ, motorJoints, syncJoints3d, coreStartsOnGround3d,
} from '../src/3d/creature3d.js';
import {
  initPhysics, buildWorld3d, Simulation3D, evaluate3dSync, rigidGroups, jointAngle, quatFromY, rotate,
} from '../src/3d/physics3d.js';
import { createStorage } from '../src/storage.js';
import { GeneticAlgorithm, randomGenome } from '../src/ga/ga.js';
import { Rng } from '../src/rng.js';

before(async () => {
  await initPhysics();
});

const still = (c) => Array(motorJoints(c).length * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0));
const quad = SAMPLES3D[0];

// 「∩」の形：上の横棒がコア、両端から脚が下りる
const arch = () => normalize3d({
  nodes: [
    { id: 'n1', x: -0.3, y: 0.4, z: 0 }, { id: 'n2', x: 0.3, y: 0.4, z: 0 },
    { id: 'n3', x: -0.3, y: 0, z: 0 }, { id: 'n4', x: 0.3, y: 0, z: 0 },
  ],
  bones: [
    { id: 'b1', from: 'n1', to: 'n2', width: 0.08 },
    { id: 'b2', from: 'n1', to: 'n3' },
    { id: 'b3', from: 'n2', to: 'n4' },
  ],
  core: 'b1',
});

test('3D サンプルはすべて検証を通る', () => {
  for (const s of SAMPLES3D) {
    const v = validate3d(s);
    assert.ok(v.ok, `${s.name}: ${v.errors.map((e) => e.message).join(' / ')}`);
  }
});

test('関節は自動で作られ、軸の既定は「前後に振る」', () => {
  const c = arch();
  assert.equal(c.joints.length, 2);
  assert.ok(c.joints.every((j) => j.axis === 'z' && j.motor));
});

test('3D の検証：短すぎる骨・離れた骨・コアの接地', () => {
  const c = arch();
  c.nodes[3].y = 0.35; // b3 が 5cm
  let v = validate3d(c);
  assert.ok(v.badBones.has('b3'));
  const d = arch();
  d.nodes.push({ id: 'n5', x: 2, y: 0, z: 0 }, { id: 'n6', x: 2, y: 0.5, z: 0 });
  d.bones.push({ id: 'b4', from: 'n5', to: 'n6', width: 0.08, density: 1 });
  syncJoints3d(d);
  v = validate3d(d);
  assert.ok(v.badBones.has('b4'));
  const e = arch();
  e.nodes[2].y = 0.8; // 脚を上向きに → コアが一番下
  e.nodes[3].y = 0.8;
  assert.ok(coreStartsOnGround3d(e));
  assert.ok(!validate3d(e).ok);
});

test('左右対称：z ≠ 0 の部分が反対側に写り、関節の設定も写る', () => {
  const c = arch();
  c.nodes[2].z = 0.15; // 片方の脚を z=0.15 に
  c.nodes[0].z = 0.15;
  c.joints.find((j) => j.node === 'n1').axis = 'x';
  c.joints.find((j) => j.node === 'n1').lower = -10;
  c.joints.find((j) => j.node === 'n1').upper = 30;
  const added = mirrorZ(c);
  assert.equal(added, 2);
  assert.equal(c.nodes.length, 6);
  assert.ok(c.nodes.some((n) => n.z === -0.15 && n.y === 0 && n.x === -0.3));
  const mirrored = c.joints.find((j) => j.node !== 'n1' && c.nodes.find((n) => n.id === j.node).z === -0.15);
  assert.ok(mirrored, '写した関節');
  assert.equal(mirrored.axis, 'x');
  // 左右に振る関節は、鏡に写すと角度の向きが逆になる（骨 A・B の順が入れ替わった場合はさらに逆）
  // 元の関節は 骨A＝胴体（b1）・骨B＝脚。写した関節の骨 A が脚（下端が y=0）なら順番が入れ替わっている
  const boneA = c.bones.find((x) => x.id === mirrored.boneA);
  const swapped = [boneA.from, boneA.to].some((id) => c.nodes.find((n) => n.id === id).y === 0);
  assert.deepEqual([mirrored.lower, mirrored.upper], swapped ? [-10, 30] : [-30, 10]);
  // 2 回押しても増えない
  assert.equal(mirrorZ(c), 0);
});

test('固定の関節でつながった骨は 1 つの剛体にまとまる', () => {
  const groups = rigidGroups(quad);
  const b = buildWorld3d(quad);
  assert.equal(b.bodyList.length, new Set(groups.values()).size);
  assert.ok(b.bodyList.length < quad.bones.length);
  assert.equal(b.motors.length, motorJoints(quad).length);
  b.world.free();
});

test('四元数の補助関数', () => {
  const q = quatFromY({ x: 1, y: 0, z: 0 });
  const v = rotate(q, { x: 0, y: 1, z: 0 });
  assert.ok(Math.abs(v.x - 1) < 1e-9 && Math.abs(v.y) < 1e-9);
  const down = rotate(quatFromY({ x: 0, y: -1, z: 0 }), { x: 0, y: 1, z: 0 });
  assert.ok(Math.abs(down.y + 1) < 1e-9);
});

test('一番低い点が地面の高さに置かれる', () => {
  const s = new Simulation3D(quad, still(quad));
  let minY = Infinity;
  for (const bone of s.built.bones) {
    const t = bone.body.translation();
    minY = Math.min(minY, t.y + bone.localPos.y - bone.length / 2 - bone.width / 2);
  }
  // 脚はほぼ縦なので、カプセルの下端 ≒ 骨の中心 − 長さ/2 − 半径
  assert.ok(minY > -0.02 && minY < 0.05, `minY=${minY}`);
  s.dispose();
});

test('じっとしている四つ足は崩れずに立っていられる', () => {
  const s = new Simulation3D(quad, still(quad));
  const y0 = s.centerOfMass().y;
  const r = s.run();
  assert.equal(r.steps, 600);
  assert.ok(!r.coreTouched);
  assert.ok(s.centerOfMass().y > y0 * 0.85, `y ${y0} → ${s.centerOfMass().y}`);
  for (const j of s.built.joints) assert.ok(Math.abs(jointAngle(j)) < 0.3);
  s.dispose();
});

test('同じ体と遺伝子なら同じ適応度（決定的）', () => {
  const g = randomGenome(motorJoints(quad).length, new Rng(5));
  assert.deepEqual(evaluate3dSync(quad, g), evaluate3dSync(quad, g));
});

test('遺伝子の長さが合わなければ例外', () => {
  assert.throws(() => new Simulation3D(quad, [0.5, 1, 0]));
});

test('爆発したら適応度 0', () => {
  const s = new Simulation3D(quad, still(quad));
  s.built.core.body.setLinvel({ x: 1e5, y: 0, z: 0 }, true);
  for (let i = 0; i < 10 && s.step(); i++);
  assert.ok(s.exploded);
  assert.equal(s.fitness, 0);
  s.dispose();
});

test('一瞬だけ速く回っても爆発にはしない', () => {
  const s = new Simulation3D(quad, still(quad));
  s.step();
  s.built.bodyList[1].setAngvel({ x: 0, y: 0, z: 400 }, true);
  s.step();
  assert.ok(!s.exploded);
  s.dispose();
});

test('GA でシャクトリムシの適応度が伸びる', async () => {
  const c = SAMPLES3D[2];
  const ga = new GeneticAlgorithm(motorJoints(c).length, { populationSize: 16, seed: 3 });
  for (let i = 0; i < 5; i++) await ga.step(async (pop) => pop.map((g) => evaluate3dSync(c, g, { duration: 4 }).fitness));
  const h = ga.history;
  assert.ok(h[h.length - 1].best > h[0].best, h.map((x) => x.best.toFixed(2)).join(','));
});

test('3D 版の保存は 2D 版と別の場所・別の形式', () => {
  const mem = new Map();
  const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  const s3 = createStorage({ prefix: 'heredity3d', format: 'heredity3d', normalize: normalize3d });
  s3.saveCurrent(quad, store);
  assert.ok(mem.has('heredity3d.current'));
  assert.deepEqual(s3.loadCurrent(store), quad);
  const file = JSON.stringify(s3.toFileData(quad, [{ generation: 0, best: 1, avg: 0, bestGenome: [1, 1, 1] }]));
  assert.equal(s3.fromFileData(file).history.length, 1);
  const s2 = createStorage({ prefix: 'heredity', format: 'heredity', normalize: (x) => x });
  assert.throws(() => s2.fromFileData(file), /heredity3d/);
});
