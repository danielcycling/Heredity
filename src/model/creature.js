// 体データ（JSON）の型・正規化・検証。
//
// {
//   name, nodes:[{id,x,y}], bones:[{id,from,to,width,density}],
//   joints:[{node,boneA,boneB,motor,lower,upper}], core
// }
// 座標はエディタの px（y は下向き）。関節の角度は度で、組み立てた時の姿勢を 0 とする相対角。

import { LIMITS } from '../config.js';

export const DEFAULT_BONE = { width: 8, density: 1 };
export const DEFAULT_JOINT = { motor: true, lower: -60, upper: 60 };

export function emptyCreature(name = '新しい生き物') {
  return { name, nodes: [], bones: [], joints: [], core: null };
}

export function clone(creature) {
  return JSON.parse(JSON.stringify(creature));
}

/** 新しい ID を作る（prefix + 連番。既存と衝突しないもの） */
export function nextId(items, prefix) {
  let max = 0;
  for (const it of items) {
    const m = /^(?:[a-z]+)(\d+)$/.exec(it.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return prefix + (max + 1);
}

export function nodeMap(creature) {
  return new Map(creature.nodes.map((n) => [n.id, n]));
}

export function boneMap(creature) {
  return new Map(creature.bones.map((b) => [b.id, b]));
}

export function boneLength(creature, bone, nodes = nodeMap(creature)) {
  const a = nodes.get(bone.from);
  const b = nodes.get(bone.to);
  if (!a || !b) return 0;
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** ノードごとに、そのノードを端点にもつ骨の ID 一覧 */
export function bonesByNode(creature) {
  const m = new Map(creature.nodes.map((n) => [n.id, []]));
  for (const b of creature.bones) {
    if (m.has(b.from)) m.get(b.from).push(b.id);
    if (m.has(b.to) && b.to !== b.from) m.get(b.to).push(b.id);
  }
  return m;
}

/**
 * 骨の接続から関節リストを作り直す。既存の関節設定（モーター・角度制限）は引き継ぐ。
 * 1 つのノードに k 本の骨があるときは、最初の骨(boneA)と残りの各骨の間に k-1 個の関節を作る。
 */
export function syncJoints(creature) {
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
        motor: prev ? !!prev.motor : DEFAULT_JOINT.motor,
        lower: prev ? prev.lower : DEFAULT_JOINT.lower,
        upper: prev ? prev.upper : DEFAULT_JOINT.upper,
      });
    }
  }
  creature.joints = joints;
  return creature;
}

/** モーター付き関節（遺伝子の並び順はこの配列の順） */
export function motorJoints(creature) {
  return creature.joints.filter((j) => j.motor);
}

/**
 * 外部から来たデータを正規化する（欠けた値を既定値で埋める）。
 * 型が根本的におかしい場合は例外を投げる。
 */
export function normalize(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('体データがオブジェクトではありません');
  if (!Array.isArray(raw.nodes) || !Array.isArray(raw.bones)) {
    throw new Error('nodes と bones は配列である必要があります');
  }
  const c = {
    name: typeof raw.name === 'string' ? raw.name : '名前なし',
    nodes: raw.nodes.map((n) => ({ id: String(n.id), x: Number(n.x), y: Number(n.y) })),
    bones: raw.bones.map((b) => ({
      id: String(b.id),
      from: String(b.from),
      to: String(b.to),
      width: num(b.width, DEFAULT_BONE.width),
      density: num(b.density, DEFAULT_BONE.density),
    })),
    joints: Array.isArray(raw.joints)
      ? raw.joints.map((j) => ({
          node: String(j.node),
          boneA: String(j.boneA),
          boneB: String(j.boneB),
          motor: !!j.motor,
          lower: num(j.lower, DEFAULT_JOINT.lower),
          upper: num(j.upper, DEFAULT_JOINT.upper),
        }))
      : [],
    core: raw.core == null ? null : String(raw.core),
  };
  for (const n of c.nodes) {
    if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) throw new Error(`ノード ${n.id} の座標が数値ではありません`);
  }
  syncJoints(c);
  return c;
}

function num(v, d) {
  const n = Number(v);
  return v == null || !Number.isFinite(n) ? d : n;
}

