// 3D 版のサンプル。片側（z > 0）と中心だけを書いて、左右対称コピーで仕上げる。

import { normalize3d, mirrorZ } from './creature3d.js';

/** 簡易ビルダー */
function builder(name) {
  const c = { name, nodes: [], bones: [], joints: [], core: null };
  const ids = new Map();
  const node = (key, x, y, z) => {
    const id = 'n' + (c.nodes.length + 1);
    c.nodes.push({ id, x, y, z });
    ids.set(key, id);
    return id;
  };
  const bone = (from, to, width = 0.06) => {
    const id = 'b' + (c.bones.length + 1);
    c.bones.push({ id, from: ids.get(from), to: ids.get(to), width, density: 1 });
    return id;
  };
  /** 関節の設定（a, b は骨 ID、点は共有点） */
  const set = (a, b, opts) => c.joints.push({ boneA: a, boneB: b, ...opts });
  const finish = () => {
    // set() で書いた設定を、正規化後の関節（boneA/boneB の順は自動）に当てはめる
    const wanted = c.joints;
    c.joints = [];
    const out = normalize3d(c);
    for (const w of wanted) {
      const j = out.joints.find((x) => (x.boneA === w.boneA && x.boneB === w.boneB) || (x.boneA === w.boneB && x.boneB === w.boneA));
      if (!j) continue;
      const swapped = j.boneA !== w.boneA;
      j.motor = w.motor;
      j.axis = w.axis || 'z';
      j.lower = swapped ? -w.upper : w.lower;
      j.upper = swapped ? -w.lower : w.upper;
    }
    mirrorZ(out);
    return out;
  };
  return { c, node, bone, set, finish };
}

const RIGID = { motor: false, axis: 'z', lower: 0, upper: 0 };

/** 胴体に肩（横棒）と脚を付けた多脚の生き物 */
function legged(name, xs, opts = {}) {
  const { c, node, bone, set, finish } = builder(name);
  const H = opts.height ?? 0.45; // 胴体の高さ
  const W = opts.halfWidth ?? 0.16; // 肩の半幅
  // 胴体（中心線上）
  xs.forEach((x, i) => node('s' + i, x, H, 0));
  const spine = [];
  for (let i = 0; i + 1 < xs.length; i++) spine.push(bone('s' + i, 's' + (i + 1), 0.12));
  c.core = spine[Math.floor((spine.length - 1) / 2)];
  for (let i = 1; i < spine.length; i++) set(spine[i - 1], spine[i], { motor: true, axis: 'y', lower: -15, upper: 15 });
  // 各節に肩と脚（片側）
  xs.forEach((x, i) => {
    node('h' + i, x, H, W);
    node('k' + i, x + 0.02, H * 0.5, W + 0.04);
    node('f' + i, x + 0.06, 0, W + 0.06);
    const shoulder = bone('s' + i, 'h' + i, 0.06);
    const thigh = bone('h' + i, 'k' + i, 0.06);
    const shin = bone('k' + i, 'f' + i, 0.05);
    // その点で最初に並ぶ骨（関節の骨 A）は、手前の胴体の骨
    const parent = spine[Math.max(0, i - 1)];
    set(parent, shoulder, RIGID);
    set(shoulder, thigh, { motor: true, axis: 'z', lower: -45, upper: 45 });
    set(thigh, shin, { motor: true, axis: 'z', lower: -40, upper: 40 });
  });
  return finish();
}

function inchworm() {
  const { c, node, bone, set, finish } = builder('シャクトリムシ');
  node('f1', -0.5, 0.03, 0);
  node('k1', -0.25, 0.35, 0);
  node('k2', 0.25, 0.35, 0);
  node('f2', 0.5, 0.03, 0);
  node('t1', -0.5, 0.03, 0.15);
  node('t2', 0.5, 0.03, 0.15);
  const leg1 = bone('f1', 'k1', 0.06);
  const core = bone('k1', 'k2', 0.09);
  const leg2 = bone('k2', 'f2', 0.06);
  const toe1 = bone('f1', 't1', 0.05);
  const toe2 = bone('f2', 't2', 0.05);
  c.core = core;
  set(leg1, core, { motor: true, axis: 'z', lower: -70, upper: 70 });
  set(core, leg2, { motor: true, axis: 'z', lower: -70, upper: 70 });
  set(leg1, toe1, { motor: true, axis: 'z', lower: -40, upper: 40 });
  set(leg2, toe2, { motor: true, axis: 'z', lower: -40, upper: 40 });
  return finish();
}

