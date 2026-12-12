// バトルロイヤル：3〜4 体が 1 つの土俵で同時に戦う。2D / 3D 共通の置き方・順位・点数。
//
//  - 土俵の外へ出る（重心が円の外）か、コアが地面に着いたら脱落。あとまで残った方が上の順位
//  - 同じステップに脱落したら同じ順位。時間切れで残った体は、土俵の中心に近い順（差がわずかなら同じ順位）
//  - 置き方：2D は一直線（左半分は右向き、右半分は左向き）。3D は円の上の 4 か所（N・E・S・W）から中心を向く
//  - ④ 対戦では、出場した人数と同じ回数だけ、立ち位置を 1 つずつずらして戦い、順位の点（自分より下の人数）を合計する

export const ROYALE_MIN = 3;
export const ROYALE_MAX = 4;
export const ROYALE_DURATION = 20;
/** 時間切れで残った体の、中心からの距離の差がこれ（土俵の半径に対する割合）未満なら同じ順位 */
export const ROYALE_MARGIN = 0.02;

/**
 * 土俵の半径 ring(m) と立ち位置 slots。lengths は立ち位置の順に並べた体の長さ(m)
 * 2D：slots[i] = { x, mirror }（x は体の中心、mirror なら左向き）。体を一列に並べ、間合いは平均の体長の 15%（押し出し相撲と同じ）
 * 3D：slots[i] = { x, z, k }（k は y 軸まわりに 90° × k 回す。k=0 は +x 向き）。西・東・南・北の順に中心を向く
 */
export function royaleLayout(lengths, dim) {
  const n = lengths.length;
  const L = Math.max(...lengths);
  if (dim === '3d') {
    const ring = Math.max(1.5, 2.2 * L);
    const r = 0.45 * ring;
    const slots = [{ x: -r, z: 0, k: 0 }, { x: r, z: 0, k: 2 }, { x: 0, z: -r, k: 3 }, { x: 0, z: r, k: 1 }];
    return { ring, slots: slots.slice(0, n) };
  }
  const gap = 0.15 * (lengths.reduce((a, b) => a + b, 0) / n);
  const total = lengths.reduce((a, b) => a + b, 0) + gap * (n - 1);
  let x = -total / 2;
  const slots = lengths.map((len) => {
    const c = x + len / 2;
    x += len + gap;
    return { x: c, mirror: c > 1e-9 };
  });
  return { ring: Math.max(1.5, total / 2 + 0.5 * L), slots };
}

/** 記録の初期値 */
export function royaleState(n) {
  return { out: new Array(n).fill(-1), how: new Array(n).fill(null), d: new Array(n).fill(0) };
}

/**
 * 1 ステップぶん記録する。bodies: [{ d（中心からの水平距離）, down（コアが地面）}]（立ち位置の順ではなく、選手の順）
 * 戻り値：残っている体の数
 */
export function royaleUpdate(st, bodies, ring, step) {
  let alive = 0;
  bodies.forEach((b, i) => {
    st.d[i] = b.d;
    if (st.out[i] >= 0) return;
    if (b.d > ring || b.down) {
      st.out[i] = step;
      st.how[i] = b.d > ring ? 'out' : 'down';
    } else alive++;
  });
  return alive;
}

/**
 * 順位（1 が一番上）。残った体は中心に近い順、脱落した体はあとで脱落した順
 * @returns [rank]（選手の順）
 */
export function royaleRanks(st, ring) {
  const n = st.out.length;
  const key = (i) => (st.out[i] < 0 ? [1, -st.d[i] / ring] : [0, st.out[i]]);
  const better = (i, j) => {
    const [ai, bi] = key(i);
    const [aj, bj] = key(j);
    if (ai !== aj) return ai > aj;
    if (ai === 1) return bi - bj > ROYALE_MARGIN; // 中心に近いほど上（差がわずかなら同じ）
    return bi > bj;
  };
  return Array.from({ length: n }, (_, i) => 1 + Array.from({ length: n }, (_, j) => j).filter((j) => better(j, i)).length);
}

/** 順位の点：自分より下の順位の人数 */
export function royalePoints(ranks) {
  return ranks.map((r) => ranks.filter((x) => x > r).length);
}

/** 再生画面の表示（例「残り 2 体」） */
export function royaleText(sim) {
  const st = sim.royaleState;
  const alive = st.out.filter((x) => x < 0).length;
  return sim.done ? `${royaleRanks(st, sim.built.arena.ring).map((r, i) => `${i + 1}:${r}位`).join(' ')}` : `残り ${alive} 体`;
}
