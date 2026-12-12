// 目標によっては、地形や物を置く。2D/3D 共通。
// 置き場所と大きさは生き物の大きさに合わせて決める（小さい生き物にも大きい生き物にも同じ難しさに）。
//
// 単位は m、y は上向き。位置はどれも中心、大きさ w(x)・h(y)・d(z) は全長。2D では z と d を使わない。
// angle があれば z 軸まわりの回転（rad）。
//   terrain : 動かない地形。コアが触れたら「接地」とみなす
//   fixtures: 動かない物（地面ではない）。glass: true は 3D で半透明に描く（天井など）
//   props   : 動く物 { kind: 'box' | 'ball', ..., density, damping? }。得点に使う物は props[0]
//             damping は転がり抵抗の代わり（どこまでも転がっていかないように）
//   base    : 生き物を置く高さ（高台から始まるコース）。既定 0
//   fallBelow: 重心がこれより下がったら「落下」で試行終了（溝・平均台）
//   boxFallY: 箱落としで、箱の中心がこれより下がったら落ちた
//   dropOnGround: props[0] が地面に触れたら試行終了（荷物運びで荷物を落とした）
//   props の massRatio: 指定があれば、重さを「生き物の体重 × massRatio」にする（density より優先）
//   target  : 「止まる」の目標地点の x。markers は描画用の旗 [{ x }]
//   ring    : 対決の土俵の半径（中心 x=0）。rings は 3D の描画用
//   flip    : 上下さかさまにして置く（起き上がり）。allowCoreTouch: コアが地面に着いても終わらない
//   goal    : シュートのゴールの範囲 { x0, x1, y1, d }（x0〜x1、高さ y1 未満、|z| < d/2）
//   finish  : レースのゴールまでの距離（重心がスタートからこれだけ前へ進んだらゴール）
//   football: サッカーのフィールド { F, r, W?, g?, depth? }（ゴールの線は x=±F。ボールの半径 r。
//             3D は幅 ±W の壁で囲み、ゴールの口は |z| < g、ゴールの奥行き depth）

import { Rng } from './rng.js';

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
  if (!Number.isFinite(minX)) return { front: 0, back: 0, length: 0.5, height: 0.5, width: 0.3 };
  return {
    front: maxX,
    back: minX,
    length: Math.max(0.1, maxX - minX),
    height: Math.max(0.1, maxY),
    width: Math.max(0.1, maxZ - minZ),
  };
}

/**
 * 対決の土俵（半径 R の円、中心は x=0）。外に出るかコアが地面に着いたら負け。
 * 半径は大きい方の体長 × 2（体の大きさが違う 2 体でも同じ決め方）
 */
export function duelArena(length, dim) {
  const ring = Math.max(1.5, 2 * length);
  return { ...empty(), ring, allowCoreTouch: true, markers: dim === '2d' ? [{ x: -ring }, { x: ring }] : [], rings: [{ r: ring }] };
}

/**
 * サッカーのフィールド。中央にボール、両端にゴール（x=±F）。L・H は大きい方の体の長さと高さ。
 * 2D：ボールの中心がゴールの線を越えたら得点。3D：周りを壁で囲み、ゴールの口（|z| < g）だけ開ける
 */
export function footballArena(L, H, dim) {
  const r = Math.max(dim === '3d' ? 0.06 : 0.1, 0.25 * H);
  const F = Math.max(dim === '3d' ? 0.8 : 2.5, 1.5 * L); // ゴールの線（中心からの距離）
  const a = {
    ...empty(),
    allowCoreTouch: true,
    football: { F, r },
    props: [{ kind: 'ball', x: 0, y: r, r, density: 0.15, damping: 0.3 }],
    markers: dim === '2d' ? [{ x: -F }, { x: F }] : [],
  };
  if (dim === '3d') {
    const W = Math.max(1, 0.6 * F); // 幅の半分
    const g = 0.4 * W; // ゴールの口の幅の半分
    const depth = Math.max(0.3, 4 * r);
    const hw = Math.max(0.25, 1.2 * H); // 壁の高さ
    const t = 0.05;
    const wall = (x, z, w, d) => a.fixtures.push({ x, y: hw / 2, z, w, h: hw, d, glass: true });
    for (const sz of [-1, 1]) wall(0, sz * (W + t / 2), 2 * F + 2 * t, t); // 横の壁
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) wall(sx * (F + t / 2), (sz * (g + W)) / 2, t, W - g); // ゴールの両わきの壁
      wall(sx * (F + depth + t / 2), 0, t, 2 * g + 2 * t); // ゴールの奥
      for (const sz of [-1, 1]) wall(sx * (F + depth / 2), sz * (g + t / 2), depth, t); // ゴールの横
    }
    Object.assign(a.football, { W, g, depth });
  }
  return a;
}

