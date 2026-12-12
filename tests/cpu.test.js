// CPU（形ごとの 弱・中・強 と 最強）のデータが、ユーザーの進化でも届く範囲に収まっているか
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { CPU_LEVELS, cpuShapes, cpuList, cpuFighters, cpuOpponent, cpuName, parseCpuId, defaultCpuId, DEFAULT_CPU, cpuIdOk, cpuGenomeOk } from '../src/cpu.js';
import { CPU_DATA } from '../src/cpuData.js';
import { CPU_DATA as CPU_DATA3D } from '../src/3d/cpuData3d.js';
import { RACE_CPU, FOOTBALL_CPU } from '../src/cpuSports.js';
import { RACE_CPU as RACE_CPU3D, FOOTBALL_CPU as FOOTBALL_CPU3D } from '../src/3d/cpuSports3d.js';
import { TUG_CPU, HILL_CPU, TERRITORY_CPU } from '../src/cpuContests.js';
import { TUG_CPU as TUG_CPU3D, HILL_CPU as HILL_CPU3D, TERRITORY_CPU as TERRITORY_CPU3D } from '../src/3d/cpuContests3d.js';
import { GENE_RANGES, GENES_PER_JOINT, STRENGTH_RANGE } from '../src/config.js';
import { normalize, validate, motorJoints } from '../src/model/creature.js';
import { normalize3d, validate3d, motorJoints as motorJoints3d } from '../src/3d/creature3d.js';
import { evaluate } from '../src/physics/simulate.js';
import { initPhysics, evaluate3dSync } from '../src/3d/physics3d.js';
import { normalizeFighter, playMatches, MODES } from '../src/match.js';
import { cleanSimOptions } from '../src/simOptions.js';

before(async () => {
  await initPhysics();
});

const D2 = [normalize, validate, motorJoints, evaluate];
const D3 = [normalize3d, validate3d, motorJoints3d, evaluate3dSync];
const sets = [
  ['2D', 'duel', CPU_DATA, ...D2],
  ['3D', 'duel', CPU_DATA3D, ...D3],
  ['2D', 'race', RACE_CPU, ...D2],
  ['3D', 'race', RACE_CPU3D, ...D3],
  ['2D', 'football', FOOTBALL_CPU, ...D2],
  ['3D', 'football', FOOTBALL_CPU3D, ...D3],
  ['2D', 'tug', TUG_CPU, ...D2],
  ['3D', 'tug', TUG_CPU3D, ...D3],
  ['2D', 'hill', HILL_CPU, ...D2],
  ['3D', 'hill', HILL_CPU3D, ...D3],
  ['2D', 'territory', TERRITORY_CPU, ...D2],
  ['3D', 'territory', TERRITORY_CPU3D, ...D3],
];
const NO_MAX = ['tug', 'hill', 'territory']; // 最強のない種目

