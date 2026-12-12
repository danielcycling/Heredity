// 2 体が同じ世界で競う種目のうち、押し出し相撲・サッカー以外のもの（綱引き・キング・オブ・ザ・ヒル・陣取り）。
// 2D / 3D 共通の配置・得点・勝ち負けの決め方。物理（体の置き方・綱）は physics/build.js と 3d/physics3d.js。
//
// どれも A（自分）から見て書く。A は -x 側、B は +x 側。
//  綱引き（tug）：2 体が背中合わせ（A は -x 向き、B は +x 向き）で、コアどうしを綱（最大の長さ＝はじめの距離）でつなぐ。
//    綱の真ん中が自分の側へ D 動いたら勝ち。時間切れは綱の真ん中の位置で判定
//  キング・オブ・ザ・ヒル（hill）：真ん中に台（両側は坂）。重心が台の上面の上にあり、相手より真ん中に近い（か相手が上にいない）間が
//    「王様」。王様の時間が長い方の勝ち。同じなら、真ん中への近さの平均で判定
//  陣取り（territory）：壁で囲まれた場の両側にボールが 1 つずつ（はじめはどちらも自分の陣地）。
//    終わったとき相手の陣地にあるボールが多い方の勝ち。同じなら、ボールの平均の位置で判定

import { ramp } from './arena.js';

export const CONTESTS = {
  tug: {
    label: '綱引き',
    duration: 10,
    help: '2 体が背中合わせで、コアどうしを綱でつなぐ。綱の真ん中を自分の側へ線（体長の半分）まで引き込めば勝ち（10〜20 点、早いほど高い）。負ければその負の値。時間切れなら綱の真ん中の位置で 0〜±5 点。相手は、下で形と強さを選ぶ練習相手の CPU と、集団から選んだ 3 体。その平均が適応度になる。',
  },
  hill: {
    label: 'キング・オブ・ザ・ヒル',
    duration: 15,
    help: '真ん中に台（両側は坂）。重心が台の上にあり、相手より真ん中に近い（か相手が台の上にいない）間が「王様」。点数は 20 ×（自分が王様の時間 − 相手が王様の時間）÷ 試行時間 に、真ん中への近さの差の平均（±2 点）を足したもの。相手は、下で形と強さを選ぶ練習相手の CPU と、集団から選んだ 3 体。その平均が適応度になる。',
  },
  territory: {
    label: '陣取り',
    duration: 15,
    help: '壁で囲まれた場に、それぞれの前にボールが 1 つずつ。終わったとき相手の陣地（真ん中の線の向こう）にあるボールの数を競う。点数は 5 ×（相手の陣地のボール − 自分の陣地のボール）に、ボールの平均の位置（相手の陣地の端で +5）を足したもの。相手は、下で形と強さを選ぶ練習相手の CPU と、集団から選んだ 3 体。その平均が適応度になる。',
  },
};
export const CONTEST_KEYS = Object.keys(CONTESTS);
export const isContest = (k) => CONTEST_KEYS.includes(k);

/** 判定で引き分けにする差（綱引き・ヒルは 0〜1 の割合、陣取りはボールの平均の位置） */
export const CONTEST_MARGIN = { tug: 0.05, hill: 0.02, territory: 0.05 };
/** キング・オブ・ザ・ヒル：王様の時間の差がこれ(秒)未満なら、近さの判定へ */
export const HILL_MARGIN = 0.25;

/**
 * 種目の場。L・H は大きい方の体の長さと高さ(m)
 * 戻り値には、体の置き場所を決める gap（A の前端／背中から真ん中までの距離）を含める
 */
export function contestArena(mode, L, H, dim) {
  const base = { terrain: [], fixtures: [], props: [], allowCoreTouch: true };
  if (mode === 'tug') {
    const D = Math.max(dim === '3d' ? 0.15 : 0.3, 0.5 * L);
    return { ...base, tug: { D }, markers: [{ x: -D, line: true }, { x: D, line: true }], gap: Math.max(0.1, 0.3 * L) };
  }
  if (mode === 'hill') {
    const h = Math.max(0.05, 0.3 * H);
    const top = Math.max(dim === '3d' ? 0.2 : 0.4, 0.4 * L); // 上面の幅の半分
    const run = h / Math.tan((15 * Math.PI) / 180); // 15° の坂
    const thick = Math.max(0.2, h);
    const pts = [{ x: -top - run, y: 0 }, { x: -top, y: h }, { x: top, y: h }, { x: top + run, y: 0 }];
    return { ...base, terrain: ramp(pts, thick), hill: { h, top, start: top + run }, gap: top + run + Math.max(0.05, 0.1 * L) };
  }
  // 陣取り
  const r = Math.max(dim === '3d' ? 0.06 : 0.1, 0.25 * H);
  const s = Math.max(dim === '3d' ? 0.25 : 0.4, 0.5 * L); // ボールの位置（±s）
  const gap = s + r + Math.max(0.05, 0.15 * L);
  const F = gap + Math.max(dim === '3d' ? 0.6 : 1.5, 1.5 * L); // 壁（±F）
  const hw = Math.max(0.3, 1.2 * H);
  const t = 0.05;
  const a = {
    ...base,
    territory: { F, r },
    props: [-s, s].map((x) => ({ kind: 'ball', x, y: r, r, density: 0.15, damping: 0.3 })),
    gap,
    markers: [{ x: 0, line: true }],
  };
  const wall = (x, z, w, d) => a.fixtures.push({ x, y: hw / 2, z, w, h: hw, d, glass: true });
  const W = dim === '3d' ? Math.max(0.8, 0.6 * F) : 20; // 3D は横も壁で囲む
  for (const sx of [-1, 1]) wall(sx * (F + t / 2), 0, t, 2 * W);
  if (dim === '3d') for (const sz of [-1, 1]) wall(0, sz * (W + t / 2), 2 * F + 2 * t, t);
  a.territory.W = W;
  return a;
}

