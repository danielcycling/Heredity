import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Rng } from '../src/rng.js';
import { GENE_RANGES } from '../src/config.js';
import {
  randomGenome, clampGene, mutate, uniformCrossover, tournament, nextGeneration, rankIndices, GeneticAlgorithm,
} from '../src/ga/ga.js';

const inRange = (g) =>
  g.every((v, i) => {
    const r = GENE_RANGES[i % 3];
    return v >= r.min && v <= r.max;
  });

test('ランダムな遺伝子は範囲内で、長さはモーター数×3', () => {
  const rng = new Rng(1);
  for (let k = 0; k < 100; k++) {
    const g = randomGenome(4, rng);
    assert.equal(g.length, 12);
    assert.ok(inRange(g));
  }
});

test('突然変異の後も範囲内（位相は折り返し）', () => {
  const rng = new Rng(2);
  let g = randomGenome(5, rng);
  for (let k = 0; k < 500; k++) {
    g = mutate(g, 0.5, 0.5, rng);
    assert.ok(inRange(g));
  }
  assert.ok(Math.abs(clampGene(2, Math.PI * 2 + 0.5) - 0.5) < 1e-9);
  assert.ok(Math.abs(clampGene(2, -0.5) - (Math.PI * 2 - 0.5)) < 1e-9);
  assert.equal(clampGene(0, 1.7), 1);
  assert.equal(clampGene(1, 0), 0.3);
});

test('突然変異率 0 なら変わらない', () => {
  const rng = new Rng(3);
  const g = randomGenome(3, rng);
  assert.deepEqual(mutate(g, 0, 0.1, rng), g);
});

test('一様交叉：子のどの遺伝子もどちらかの親のもの', () => {
  const rng = new Rng(4);
  const a = randomGenome(10, rng);
  const b = randomGenome(10, rng);
  const c = uniformCrossover(a, b, rng);
  c.forEach((v, i) => assert.ok(v === a[i] || v === b[i]));
  assert.ok(c.some((v, i) => v === a[i]) && c.some((v, i) => v === b[i]));
});

test('トーナメント選択はよい個体を選びやすい', () => {
  const rng = new Rng(5);
  const fit = Array.from({ length: 10 }, (_, i) => i);
  let sum = 0;
  for (let i = 0; i < 5000; i++) sum += fit[tournament(fit, 3, rng)];
  assert.ok(sum / 5000 > 6); // 無作為なら 4.5
});

test('エリートはそのまま次の世代に残り、個体数は保たれる', () => {
  const rng = new Rng(6);
  const pop = Array.from({ length: 20 }, () => randomGenome(2, rng));
  const fit = pop.map((_, i) => (i * 7) % 20);
  const next = nextGeneration(pop, fit, { populationSize: 20, eliteCount: 5 }, rng);
  assert.equal(next.length, 20);
  const order = rankIndices(fit);
  for (let i = 0; i < 5; i++) assert.deepEqual(next[i], pop[order[i]]);
});

test('同じシードなら GA の結果は完全に再現される', async () => {
  const run = async () => {
    const ga = new GeneticAlgorithm(3, { populationSize: 30, seed: 99 });
    const f = (g) => -g.reduce((s, v, i) => s + (v - (i % 3 === 1 ? 1 : 0.5)) ** 2, 0);
    for (let i = 0; i < 5; i++) await ga.step(async (pop) => pop.map(f));
    return ga.history.map((h) => h.best);
  };
  assert.deepEqual(await run(), await run());
});

test('簡単な問題で最高適応度が上がっていく（エリートがあるので下がらない）', async () => {
  const ga = new GeneticAlgorithm(4, { populationSize: 40, seed: 1 });
  const target = [0.7, 1.2, 3];
  const f = (g) => -g.reduce((s, v, i) => s + (v - target[i % 3]) ** 2, 0);
  for (let i = 0; i < 30; i++) await ga.step(async (pop) => pop.map(f));
  const h = ga.history;
  for (let i = 1; i < h.length; i++) assert.ok(h[i].best >= h[i - 1].best - 1e-12);
  assert.ok(h[h.length - 1].best > h[0].best);
});

test('toJSON / fromJSON で続きから同じように進む', async () => {
  const f = (g) => g.reduce((s, v) => s + v, 0);
  const a = new GeneticAlgorithm(2, { populationSize: 12, seed: 5 });
  for (let i = 0; i < 3; i++) await a.step(async (p) => p.map(f));
  const b = GeneticAlgorithm.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
  await a.step(async (p) => p.map(f));
  await b.step(async (p) => p.map(f));
  assert.deepEqual(a.population, b.population);
  assert.equal(a.history.length, b.history.length);
});
