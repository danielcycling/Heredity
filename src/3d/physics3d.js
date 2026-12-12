// 3D 版の物理（Rapier）。体の JSON → ワールドの組み立てと、1 個体の評価。
//
// 骨 1 本 = 剛体 1 つ（カプセル）。関節は RevoluteJoint（ヒンジ）。
// すべての剛体を「回転なし」で作り、形はコライダー側を回して表す。こうすると組み立て時に
// 全剛体の座標系がそろうので、関節の角度 0 ＝ 組み立てた時の姿勢 になる。

import RAPIER from '../../vendor/rapier/rapier.mjs';
import { PHYSICS3D as P, AXES } from './config3d.js';
import { GENES_PER_JOINT, SIM_DEFAULTS } from '../config.js';
import { nodeMap, boneLength3d } from './creature3d.js';
import { ScoreTracker, DUEL_FOLLOW, VERSUS } from '../objectives.js';
import { arenaFor, swingAngle, measure, segmentDistance, coreInfo, duelArena, footballArena, mergeSizes, RACE_COURSES, RACE_DISTANCE } from '../arena.js';
import { envOf } from '../environments.js';
import { contestArena, isContest, contestDecided, contestResult } from '../contest.js';
import { royaleLayout, royaleState, royaleUpdate, royaleRanks, royalePoints } from '../royale.js';

export { RAPIER };

const DEG = Math.PI / 180;
// 衝突グループ（上位 16bit = 所属, 下位 16bit = ぶつかる相手）
const GROUP_GROUND = (0x0001 << 16) | 0xffff;
const GROUP_CREATURE = (0x0002 << 16) | 0x0001; // 地面とだけぶつかる（自己衝突なし）
const GROUP_DUEL_A = (0x0002 << 16) | 0x0001 | 0x0004; // 対決：地面と相手とぶつかる
const GROUP_DUEL_B = (0x0004 << 16) | 0x0001 | 0x0002;

let ready = null;
/** Rapier（WebAssembly）の初期化。使う前に一度 await する */
export function initPhysics() {
  if (!ready) {
    // 古い呼び出し方への警告が出ないよう、引数なしで呼ぶ
    ready = RAPIER.init();
  }
  return ready;
}

/** y 軸を単位ベクトル d に向ける四元数 */
export function quatFromY(d) {
  const w = 1 + d.y;
  if (w < 1e-8) return { x: 1, y: 0, z: 0, w: 0 }; // 真下向き：x 軸まわりに 180 度
  const q = { x: d.z, y: 0, z: -d.x, w };
  const n = Math.hypot(q.x, q.y, q.z, q.w);
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
}

/** 一番低い点（骨の太さ込み）が地面に触れ、重心が x=z=0 に来るようにするずらし量 */
export function spawnOffset3d(creature) {
  const nodes = nodeMap(creature);
  let minY = Infinity;
  let sx = 0;
  let sz = 0;
  let sw = 0;
  for (const b of creature.bones) {
    const a = nodes.get(b.from);
    const c = nodes.get(b.to);
    if (!a || !c) continue;
    minY = Math.min(minY, a.y - b.width / 2, c.y - b.width / 2);
    const m = boneLength3d(creature, b, nodes) * b.width * b.width * b.density;
    sx += ((a.x + c.x) / 2) * m;
    sz += ((a.z + c.z) / 2) * m;
    sw += m;
  }
  if (!Number.isFinite(minY)) return { x: 0, y: 0, z: 0 };
  return { x: sw ? -sx / sw : 0, y: -minY + P.spawnClearance, z: sw ? -sz / sw : 0 };
}

/** 体の前後の長さ(m)（土俵の大きさと立ち位置の間合いに使う） */
export function bodyLength3d(creature) {
  const xs = creature.nodes.map((n) => n.x);
  return xs.length ? Math.max(0.1, Math.max(...xs) - Math.min(...xs)) : 0.5;
}

/**
 * 2 体で対決：A（-x 側、+x 向き）と、上から見て 180° 回した B（+x 側、-x 向き）を向かい合わせに置く。
 * A の build に opp を付けて返す。2 体は互いにぶつかるが、それぞれ自分とはぶつからない
 * opp: { creature, strength }（なければ A と同じ）
 * spacing: 間合いの倍率（延長戦で広げる）
 */
export function buildDuel3d(creature, strength = 1, envKey = null, opp = {}, spacing = 1) {
  const other = opp.creature || creature;
  const la = bodyLength3d(creature);
  const lb = bodyLength3d(other);
  const gap = Math.max(0.05, 0.15 * ((la + lb) / 2)) * spacing;
  const a = buildWorld3d(creature, strength, 'duel', envKey, {
    groups: GROUP_DUEL_A,
    place: (size) => -(size.front + gap),
  });
  a.arena = { ...a.arena, ...duelArena(Math.max(la, lb), '3d') };
  a.opp = buildWorld3d(turn(other), opp.strength ?? strength, null, envKey, {
    world: a.world,
    ground: a.ground,
    groups: GROUP_DUEL_B,
    sign: (j) => (flips(j) ? -1 : 1),
    place: (size) => -size.back + gap,
  });
  return a;
}

/**
 * 綱引き・キング・オブ・ザ・ヒル・陣取り（src/contest.js）。A は -x 側、B は +x 側。
 * 綱引きは背中合わせ（A を 180° 回して -x 向き、B はそのまま +x 向き）で、コアどうしを綱でつなぐ。
 * ほかは押し出し相撲と同じく向かい合う。A の build に opp を付けて返す
 */
