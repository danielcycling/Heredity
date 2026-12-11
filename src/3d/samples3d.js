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

export const SAMPLES3D = [
  legged('四つ足', [-0.3, 0.3]),
  legged('六本足', [-0.35, 0, 0.35], { height: 0.35, halfWidth: 0.14 }),
  inchworm(),
  human(),
];

export function getSample3d(i = 0) {
  return JSON.parse(JSON.stringify(SAMPLES3D[i]));
}