/** 骨のつながり（ノードを介して）で連結成分に分ける。戻り値: 骨ID → 成分番号 */
export function boneComponents(creature) {
  const parent = new Map();
  const find = (x) => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  const union = (a, b) => parent.set(find(a), find(b));
  for (const n of creature.nodes) parent.set('n:' + n.id, 'n:' + n.id);
  for (const b of creature.bones) {
    parent.set('b:' + b.id, 'b:' + b.id);
  }
  for (const b of creature.bones) {
    if (parent.has('n:' + b.from)) union('b:' + b.id, 'n:' + b.from);
    if (parent.has('n:' + b.to)) union('b:' + b.id, 'n:' + b.to);
  }
  const result = new Map();
  const ids = new Map();
  for (const b of creature.bones) {
    const r = find('b:' + b.id);
    if (!ids.has(r)) ids.set(r, ids.size);
    result.set(b.id, ids.get(r));
  }
  return result;
}

/**
 * 検証。
 * 戻り値: { ok, errors: [{ message, bones?:[], nodes?:[] }], badBones:Set, badNodes:Set }
 */
export function validate(creature) {
  const errors = [];
  const nodes = nodeMap(creature);
  const add = (message, extra = {}) => errors.push({ message, bones: [], nodes: [], ...extra });

  if (creature.bones.length === 0) add('骨がありません');
  if (creature.bones.length > LIMITS.maxBones) add(`骨は ${LIMITS.maxBones} 本までです（現在 ${creature.bones.length} 本）`);
  if (creature.nodes.length > LIMITS.maxNodes) add(`点は ${LIMITS.maxNodes} 個までです（現在 ${creature.nodes.length} 個）`);

  // ID の重複
  const seen = new Set();
  for (const n of creature.nodes) {
    if (seen.has('n' + n.id)) add(`点の ID ${n.id} が重複しています`, { nodes: [n.id] });
    seen.add('n' + n.id);
  }
  for (const b of creature.bones) {
    if (seen.has('b' + b.id)) add(`骨の ID ${b.id} が重複しています`, { bones: [b.id] });
    seen.add('b' + b.id);
  }

  // 骨の端点・長さ・幅・密度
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
    const len = boneLength(creature, b, nodes);
    if (len < LIMITS.minBoneLength) {
      add(`骨 ${b.id} が短すぎます（${len.toFixed(0)}px < ${LIMITS.minBoneLength}px）`, { bones: [b.id] });
    }
    if (!(b.width >= LIMITS.minWidth && b.width <= LIMITS.maxWidth)) {
      add(`骨 ${b.id} の太さは ${LIMITS.minWidth}〜${LIMITS.maxWidth} にしてください`, { bones: [b.id] });
    }
    if (!(b.density >= LIMITS.minDensity && b.density <= LIMITS.maxDensity)) {
      add(`骨 ${b.id} の密度は ${LIMITS.minDensity}〜${LIMITS.maxDensity} にしてください`, { bones: [b.id] });
    }
  }

  // 孤立した点
  const byNode = bonesByNode(creature);
  const lonely = [...byNode].filter(([, bs]) => bs.length === 0).map(([id]) => id);
  if (lonely.length) add(`骨につながっていない点があります（${lonely.length} 個）`, { nodes: lonely });

  // 連結性：最大の成分以外を赤くする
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

  // コア
  if (!creature.core) add('コア（胴体）の骨が指定されていません');
  else if (!creature.bones.some((b) => b.id === creature.core)) add('コアに指定された骨が存在しません');
  else if (coreStartsOnGround(creature)) {
    add('コアが一番低い位置にあるため、置いた瞬間に地面に触れて評価が終わってしまいます。足になる骨をコアより下に伸ばしてください', { bones: [creature.core] });
  }

  // 関節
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

/** 名前以外（形・関節・コア）が同じか。進化の結果が今の体に使えるかの判定に使う */
export function sameBody(a, b) {
  if (!a || !b) return false;
  const key = (c) => JSON.stringify([c.nodes, c.bones, c.joints, c.core]);
  return key(a) === key(b);
}

/** 骨の一番低い点の y（px、下向きが正）。骨の太さも含める */
export function boneBottom(bone, nodes) {
  const a = nodes.get(bone.from);
  const c = nodes.get(bone.to);
  if (!a || !c) return -Infinity;
  const len = Math.hypot(c.x - a.x, c.y - a.y) || 1;
  const r = bone.width / 2;
  return Math.max(a.y, c.y) + r * Math.abs((c.x - a.x) / len);
}

/** 置いたときにコアが地面に触れるか（コアの最下点が全体の最下点とほぼ同じ高さ） */
export function coreStartsOnGround(creature, margin = 3) {
  const nodes = nodeMap(creature);
  const core = creature.bones.find((b) => b.id === creature.core);
  if (!core || !nodes.has(core.from) || !nodes.has(core.to)) return false;
  let lowest = -Infinity;
  for (const b of creature.bones) lowest = Math.max(lowest, boneBottom(b, nodes));
  return boneBottom(core, nodes) >= lowest - margin;
}