for (const [dim, mode, data, norm, valid, motors, ev] of sets) {
  const label = `${dim} の${MODES[mode].label}の CPU`;
  test(`${label}：エディタで作れる体・遺伝子と筋力の範囲の中`, () => {
    const levels = CPU_LEVELS.map((l) => l.id);
    assert.ok(cpuShapes(data).length >= 2);
    assert.equal(cpuList(data).filter((c) => c.level === 'max').length, NO_MAX.includes(mode) ? 0 : 1, '最強は 1 体（綱引き・ヒル・陣取りはなし）');
    for (const [id, s] of Object.entries(data)) {
      const v = valid(s.creature);
      assert.ok(v.ok, `${id}: ${v.errors.map((e) => e.message).join(' / ')}`);
      // 正規化しても同じ体（エディタで読み込んだときに変わらない）
      assert.deepEqual(norm(s.creature), s.creature, id);
      assert.equal(s.name, s.creature.name);
      const n = motors(s.creature).length;
      assert.ok(n > 0, id);
      for (const [l, d] of Object.entries(s.levels)) {
        assert.ok(levels.includes(l), `${id}:${l}`);
        assert.ok(cpuGenomeOk(d, n), `${id}:${l}`);
        for (let i = 0; i < d.genome.length; i++) {
          const r = GENE_RANGES[i % GENES_PER_JOINT];
          assert.ok(d.genome[i] >= r.min && d.genome[i] <= r.max, `${id}:${l} の遺伝子 ${i} が範囲外`);
        }
        assert.ok(d.strength >= STRENGTH_RANGE.min && d.strength <= STRENGTH_RANGE.max, `${id}:${l}`);
      }
    }
    assert.ok(cpuOpponent(data, DEFAULT_CPU), '既定の練習相手がある');
  });

  test(`${label}は強さの順（同じ形の中では強いほうの勝ち、最強は全員に勝つ。押し出し相撲はどれも 2−0）`, async () => {
    const kit = { normalize: norm, motorCount: (c) => motors(c).length, dim };
    const fs = cpuFighters(data).map((f) => ({ ...normalizeFighter(f, kit), shape: f.shape, level: f.level }));
    const runBouts = async (jobs) => jobs.map((j) => ev(j.creature, j.genome, j.options));
    const order = CPU_LEVELS.map((l) => l.id);
    const max = fs.find((f) => f.level === 'max');
    for (let i = 0; i < fs.length; i++) {
      for (let j = 0; j < fs.length; j++) {
        const a = fs[i];
        const b = fs[j];
        const sameShape = a.shape === b.shape && order.indexOf(a.level) < order.indexOf(b.level);
        if (!sameShape && !(b === max && a !== max)) continue;
        const [{ result: r }] = await playMatches([a, b], [[0, 1]], { mode, duration: MODES[mode].duration }, runBouts);
        assert.equal(r.winner, 'b', `${a.name}（${a.level}） vs ${b.name}（${b.level}）`);
        if (mode === 'duel') assert.equal(r.wins.b, 2, `${a.name} vs ${b.name}`);
      }
    }
  });
}

test('CPU の id・名前・練習相手の形', () => {
  const list = cpuList(CPU_DATA);
  assert.ok(list.every((c) => c.name === cpuName(CPU_DATA, c.id)));
  const fs = cpuFighters(CPU_DATA);
  assert.ok(fs.every((f) => f.builtin));
  assert.equal(new Set(fs.map((f) => f.name)).size, fs.length, '名前が重ならない');
  const kit = { normalize, motorCount: (c) => motorJoints(c).length, dim: '2d' };
  for (const f of fs) normalizeFighter(f, kit); // 対戦で使える
  const first = list[0];
  assert.equal(cpuOpponent(CPU_DATA, first.id).genome, first.genome);
  // 知らない id は既定に、古い保存（強さだけ）はその強さを持つ形に
  assert.deepEqual(parseCpuId(CPU_DATA, 'nope:mid'), parseCpuId(CPU_DATA, defaultCpuId(CPU_DATA)));
  assert.equal(parseCpuId(CPU_DATA, 'max').level, 'max');
  assert.equal(parseCpuId(CPU_DATA, 'strong').level, 'strong');
  assert.equal(defaultCpuId(CPU_DATA), DEFAULT_CPU);
  assert.equal(defaultCpuId(CPU_DATA3D), DEFAULT_CPU);
  assert.ok(cpuIdOk('crab:weak') && cpuIdOk('mid') && !cpuIdOk('x') && !cpuIdOk('a:b'));
});

test('練習相手の設定は読み込み時に整える', () => {
  assert.equal(cleanSimOptions({ objective: 'duel', sparring: 'guard:strong' }, '2d').sparring, 'guard:strong');
  assert.equal(cleanSimOptions({ objective: 'duel', sparring: 'max' }, '2d').sparring, 'max'); // 古い保存もそのまま（読むときに形を決める）
  assert.equal(cleanSimOptions({ objective: 'duel', sparring: '<b>' }, '2d').sparring, DEFAULT_CPU);
  assert.equal(cleanSimOptions({ objective: 'duel', sparringOnly: 'yes' }, '2d').sparringOnly, false);
  assert.equal(cleanSimOptions({ objective: 'duel', sparringOnly: true }, '3d').sparringOnly, true);
  assert.equal(cleanSimOptions({ objective: 'distance', sparring: 'max' }, '2d').sparring, undefined);
});