/** レースのコース（地形の目標）。flat は何も置かない */
export const RACE_COURSES = {
  flat: { label: '平地', objective: null },
  slope: { label: '坂', objective: 'slope' },
  tilt: { label: '揺れる床', objective: 'tilt' },
  bumpy: { label: 'でこぼこ道', objective: 'bumpy' },
  hurdles: { label: 'ハードル', objective: 'hurdles' },
  stairs: { label: '階段', objective: 'stairs' },
};
/** レースの距離(m)。体の大きさによらず同じ */
export const RACE_DISTANCE = { '2d': 15, '3d': 5 };

/** 2 体の大きさを合わせる（どちらにも同じコースを作るため、大きい方に合わせる） */
export function mergeSizes(a, b) {
  return {
    front: Math.max(a.front, b.front),
    back: Math.min(a.back, b.back),
    length: Math.max(a.length, b.length),
    height: Math.max(a.height, b.height),
    width: Math.max(a.width, b.width),
  };
}

const DEPTH = 40; // 3D の地形の奥行き

/** 地面(y=0)から top までの箱（地形用） */
const block = (x0, x1, top, extra = {}) => ({ x: (x0 + x1) / 2, y: top / 2, w: x1 - x0, h: top, d: DEPTH, ...extra });

/** 折れ線（坂）を、下に厚みのある板の並びにする */
export function ramp(points, thick) {
  const out = [];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    // 上面が a-b に来るように、法線の逆向きへ厚みの半分ずらす。つなぎ目に隙間ができないよう少し長く
    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);
    out.push({
      x: (a.x + b.x) / 2 - (nx * thick) / 2,
      y: (a.y + b.y) / 2 - (ny * thick) / 2,
      w: len + thick * 0.2,
      h: thick,
      d: DEPTH,
      angle,
    });
  }
  return out;
}

const empty = () => ({ terrain: [], fixtures: [], props: [] });

/** 揺れる床の板の、時刻 t（秒）での傾き */
export const swingAngle = (s, t) => s.amp * Math.sin((2 * Math.PI * t) / s.period + s.phase);

/**
 * 目標に合わせた配置。何も置かない目標なら null
 * size: measure() の結果（地面に置いたときの座標で測る）。dim: '2d' | '3d'
 */
