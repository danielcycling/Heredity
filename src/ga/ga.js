// 遺伝的アルゴリズム：選択・交配・突然変異。
// 評価そのものは外から渡す（メインスレッドでも Worker でも同じ結果になる）。

import { GENE_RANGES, GENES_PER_JOINT, GA_DEFAULTS } from '../config.js';
import { Rng } from '../rng.js';

const rangeOf = (i) => GENE_RANGES[i % GENES_PER_JOINT];

export function randomGenome(motorCount, rng) {
  const g = new Array(motorCount * GENES_PER_JOINT);
  for (let i = 0; i < g.length; i++) {
    const r = rangeOf(i);
    g[i] = rng.range(r.min, r.max);
  }
  return g;
}

/** 範囲に収める（位相は 2π で折り返し、それ以外は端で止める） */
export function clampGene(i, v) {
  const r = rangeOf(i);
  if (r.wrap) {
    const span = r.max - r.min;
    return r.min + ((((v - r.min) % span) + span) % span);
  }
  return Math.min(r.max, Math.max(r.min, v));
}

/** トーナメント選択：k 体を無作為に選び、一番よいものを返す（インデックス） */
export function tournament(fitness, k, rng) {
  let best = rng.int(fitness.length);
  for (let i = 1; i < k; i++) {
    const c = rng.int(fitness.length);
    if (fitness[c] > fitness[best]) best = c;
  }
  return best;
}

/** 一様交叉：遺伝子ごとに 50% でどちらかの親から受け継ぐ */
export function uniformCrossover(a, b, rng) {
  const child = new Array(a.length);
  for (let i = 0; i < a.length; i++) child[i] = rng.next() < 0.5 ? a[i] : b[i];
  return child;
}

/** 突然変異：遺伝子 1 つあたり rate の確率で、範囲の ±strength を加える */
export function mutate(genome, rate, strength, rng) {
  const g = genome.slice();
  for (let i = 0; i < g.length; i++) {
    if (rng.next() < rate) {
      const r = rangeOf(i);
      g[i] = clampGene(i, g[i] + rng.range(-strength, strength) * (r.max - r.min));
    }
  }
  return g;
}

/** 適応度の高い順のインデックス（同点は元の順） */
export function rankIndices(fitness) {
  return fitness.map((f, i) => i).sort((a, b) => fitness[b] - fitness[a] || a - b);
}

/** 次の世代を作る */
export function nextGeneration(population, fitness, params, rng) {
  const p = { ...GA_DEFAULTS, ...params };
  const order = rankIndices(fitness);
  const next = [];
  const elite = Math.min(p.eliteCount, population.length, p.populationSize);
  for (let i = 0; i < elite; i++) next.push(population[order[i]].slice());
  while (next.length < p.populationSize) {
    const a = population[tournament(fitness, p.tournamentSize, rng)];
    const b = population[tournament(fitness, p.tournamentSize, rng)];
    next.push(mutate(uniformCrossover(a, b, rng), p.mutationRate, p.mutationStrength, rng));
  }
  return next;
}

/**
 * GA の進行状態をまとめたもの。
 *   const ga = new GeneticAlgorithm(motorCount, params);
 *   await ga.step(async (genomes) => fitnesses);
 */
export class GeneticAlgorithm {
  constructor(motorCount, params = {}) {
    this.params = { ...GA_DEFAULTS, ...params };
    this.motorCount = motorCount;
    this.rng = new Rng(this.params.seed);
    this.generation = 0;
    this.population = [];
    for (let i = 0; i < this.params.populationSize; i++) {
      this.population.push(randomGenome(motorCount, this.rng));
    }
    /** 世代ごとの記録 { generation, best, avg, worst, bestGenome } */
    this.history = [];
  }

  get bestEver() {
    let best = null;
    for (const h of this.history) if (!best || h.best > best.best) best = h;
    return best;
  }

  /** 現世代を評価し、記録して、次世代を作る */
  async step(evaluateAll) {
    const fitness = await evaluateAll(this.population);
    const clean = fitness.map((f) => (Number.isFinite(f) ? f : 0));
    const order = rankIndices(clean);
    const bestIdx = order[0];
    const rec = {
      generation: this.generation,
      best: clean[bestIdx],
      avg: clean.reduce((s, f) => s + f, 0) / clean.length,
      worst: clean[order[order.length - 1]],
      bestGenome: this.population[bestIdx].slice(),
    };
    this.history.push(rec);
    this.population = nextGeneration(this.population, clean, this.params, this.rng);
    this.generation++;
    return rec;
  }

  /** 保存用 */
  toJSON() {
    return {
      params: this.params,
      motorCount: this.motorCount,
      generation: this.generation,
      rngState: this.rng.getState(),
      population: this.population,
      history: this.history,
    };
  }

  static fromJSON(data) {
    const ga = new GeneticAlgorithm(data.motorCount, { ...data.params, populationSize: 0 });
    ga.params = data.params;
    ga.generation = data.generation;
    ga.rng.setState(data.rngState);
    ga.population = data.population;
    ga.history = data.history;
    return ga;
  }
}