export function buildContest3d(mode, creature, strength = 1, envKey = null, opp = {}, spacing = 1) {
  const other = opp.creature || creature;
  const L = Math.max(bodyLength3d(creature), bodyLength3d(other));
  const arena = contestArena(mode, L, Math.max(bodyHeight3d(creature), bodyHeight3d(other)), '3d');
  const tug = mode === 'tug';
  const gap = arena.gap * (tug ? spacing : 1) + (tug ? 0 : (spacing - 1) * 0.15 * L);
  const flipSign = (j) => (flips(j) ? -1 : 1);
  const a = buildWorld3d(tug ? turn(creature) : creature, strength, mode, envKey, {
    groups: GROUP_DUEL_A, arena, sign: tug ? flipSign : undefined, place: (size) => -(size.front + gap),
  });
  a.opp = buildWorld3d(tug ? other : turn(other), opp.strength ?? strength, null, envKey, {
    world: a.world, ground: a.ground, groups: GROUP_DUEL_B, sign: tug ? undefined : flipSign, place: (size) => -size.back + gap,
  });
  if (tug) {
    const ca = a.core;
    const cb = a.opp.core;
    const pa = boneTransform(ca).pos;
    const pb = boneTransform(cb).pos;
    const len = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
    a.rope = { a: ca, b: cb };
    const joint = a.world.createImpulseJoint(RAPIER.JointData.rope(len, ca.localPos, cb.localPos), ca.body, cb.body, true);
    joint.setContactsEnabled(true);
  }
  return a;
}

/**
 * y 軸まわりに 90° × k 回した体（上から見て時計回り。k=1 で +x 向きが -z 向きになる）。
 * 軸が逆向きになった関節は、可動域を反転して _neg を付ける（動かす向きも逆にするため）
 */
function rotY(c, k) {
  k = ((k % 4) + 4) % 4;
  const r = (x, z) => {
    let p = [x, z];
    for (let i = 0; i < k; i++) p = [p[1], -p[0]];
    return p;
  };
  return {
    ...c,
    nodes: c.nodes.map((n) => {
      const [x, z] = r(n.x, n.z);
      return { ...n, x, z };
    }),
    joints: c.joints.map((j) => {
      if (j.axis === 'y') return j;
      const [x, z] = r(j.axis === 'x' ? 1 : 0, j.axis === 'z' ? 1 : 0);
      const axis = Math.abs(x) > 0.5 ? 'x' : 'z';
      const neg = (axis === 'x' ? x : z) < 0;
      return neg ? { ...j, axis, lower: -j.upper, upper: -j.lower, _neg: true } : { ...j, axis };
    }),
  };
}

/**
 * バトルロイヤル（src/royale.js）：list = [{ creature, strength }]（選手の順）を、slots[i] の立ち位置に置く。
 * 1 人目の build に others（2 人目から）と all（全員）を付けて返す。体どうしはみなぶつかる
 */
export function buildRoyale3d(list, envKey, slots) {
  const n = list.length;
  const { ring, slots: places } = royaleLayout(list.map((f) => bodyLength3d(f.creature)), '3d');
  const arena = { ...duelArena(Math.max(...list.map((f) => bodyLength3d(f.creature))), '3d'), ring, rings: [{ r: ring }] };
  const bits = list.map((_, i) => 0x0002 << i);
  const allBits = bits.reduce((a, b) => a | b, 0);
  let first = null;
  const all = list.map((f, i) => {
    const sl = places[slots[i]];
    const opts = {
      groups: (bits[i] << 16) | 0x0001 | (allBits & ~bits[i]),
      sign: (j) => (j._neg ? -1 : 1),
      place: () => sl.x,
      placeZ: () => sl.z,
    };
    if (first) Object.assign(opts, { world: first.world, ground: first.ground });
    else opts.arena = arena;
    const b = buildWorld3d(rotY(f.creature, sl.k), f.strength ?? 1, first ? null : 'royale', envKey, opts);
    if (!first) first = b;
    return b;
  });
  first.others = all.slice(1);
  first.all = all;
  return first;
}

// y 軸まわりに 180° 回した体。x・z 軸の関節は回転の向きが逆になるので、可動域と動かす向きも反転する
const flips = (j) => j.axis !== 'y';
function turn(c) {
  return {
    ...c,
    nodes: c.nodes.map((n) => ({ ...n, x: -n.x, z: -n.z })),
    joints: c.joints.map((j) => (flips(j) ? { ...j, lower: -j.upper, upper: -j.lower } : j)),
  };
}

/** 体の高さ(m) */
export function bodyHeight3d(creature) {
  const ys = creature.nodes.map((n) => n.y);
  return ys.length ? Math.max(0.1, Math.max(...ys) - Math.min(...ys)) : 0.3;
}

/** 地面に置いたときの大きさ（measure の結果） */
export function spawnSize3d(creature) {
  const off = spawnOffset3d(creature);
  return measure(creature.nodes.map((n) => ({ x: n.x + off.x, y: n.y + off.y, z: n.z + off.z })));
}

/** レース：コース（RACE_COURSES）を 2 体の大きい方に合わせて作り、ゴールの距離を付ける */
export function buildRace3d(creature, strength, envKey, course, distance, other = null) {
  const size = other ? mergeSizes(spawnSize3d(creature), spawnSize3d(other)) : spawnSize3d(creature);
  const c = RACE_COURSES[course] || RACE_COURSES.flat;
  const a = buildWorld3d(creature, strength, c.objective, envKey, { courseSize: size });
  const base = a.arena || { terrain: [], fixtures: [], props: [] };
  a.arena = { ...base, finish: distance, markers: [...(base.markers || []), { x: distance }] };
  return a;
}

/**
 * 障害物レース（2 体同時）：同じコースを同じ世界で、横に並んで走る（ぶつかり合う）。A は -z 側、B は +z 側
 * （試合では入れ替えてもう 1 本）。ゴールはそれぞれのスタート（重心）から distance 先。A の build に opp を付けて返す
 */
export function buildContactRace3d(creature, strength, envKey, course, distance, opp = {}, spacing = 1) {
  const other = opp.creature || creature;
  const size = mergeSizes(spawnSize3d(creature), spawnSize3d(other));
  const c = RACE_COURSES[course] || RACE_COURSES.flat;
  const gap = Math.max(0.03, 0.15 * size.width) * spacing;
  const a = buildWorld3d(creature, strength, c.objective, envKey, {
    courseSize: size, groups: GROUP_DUEL_A, placeZ: (s) => -(s.width / 2 + gap / 2),
  });
  a.opp = buildWorld3d(other, opp.strength ?? strength, null, envKey, {
    world: a.world, ground: a.ground, groups: GROUP_DUEL_B, placeZ: (s) => s.width / 2 + gap / 2,
  });
  const base = a.arena || { terrain: [], fixtures: [], props: [] };
  a.arena = { ...base, finish: distance, allowCoreTouch: true, markers: [...(base.markers || []), { x: distance }] };
  return a;
}

