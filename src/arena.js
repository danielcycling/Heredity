// 目標によっては、地形や物を置く（箱落とし・ボール運び・階段のぼり）。2D/3D 共通。
// 置き場所と大きさは生き物の大きさに合わせて決める（小さい生き物にも大きい生き物にも同じ難しさに）。
//
// 単位は m、y は上向き。位置はどれも中心、大きさ w(x)・h(y)・d(z) は全長。2D では z と d を使わない。
//   terrain : 動かない地形。コアが触れたら「接地」とみなす
//   fixtures: 動かない台（地面ではない）
//   props   : 動く物 { kind: 'box' | 'ball', ..., density, damping? }。得点に使う物は props[0]
//             damping は転がり抵抗の代わり（どこまでも転がっていかないように）

/** 配置済みの節点の座標（物理座標）から大きさを測る */
export function measure(points) {
  let minX = Infinity;
  let maxX = -Infinity;
  let maxY = 0;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
    minZ = Math.min(minZ, p.z || 0);
    maxZ = Math.max(maxZ, p.z || 0);
  }
  if (!Number.isFinite(minX)) return { front: 0, length: 0.5, height: 0.5, width: 0.3 };
  return {
    front: maxX,
    length: Math.max(0.1, maxX - minX),
    height: Math.max(0.1, maxY),
    width: Math.max(0.1, maxZ - minZ),
  };
}

const DEPTH = 40; // 3D の地形の奥行き

/** 目標に合わせた配置。何も置かない目標なら null */
export function arenaFor(objective, size) {
  const { front, length: L, height: H, width: W } = size;
  if (objective === 'topple') {
    // 前方に台、その上に箱。箱を台から落とす
    const gap = Math.max(1, 2 * L);
    const pw = Math.max(0.2, 0.3 * H);
    const ph = Math.max(0.2, 0.7 * H);
    const pd = Math.max(0.3, W);
    const s = Math.max(0.08, 0.35 * H);
    const x = front + gap + pw / 2;
    return {
      terrain: [],
      fixtures: [{ x, y: ph / 2, w: pw, h: ph, d: pd }],
      props: [{ kind: 'box', x, y: ph + s / 2 + 0.001, w: s, h: s, d: pd, density: 0.3 }],
      fallY: ph, // 箱の中心がこれより下になったら落ちた
    };
  }
  if (objective === 'soccer') {
    // 前方の地面にボール。ボールを前へ運ぶ
    const r = Math.max(0.08, 0.3 * H);
    return {
      terrain: [],
      fixtures: [],
      props: [{ kind: 'ball', x: front + Math.max(0.3, 0.5 * L) + r, y: r, r, density: 0.15, damping: 0.3 }],
    };
  }
  if (objective === 'stairs') {
    // 前方に上り階段。15 段のあとは平らな高台が続く
    const rise = Math.max(0.03, 0.18 * H);
    const tread = Math.max(0.4, 0.8 * L);
    const x0 = front + Math.max(0.3, 0.5 * L);
    const terrain = [];
    const n = 15;
    for (let i = 0; i < n; i++) {
      const top = rise * (i + 1);
      const w = i === n - 1 ? 300 : tread;
      terrain.push({ x: x0 + tread * i + w / 2, y: top / 2, w, h: top, d: DEPTH });
    }
    return { terrain, fixtures: [], props: [] };
  }
  return null;
}

/** 点 p と線分 (ax,ay,az)-(bx,by,bz) の距離。2D では z を 0 にして使う */
export function segmentDistance(p, ax, ay, bx, by, az = 0, bz = 0) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const pz = p.z || 0;
  const len2 = dx * dx + dy * dy + dz * dz;
  let k = len2 > 0 ? ((p.x - ax) * dx + (p.y - ay) * dy + (pz - az) * dz) / len2 : 0;
  k = Math.max(0, Math.min(1, k));
  return Math.hypot(ax + dx * k - p.x, ay + dy * k - p.y, az + dz * k - pz);
}