/**
 * 人間：胴体（コア）・頭・腕・脚。片側（z > 0）の手足を書いて左右対称にする。
 * 角度の向き（z 軸まわり、横から見て反時計回りが＋）：
 *   股関節 ＋ で脚が前へ、ひざ − で曲がる、ひじ ＋ で前に曲がる
 * モーターは角度制限の真ん中を中心に振れるので、制限は今の姿勢のまわりにほぼ対称にしてある
 * （真ん中がずれていると、最初からしゃがみ込んで倒れる）。
 * 決まったリズムで関節を振るだけなので、じっと立ち続けることはできない。倒れずに前へ進む動きを進化で探す。
 */
function human() {
  const { c, node, bone, set, finish } = builder('人間');
  // 体の中心線
  node('pelvis', 0, 0.92, 0);
  node('neck', 0, 1.42, 0);
  node('head', 0, 1.68, 0);
  // 脚（片側）
  node('hip', 0, 0.92, 0.1);
  // 足は水平に置き（傾いているとつま先から着地して倒れる）、かかと＋つま先の 2 本にして
  // 足首を足裏の真ん中に置く。こうすると前後どちらに傾いても支えられる
  node('knee', 0, 0.5, 0.1);
  node('ankle', 0, 0.04, 0.1);
  node('heel', -0.1, 0.04, 0.1);
  node('toe', 0.16, 0.04, 0.1);
  // 腕（片側）
  node('shoulder', 0, 1.4, 0.2);
  node('elbow', -0.01, 1.12, 0.22);
  node('hand', 0.03, 0.86, 0.22);

  const spine = bone('pelvis', 'neck', 0.22);
  const head = bone('neck', 'head', 0.16);
  const pelvis = bone('pelvis', 'hip', 0.12);
  const thigh = bone('hip', 'knee', 0.11);
  const shin = bone('knee', 'ankle', 0.08);
  const foot = bone('ankle', 'toe', 0.07);
  const heel = bone('ankle', 'heel', 0.07);
  const collar = bone('neck', 'shoulder', 0.08);
  const upperArm = bone('shoulder', 'elbow', 0.07);
  const forearm = bone('elbow', 'hand', 0.06);
  c.core = spine;

  set(spine, head, RIGID);
  set(spine, pelvis, RIGID);
  set(spine, collar, RIGID);
  set(pelvis, thigh, { motor: true, axis: 'z', lower: -50, upper: 50 });
  set(thigh, shin, { motor: true, axis: 'z', lower: -60, upper: 20 });
  set(shin, foot, { motor: true, axis: 'z', lower: -30, upper: 30 });
  set(shin, heel, RIGID); // 足首の点で 3 本が集まる：かかとは骨 A（すね）と固定 → すねと一体になる
  set(collar, upperArm, { motor: true, axis: 'z', lower: -60, upper: 60 });
  set(upperArm, forearm, { motor: true, axis: 'z', lower: -30, upper: 60 });
  return finish();
}

/** ヘビ：地面をはう 5 節の胴と、少し持ち上げた軽い頭（コア）。節の関節は 横（y 軸）と縦（z 軸）に交互に曲がる。腹に左右のうろこ */
function snake() {
  const { c, node, bone, set, finish } = builder('ヘビ');
  const xs = [-0.75, -0.55, -0.35, -0.15, 0.05, 0.25];
  xs.forEach((x, i) => node('s' + i, x, 0.04, 0));
  node('s6', 0.38, 0.14, 0);
  node('s7', 0.52, 0.16, 0);
  const segs = [];
  for (let i = 0; i < 5; i++) segs.push(bone('s' + i, 's' + (i + 1), 0.07));
  const neck = bone('s5', 's6', 0.06);
  const head = bone('s6', 's7', 0.08);
  c.bones[c.bones.length - 1].density = 0.4;
  c.bones[c.bones.length - 2].density = 0.6;
  // 腹の左右のうろこ（細い体が横に転がって頭が地面に着かないように）
  for (const i of [1, 3, 5]) {
    node('w' + i, xs[i] - 0.02, 0.03, 0.11);
    const scale = bone('s' + i, 'w' + i, 0.04);
    set(segs[i - 1], scale, RIGID);
  }
  c.core = head;
  for (let i = 1; i < segs.length; i++) set(segs[i - 1], segs[i], { motor: true, axis: i % 2 ? 'y' : 'z', lower: -40, upper: 40 });
  set(segs[segs.length - 1], neck, { motor: true, axis: 'y', lower: -30, upper: 30 });
  set(neck, head, { motor: true, axis: 'z', lower: -25, upper: 25 });
  return finish();
}