/**
 * サッカー：中央にボール、A（-x 側、+x 向き）と 180° 回した B（+x 側、-x 向き）がボールをはさんで向かい合う。
 * 周りを壁で囲み、両端のゴール（x=±F、|z| < g）。A の build に opp を付けて返す
 */
export function buildFootball3d(creature, strength = 1, envKey = null, opp = {}, spacing = 1) {
  const other = opp.creature || creature;
  const la = bodyLength3d(creature);
  const lb = bodyLength3d(other);
  const arena = footballArena(Math.max(la, lb), Math.max(bodyHeight3d(creature), bodyHeight3d(other)), '3d');
  const { r } = arena.football;
  const gap = Math.max(0.05, 0.15 * ((la + lb) / 2)) * spacing;
  const a = buildWorld3d(creature, strength, 'football', envKey, { groups: GROUP_DUEL_A, arena, place: (size) => -(size.front + r + gap) });
  a.opp = buildWorld3d(turn(other), opp.strength ?? strength, null, envKey, {
    world: a.world,
    ground: a.ground,
    groups: GROUP_DUEL_B,
    sign: (j) => (flips(j) ? -1 : 1),
    place: (size) => -size.back + r + gap,
  });
  const bodies = [...a.bodyList, ...a.opp.bodyList, ...a.props.map((p) => p.body)];
  a.initial = bodies.map((body) => ({ body, pos: { ...body.translation() }, rot: { ...body.rotation() } }));
  return a;
}

/** 覚えた位置と向きに戻し、止める（サッカーの得点のあと） */
export function restore3d(initial) {
  for (const { body, pos, rot } of initial) {
    body.setTranslation(pos, true);
    body.setRotation(rot, true);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }
}

/** 動かない関節（モーターなし・下限＝上限）でつながった骨をまとめる。戻り値: 骨ID → グループ番号 */
export function rigidGroups(creature) {
  const parent = new Map(creature.bones.map((b) => [b.id, b.id]));
  const find = (x) => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  for (const j of creature.joints) {
    if (!j.motor && j.lower === j.upper && parent.has(j.boneA) && parent.has(j.boneB)) {
      parent.set(find(j.boneA), find(j.boneB));
    }
  }
  const ids = new Map();
  const out = new Map();
  for (const b of creature.bones) {
    const r = find(b.id);
    if (!ids.has(r)) ids.set(r, ids.size);
    out.set(b.id, ids.get(r));
  }
  return out;
}

/**
 * strength: 筋力の倍率（最大トルクに掛ける）
 * objective: 進化の目標。物や地形を置く目標なら一緒に組み立てる
 */
