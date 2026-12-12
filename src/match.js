// 対戦：書き出した「選手」どうしを土俵で戦わせる。2D / 3D 共通の試合の進め方と総当たりの順位。
//
// 選手 fighter = { name, creature, genome, strength, objective, env, generation, fitness, dim }
// 1 本の勝負を実際に計算する関数 runBout(left, right, options) は呼び出し側（2D / 3D）が渡す。
// runBout は Simulation の result()（duel・duelHow・duelEdge・steps）を返す。
//
// ルール
//  - 押し出し（重心が土俵の外）・転倒（コアが地面に着く）で負け。同時なら引き分け
//  - 時間切れは判定：土俵の中心に近い方の勝ち。差が土俵の半径の JUDGE_MARGIN 未満なら引き分け
//  - 1 試合は 2 本勝負。1 本目は 青が左、2 本目は左右を入れ替える
//  - 勝った本数が同じなら延長の 3 本目（間合いを広げ、時間は 1.5 倍）。それでも決まらなければ引き分け
//    （同じ組み合わせ・同じ立ち位置なら結果は毎回同じなので、3 本目は条件を変える）

import { GENES_PER_JOINT, PHYSICS, STRENGTH_RANGE } from './config.js';

export const MATCH_DEFAULTS = { duration: 10, env: 'normal' };
export const JUDGE_MARGIN = 0.02;
export const EXTRA = { spacing: 2, duration: 1.5 };
export const POINTS = { win: 3, draw: 1, lose: 0 };

export const HOW_LABEL = { out: '押し出し', down: '転倒', judge: '判定', draw: '引き分け', both: '同時（引き分け）' };

/** 1 本の結果を「左から見た勝ち負け」と決まり手にする */
export function boutOutcome(r) {
  if (r.exploded) return { result: 'draw', how: 'draw' };
  if (r.duel === 'win' || r.duel === 'lose') return { result: r.duel, how: r.duelHow || 'out' };
  if (r.duel === 'draw') return { result: 'draw', how: 'both' };
  // 時間切れ：判定
  const e = r.duelEdge || 0;
  if (Math.abs(e) < JUDGE_MARGIN) return { result: 'draw', how: 'draw' };
  return { result: e > 0 ? 'win' : 'lose', how: 'judge' };
}

/** 1 本の取組の計算内容。left が左（+x 向き）、right が右 */
export function boutJob(left, right, { env, duration, spacing = 1 }) {
  return {
    creature: left.creature,
    genome: left.genome,
    options: {
      objective: 'duel',
      duration,
      env,
      spacing,
      strength: left.strength,
      opponent: right.genome,
      oppCreature: right.creature,
      oppStrength: right.strength,
    },
  };
}

/**
 * 何試合かをまとめて行う（総当たりや 1 対 1）。
 * pairs: [[i, j]]（i が青、j が赤）
 * runBouts(jobs) → Promise<result()[]>（Worker のプールなど）
 * @returns {Promise<[{ i, j, result: { winner: 'a'|'b'|null, wins: {a, b}, bouts: [...] } }]>}
 */
export async function playMatches(fighters, pairs, options, runBouts, onProgress = () => {}) {
  const o = { ...MATCH_DEFAULTS, ...options };
  const matches = pairs.map(([i, j]) => ({ i, j, result: { winner: null, wins: { a: 0, b: 0 }, bouts: [] } }));
  const plan = (m, left, spacing, duration) => {
    const [L, R] = left === 'a' ? [fighters[m.i], fighters[m.j]] : [fighters[m.j], fighters[m.i]];
    return { m, left, spacing, duration, job: boutJob(L, R, { env: o.env, duration, spacing }) };
  };
  const total = matches.length * 2;
  let done = 0;
  let extra = 0;
  const run = async (plans) => {
    const results = await runBouts(plans.map((p) => p.job));
    plans.forEach((p, k) => {
      const r = results[k];
      const { result, how } = boutOutcome(r);
      const right = p.left === 'a' ? 'b' : 'a';
      const winner = result === 'win' ? p.left : result === 'lose' ? right : null;
      if (winner) p.m.result.wins[winner]++;
      // 時間は勝負がついた時点（そのあとの「どこまで飛ぶか」の時間は含めない）
      const at = r.duelAt != null && r.duelAt >= 0 ? r.duelAt : r.steps;
      const fly = winner && how === 'out' ? r.duelFly || 0 : 0; // 相手を土俵の外へ飛ばした距離(m)
      p.m.result.bouts.push({ left: p.left, winner, how, time: at * PHYSICS.dt, fly, spacing: p.spacing, duration: p.duration });
    });
    done += plans.length;
    onProgress(done, total + extra);
  };
  // 本割：1 本目は青が左、2 本目は左右を入れ替える
  await run(matches.flatMap((m) => [plan(m, 'a', 1, o.duration), plan(m, 'b', 1, o.duration)]));
  // 延長：勝った本数が同じなら、間合いを広げ時間を延ばした 3 本目
  const tied = matches.filter((m) => m.result.wins.a === m.result.wins.b);
  extra = tied.length;
  if (tied.length) await run(tied.map((m) => plan(m, 'a', EXTRA.spacing, o.duration * EXTRA.duration)));
  for (const m of matches) {
    const w = m.result.wins;
    m.result.winner = w.a > w.b ? 'a' : w.b > w.a ? 'b' : null;
  }
  return matches;
}

