import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, normalize, syncJoints, motorJoints, sameBody, clone } from '../src/model/creature.js';
import { SAMPLES } from '../src/samples.js';
import { LIMITS } from '../src/config.js';

const base = () => normalize({
  name: 't',
  nodes: [{ id: 'n1', x: 0, y: 0 }, { id: 'n2', x: 100, y: 0 }, { id: 'n3', x: 100, y: 100 }],
  bones: [{ id: 'b1', from: 'n1', to: 'n2' }, { id: 'b2', from: 'n2', to: 'n3' }],
  core: 'b1',
});

const messages = (c) => validate(c).errors.map((e) => e.message).join('\n');

test('サンプルはすべて検証を通る', () => {
  for (const s of SAMPLES) assert.ok(validate(s).ok, `${s.name}: ${messages(s)}`);
});

test('正しい体は ok、関節は自動で作られモーターは既定でオン', () => {
  const c = base();
  assert.equal(c.joints.length, 1);
  assert.equal(c.joints[0].node, 'n2');
  assert.ok(c.joints[0].motor);
  assert.ok(validate(c).ok);
});

test('骨がつながっていないとエラーで、離れた骨が赤くなる', () => {
  const c = base();
  c.nodes.push({ id: 'n4', x: 300, y: 0 }, { id: 'n5', x: 400, y: 0 });
  c.bones.push({ id: 'b3', from: 'n4', to: 'n5', width: 8, density: 1 });
  syncJoints(c);
  const v = validate(c);
  assert.ok(!v.ok);
  assert.match(messages(c), /かたまり/);
  assert.ok(v.badBones.has('b3'));
  assert.ok(!v.badBones.has('b1'));
});

test('モーター付き関節がないとエラー', () => {
  const c = base();
  c.joints[0].motor = false;
  assert.match(messages(c), /モーター/);
});

test('コアがないとエラー', () => {
  const c = base();
  c.core = null;
  assert.match(messages(c), /コア/);
});

test('短すぎる骨はエラー', () => {
  const c = base();
  c.nodes[2].y = LIMITS.minBoneLength - 5;
  const v = validate(c);
  assert.ok(v.badBones.has('b2'));
  assert.match(messages(c), /短すぎ/);
});

test('骨の本数の上限', () => {
  const nodes = [];
  const bones = [];
  for (let i = 0; i <= LIMITS.maxBones + 1; i++) nodes.push({ id: 'n' + i, x: i * 30, y: 0 });
  for (let i = 0; i <= LIMITS.maxBones; i++) bones.push({ id: 'b' + i, from: 'n' + i, to: 'n' + (i + 1) });
  const c = normalize({ nodes, bones, core: 'b0' });
  assert.match(messages(c), /骨は 30 本まで/);
});

test('孤立した点はエラー', () => {
  const c = base();
  c.nodes.push({ id: 'n9', x: 500, y: 500 });
  const v = validate(c);
  assert.ok(v.badNodes.has('n9'));
});

test('3 本の骨が集まる点には関節が 2 つでき、設定は引き継がれる', () => {
  const c = base();
  c.joints[0].lower = -30;
  c.nodes.push({ id: 'n4', x: 200, y: 0 });
  c.bones.push({ id: 'b3', from: 'n2', to: 'n4', width: 8, density: 1 });
  syncJoints(c);
  const at = c.joints.filter((j) => j.node === 'n2');
  assert.equal(at.length, 2);
  assert.equal(at.find((j) => j.boneB === 'b2').lower, -30);
  assert.equal(motorJoints(c).length, 2);
});

test('normalize は壊れたデータを拒否する', () => {
  assert.throws(() => normalize(null));
  assert.throws(() => normalize({ nodes: 'x', bones: [] }));
  assert.throws(() => normalize({ nodes: [{ id: 'a', x: 'abc', y: 0 }], bones: [] }));
});

test('sameBody は名前の違いを無視する', () => {
  const a = base();
  const b = clone(a);
  b.name = '別名';
  assert.ok(sameBody(a, b));
  b.nodes[0].x += 5;
  assert.ok(!sameBody(a, b));
});

test('コアが一番低い位置にある体はエラー', () => {
  const c = base(); // b1 は y=0 の水平な骨、b2 は y=0→100 で下に伸びる
  assert.ok(validate(c).ok);
  c.nodes[2].y = -100; // 足を上向きにすると、コアが一番下になる
  const v = validate(c);
  assert.ok(!v.ok);
  assert.ok(v.badBones.has('b1'));
  assert.match(messages(c), /置いた瞬間に地面に触れ/);
});