export function buildWorld3d(creature, strength = 1, objective = null, envKey = null, opts = {}) {
  const env = envOf({ env: envKey });
  // opts.world / opts.ground があれば、その世界にもう 1 体置く（2 体で対決）
  const world = opts.world || new RAPIER.World({ x: 0, y: P.gravity * env.gravity, z: 0 });
  const groups = opts.groups ?? GROUP_CREATURE;
  // 起き上がり：上下さかさま（前後の軸まわりに 180° 回した姿）で置く
  if (objective === 'rightup') creature = { ...creature, nodes: creature.nodes.map((n) => ({ ...n, y: -n.y, z: -n.z })) };
  world.timestep = P.dt;
  world.numSolverIterations = P.solverIterations;
  world.numInternalPgsIterations = P.internalPgsIterations;

  // 地面の摩擦。氷の上などで倍率があるときは、体との組み合わせで小さい方を使う（平均だと滑らない）
  const groundDesc = (desc) => (env.friction === 1 ? desc.setFriction(P.groundFriction)
    : desc.setFriction(P.groundFriction * env.friction).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min));
  let ground = opts.ground;
  if (!ground) {
    const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
    ground = world.createCollider(
      groundDesc(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000)).setCollisionGroups(GROUP_GROUND),
      groundBody,
    );
  }

  const nodes = nodeMap(creature);
  const off = spawnOffset3d(creature);
  const toWorld = (n) => ({ x: n.x + off.x, y: n.y + off.y, z: n.z + off.z });
  // 目標の地形や物。地面に置いたときの大きさで決め、高台から始まるコースなら体を持ち上げる
  const coreBone = creature.bones.find((b) => b.id === creature.core);
  const size = measure(creature.nodes.map((n) => toWorld(n)));
  if (coreBone) size.core = coreInfo(toWorld(nodes.get(coreBone.from)), toWorld(nodes.get(coreBone.to)), coreBone.width);
  // opts.arena：配置を外から渡す（サッカー）。opts.courseSize：この大きさでコースを作る（レースで 2 体に同じコース）
  const arena = opts.arena !== undefined ? opts.arena : arenaFor(objective, opts.courseSize ? { ...opts.courseSize, core: size.core } : size, '3d');
  if (arena && arena.base) off.y += arena.base;
  if (opts.place) off.x += opts.place(size);
  if (opts.placeZ) off.z += opts.placeZ(size);

  // 骨ごとの形
  const shapes = creature.bones.map((b) => {
    const p1 = toWorld(nodes.get(b.from));
    const p2 = toWorld(nodes.get(b.to));
    const len = Math.hypot(p2.x - p1.x, p2.y - p1.y, p2.z - p1.z);
    const dir = { x: (p2.x - p1.x) / len, y: (p2.y - p1.y) / len, z: (p2.z - p1.z) / len };
    const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2, z: (p1.z + p2.z) / 2 };
    const vol = Math.PI * (b.width / 2) ** 2 * len;
    return { bone: b, len, mid, rot: quatFromY(dir), mass: vol * b.density };
  });

  // 固定の関節でつながった骨は 1 つの剛体にまとめる（関節がしならないように）
  const groupOf = rigidGroups(creature);
  const groupBodies = new Map();
  for (const sh of shapes) {
    const g = groupOf.get(sh.bone.id);
    if (!groupBodies.has(g)) groupBodies.set(g, { members: [], m: 0, x: 0, y: 0, z: 0 });
    const gb = groupBodies.get(g);
    gb.members.push(sh);
    gb.m += sh.mass;
    gb.x += sh.mid.x * sh.mass;
    gb.y += sh.mid.y * sh.mass;
    gb.z += sh.mid.z * sh.mass;
  }
  for (const gb of groupBodies.values()) {
    gb.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(gb.x / gb.m, gb.y / gb.m, gb.z / gb.m).setCanSleep(false)
        .setAngularDamping(env.angularDrag),
    );
  }

  const bodies = new Map(); // 骨ID → 剛体
  const bones = [];
  for (const sh of shapes) {
    const { body } = groupBodies.get(groupOf.get(sh.bone.id));
    const t = body.translation();
    const localPos = { x: sh.mid.x - t.x, y: sh.mid.y - t.y, z: sh.mid.z - t.z };
    const collider = world.createCollider(
      RAPIER.ColliderDesc.capsule(sh.len / 2, sh.bone.width / 2)
        .setTranslation(localPos.x, localPos.y, localPos.z)
        .setRotation(sh.rot)
        .setDensity(sh.bone.density * P.densityScale)
        .setFriction(P.friction)
        .setCollisionGroups(groups),
      body,
    );
    bodies.set(sh.bone.id, body);
    bones.push({
      id: sh.bone.id, body, collider, length: sh.len, width: sh.bone.width,
      isCore: sh.bone.id === creature.core, localPos, localRot: sh.rot,
    });
  }

  const g = Math.abs(P.gravity);
  const totalMass = shapes.reduce((sum, sh) => sum + sh.mass, 0);
  const shapeOf = new Map(shapes.map((sh) => [sh.bone.id, sh]));
  const joints = [];
  for (const j of creature.joints) {
    const bodyA = bodies.get(j.boneA);
    const bodyB = bodies.get(j.boneB);
    if (bodyA === bodyB) continue; // 同じ剛体にまとめた（固定の関節）
    const anchor = toWorld(nodes.get(j.node));
    const ta = bodyA.translation();
    const tb = bodyB.translation();
    const a1 = { x: anchor.x - ta.x, y: anchor.y - ta.y, z: anchor.z - ta.z };
    const a2 = { x: anchor.x - tb.x, y: anchor.y - tb.y, z: anchor.z - tb.z };
    const [ax, ay, az] = AXES[j.axis].vec;
    const axis = { x: ax, y: ay, z: az };
    const joint = world.createImpulseJoint(RAPIER.JointData.revolute(a1, a2, axis), bodyA, bodyB, true);
    joint.setContactsEnabled(false);
    // JointData.limits は効かないので、作ったあとに設定する
    joint.setLimits(j.lower * DEG, j.upper * DEG);
    let maxTorque = 0;
    let stiffness = 0;
    let damping = 0;
    if (j.motor) {
      // モーターの強さの自動調整：つながる骨の 質量×長さ に比例（骨単位で計算）
      // 3D では細い脚で重い胴体を支えることが多いので、体全体の質量 ×（つながる骨の長さの平均）も足す
      const sa = shapeOf.get(j.boneA);
      const sb = shapeOf.get(j.boneB);
      const local = (sa.mass * sa.len + sb.mass * sb.len) * P.densityScale;
      const whole = totalMass * P.densityScale * ((sa.len + sb.len) / 2) * P.bodyWeightShare;
      maxTorque = strength * P.torqueFactor * g * (local + whole);
      stiffness = maxTorque * P.motorStiffness;
      damping = maxTorque * P.motorDamping;
      joint.configureMotorModel(RAPIER.MotorModel.ForceBased);
      joint.setMotorMaxForce(maxTorque);
      joint.configureMotorPosition(0, stiffness, damping);
    }
    joints.push({
      def: j, joint, bodyA, bodyB, axis, localAnchorA: a1, maxTorque, stiffness, damping,
      mid: ((j.lower + j.upper) / 2) * DEG,
      half: ((j.upper - j.lower) / 2) * DEG,
      sign: opts.sign ? opts.sign(j) : 1,
    });
  }

  // 目標に応じた地形と物。どれも地面と同じ衝突グループ（生き物ともぶつかる）
  const groundColliders = [ground];
  const fixtures = [];
  const props = [];
  const swings = [];
  if (arena) {
    const fixed = (o, friction, isGround = false) => {
      const a = (o.angle || 0) / 2;
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(o.x, o.y, o.z || 0).setRotation({ x: 0, y: 0, z: Math.sin(a), w: Math.cos(a) }),
      );
      return world.createCollider(
        (isGround ? groundDesc(RAPIER.ColliderDesc.cuboid(o.w / 2, o.h / 2, o.d / 2)) : RAPIER.ColliderDesc.cuboid(o.w / 2, o.h / 2, o.d / 2).setFriction(friction)).setCollisionGroups(GROUP_GROUND),
        body,
      );
    };
    for (const t of arena.terrain) groundColliders.push(fixed(t, P.groundFriction, true));
    // 揺れる床の板。位置で動かす剛体（kinematic）で、地面と同じ扱い
    for (const sw of arena.swings || []) {
      const a = swingAngle(sw, 0) / 2;
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(sw.x, sw.y, sw.z || 0).setRotation({ x: 0, y: 0, z: Math.sin(a), w: Math.cos(a) }),
      );
      const collider = world.createCollider(groundDesc(RAPIER.ColliderDesc.cuboid(sw.w / 2, sw.h / 2, sw.d / 2)).setCollisionGroups(GROUP_GROUND), body);
      groundColliders.push(collider);
      swings.push({ ...sw, body });
    }
    for (const f of arena.fixtures) {
      fixed(f, P.friction);
      fixtures.push({ ...f });
    }
    const creatureMass = [...groupBodies.values()].reduce((m, gb) => m + gb.body.mass(), 0); // カプセルの丸い端も含めた実際の重さ
    for (const pr of arena.props) {
      const vol = pr.kind === 'ball' ? (4 / 3) * Math.PI * pr.r ** 3 : pr.w * pr.h * pr.d;
      const density = pr.massRatio ? (creatureMass * pr.massRatio) / vol : pr.density * P.densityScale;
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(pr.x, pr.y, pr.z || 0).setCanSleep(false)
          .setLinearDamping(pr.damping || 0).setAngularDamping((pr.damping || 0) + env.angularDrag),
      );
      const desc = pr.kind === 'ball'
        ? RAPIER.ColliderDesc.ball(pr.r)
        : RAPIER.ColliderDesc.cuboid(pr.w / 2, pr.h / 2, pr.d / 2);
      const collider = world.createCollider(
        desc.setDensity(density).setFriction(P.friction).setCollisionGroups(GROUP_GROUND),
        body,
      );
      props.push({ ...pr, body, collider });
    }
  }

  return {
    world,
    ground,
    env,
    groundColliders,
    arena,
    fixtures,
    props,
    swings,
    bodies,
    bodyList: [...groupBodies.values()].map((gb) => gb.body),
    bones,
    core: bones.find((b) => b.isCore),
    joints,
    motors: joints.filter((x) => x.def.motor),
  };
}