/** カンガルー：前に傾いた胴（コア）、太い後ろ脚（ももは前へ、すねは後ろへ）、長い足、少し浮かせたしっぽ、短い腕 */
function kangaroo() {
  const { c, node, bone, set, finish } = builder('カンガルー');
  node('hip', 0, 0.45, 0);
  node('sh', 0.2, 0.78, 0);
  node('head', 0.32, 0.86, 0);
  node('tail', -0.42, 0.14, 0);
  node('hipS', 0, 0.45, 0.1);
  node('knee', 0.16, 0.26, 0.11);
  node('ankle', -0.08, 0.05, 0.11);
  node('toe', 0.22, 0.04, 0.11);
  node('shS', 0.2, 0.76, 0.11);
  node('hand', 0.3, 0.56, 0.12);
  const body = bone('hip', 'sh', 0.14);
  const head = bone('sh', 'head', 0.12);
  const tail = bone('hip', 'tail', 0.07);
  const pelvis = bone('hip', 'hipS', 0.08);
  const thigh = bone('hipS', 'knee', 0.09);
  const shin = bone('knee', 'ankle', 0.06);
  const foot = bone('ankle', 'toe', 0.06);
  const collar = bone('sh', 'shS', 0.05);
  const arm = bone('shS', 'hand', 0.04);
  c.core = body;
  set(body, head, RIGID);
  set(body, pelvis, RIGID);
  set(body, collar, RIGID);
  set(body, tail, { motor: true, axis: 'z', lower: -40, upper: 40 });
  set(pelvis, thigh, { motor: true, axis: 'z', lower: -50, upper: 50 });
  set(thigh, shin, { motor: true, axis: 'z', lower: -50, upper: 50 });
  set(shin, foot, { motor: true, axis: 'z', lower: -40, upper: 40 });
  set(collar, arm, { motor: true, axis: 'z', lower: -40, upper: 40 });
  return finish();
}

/** ダチョウ：小さな胴（コア）、長い 2 本の脚（足はかかと＋つま先）、長い首 */
function ostrich() {
  const { c, node, bone, set, finish } = builder('ダチョウ');
  node('tail', -0.22, 0.86, 0);
  node('hip', 0, 0.86, 0);
  node('chest', 0.16, 0.88, 0);
  node('nb', 0.26, 1.38, 0);
  node('beak', 0.4, 1.38, 0);
  node('hipS', 0, 0.86, 0.11);
  node('knee', 0.1, 0.5, 0.12);
  node('ankle', 0, 0.05, 0.12);
  node('toe', 0.17, 0.05, 0.12);
  node('heel', -0.1, 0.05, 0.12);
  const body = bone('tail', 'hip', 0.18);
  const body2 = bone('hip', 'chest', 0.18);
  const neck = bone('chest', 'nb', 0.06);
  const head = bone('nb', 'beak', 0.07);
  const pelvis = bone('hip', 'hipS', 0.08);
  const thigh = bone('hipS', 'knee', 0.09);
  const shin = bone('knee', 'ankle', 0.06);
  const foot = bone('ankle', 'toe', 0.05);
  const heel = bone('ankle', 'heel', 0.05);
  c.core = body;
  set(body, body2, RIGID);
  set(body, pelvis, RIGID);
  set(body2, neck, { motor: true, axis: 'z', lower: -25, upper: 25 });
  set(neck, head, RIGID);
  set(pelvis, thigh, { motor: true, axis: 'z', lower: -45, upper: 45 });
  set(thigh, shin, { motor: true, axis: 'z', lower: -45, upper: 45 });
  set(shin, foot, { motor: true, axis: 'z', lower: -30, upper: 30 });
  set(shin, heel, RIGID);
  return finish();
}

