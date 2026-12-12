// 押し出し相撲の進化の相手選び。
//
// 集団の中だけから相手を選ぶと、最初はどちらも弱くて時間切れ（引き分け）ばかりになり、
// 点数に差がつかないので伸びにくい。そこで、いつも自分から押してくる少し強めの相手「かかし」を
// 毎世代の相手に 1 体加える。
//
//  - かかし：大きく手足を振る遺伝子の候補をいくつか作り、動かない同じ体を一番うまく押し出せたもの。
//    進化の最初に 1 回だけ決め、そのあとは変えない
//  - 残りの相手は今まで通り集団から選ぶ（これまでの最強・前の世代の最強・集団からの抽選）。
//    かかしだけを相手にすると、かかしの倒し方だけを覚えて、ほかの相手には弱くなるため
//  - 全個体が同じ相手と戦い、その平均が適応度になる（同じ世代の中で適応度を比べられる）

import { GENE_RANGES, GENES_PER_JOINT } from '../config.js';
import { Rng } from '../rng.js';

export const SPARRING = {
  candidates: 24, // かかしの候補の数
  minAmplitude: 0.6, // 候補の振幅の下限（大きく動く）
  rivals: 3, // かかしのほかに集団から選ぶ相手の数
};

/** 動かない体の遺伝子（振幅 0） */
export function stillGenome(motorCount) {
  const g = [];
  for (let i = 0; i < motorCount; i++) g.push(0, 1, 0);
  return g;
}

/** かかしの候補：振幅が大きめの遺伝子 */
export function scarecrowCandidates(motorCount, seed = 0, n = SPARRING.candidates) {
  const rng = new Rng((seed ^ 0x5ca1ab1e) >>> 0);
  const [, T, P] = GENE_RANGES;
  const out = [];
  for (let k = 0; k < n; k++) {
    const g = [];
    for (let i = 0; i < motorCount; i++) {
      g.push(rng.range(SPARRING.minAmplitude, 1), rng.range(T.min, T.max), rng.range(P.min, P.max));
    }
    out.push(g);
  }
  return out;
}

/**
 * かかしを選ぶ。evaluateAll(genomes, opponent) → Promise<number[]>（相手 opponent と戦った適応度）
 * @returns {Promise<number[]>} かかしの遺伝子
 */
export async function createScarecrow(motorCount, seed, evaluateAll) {
  const cands = scarecrowCandidates(motorCount, seed);
  const fit = await evaluateAll(cands, stillGenome(motorCount));
  let best = 0;
  for (let k = 1; k < cands.length; k++) if (fit[k] > fit[best]) best = k;
  return cands[best];
}

/**
 * その世代の相手：かかし＋集団から選んだ相手（重複なし）。
 * 集団から：これまでの最強・前の世代の最強・今の集団からの抽選（同じ状態なら同じ相手）
 */
export function pickOpponents(ga, scarecrow = null, rivals = SPARRING.rivals) {
  const out = [];
  const count = rivals + (scarecrow ? 1 : 0);
  const add = (g) => {
    if (g && out.length < count && !out.some((o) => o.every((v, i) => v === g[i]))) out.push(g);
  };
  add(scarecrow);
  if (ga.bestEver) add(ga.bestEver.bestGenome);
  if (ga.history.length) add(ga.history[ga.history.length - 1].bestGenome);
  const rng = new Rng((ga.params.seed ^ (ga.generation * 2654435761)) >>> 0);
  for (let tries = 0; out.length < count && tries < 50; tries++) add(ga.population[rng.int(ga.population.length)]);
  return out;
}

/** 保存データの確認（壊れていれば null） */
export function cleanScarecrow(raw, motorCount) {
  const n = motorCount * GENES_PER_JOINT;
  return Array.isArray(raw) && raw.length === n && raw.every(Number.isFinite) ? raw : null;
}