/** 骨のワールドでの位置と向き（描画用） */
export function boneTransform(bone) {
  const t = bone.body.translation();
  const q = bone.body.rotation();
  const pos = rotate(q, bone.localPos, t);
  const l = bone.localRot;
  const rot = {
    w: q.w * l.w - q.x * l.x - q.y * l.y - q.z * l.z,
    x: q.w * l.x + q.x * l.w + q.y * l.z - q.z * l.y,
    y: q.w * l.y - q.x * l.z + q.y * l.w + q.z * l.x,
    z: q.w * l.z + q.x * l.y - q.y * l.x + q.z * l.w,
  };
  return { pos, rot };
}

/** 関節の現在の角度（rad）。組み立て時が 0。B が A に対して軸まわりに回った量 */
export function jointAngle(j) {
  const qa = j.bodyA.rotation();
  const qb = j.bodyB.rotation();
  // q = conj(qa) * qb
  const w = qa.w * qb.w + qa.x * qb.x + qa.y * qb.y + qa.z * qb.z;
  const x = qa.w * qb.x - qa.x * qb.w - qa.y * qb.z + qa.z * qb.y;
  const y = qa.w * qb.y + qa.x * qb.z - qa.y * qb.w - qa.z * qb.x;
  const z = qa.w * qb.z - qa.x * qb.y + qa.y * qb.x - qa.z * qb.w;
  const s = x * j.axis.x + y * j.axis.y + z * j.axis.z;
  let ang = 2 * Math.atan2(s, w);
  if (ang > Math.PI) ang -= 2 * Math.PI;
  if (ang < -Math.PI) ang += 2 * Math.PI;
  return ang;
}

/** 関節の位置（ワールド座標）：骨 A に固定された点 */
export function jointWorldPosition(j) {
  const t = j.bodyA.translation();
  const q = j.bodyA.rotation();
  return rotate(q, j.localAnchorA, t);
}

export function rotate(q, v, add = { x: 0, y: 0, z: 0 }) {
  // v' = q v q*
  const ix = q.w * v.x + q.y * v.z - q.z * v.y;
  const iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x;
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y + add.x,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z + add.y,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x + add.z,
  };
}

/** 2D 版の Simulation と同じ形。initPhysics() を済ませてから使う */
export class Simulation3D {
  constructor(creature, genome, options = {}) {
    this.options = { ...SIM_DEFAULTS, ...options };
    this.creature = creature;
    this.genome = genome;
    const o = this.options;
    this.duel = o.objective === 'duel';
    this.football = o.objective === 'football';
    this.race = o.objective === 'race';
    this.contest = isContest(o.objective); // 綱引き・キング・オブ・ザ・ヒル・陣取り
    this.crace = o.objective === 'crace'; // 障害物レース（2 体同時）
    this.royale = o.objective === 'royale'; // バトルロイヤル（options.royale の全員が同じ土俵に）
    // 一覧がなければ、自分を 3 体（同じ遺伝子）
    if (this.royale && !o.royale) o.royale = [0, 1, 2].map(() => ({ creature, genome, strength: o.strength }));
    this.two = this.duel || this.football || this.contest || this.crace; // 2 体が同じ世界にいる
    const opp = { creature: o.oppCreature, strength: o.oppStrength };
    if (this.duel) this.built = buildDuel3d(creature, o.strength, o.env, opp, o.spacing || 1);
    else if (this.football) this.built = buildFootball3d(creature, o.strength, o.env, opp, o.spacing || 1);
    else if (this.royale) this.built = buildRoyale3d(o.royale, o.env, o.slots || o.royale.map((_, i) => i));
    else if (this.crace) this.built = buildContactRace3d(creature, o.strength, o.env, o.course, o.raceDistance || RACE_DISTANCE['3d'], opp, o.spacing || 1);
    else if (this.contest) this.built = buildContest3d(o.objective, creature, o.strength, o.env, opp, o.spacing || 1);
    else if (this.race) this.built = buildRace3d(creature, o.strength, o.env, o.course, o.raceDistance || RACE_DISTANCE['3d'], o.raceWith || null);
    else this.built = buildWorld3d(creature, o.strength, o.objective, o.env);
    this.kickoffStep = 0; // サッカー：最後に始めた（得点のあと戻した）ステップ。遺伝子の時計はここから
    this.totalSteps = Math.round(this.options.duration / P.dt);
    if (genome.length !== this.built.motors.length * GENES_PER_JOINT) {
      this.dispose();
      throw new Error(`遺伝子の長さが合いません（${genome.length} ≠ モーター ${this.built.motors.length} × ${GENES_PER_JOINT}）`);
    }
    const split = (g) => this.built.motors.map((_, i) => g.slice(i * GENES_PER_JOINT, (i + 1) * GENES_PER_JOINT));
    this.genes = split(genome);
    // 対決の相手の遺伝子（指定がなければ自分と同じ）
    if (this.two) {
      const opp = this.options.opponent || genome;
      const om = this.built.opp.motors;
      if (opp.length !== om.length * GENES_PER_JOINT) {
        this.dispose();
        throw new Error('相手の遺伝子の長さが合いません');
      }
      this.oppGenes = om.map((_, i) => opp.slice(i * GENES_PER_JOINT, (i + 1) * GENES_PER_JOINT));
    }
    if (this.royale) {
      this.otherGenes = this.built.others.map((b, k) => {
        const g = o.royale[k + 1].genome;
        if (g.length !== b.motors.length * GENES_PER_JOINT) {
          this.dispose();
          throw new Error('相手の遺伝子の長さが合いません');
        }
        return b.motors.map((_, i) => g.slice(i * GENES_PER_JOINT, (i + 1) * GENES_PER_JOINT));
      });
      this.royaleState = royaleState(o.royale.length);
    }
    this.stepCount = 0;
    this.work = 0; // モーターの仕事の累計（省エネ歩行で使う）
    this.trackWork = this.options.objective === 'efficient';
    this.targets = new Array(this.built.motors.length).fill(0);
    const start = this.centerOfMass();
    this.startX = start.x;
    const mass = this.built.bodyList.reduce((m, b) => m + b.mass(), 0);
    this.eref = mass * Math.abs(P.gravity) * Math.max(0.1, start.y - ((this.built.arena && this.built.arena.base) || 0));
    this.tracker = new ScoreTracker(this.options.objective, start, this.totalSteps, this.built.arena);
    // 障害物レース（2 体同時）：相手のゴールも数える
    if (this.crace) this.oppTracker = new ScoreTracker('crace', this.centerOfMass(this.built.opp.bodyList), this.totalSteps, this.built.arena);
    this.done = false;
    this.coreTouched = false;
    this.fell = false;
    this.dropped = false;
    this.exploded = false;
    this.distance = 0;
    this.fitness = 0;
  }