/** 車輪もどき：左右 2 つの八角形の輪を、真ん中の重い軸（コア）と 4 本ずつのスポークでつなぐ。軸とスポークの関節（1 本はモーター）で輪を回し、斜めの 4 か所の関節で輪の形を変えて転がる */
function wheel() {
  const { c, node, bone, set, finish } = builder('車輪もどき');
  const R = 0.35;
  const cy = R + 0.04;
  node('c0', 0, cy, 0);
  node('c1', 0, cy, 0.12);
  for (let i = 0; i < 8; i++) node('r' + i, R * Math.cos((Math.PI / 4) * i), cy + R * Math.sin((Math.PI / 4) * i), 0.2);
  const hub = bone('c0', 'c1', 0.08);
  const spokes = {};
  for (const i of [0, 2, 4, 6]) spokes[i] = bone('c1', 'r' + i, 0.04);
  const rim = [];
  for (let i = 0; i < 8; i++) rim.push(bone('r' + i, 'r' + ((i + 1) % 8), 0.06));
  c.core = hub;
  c.bones.find((b) => b.id === hub).density = 5; // 重い軸を振り子のように振って転がる
  for (const i of [0, 2, 4, 6]) {
    // 輪は軸のまわりに回れる。1 本だけモーター（輪と軸の角度を変える）
    set(hub, spokes[i], i === 0 ? { motor: true, axis: 'z', lower: -60, upper: 60 } : { motor: false, axis: 'z', lower: -60, upper: 60 });
    set(spokes[i], rim[i], RIGID);
    set(spokes[i], rim[(i + 7) % 8], { motor: false, axis: 'z', lower: -30, upper: 30 });
  }
  for (const i of [1, 3, 5, 7]) set(rim[i - 1], rim[i], { motor: true, axis: 'z', lower: -35, upper: 35 });
  const out = finish();
  // 軸の左右の半分（左右対称コピーでできる）をつなぐ関節は固定
  const c0 = out.nodes.find((n) => Math.abs(n.x) < 1e-9 && Math.abs(n.z) < 1e-9);
  for (const j of out.joints) if (j.node === c0.id) Object.assign(j, RIGID);
  return out;
}

/** カエル：前に上がった胴（コア）、たたんだ大きな後ろ脚、短い前脚 */
function frog() {
  const { c, node, bone, set, finish } = builder('カエル');
  node('rear', -0.15, 0.18, 0);
  node('front', 0.12, 0.27, 0);
  node('head', 0.24, 0.28, 0);
  node('hipS', -0.15, 0.18, 0.11);
  node('knee', 0.02, 0.1, 0.21);
  node('ankle', -0.18, 0.04, 0.19);
  node('toe', -0.02, 0.03, 0.19);
  node('shS', 0.12, 0.27, 0.11);
  node('hand', 0.16, 0.03, 0.14);
  const body = bone('rear', 'front', 0.14);
  const head = bone('front', 'head', 0.12);
  const pelvis = bone('rear', 'hipS', 0.06);
  const thigh = bone('hipS', 'knee', 0.07);
  const shin = bone('knee', 'ankle', 0.05);
  const foot = bone('ankle', 'toe', 0.05);
  const collar = bone('front', 'shS', 0.05);
  const arm = bone('shS', 'hand', 0.04);
  c.core = body;
  set(body, head, RIGID);
  set(body, pelvis, RIGID);
  set(body, collar, RIGID);
  set(pelvis, thigh, { motor: true, axis: 'z', lower: -50, upper: 50 });
  set(thigh, shin, { motor: true, axis: 'z', lower: -50, upper: 50 });
  set(shin, foot, { motor: true, axis: 'z', lower: -40, upper: 40 });
  set(collar, arm, { motor: true, axis: 'z', lower: -40, upper: 40 });
  return finish();
}

export const SAMPLES3D = [
  legged('四つ足', [-0.3, 0.3]),
  legged('六本足', [-0.35, 0, 0.35], { height: 0.35, halfWidth: 0.14 }),
  inchworm(),
  human(),
  snake(),
  kangaroo(),
  ostrich(),
  wheel(),
  frog(),
];

export function getSample3d(i = 0) {
  return JSON.parse(JSON.stringify(SAMPLES3D[i]));
}
