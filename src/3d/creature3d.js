// 3D 版の体データ：型・正規化・検証・左右対称コピー。
//
// {
//   name, nodes:[{id,x,y,z}], bones:[{id,from,to,width,density}],
//   joints:[{node,boneA,boneB,motor,axis,lower,upper}], core
// }
// 単位はメートル。y が上、x が前、z が左右。axis は 'z' | 'x' | 'y'（AXES を参照）。
// 角度は度で、組み立てたときの姿勢を 0 とする相対角。

import { LIMITS3D, AXES } from './config3d.js';
import { nextId, nodeMap, boneMap, bonesByNode, boneComponents, clone, sameBody, motorJoints } from '../model/creature.js';

export { nextId, nodeMap, boneMap, bonesByNode, clone, sameBody, motorJoints };

export const DEFAULT_BONE3D = { width: 0.08, density: 1 };
export const DEFAULT_JOINT3D = { motor: true, axis: 'z', lower: -60, upper: 60 };

export function emptyCreature3d(name = '新しい生き物') {
  return { name, nodes: [], bones: [], joints: [], core: null };
}

export function boneLength3d(creature, bone, nodes = nodeMap(creature)) {
  const a = nodes.get(bone.from);
  const b = nodes.get(bone.to);
  if (!a || !b) return 0;
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

/** 骨の接続から関節リストを作り直す（設定は引き継ぐ）。2D 版と同じ規則 */
export function syncJoints3d(creature) {
  const old = new Map();
  for (const j of creature.joints || []) {
    old.set(`${j.node}|${j.boneB}`, j);
    old.set(`${j.node}|${j.boneA}|${j.boneB}`, j);
  }
  const joints = [];
  for (const [nodeId, boneIds] of bonesByNode(creature)) {
    if (boneIds.length < 2) continue;
    const [a, ...rest] = boneIds;
    for (const b of rest) {
      const prev = old.get(`${nodeId}|${a}|${b}`) || old.get(`${nodeId}|${b}`);
      joints.push({
        node: nodeId,
        boneA: a,
        boneB: b,
        motor: prev ? !!prev.motor : DEFAULT_JOINT3D.motor,
        axis: prev && AXES[prev.axis] ? prev.axis : DEFAULT_JOINT3D.axis,
        lower: prev ? prev.lower : DEFAULT_JOINT3D.lower,
        upper: prev ? prev.upper : DEFAULT_JOINT3D.upper,
      });
    }
  }
  creature.joints = joints;
  return creature;
}

export function normalize3d(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('体データがオブジェクトではありません');
  if (!Array.isArray(raw.nodes) || !Array.isArray(raw.bones)) {
    throw new Error('nodes と bones は配列である必要があります');
  }
  const c = {
    name: typeof raw.name === 'string' ? raw.name : '名前なし',
    nodes: raw.nodes.map((n) => ({ id: String(n.id), x: Number(n.x), y: Number(n.y), z: Number(n.z ?? 0) })),
    bones: raw.bones.map((b) => ({
      id: String(b.id),
      from: String(b.from),
      to: String(b.to),
      width: num(b.width, DEFAULT_BONE3D.width),
      density: num(b.density, DEFAULT_BONE3D.density),
    })),
    joints: Array.isArray(raw.joints)
      ? raw.joints.map((j) => ({
          node: String(j.node),
          boneA: String(j.boneA),
          boneB: String(j.boneB),
          motor: !!j.motor,
          axis: AXES[j.axis] ? j.axis : DEFAULT_JOINT3D.axis,
          lower: num(j.lower, DEFAULT_JOINT3D.lower),
          upper: num(j.upper, DEFAULT_JOINT3D.upper),
        }))
      : [],
    core: raw.core == null ? null : String(raw.core),
  };
  for (const n of c.nodes) {
    if (![n.x, n.y, n.z].every(Number.isFinite)) throw new Error(`点 ${n.id} の座標が数値ではありません`);
  }
  syncJoints3d(c);
  return c;
}

function num(v, d) {
  const n = Number(v);
  return v == null || !Number.isFinite(n) ? d : n;
}

/** 骨の一番低い点の y（太さを含む） */
export function boneBottom3d(bone, nodes) {
  const a = nodes.get(bone.from);
  const c = nodes.get(bone.to);
  if (!a || !c) return Infinity;
  return Math.min(a.y, c.y) - bone.width / 2;
}

/** 置いたときにコアが地面に触れるか */
export function coreStartsOnGround3d(creature, margin = 0.01) {
  const nodes = nodeMap(creature);
  const core = creature.bones.find((b) => b.id === creature.core);
  if (!core || !nodes.has(core.from) || !nodes.has(core.to)) return false;
  let lowest = Infinity;
  for (const b of creature.bones) lowest = Math.min(lowest, boneBottom3d(b, nodes));
  return boneBottom3d(core, nodes) <= lowest + margin;
}

/** 検証。戻り値は 2D 版と同じ形 { ok, errors, badBones, badNodes } */
export function validate3d(creature) {
  const L = LIMITS3D;
  const errors = [];
  const nodes = nodeMap(creature);
  const add = (message, extra = {}) => errors.push({ message, bones: [], nodes: [], ...extra });

  if (creature.bones.length === 0) add('骨がありません');
  if (creature.bones.length > L.maxBones) add(`骨は ${L.maxBones} 本までです（現在 ${creature.bones.length} 本）`);
  if (creature.nodes.length > L.maxNodes) add(`点は ${L.maxNodes} 個までです（現在 ${creature.nodes.length} 個）`);

  const seen = new Set();
  for (const n of creature.nodes) {
    if (seen.has('n' + n.id)) add(`点の ID ${n.id} が重複しています`, { nodes: [n.id] });
    seen.add('n' + n.id);
  }
  for (const b of creature.bones) {
    if (seen.has('b' + b.id)) add(`骨の ID ${b.id} が重複しています`, { bones: [b.id] });
    seen.add('b' + b.id);
  }

  const pairSeen = new Set();
  for (const b of creature.bones) {
    if (!nodes.has(b.from) || !nodes.has(b.to)) {
      add(`骨 ${b.id} の端点が存在しません`, { bones: [b.id] });
      continue;
    }
    if (b.from === b.to) {
      add(`骨 ${b.id} の両端が同じ点です`, { bones: [b.id] });
      continue;
    }
    const key = [b.from, b.to].sort().join('|');
    if (pairSeen.has(key)) add(`同じ2点の間に骨が重なっています（${b.id}）`, { bones: [b.id] });
    pairSeen.add(key);
    const len = boneLength3d(creature, b, nodes);
    if (len < L.minBoneLength) {
      add(`骨 ${b.id} が短すぎます（${len.toFixed(2)}m < ${L.minBoneLength}m）`, { bones: [b.id] });
    }
    if (!(b.width >= L.minWidth && b.width <= L.maxWidth)) {
      add(`骨 ${b.id} の太さは ${L.minWidth}〜${L.maxWidth}m にしてください`, { bones: [b.id] });
    }
    if (!(b.density >= L.minDensity && b.density <= L.maxDensity)) {
      add(`骨 ${b.id} の密度は ${L.minDensity}〜${L.maxDensity} にしてください`, { bones: [b.id] });
    }
  }

  const byNode = bonesByNode(creature);
  const lonely = [...byNode].filter(([, bs]) => bs.length === 0).map(([id]) => id);
  if (lonely.length) add(`骨につながっていない点があります（${lonely.length} 個）`, { nodes: lonely });

  if (creature.bones.length > 0) {
    const comp = boneComponents(creature);
    const counts = new Map();
    for (const c of comp.values()) counts.set(c, (counts.get(c) || 0) + 1);
    if (counts.size > 1) {
      let main = 0;
      let best = -1;
      for (const [c, n] of counts) if (n > best) { best = n; main = c; }
      const stray = creature.bones.filter((b) => comp.get(b.id) !== main).map((b) => b.id);
      add(`骨が ${counts.size} つのかたまりに分かれています。すべてつなげてください`, { bones: stray });
    }
  }

  if (!creature.core) add('コア（胴体）の骨が指定されていません');
  else if (!creature.bones.some((b) => b.id === creature.core)) add('コアに指定された骨が存在しません');
  else if (coreStartsOnGround3d(creature)) {
    add('コアが一番低い位置にあるため、置いた瞬間に地面に触れて評価が終わってしまいます。足になる骨をコアより下に伸ばしてください', { bones: [creature.core] });
  }

  const bones = boneMap(creature);
  for (const j of creature.joints) {
    if (!(j.lower <= j.upper)) add(`点 ${j.node} の関節：下限が上限より大きいです`, { nodes: [j.node] });
    if (j.lower < -180 || j.upper > 180) add(`点 ${j.node} の関節：角度制限は -180〜180 度です`, { nodes: [j.node] });
    if (!bones.has(j.boneA) || !bones.has(j.boneB)) add(`点 ${j.node} の関節が存在しない骨を参照しています`, { nodes: [j.node] });
  }
  if (!creature.joints.some((j) => j.motor)) add('モーター付きの関節が 1 つ以上必要です');

  const badBones = new Set(errors.flatMap((e) => e.bones));
  const badNodes = new Set(errors.flatMap((e) => e.nodes));
  return { ok: errors.length === 0, errors, badBones, badNodes };
}

const EPS = 1e-6;

/**
 * 左右対称にする：z ≠ 0 の点を z → −z に写した点と、それをつなぐ骨を足す（すでにあるものは足さない）。
 * 写した関節には元の関節の設定をコピーする（前後に振る関節はそのまま、それ以外は角度の向きが反転）。
 * @returns 追加した骨の数
 */
export function mirrorZ(creature) {
  const c = creature;
  const findAt = (x, y, z) => c.nodes.find((n) => Math.abs(n.x - x) < EPS && Math.abs(n.y - y) < EPS && Math.abs(n.z - z) < EPS);
  const mirrorOf = new Map();
  for (const n of [...c.nodes]) {
    if (Math.abs(n.z) < EPS) {
      mirrorOf.set(n.id, n.id);
      continue;
    }
    let m = findAt(n.x, n.y, -n.z);
    if (!m) {
      m = { id: nextId(c.nodes, 'n'), x: n.x, y: n.y, z: -n.z };
      c.nodes.push(m);
    }
    mirrorOf.set(n.id, m.id);
  }
  const boneMirror = new Map();
  const pairKey = (a, b) => [a, b].sort().join('|');
  const byPair = new Map(c.bones.map((b) => [pairKey(b.from, b.to), b]));
  let added = 0;
  for (const b of [...c.bones]) {
    const f = mirrorOf.get(b.from);
    const t = mirrorOf.get(b.to);
    if (!f || !t) continue;
    let m = byPair.get(pairKey(f, t));
    if (!m) {
      m = { id: nextId(c.bones, 'b'), from: f, to: t, width: b.width, density: b.density };
      c.bones.push(m);
      byPair.set(pairKey(f, t), m);
      added++;
    }
    boneMirror.set(b.id, m.id);
  }
  const before = c.joints.map((j) => ({ ...j }));
  syncJoints3d(c);
  // 新しくできた関節に、写す前の関節の設定をコピー
  for (const j of c.joints) {
    const src = before.find(
      (o) => mirrorOf.get(o.node) === j.node &&
        new Set([boneMirror.get(o.boneA), boneMirror.get(o.boneB)]).has(j.boneA) &&
        new Set([boneMirror.get(o.boneA), boneMirror.get(o.boneB)]).has(j.boneB) &&
        !(o.node === j.node && o.boneA === j.boneA && o.boneB === j.boneB),
    );
    const existed = before.some((o) => o.node === j.node && o.boneA === j.boneA && o.boneB === j.boneB);
    if (!src || existed) continue;
    j.motor = src.motor;
    j.axis = src.axis;
    // 鏡に写すと、前後に振る（z 軸）以外の回転は向きが逆になる。
    // また骨 A・B の順番が入れ替わった場合も角度の向きが逆になる。
    const swapped = j.boneA === boneMirror.get(src.boneB);
    const sign = (src.axis === 'z' ? 1 : -1) * (swapped ? -1 : 1);
    j.lower = sign > 0 ? src.lower : -src.upper;
    j.upper = sign > 0 ? src.upper : -src.lower;
  }
  return added;
}