  /** 目標に沿った今の得点（ペナルティ前） */
  get score() {
    // バトルロイヤルは順位の点（自分より下の順位の人数）
    if (this.royale) return royalePoints(royaleRanks(this.royaleState, this.built.arena.ring))[0];
    return this.tracker.score;
  }

  get time() {
    return this.stepCount * P.dt;
  }

  centerOfMass(bodyList = this.built.bodyList) {
    let m = 0;
    let x = 0;
    let y = 0;
    let z = 0;
    for (const body of bodyList) {
      const bm = body.mass();
      const t = body.translation();
      m += bm;
      x += t.x * bm;
      y += t.y * bm;
      z += t.z * bm;
    }
    return { x: x / m, y: y / m, z: z / m };
  }

  step() {
    if (this.done) return false;
    const t = (this.stepCount - this.kickoffStep) * P.dt;
    const { motors, world } = this.built;
    for (let i = 0; i < motors.length; i++) {
      const m = motors[i];
      const [A, T, phi] = this.genes[i];
      const target = m.mid + A * m.half * Math.sin((2 * Math.PI * t) / T + phi);
      m.joint.configureMotorPosition(target, m.stiffness, m.damping);
      this.targets[i] = target;
    }
    if (this.two) {
      this.built.opp.motors.forEach((m, i) => {
        const [A, T, phi] = this.oppGenes[i];
        m.joint.configureMotorPosition(m.mid + m.sign * A * m.half * Math.sin((2 * Math.PI * t) / T + phi), m.stiffness, m.damping);
      });
    }
    if (this.royale) {
      this.built.others.forEach((b, k) => b.motors.forEach((m, i) => {
        const [A, T, phi] = this.otherGenes[k][i];
        m.joint.configureMotorPosition(m.mid + m.sign * A * m.half * Math.sin((2 * Math.PI * t) / T + phi), m.stiffness, m.damping);
      }));
    }
    this.applyMedium();
    // 揺れる床：このステップの終わりの傾きを指示する
    const t1 = (this.stepCount + 1) * P.dt;
    for (const sw of this.built.swings || []) {
      const a = swingAngle(sw, t1) / 2;
      sw.body.setNextKinematicRotation({ x: 0, y: 0, z: Math.sin(a), w: Math.cos(a) });
    }
    world.step();
    this.stepCount++;
    if (this.trackWork) this.addMotorWork();

    if (this.checkExplosion()) {
      this.exploded = true;
      this.finish();
      return false;
    }
    const com = this.centerOfMass();
    this.distance = com.x - this.startX;
    this.tracker.update(com, this.env());
    // 対決：勝負がついても DUEL_FOLLOW 秒は続けて、負けた側がどこまで飛ぶかを測る（引き分けはすぐ終わり）
    if (this.duel && this.tracker.duelAt >= 0
      && (this.tracker.duelResult === 'draw' || this.tracker.steps - this.tracker.duelAt >= Math.round(DUEL_FOLLOW / P.dt))) {
      this.finish();
      return false;
    }
    // 綱引き：勝負がついたら終わり
    if (this.contest && contestDecided(this.tracker.contest, this.tracker.objective)) {
      this.finish();
      return false;
    }
    // バトルロイヤル：残りが 1 体以下になったら終わり
    if (this.royale) {
      const bodies = this.built.all.map((b) => {
        const c = this.centerOfMass(b.bodyList);
        return { d: Math.hypot(c.x, c.z), down: this.coreTouchesGround(b) };
      });
      if (royaleUpdate(this.royaleState, bodies, this.built.arena.ring, this.stepCount) <= 1) {
        this.finish();
        return false;
      }
    }
    // 障害物レース（2 体同時）：どちらかがゴールしたら終わり
    if (this.crace) {
      const oc = this.centerOfMass(this.built.opp.bodyList);
      this.oppDistance = oc.x - this.oppTracker.start.x;
      this.oppTracker.update(oc, null);
      if (this.tracker.finishAt >= 0 || this.oppTracker.finishAt >= 0) {
        this.finish();
        return false;
      }
    }
    // レース：ゴールしたら終わり
    if (this.race && this.tracker.finishAt >= 0) {
      this.finish();
      return false;
    }
    // サッカー：得点したら（延長のゴールデンゴールなら終わり）全員を元の位置に戻して再開。
    // ボールが壁を越えて外に出たときも、得点なしで戻す
    if (this.football) {
      const g = this.goalCheck();
      if (g) {
        if (g !== 'out') this.tracker.addGoal(g);
        if (g !== 'out' && this.options.goldenGoal) {
          this.finish();
          return false;
        }
        this.kickoff();
      }
    }
    // 溝や平均台から落ちたら終わり
    const fb = this.built.arena && this.built.arena.fallBelow;
    if (fb != null && com.y < fb) {
      this.fell = true;
      this.finish();
      return false;
    }
    // 荷物を落としたら終わり
    if (this.built.arena && this.built.arena.dropOnGround && this.propOnGround()) {
      this.dropped = true;
      this.finish();
      return false;
    }
    if (!(this.built.arena && this.built.arena.allowCoreTouch) && this.coreTouchesGround()) {
      this.coreTouched = true;
      this.finish();
      return false;
    }
    if (this.stepCount >= this.totalSteps && !(this.duel && this.tracker.duelAt >= 0)) {
      this.finish();
      return false;
    }
    return true;
  }

