// CPU（弱・中・強・最強）のデータが、ユーザーの進化でも届く範囲に収まっているか
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { CPU_LEVELS, cpuFighters, cpuOpponent, cpuName, isCpuId, DEFAULT_CPU, cpuGenomeOk } from '../src/cpu.js';
import { CPU_DATA } from '../src/cpuData.js';
import { CPU_DATA as CPU_DATA3D } from '../src/3d/cpuData3d.js';
import { GENE_RANGES, GENES_PER_JOINT, STRENGTH_RANGE } from '../src/config.js';
import { normalize, validate, motorJoints } from '../src/model/creature.js';
import { normalize3d, validate3d, motorJoints as motorJoints3d } from '../src/3d/creature3d.js';
import { evaluate } from '../src/physics/simulate.js';
import { initPhysics, evaluate3dSync } from '../src/3d/physics3d.js';
import { normalizeFighter, playMatches, roundRobinPairs } from '../src/match.js';
import { cleanSimOptions } from '../src/simOptions.js';

before(async () => {
  await initPhysics();
});

const sets = [
  ['2D', CPU_DATA, normalize, validate, motorJoints],
  ['3D', CPU_DATA3D, normalize3d, validate3d, motorJoints3d],
];

for (const [dim, data, norm, valid, motors] of sets) {
  test(`${dim} の CPU：4 段階そろっていて、エディタで作れる体・遺伝子と筋力の範囲の中`, () => {
    assert.deepEqual(Object.keys(data), CPU_LEVELS.map((l) => l.id));
    for (const [id, d] of Object.entries(data)) {
      const v = valid(d.creature);
      assert.ok(v.ok, `${id}: ${v.errors.map((e) => e.message).join(' / ')}`);
      // 正規化しても同じ体（エディタで読み込んだときに変わらない）
      assert.deepEqual(norm(d.creature), d.creature, id);
      const n = motors(d.creature).length;
      assert.ok(n > 0, id);
      assert.ok(cpuGenomeOk(d, n), id);
      for (let i = 0; i < d.genome.length; i++) {
        const r = GENE_RANGES[i % GENES_PER_JOINT];
        assert.ok(d.genome[i] >= r.min && d.genome[i] <= r.max, `${id} の遺伝子 ${i} が範囲外`);
      }
      assert.ok(d.strength >= STRENGTH_RANGE.min && d.strength <= STRENGTH_RANGE.max, id);
    }
  });
}

test('CPU の選手と練習相手の形', () => {
  const fs = cpuFighters(CPU_DATA);
  assert.deepEqual(fs.map((f) => f.name), ['CPU（弱）', 'CPU（中）', 'CPU（強）', 'CPU（最強）']);
  assert.ok(fs.every((f) => f.builtin));
  const kit = { normalize, motorCount: (c) => motorJoints(c).length, dim: '2d' };
  for (const f of fs) normalizeFighter(f, kit); // 対戦で使える
  assert.equal(cpuOpponent(CPU_DATA, 'max').genome, CPU_DATA.max.genome);
  assert.equal(cpuOpponent(CPU_DATA, 'nope').genome, CPU_DATA[DEFAULT_CPU].genome);
  assert.equal(cpuName('strong'), 'CPU（強）');
  assert.ok(isCpuId('weak') && !isCpuId('x'));
});

test('練習相手の設定は読み込み時に整える', () => {
  assert.equal(cleanSimOptions({ objective: 'duel', sparring: 'max' }, '2d').sparring, 'max');
  assert.equal(cleanSimOptions({ objective: 'duel', sparring: 'zzz' }, '2d').sparring, DEFAULT_CPU);
  assert.equal(cleanSimOptions({ objective: 'duel', sparringOnly: 'yes' }, '2d').sparringOnly, false);
  assert.equal(cleanSimOptions({ objective: 'duel', sparringOnly: true }, '3d').sparringOnly, true);
  assert.equal(cleanSimOptions({ objective: 'distance', sparring: 'max' }, '2d').sparring, undefined);
});

for (const [dim, data, norm, motors, ev] of [
  ['2D', CPU_DATA, normalize, motorJoints, evaluate],
  ['3D', CPU_DATA3D, normalize3d, motorJoints3d, evaluate3dSync],
]) {
  test(`${dim} の CPU は強さの順（総当たりで、強いほうがどの試合も 2−0 で勝つ）`, async () => {
    const kit = { normalize: norm, motorCount: (c) => motors(c).length, dim };
    const fs = cpuFighters(data).map((f) => normalizeFighter(f, kit));
    const runBouts = async (jobs) => jobs.map((j) => ev(j.creature, j.genome, j.options));
    const ms = await playMatches(fs, roundRobinPairs(fs.length), {}, runBouts);
    for (const m of ms) {
      // roundRobinPairs は i < j。j のほうが強い
      assert.equal(m.result.winner, 'b', `${fs[m.i].name} vs ${fs[m.j].name}`);
      assert.equal(m.result.wins.b, 2, `${fs[m.i].name} vs ${fs[m.j].name}`);
    }
  });
}