export function arenaFor(objective, size, dim = '2d') {
  const { front, length: L, height: H, width: W } = size;
  const ahead = front + Math.max(0.5, 0.8 * L); // コースの始まり
  if (objective === 'hurdles') {
    // 一定間隔のハードル（動かない板）
    const a = empty();
    const h = Math.max(0.03, 0.3 * H);
    const t = Math.max(0.02, 0.05 * H);
    const gap = Math.max(0.8, 2 * L);
    for (let i = 0; i < 30; i++) a.fixtures.push({ x: ahead + gap * i, y: h / 2, w: t, h, d: DEPTH });
    return a;
  }
  if (objective === 'ceiling') {
    // 低い天井。かがむか這うかしないと進めない
    const a = empty();
    const hc = Math.max(0.05, 0.6 * H);
    const t = Math.max(0.05, 0.1 * H);
    a.fixtures.push({ x: ahead + 100, y: hc + t / 2, w: 200, h: t, d: DEPTH, glass: true });
    return a;
  }
  if (objective === 'gaps') {
    // 高台の上のコース。だんだん広くなる溝がある。溝に落ちたら終わり
    const a = empty();
    const base = Math.max(0.3, H);
    a.base = base;
    a.fallBelow = base - 0.5 * H;
    const plat = Math.max(0.6, 1.5 * L);
    let x = ahead;
    a.terrain.push(block(-200, x, base));
    for (let i = 0; i < 20; i++) {
      x += Math.max(0.05, (0.15 + 0.08 * i) * L); // 溝
      const x1 = x + (i === 19 ? 300 : plat);
      a.terrain.push(block(x, x1, base));
      x = x1;
    }
    return a;
  }
  if (objective === 'slope') {
    // 5° ずつ急になる上り坂（40° まで）
    const a = empty();
    const seg = Math.max(1.5, 3 * L);
    const pts = [{ x: ahead - seg, y: 0 }, { x: ahead, y: 0 }];
    for (let deg = 5; deg <= 40; deg += 5) {
      const len = deg === 40 ? 100 : seg;
      const r = (deg * Math.PI) / 180;
      const p = pts[pts.length - 1];
      pts.push({ x: p.x + len * Math.cos(r), y: p.y + len * Math.sin(r) });
    }
    a.terrain = ramp(pts.slice(1), Math.max(0.5, H));
    return a;
  }
  if (objective === 'tilt') {
    // 板ごとにシーソーのように揺れる床。板は地面に埋め込まれていて、先へ行くほど大きく揺れる
    const a = empty();
    const w = Math.max(0.8, L);
    const h = Math.max(0.1, 0.3 * H);
    for (let i = 0; i < 30; i++) {
      const deg = Math.min(25, 8 + 1.5 * i);
      a.swings = a.swings || [];
      a.swings.push({
        x: ahead + w * (i + 0.5), y: -h / 2, w: w * 0.98, h, d: DEPTH,
        amp: (deg * Math.PI) / 180, period: 3, phase: i * 1.3,
      });
    }
    return a;
  }
  if (objective === 'bumpy') {
    // 石が散らばったでこぼこ道（配置は毎回同じ）
    const a = empty();
    const rng = new Rng(20250101);
    let x = front + Math.max(0.2, 0.3 * L);
    const end = x + 40;
    while (x < end) {
      const rocks = dim === '3d' ? 1 + rng.int(3) : 1;
      for (let k = 0; k < rocks; k++) {
        const s = rng.range(0.15, 0.5) * H;
        const rock = { x, y: 0, w: s * rng.range(0.8, 1.6), h: s, d: DEPTH, angle: rng.range(-0.4, 0.4) };
        if (dim === '3d') {
          rock.d = s * rng.range(0.8, 2);
          rock.z = rng.range(-1, 1) * Math.max(0.3, W);
        }
        a.terrain.push(rock);
      }
      x += Math.max(0.12, 0.4 * L) * rng.range(0.6, 1.4);
    }
    return a;
  }
  if (objective === 'beam') {
    // 高台から細い平均台を渡る。落ちたら終わり（3D 向け）
    const a = empty();
    const base = Math.max(0.3, H);
    a.base = base;
    a.fallBelow = base - 0.5 * H;
    const x0 = front + Math.max(0.3, 0.5 * L);
    a.terrain.push(block(-200, x0, base));
    a.terrain.push({ ...block(x0, x0 + 200, base), d: Math.max(0.06, 0.6 * W) });
    return a;
  }
  if (objective === 'dropoff') {
    // 高台から下り階段をおりる
    const a = empty();
    const n = 8;
    const rise = Math.max(0.05, 0.4 * H);
    const base = rise * n;
    a.base = base;
    const tread = Math.max(0.4, L);
    let x = front + Math.max(0.3, 0.5 * L);
    a.terrain.push(block(-200, x, base));
    for (let i = 1; i < n; i++) {
      a.terrain.push(block(x, x + tread, base - rise * i));
      x += tread;
    }
    return a;
  }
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
      boxFallY: ph,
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
  if (objective === 'stop') {
    // 体長の 3 倍ほど先の旗（重心は x=0 あたりから始まる）
    const target = Math.max(1.5, 3 * L);
    return { ...empty(), target, markers: [{ x: target }] };
  }
  if (objective === 'rightup') {
    return { ...empty(), flip: true, allowCoreTouch: true };
  }
  if (objective === 'duel') return duelArena(L, dim);
  if (objective === 'kickup') {
    // 前方の地面に軽いボール。どれだけ高く上げられるか
    const r = Math.max(0.06, 0.2 * H);
    return { ...empty(), props: [{ kind: 'ball', x: front + Math.max(0.2, 0.3 * L) + r, y: r, r, density: 0.08, damping: 0.1 }] };
  }
  if (objective === 'sumo') {
    // 前方に重い箱（体重の半分）。どれだけ押せるか
    const s = Math.max(0.15, 0.6 * H);
    const d = Math.max(0.3, W);
    return { ...empty(), props: [{ kind: 'box', x: front + 0.05 + s / 2, y: s / 2 + 0.001, w: s, h: s, d, density: 1, massRatio: 0.5 }] };
  }
  if (objective === 'fetch') {
    // 少し先にボール。スタート地点より手前へ持ち帰る
    const r = Math.max(0.08, 0.3 * H);
    return { ...empty(), props: [{ kind: 'ball', x: front + Math.max(1, 1.5 * L) + r, y: r, r, density: 0.15, damping: 0.3 }] };
  }
  if (objective === 'goal') {
    // 目の前のボールを、前方のゴールへ入れる
    const r = Math.max(0.08, 0.25 * H);
    const bx = front + Math.max(0.2, 0.3 * L) + r;
    const gx = bx + Math.max(1.5, 3 * L); // ゴールの入口
    const gw = 4 * r; // 奥行き（x）
    const gh = 4 * r; // 高さ
    const gd = Math.max(8 * r, 2 * W); // 幅（3D の z）
    const t = Math.max(0.02, 0.2 * r);
    const fixtures = [
      { x: gx + gw + t / 2, y: (gh + t) / 2, w: t, h: gh + t, d: gd + 2 * t }, // 奥の壁
      { x: gx + gw / 2, y: gh + t / 2, w: gw + t, h: t, d: gd + 2 * t }, // 屋根（クロスバー）
    ];
    if (dim === '3d') {
      for (const side of [-1, 1]) fixtures.push({ x: gx + gw / 2, y: gh / 2, z: side * (gd / 2 + t / 2), w: gw, h: gh, d: t });
    }
    return {
      ...empty(),
      fixtures,
      props: [{ kind: 'ball', x: bx, y: r, r, density: 0.15, damping: 0.3 }],
      goal: { x0: gx, x1: gx + gw, y1: gh, d: gd },
    };
  }
  if (objective === 'dominoes') {
    // 前方に並んだドミノ。何枚倒せるか。間隔はだんだん広がり、後半は連鎖しない（自分で倒しに行く）
    const h = Math.max(0.15, 0.8 * H);
    const t = h * 0.12;
    const d = Math.max(0.3, W);
    const props = [];
    let x = front + Math.max(0.3, 0.5 * L);
    for (let i = 0; i < 12; i++) {
      props.push({ kind: 'box', x, y: h / 2 + 0.001, w: t, h, d, density: 0.3, domino: true });
      x += h * (0.5 + 0.12 * i);
    }
    return { ...empty(), props };
  }
  if ((objective === 'carry' || objective === 'carry2') && size.core) {
    // コアの上に荷物を乗せる（2 段はその上にもう 1 つ）。落とさずに進む
    const c = size.core;
    const s = Math.max(0.06, Math.min(0.6 * c.length, 0.5 * H));
    const d = Math.max(0.1, Math.min(s, 2 * c.width + 0.1));
    const props = [{ kind: 'box', x: c.x, y: c.top + s * 0.3 + 0.005, z: c.z, w: s, h: s * 0.6, d, density: 1, massRatio: 0.15 }];
    if (objective === 'carry2') {
      const s2 = 0.75 * s;
      props.push({ kind: 'box', x: c.x, y: c.top + s * 0.6 + 0.01 + s2 * 0.3, z: c.z, w: s2, h: s2 * 0.6, d: 0.75 * d, density: 1, massRatio: 0.08 });
    }
    return { ...empty(), props, dropOnGround: true };
  }
  return null;
}

/** コアの骨の上面（荷物運び用）。a, b は骨の両端の物理座標、width は太さ(m) */
export function coreInfo(a, b, width) {
  return {
    x: (a.x + b.x) / 2,
    z: ((a.z || 0) + (b.z || 0)) / 2,
    top: Math.max(a.y, b.y) + width / 2,
    length: Math.hypot(b.x - a.x, b.y - a.y, (b.z || 0) - (a.z || 0)),
    width,
  };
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