  /** サッカー：'a'（A＝左の得点）| 'b' | 'out'（外に出た）| null */
  goalCheck() {
    const { F, W, g, depth } = this.built.arena.football;
    const p = this.built.props[0].body.translation();
    if (Math.abs(p.z) < g && Math.abs(p.x) > F) return p.x > 0 ? 'a' : 'b';
    if (Math.abs(p.x) > F + depth + 0.5 || Math.abs(p.z) > W + 0.5 || p.y < -1) return 'out';
    return null;
  }

  /** サッカー：全員とボールを最初の位置に戻す（遺伝子の時計も最初から） */
  kickoff() {
    restore3d(this.built.initial);
    this.kickoffStep = this.stepCount;
    this.fastSteps = 0;
  }

  /** モーターの仕事 |τω|dt を足す。τ は Rapier の位置モーターと同じ式（ばね＋減衰、上限つき）で見積もる */
  addMotorWork() {
    this.built.motors.forEach((m, i) => {
      const qa = m.bodyA.rotation();
      const axis = rotate(qa, m.axis);
      const wa = m.bodyA.angvel();
      const wb = m.bodyB.angvel();
      const w = (wb.x - wa.x) * axis.x + (wb.y - wa.y) * axis.y + (wb.z - wa.z) * axis.z;
      let tau = m.stiffness * (this.targets[i] - jointAngle(m)) - m.damping * w;
      tau = Math.max(-m.maxTorque, Math.min(m.maxTorque, tau));
      this.work += Math.abs(tau * w) * P.dt;
    });
  }

  /** 環境の流れ（水・風）：体と物を流れの速さへ引きずる */
  applyMedium() {
    const { drag, flow } = this.built.env;
    if (!drag) return;
    const k = drag * P.dt;
    const push = (body) => {
      const v = body.linvel();
      const m = body.mass();
      body.applyImpulse({ x: m * k * (flow - v.x), y: m * k * -v.y, z: m * k * -v.z }, true);
    };
    for (const body of this.built.bodyList) push(body);
    if (this.two) for (const body of this.built.opp.bodyList) push(body);
    if (this.royale) for (const b of this.built.others) for (const body of b.bodyList) push(body);
    for (const { body } of this.built.props) push(body);
  }

  /** 得点の計算に使う情報：コアの向き、置いた物の位置、体から 1 つ目の物までの最短距離など */
  env() {
    const { props, bones, core } = this.built;
    const q = core.body.rotation();
    const fwd = rotate(q, { x: 1, y: 0, z: 0 });
    const base = {
      heading: Math.atan2(-fwd.z, fwd.x),
      // 起き上がり用：さかさまに置いたときの下向き(-y)が、今どれだけ上を向いたか
      upright: 2 * (q.x * q.x + q.z * q.z) - 1,
      work: this.work,
      eref: this.eref,
    };
    if (this.tracker.objective === 'longjump') base.air = !this.bodyOnGround();
    if (this.duel) {
      const me = this.centerOfMass();
      const b = this.centerOfMass(this.built.opp.bodyList);
      base.duel = {
        a: { d: Math.hypot(me.x, me.z), down: this.coreTouchesGround(this.built) },
        b: { d: Math.hypot(b.x, b.z), down: this.coreTouchesGround(this.built.opp) },
      };
    }
    if (this.contest) base.contest = this.contestEnv();
    if (!props.length) return base;
    if (this.football) base.ball = props[0].body.translation().x;
    const pos = props.map((p) => {
      const c = p.body.translation();
      const q = p.body.rotation();
      // 傾き：物の上向き(y)がワールドの上向きからどれだけずれたか
      const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
      return { x: c.x, y: c.y, z: c.z, tilt: Math.acos(Math.max(-1, Math.min(1, upY))) };
    });
    const t = pos[0];
    let reach = Infinity;
    for (const b of bones) {
      const { pos: c, rot } = boneTransform(b);
      const h = rotate(rot, { x: 0, y: b.length / 2, z: 0 }, { x: 0, y: 0, z: 0 });
      reach = Math.min(reach, segmentDistance(t, c.x - h.x, c.y - h.y, c.x + h.x, c.y + h.y, c.z - h.z, c.z + h.z));
    }
    return { ...base, props: pos, reach };
  }

  /** 綱引き・ヒル・陣取りの記録に使う情報（src/contest.js の contestUpdate を参照） */
  contestEnv() {
    const { arena, props } = this.built;
    if (arena.tug) {
      const pa = boneTransform(this.built.core).pos;
      const pb = boneTransform(this.built.opp.core).pos;
      return { mid: (pa.x + pb.x) / 2 };
    }
    if (arena.hill) {
      const at = (c) => ({ r: Math.abs(c.x), on: Math.abs(c.x) < arena.hill.top && c.y > arena.hill.h });
      return { a: at(this.centerOfMass()), b: at(this.centerOfMass(this.built.opp.bodyList)) };
    }
    return { balls: props.map((p) => p.body.translation().x) };
  }