/** 得点の記録（ScoreTracker が持つ） */
export function contestState() {
  return { result: null, at: -1, how: null, edge: 0, edgeSum: 0, kingA: 0, kingB: 0, balls: { a: 0, b: 0 }, mid: 0 };
}

/**
 * 1 ステップぶん記録する。
 * env.contest: 綱引き { mid }（綱の真ん中の x）、ヒル { a: { r, on }, b: { r, on } }（r は真ん中からの水平距離）、
 *   陣取り { balls: [x, ...] }
 */
export function contestUpdate(st, mode, c, arena, steps) {
  if (!c) return;
  if (mode === 'tug') {
    const { D } = arena.tug;
    st.mid = c.mid;
    st.edge = Math.max(-1, Math.min(1, -c.mid / D));
    if (st.result === null && Math.abs(c.mid) >= D) {
      st.result = c.mid < 0 ? 'win' : 'lose';
      st.how = 'pull';
      st.at = steps;
    }
    return;
  }
  if (mode === 'hill') {
    const { a, b } = c;
    if (a.on && (!b.on || a.r < b.r)) st.kingA++;
    else if (b.on && (!a.on || b.r < a.r)) st.kingB++;
    const R = arena.hill.start || 1;
    st.edgeSum += Math.max(-1, Math.min(1, (b.r - a.r) / R));
    st.edge = st.edgeSum / Math.max(1, steps);
    return;
  }
  const { F } = arena.territory;
  st.balls = { a: c.balls.filter((x) => x > 0).length, b: c.balls.filter((x) => x < 0).length };
  st.edgeSum += c.balls.reduce((s, x) => s + Math.max(-1, Math.min(1, x / F)), 0) / c.balls.length;
  st.edge = st.edgeSum / Math.max(1, steps);
}

/** A から見た点数 */
export function contestScore(st, mode, totalSteps) {
  const T = Math.max(1, totalSteps);
  if (mode === 'tug') {
    if (st.result === null) return 5 * st.edge;
    const v = 10 + 10 * Math.max(0, 1 - st.at / T);
    return st.result === 'win' ? v : -v;
  }
  if (mode === 'hill') return (20 * (st.kingA - st.kingB)) / T + 2 * st.edge;
  return 5 * (st.balls.a - st.balls.b) + 5 * st.edge;
}

/** 勝負がついたら試行を終える種目か（綱引きだけ） */
export const contestDecided = (st, mode) => mode === 'tug' && st.result !== null;

/** Simulation の result() に入れる記録 */
export function contestResult(st) {
  return { result: st.result, at: st.at, edge: st.edge, kingA: st.kingA, kingB: st.kingB, balls: { ...st.balls }, mid: st.mid };
}

/**
 * 1 本の勝ち負けを「左（A）から見て」決める。r は Simulation の result()（r.contest がある）
 * dt は 1 ステップの秒数（ヒルの時間の差に使う）
 * 戻り値 { result: 'win'|'lose'|'draw', how }
 */
export function contestOutcome(mode, r, dt) {
  if (r.exploded || !r.contest) return { result: 'draw', how: 'draw' };
  const c = r.contest;
  const judge = (e) => (Math.abs(e) < CONTEST_MARGIN[mode] ? { result: 'draw', how: 'draw' } : { result: e > 0 ? 'win' : 'lose', how: 'judge' });
  if (mode === 'tug') return c.result ? { result: c.result, how: 'pull' } : judge(c.edge);
  if (mode === 'hill') {
    const d = (c.kingA - c.kingB) * dt;
    if (Math.abs(d) >= HILL_MARGIN) return { result: d > 0 ? 'win' : 'lose', how: 'king' };
    return judge(c.edge);
  }
  if (c.balls.a !== c.balls.b) return { result: c.balls.a > c.balls.b ? 'win' : 'lose', how: 'balls' };
  return judge(c.edge);
}

/** 再生画面の表示（例「綱 −0.32m」「王様 3.2 − 1.0 秒」「ボール 2 − 0」） */
export function contestText(sim, dt, entry = {}) {
  const c = sim.tracker.contest;
  const mode = sim.tracker.objective;
  const t = { win: '勝ち', lose: '負け', draw: '引き分け', ...(entry.duelText || {}) };
  if (mode === 'tug') return c.result ? `${t[c.result]}・引き込み` : `綱 ${(-c.mid).toFixed(2)}m`;
  if (mode === 'hill') return `王様 ${(c.kingA * dt).toFixed(1)} − ${(c.kingB * dt).toFixed(1)} 秒`;
  return `ボール ${c.balls.a} − ${c.balls.b}`;
}

/** 再生画面で全体が入るようにする広さ（中心からの距離 m）。綱引きは 0（2 体を追う） */
export function contestSpan(arena) {
  if (arena.territory) return arena.territory.F + 0.3;
  if (arena.hill) return arena.hill.start * 1.8;
  return 0;
}
