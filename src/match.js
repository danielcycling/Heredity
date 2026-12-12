// 対戦：書き出した「選手」どうしを戦わせる。2D / 3D 共通の試合の進め方と総当たりの順位。
//
// 選手 fighter = { name, creature, genome, strength, objective, env, generation, fitness, dim }
// 1 本の勝負を実際に計算する関数 runBouts(jobs) は呼び出し側（2D / 3D）が渡す。
// 1 件の job = { creature, genome, options } で、Simulation の result() を返す。
//
// 種目（mode）
//  押し出し相撲（duel）
//   - 押し出し（重心が土俵の外）・転倒（コアが地面に着く）で負け。同時なら引き分け
//   - 時間切れは判定：土俵の中心に近い方の勝ち。差が土俵の半径の JUDGE_MARGIN 未満なら引き分け
//   - 1 試合は 2 本勝負。1 本目は 青が左、2 本目は左右を入れ替える
//   - 勝った本数が同じなら延長の 3 本目（間合いを広げ、時間は 1.5 倍）。それでも決まらなければ引き分け
//     （同じ組み合わせ・同じ立ち位置なら結果は毎回同じなので、3 本目は条件を変える）
//  サッカー（football）
//   - ボールを相手のゴールに入れたら 1 点。入ったら全員とボールを最初の位置に戻して続ける
//   - 前半（青が左）と後半（左右を入れ替え）の合計得点で勝ち負け
//   - 同点なら延長（間合いを広げ、時間 1.5 倍、先に 1 点取った方の勝ち）
//   - 延長も 0−0 なら判定：全部の時間を通したボールの平均の位置（相手の陣地にあったほど良い。
//     ゴールの線で ±1）の差で決める。差が BALL_MARGIN 未満なら引き分け
//  レース（race）
//   - 2 体が別々に同じコースを走る（ぶつからない）。重心が先にゴールの線を越えた方の勝ち。同時なら引き分け
//   - どちらもゴールしなければ、進んだ距離で判定（差が JUDGE_MARGIN 未満の割合なら引き分け）
//   - 転倒（コアが地面に着く）や物理の破綻はそこで止まる。1 試合 1 本

import { GENES_PER_JOINT, PHYSICS, STRENGTH_RANGE } from './config.js';

export const MODES = {
  duel: { label: '押し出し相撲', duration: 10 },
  football: { label: 'サッカー', duration: 20 },
  race: { label: 'レース', duration: 30 },
};
export const MODE_KEYS = Object.keys(MODES);
export const MATCH_DEFAULTS = { duration: 10, env: 'normal', mode: 'duel', course: 'flat' };
export const BALL_MARGIN = 0.05; // サッカーの判定（ボール支配）で引き分けにする差
export const JUDGE_MARGIN = 0.02;
export const EXTRA = { spacing: 2, duration: 1.5 };
export const POINTS = { win: 3, draw: 1, lose: 0 };

export const HOW_LABEL = { out: '押し出し', down: '転倒', judge: '判定', draw: '引き分け', both: '同時（引き分け）', goal: 'ゴール', finish: 'ゴール' };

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
  if (o.mode === 'race') return playRaces(fighters, pairs, o, runBouts, onProgress);
  const football = o.mode === 'football';
  const matches = pairs.map(([i, j]) => ({ i, j, result: { winner: null, wins: { a: 0, b: 0 }, tb: { a: 0, b: 0 }, bouts: [] } }));
  const plan = (m, left, spacing, duration, golden = false) => {
    const [L, R] = left === 'a' ? [fighters[m.i], fighters[m.j]] : [fighters[m.j], fighters[m.i]];
    const job = football
      ? footballJob(L, R, { env: o.env, duration, spacing, goldenGoal: golden })
      : boutJob(L, R, { env: o.env, duration, spacing });
    return { m, left, spacing, duration, golden, job };
  };
  const total = matches.length * 2;
  let done = 0;
  let extra = 0;
  const run = async (plans) => {
    const results = await runBouts(plans.map((p) => p.job));
    plans.forEach((p, k) => {
      const r = results[k];
      const right = p.left === 'a' ? 'b' : 'a';
      const res = p.m.result;
      if (football) {
        // 左の得点は r.goals.a、右の得点は r.goals.b
        const g = r.goals || { a: 0, b: 0 };
        const goals = { [p.left]: g.a, [right]: g.b };
        const winner = goals.a > goals.b ? 'a' : goals.b > goals.a ? 'b' : null;
        const at = p.golden && r.goalLog && r.goalLog.length ? r.goalLog[0].step : r.steps;
        const ball = r.exploded ? 0 : r.ball || 0; // 左から見たボールの平均の位置
        res.bouts.push({ left: p.left, winner, how: r.exploded ? 'draw' : winner ? 'goal' : 'draw', goals, ball: { [p.left]: ball, [right]: -ball }, golden: p.golden, time: at * PHYSICS.dt, spacing: p.spacing, duration: p.duration });
        res.wins.a += goals.a;
        res.wins.b += goals.b;
        return;
      }
      const { result, how } = boutOutcome(r);
      const winner = result === 'win' ? p.left : result === 'lose' ? right : null;
      if (winner) res.wins[winner]++;
      if (winner && (how === 'out' || how === 'down')) res.tb[winner]++; // 押し出し・転倒で勝った本数
      // 時間は勝負がついた時点（そのあとの「どこまで飛ぶか」の時間は含めない）
      const at = r.duelAt != null && r.duelAt >= 0 ? r.duelAt : r.steps;
      const fly = winner && how === 'out' ? r.duelFly || 0 : 0; // 相手を土俵の外へ飛ばした距離(m)
      res.bouts.push({ left: p.left, winner, how, time: at * PHYSICS.dt, fly, spacing: p.spacing, duration: p.duration });
    });
    done += plans.length;
    onProgress(done, total + extra);
  };
  // 本割（サッカーは前半・後半）：1 本目は青が左、2 本目は左右を入れ替える
  await run(matches.flatMap((m) => [plan(m, 'a', 1, o.duration), plan(m, 'b', 1, o.duration)]));
  if (football) for (const m of matches) m.result.tb = { a: m.result.wins.a - m.result.wins.b, b: m.result.wins.b - m.result.wins.a }; // 得失点差（延長は数えない）
  // 延長：勝った本数（サッカーは得点）が同じなら、間合いを広げ時間を延ばした 3 本目（サッカーは先に 1 点取った方の勝ち）
  const tied = matches.filter((m) => m.result.wins.a === m.result.wins.b);
  extra = tied.length;
  if (tied.length) await run(tied.map((m) => plan(m, 'a', EXTRA.spacing, o.duration * EXTRA.duration, football)));
  for (const m of matches) {
    const w = m.result.wins;
    m.result.winner = w.a > w.b ? 'a' : w.b > w.a ? 'b' : null;
    if (football && !m.result.winner) {
      // 延長も 0−0：ボール支配（全部の時間で重みをつけた平均）で判定
      let sum = 0;
      let t = 0;
      for (const b of m.result.bouts) {
        sum += b.ball.a * b.time;
        t += b.time;
      }
      const v = t > 0 ? sum / t : 0;
      m.result.ball = v;
      if (Math.abs(v) >= BALL_MARGIN) {
        m.result.winner = v > 0 ? 'a' : 'b';
        m.result.judge = true;
      }
    }
  }
  return matches;
}

