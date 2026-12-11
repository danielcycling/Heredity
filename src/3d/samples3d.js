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

export const SAMPLES3D = [
  legged('四つ足', [-0.3, 0.3]),
  legged('六本足', [-0.35, 0, 0.35], { height: 0.35, halfWidth: 0.14 }),
  inchworm(),
];

export function getSample3d(i = 0) {
  return JSON.parse(JSON.stringify(SAMPLES3D[i]));
}
