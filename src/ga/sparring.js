// 押し出し相撲・サッカーの進化の相手選び。
//
// 集団の中だけから相手を選ぶと、最初はどちらも弱くて時間切れ（引き分け）ばかりになり、
// 点数に差がつかないので伸びにくい。そこで、こちらで用意した CPU（弱・中・強・最強。src/cpu.js）を
// 毎世代の相手に 1 体加える。
//
//  - 練習相手の CPU：進化の画面で選ぶ。途中で変えると、次の世代から変わる
//  - 残りの相手は集団から選ぶ（これまでの最強・前の世代の最強・集団からの抽選）。
//    CPU だけを相手にすると、その CPU の倒し方だけを覚えて、ほかの相手には弱くなりやすいため。
//    「CPU だけ」を選ぶと、集団からは選ばない
//  - 全個体が同じ相手と戦い、その平均が適応度になる（同じ世代の中で適応度を比べられる）

import { Rng } from '../rng.js';

export const SPARRING = {
  rivals: 3, // CPU のほかに集団から選ぶ相手の数
};

/**
 * その世代の相手：CPU（{ genome, creature, strength }）＋集団から選んだ遺伝子（重複なし）。
 * 集団から：これまでの最強・前の世代の最強・今の集団からの抽選（同じ状態なら同じ相手）
 */
export function pickOpponents(ga, cpu = null, { rivals = SPARRING.rivals, cpuOnly = false } = {}) {
  const out = cpu ? [cpu] : [];
  if (cpu && cpuOnly) return out;
  const genomes = [];
  const add = (g) => {
    if (g && genomes.length < rivals && !genomes.some((o) => o.every((v, i) => v === g[i]))) genomes.push(g);
  };
  if (ga.bestEver) add(ga.bestEver.bestGenome);
  if (ga.history.length) add(ga.history[ga.history.length - 1].bestGenome);
  const rng = new Rng((ga.params.seed ^ (ga.generation * 2654435761)) >>> 0);
  for (let tries = 0; genomes.length < rivals && tries < 50; tries++) add(ga.population[rng.int(ga.population.length)]);
  return out.concat(genomes);
}