/** サッカーの 1 本（前半・後半・延長）。left が左（右のゴールを狙う） */
export function footballJob(left, right, { env, duration, spacing = 1, goldenGoal = false }) {
  const j = boutJob(left, right, { env, duration, spacing });
  j.options.objective = 'football';
  if (goldenGoal) j.options.goldenGoal = true;
  return j;
}

/** レースの 1 人ぶん（相手の体はコースの大きさを決めるのに使う） */
export function raceJob(f, other, { env, duration, course }) {
  return { creature: f.creature, genome: f.genome, options: { objective: 'race', duration, env, course, strength: f.strength, raceWith: other.creature } };
}

/** レースの 1 本の結果（a・b それぞれの result()） */
export function raceOutcome(ra, rb) {
  const fin = (r) => (!r.exploded && r.finishAt != null && r.finishAt >= 0 ? r.finishAt : Infinity);
  const [fa, fb] = [fin(ra), fin(rb)];
  if (fa !== Infinity || fb !== Infinity) {
    if (fa === fb) return { winner: null, how: 'draw', at: fa };
    return { winner: fa < fb ? 'a' : 'b', how: 'finish', at: Math.min(fa, fb) };
  }
  // どちらもゴールしていない：進んだ距離で判定（破綻したほうは負け）
  const d = (r) => (r.exploded ? -Infinity : r.distance);
  const [da, db] = [d(ra), d(rb)];
  const at = Math.max(ra.steps || 0, rb.steps || 0);
  if (da === -Infinity && db === -Infinity) return { winner: null, how: 'draw', at };
  const scale = Math.max(0.1, Math.abs(Number.isFinite(da) ? da : 0), Math.abs(Number.isFinite(db) ? db : 0));
  if (Math.abs(da - db) < JUDGE_MARGIN * scale) return { winner: null, how: 'draw', at };
  return { winner: da > db ? 'a' : 'b', how: 'judge', at };
}

async function playRaces(fighters, pairs, o, runBouts, onProgress) {
  const matches = pairs.map(([i, j]) => ({ i, j, result: { winner: null, wins: { a: 0, b: 0 }, tb: { a: 0, b: 0 }, bouts: [] } }));
  const opts = { env: o.env, duration: o.duration, course: o.course };
  const jobs = matches.flatMap((m) => [raceJob(fighters[m.i], fighters[m.j], opts), raceJob(fighters[m.j], fighters[m.i], opts)]);
  const results = await runBouts(jobs);
  matches.forEach((m, k) => {
    const [ra, rb] = [results[2 * k], results[2 * k + 1]];
    const { winner, how, at } = raceOutcome(ra, rb);
    const res = m.result;
    if (winner) {
      res.wins[winner] = 1;
      if (how === 'finish') res.tb[winner] = 1; // ゴールして勝った数
    }
    res.winner = winner;
    const dist = (r) => (r.exploded ? 0 : r.distance);
    const status = (r) => (r.exploded ? 'exploded' : r.finishAt >= 0 ? 'finish' : r.coreTouched ? 'down' : r.fell ? 'fell' : 'time');
    res.bouts.push({
      left: 'a', winner, how, time: (Number.isFinite(at) ? at : o.duration / PHYSICS.dt) * PHYSICS.dt,
      dist: { a: dist(ra), b: dist(rb) }, status: { a: status(ra), b: status(rb) },
      finish: { a: ra.finishAt >= 0 ? ra.finishAt * PHYSICS.dt : null, b: rb.finishAt >= 0 ? rb.finishAt * PHYSICS.dt : null },
      duration: o.duration, course: o.course,
    });
  });
  onProgress(jobs.length, jobs.length);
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
    // 同点のときの順位の決め手：押し出し相撲は押し出し・転倒で勝った本数、サッカーは得失点差、レースはゴールして勝った数
    if (result.tb) {
      A.clean += result.tb.a;
      B.clean += result.tb.b;
    } else {
      for (const bt of result.bouts) {
        if (bt.winner && (bt.how === 'out' || bt.how === 'down')) rows[bt.winner === 'a' ? i : j].clean++;
      }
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