  checkExplosion() {
    const all = this.two ? [...this.built.bodyList, ...this.built.opp.bodyList] : this.royale ? this.built.all.flatMap((b) => b.bodyList) : this.built.bodyList;
    let fast = false;
    for (const body of all) {
      const p = body.translation();
      const v = body.linvel();
      const w = body.angvel();
      const vals = [p.x, p.y, p.z, v.x, v.y, v.z, w.x, w.y, w.z];
      if (!vals.every(Number.isFinite)) return true;
      if (Math.abs(p.x) > P.maxCoord || Math.abs(p.y) > P.maxCoord || Math.abs(p.z) > P.maxCoord) return true;
      if (Math.hypot(v.x, v.y, v.z) > P.maxSpeed || Math.hypot(w.x, w.y, w.z) > P.maxSpeed * 4) fast = true;
    }
    // 軽い骨が一瞬だけ速く振れるのは爆発ではない。速すぎる状態が続いたときだけ爆発とみなす
    this.fastSteps = fast ? (this.fastSteps || 0) + 1 : 0;
    return this.fastSteps >= P.explodeSteps;
  }

  /** collider が地面（地形を含む）に触れているか */
  onGround(collider) {
    const { world } = this.built;
    if (!this.groundHandles) this.groundHandles = new Set(this.built.groundColliders.map((c) => c.handle));
    let touched = false;
    world.contactPairsWith(collider, (other) => {
      if (touched || !this.groundHandles.has(other.handle)) return;
      world.contactPair(collider, other, (manifold) => {
        for (let i = 0; i < manifold.numContacts(); i++) {
          if (manifold.contactDist(i) < P.touchDistance) touched = true;
        }
      });
    });
    return touched;
  }

  /** 置いた物のどれかが地面に着いたか（荷物運び） */
  propOnGround() {
    return this.built.props.some((p) => this.onGround(p.collider));
  }

  /** 体のどこかが地面に触れているか（幅跳び） */
  bodyOnGround() {
    return this.built.bones.some((b) => this.onGround(b.collider));
  }

  coreTouchesGround(built = this.built) {
    const { world } = this.built;
    const { core } = built;
    const { groundColliders } = this.built;
    let touched = false;
    // コアと接触の可能性があるものだけ調べる（地形が多いとき速い）
    if (!this.groundHandles) this.groundHandles = new Set(groundColliders.map((c) => c.handle));
    world.contactPairsWith(core.collider, (other) => {
      if (touched || !this.groundHandles.has(other.handle)) return;
      world.contactPair(core.collider, other, (manifold) => {
        for (let i = 0; i < manifold.numContacts(); i++) {
          if (manifold.contactDist(i) < P.touchDistance) touched = true;
        }
      });
    });
    return touched;
  }

  finish() {
    this.done = true;
    if (this.exploded) {
      this.fitness = 0;
      return;
    }
    let d = this.score;
    if (this.coreTouched && d > 0) d *= this.options.corePenalty;
    this.fitness = d;
  }

  run() {
    while (this.step());
    return this.result();
  }

  result() {
    return {
      fitness: this.fitness,
      distance: this.distance,
      score: this.score,
      steps: this.stepCount,
      coreTouched: this.coreTouched,
      fell: this.fell,
      dropped: this.dropped,
      exploded: this.exploded,
      duel: this.duel ? this.tracker.duelResult : undefined,
      duelHow: this.duel ? this.tracker.duelHow : undefined,
      duelEdge: this.duel ? this.tracker.duelEdge : undefined,
      duelAt: this.duel ? this.tracker.duelAt : undefined,
      duelFly: this.duel ? this.tracker.duelFly : undefined,
      finishAt: this.race || this.crace ? this.tracker.finishAt : undefined,
      oppFinishAt: this.crace ? this.oppTracker.finishAt : undefined,
      oppDistance: this.crace ? this.oppDistance || 0 : undefined,
      goals: this.football ? { ...this.tracker.goals } : undefined,
      goalLog: this.football ? this.tracker.goalLog.slice() : undefined,
      ball: this.football ? this.tracker.ballMean : undefined,
      contest: this.contest ? contestResult(this.tracker.contest) : undefined,
      royale: this.royale ? { ...this.royaleState, ranks: royaleRanks(this.royaleState, this.built.arena.ring) } : undefined,
    };
  }

  /** WebAssembly 側のメモリを解放する（使い終わったら必ず呼ぶ） */
  dispose() {
    if (this.built && this.built.world) {
      this.built.world.free();
      this.built.world = null;
    }
  }
}

/** 1 個体を評価する（初期化込み） */
export async function evaluate3d(creature, genome, options) {
  await initPhysics();
  return evaluate3dSync(creature, genome, options);
}

/** initPhysics() 済みの前提で 1 個体を評価する */
export function evaluate3dSync(creature, genome, options = {}) {
  // 対決：相手の一覧（opponents）があれば、それぞれと戦った平均。
  // 相手は遺伝子だけ（同じ体）か { genome, creature, strength }（別の体。CPU など）
  if (VERSUS.includes(options.objective) && options.opponents && options.opponents.length) {
    const results = options.opponents.map((opponent) => evaluate3dSync(creature, genome, { ...options, opponents: null, ...oppOptions(opponent) }));
    return { ...results[0], fitness: results.reduce((a, r) => a + r.fitness, 0) / results.length, matches: results.length };
  }
  const sim = new Simulation3D(creature, genome, options);
  try {
    return sim.run();
  } finally {
    sim.dispose();
  }
}

/** opponents の 1 件を評価オプションに直す */
function oppOptions(o) {
  return Array.isArray(o) ? { opponent: o } : { opponent: o.genome, oppCreature: o.creature, oppStrength: o.strength };
}
