// 評価用 Worker。体の JSON と遺伝子の配列を受け取り、適応度を返す。
// 受信: { jobId, creature, genomes: number[][], options }
// 送信: { jobId, fitness: number[] } または { jobId, error }

import { evaluate } from '../physics/simulate.js';

self.onmessage = (e) => {
  const { jobId, creature, genomes, options } = e.data;
  try {
    const fitness = genomes.map((g) => evaluate(creature, g, options).fitness);
    self.postMessage({ jobId, fitness });
  } catch (err) {
    self.postMessage({ jobId, error: String(err && err.message ? err.message : err) });
  }
};