/** 1 対 1 の 1 試合 */
export async function playMatch(a, b, options, runBouts) {
  return (await playMatches([a, b], [[0, 1]], options, runBouts))[0].result;
}

/** 総当たりの組み合わせ（i < j） */
export function roundRobinPairs(n) {
  const out = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) out.push([i, j]);
  return out;
}

/**
 * 総当たりの順位表。matches: [{ i, j, result: playMatch の戻り値 }]
 * 並べ方：勝ち点 → 勝ち点が同じ選手どうしの直接対決の勝ち点 → 押し出し・転倒で勝った本数 → 名前（同じなら同順位）
 */
export function standings(fighters, matches) {
  const rows = fighters.map((f, idx) => ({ idx, name: f.name, points: 0, win: 0, draw: 0, lose: 0, clean: 0, played: 0 }));
  for (const m of matches) {
    const { i, j, result } = m;
    const A = rows[i];
    const B = rows[j];
    A.played++;
    B.played++;
    if (result.winner === 'a') { A.win++; B.lose++; A.points += POINTS.win; }
    else if (result.winner === 'b') { B.win++; A.lose++; B.points += POINTS.win; }
    else { A.draw++; B.draw++; A.points += POINTS.draw; B.points += POINTS.draw; }
    for (const bt of result.bouts) {
      if (bt.winner && (bt.how === 'out' || bt.how === 'down')) rows[bt.winner === 'a' ? i : j].clean++;
    }
  }
  // 勝ち点が同じ選手どうしの試合だけで数えた勝ち点（直接対決。2 人なら直接対決そのもの）
  const byPoints = new Map();
  for (const r of rows) byPoints.set(r.points, [...(byPoints.get(r.points) || []), r.idx]);
  for (const r of rows) {
    const group = new Set(byPoints.get(r.points));
    r.h2h = 0;
    for (const m of matches) {
      if (!group.has(m.i) || !group.has(m.j) || (m.i !== r.idx && m.j !== r.idx)) continue;
      const me = m.i === r.idx ? 'a' : 'b';
      r.h2h += m.result.winner === me ? POINTS.win : m.result.winner ? POINTS.lose : POINTS.draw;
    }
  }
  const key = (r) => [r.points, r.h2h, r.clean];
  rows.sort((x, y) => y.points - x.points || y.h2h - x.h2h || y.clean - x.clean || x.name.localeCompare(y.name, 'ja'));
  rows.forEach((r, k) => {
    const p = rows[k - 1];
    r.rank = p && key(p).every((v, n) => v === key(r)[n]) ? p.rank : k + 1;
  });
  return rows;
}

// ---- 選手のファイル ----

/**
 * 選手データを整える（壊れていれば例外）。
 * normalize: 体の正規化（2D / 3D）。motorCount: モーターの数を返す関数
 */
export function normalizeFighter(raw, { normalize, motorCount, dim }) {
  if (!raw || typeof raw !== 'object') throw new Error('選手のデータがありません');
  const creature = normalize(raw.creature);
  const n = motorCount(creature) * GENES_PER_JOINT;
  const genome = Array.isArray(raw.genome) ? raw.genome.map(Number) : [];
  if (genome.length !== n || !genome.every(Number.isFinite)) throw new Error('遺伝子が体と合いません');
  const strength = Number(raw.strength);
  return {
    name: String(raw.name || creature.name || '名前なし').slice(0, 40),
    dim,
    creature,
    genome,
    // 筋力は進化で選べる範囲（×0.2〜×3）に収める
    strength: Number.isFinite(strength) ? Math.min(STRENGTH_RANGE.max, Math.max(STRENGTH_RANGE.min, strength)) : 1,
    objective: typeof raw.objective === 'string' ? raw.objective : 'distance',
    env: typeof raw.env === 'string' ? raw.env : 'normal',
    generation: Number.isFinite(Number(raw.generation)) ? Number(raw.generation) : null,
    fitness: Number.isFinite(Number(raw.fitness)) ? Number(raw.fitness) : null,
  };
}
