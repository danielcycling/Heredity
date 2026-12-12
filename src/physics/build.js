// 体の JSON → Planck.js のワールドを組み立てる。

import { World, Vec2, Box, Circle, Edge, RevoluteJoint, RopeJoint } from '../../vendor/planck.mjs';
import { contestArena } from '../contest.js';
import { royaleLayout } from '../royale.js';
import { arenaFor, swingAngle, measure, coreInfo, duelArena, footballArena, mergeSizes, RACE_COURSES } from '../arena.js';
import { envOf } from '../environments.js';
import { SCALE, PHYSICS } from '../config.js';
import { nodeMap, boneMap, boneLength } from '../model/creature.js';

const DEG = Math.PI / 180;
const CREATURE_GROUP = -1; // 負のグループ同士は衝突しない（自己衝突なし）

/**
 * @returns {{
 *   world, ground, bodies: Map<string, Body>, core: Body,
 *   joints: Array<{ def, joint, mid, half }>,   // creature.joints と同じ順
 *   motors: Array<{ def, joint, mid, half }>,    // モーター付きのみ（遺伝子の順）
 *   bones: Array<{ id, body, length, width, isCore }>,
 *   arena, fixtures: [{x,y,w,h}], props: [{ kind, body, w, h, r }]   // 目標が物を置くときだけ
 * }}
 */
/**
 * strength: 筋力の倍率（最大トルクに掛ける）
 * objective: 進化の目標。物や地形を置く目標なら一緒に組み立てる
 */
export function buildWorld(creature, strength = 1, objective = null, envKey = null, opts = {}) {
  const env = envOf({ env: envKey });
  // opts.world / opts.ground があれば、その世界にもう 1 体置く（2 体で対決）
  const world = opts.world || new World({ gravity: Vec2(0, PHYSICS.gravity * env.gravity) });
  const group = opts.group ?? CREATURE_GROUP;
  // 起き上がり：上下さかさま（180° 回した姿）で置く
  if (objective === 'rightup') creature = { ...creature, nodes: creature.nodes.map((n) => ({ ...n, x: -n.x, y: -n.y })) };

  // 地面の摩擦。Planck は 2 つの摩擦係数の積の平方根を使うので、地面だけに倍率の 2 乗を掛けると全体で倍率どおりになる
  const groundFriction = PHYSICS.groundFriction * env.friction ** 2;
  let ground = opts.ground;
  if (!ground) {
    ground = world.createBody({ type: 'static' });
    ground.createFixture({
      shape: new Edge(Vec2(-1000, 0), Vec2(5000, 0)),
      friction: groundFriction,
    });
  }

  const nodes = nodeMap(creature);
  const offset = spawnOffset(creature);
  const toWorld = (n) => Vec2(n.x * SCALE + offset.x, -n.y * SCALE + offset.y);
  // 目標の地形や物。地面に置いたときの大きさで決め、高台から始まるコースなら体を持ち上げる
  const coreBone = creature.bones.find((b) => b.id === creature.core);
  const size = measure(creature.nodes.map((n) => toWorld(n)));
  if (coreBone) size.core = coreInfo(toWorld(nodes.get(coreBone.from)), toWorld(nodes.get(coreBone.to)), coreBone.width * SCALE);
  // opts.arena：配置を外から渡す（サッカー）。opts.courseSize：この大きさでコースを作る（レースで 2 体に同じコース）
  const arena = opts.arena !== undefined ? opts.arena : arenaFor(objective, opts.courseSize ? { ...opts.courseSize, core: size.core } : size, '2d');
  if (arena && arena.base) offset.y += arena.base;
  if (opts.place) offset.x += opts.place(size);

  const bodies = new Map();
  const bones = [];
  for (const b of creature.bones) {
    const p1 = toWorld(nodes.get(b.from));
    const p2 = toWorld(nodes.get(b.to));
    const len = Vec2.distance(p1, p2);
    const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
    const body = world.createBody({
      type: 'dynamic',
      position: Vec2((p1.x + p2.x) / 2, (p1.y + p2.y) / 2),
      angle,
      angularDamping: env.angularDrag,
    });
    const halfW = (b.width * SCALE) / 2;
    body.createFixture({
      shape: new Box(len / 2, halfW),
      density: b.density,
      friction: PHYSICS.friction,
      filterGroupIndex: group,
    });
    body.setUserData({ boneId: b.id });
    bodies.set(b.id, body);
    bones.push({ id: b.id, body, length: len, width: b.width * SCALE, isCore: b.id === creature.core });
  }

  const boneById = boneMap(creature);
  const lenOf = (id) => boneLength(creature, boneById.get(id), nodes) * SCALE;
  const g = Math.abs(PHYSICS.gravity);

  const joints = [];
  for (const j of creature.joints) {
    const bodyA = bodies.get(j.boneA);
    const bodyB = bodies.get(j.boneB);
    const anchor = toWorld(nodes.get(j.node));
    // モーターの強さの自動調整：つながる骨の 質量×長さ に比例
    const maxTorque =
      strength * PHYSICS.torqueFactor * g * (bodyA.getMass() * lenOf(j.boneA) + bodyB.getMass() * lenOf(j.boneB));
    const joint = world.createJoint(
      new RevoluteJoint(
        {
          enableLimit: true,
          lowerAngle: j.lower * DEG,
          upperAngle: j.upper * DEG,
          enableMotor: j.motor,
          maxMotorTorque: j.motor ? maxTorque : 0,
          motorSpeed: 0,
        },
        bodyA,
        bodyB,
        anchor,
      ),
    );
    joints.push({
      def: j,
      joint,
      mid: ((j.lower + j.upper) / 2) * DEG,
      half: ((j.upper - j.lower) / 2) * DEG,
      sign: opts.sign || 1, // 左右反転した体では振る向きを逆に（遺伝子が同じなら鏡写しの動き）
    });
  }

  const fixtures = [];
  const props = [];
  const swings = [];
  if (arena) {
    // 揺れる床の板。動かす剛体（kinematic）で、地面と同じ扱い
    for (const s of arena.swings || []) {
      const body = world.createBody({ type: 'kinematic', position: Vec2(s.x, s.y), angle: swingAngle(s, 0) });
      body.createFixture({ shape: new Box(s.w / 2, s.h / 2), friction: groundFriction });
      swings.push({ ...s, body });
    }
    // 地形は地面と同じ剛体に付ける（コアが触れたら接地）
    for (const t of arena.terrain) {
      ground.createFixture({ shape: new Box(t.w / 2, t.h / 2, Vec2(t.x, t.y), t.angle || 0), friction: groundFriction });
    }
    for (const f of arena.fixtures) {
      const body = world.createBody({ type: 'static', position: Vec2(f.x, f.y), angle: f.angle || 0 });
      body.createFixture({ shape: new Box(f.w / 2, f.h / 2), friction: PHYSICS.friction });
      fixtures.push({ ...f });
    }
    const creatureMass = bones.reduce((m, b) => m + b.body.getMass(), 0);
    for (const pr of arena.props) {
      let density = pr.density;
      if (pr.massRatio) density = (creatureMass * pr.massRatio) / (pr.kind === 'ball' ? Math.PI * pr.r * pr.r : pr.w * pr.h);
      const body = world.createBody({
        type: 'dynamic',
        position: Vec2(pr.x, pr.y),
        linearDamping: pr.damping || 0,
        angularDamping: (pr.damping || 0) + env.angularDrag,
      });
      const shape = pr.kind === 'ball' ? new Circle(pr.r) : new Box(pr.w / 2, pr.h / 2);
      body.createFixture({ shape, density, friction: PHYSICS.friction });
      props.push({ ...pr, body });
    }
  }

  return {
    world,
    ground,
    env,
    arena,
    fixtures,
    props,
    swings,
    groundBodies: new Set([ground, ...swings.map((s) => s.body)]),
    bodies,
    bones,
    core: bodies.get(creature.core),
    joints,
    motors: joints.filter((x) => x.def.motor),
  };
}

/** 地面に置いたときの大きさ（measure の結果） */
export function spawnSize(creature) {
  const off = spawnOffset(creature);
  return measure(creature.nodes.map((n) => ({ x: n.x * SCALE + off.x, y: -n.y * SCALE + off.y })));
}

/** 体の高さ(m) */
export function bodyHeight(creature) {
  const ys = creature.nodes.map((n) => n.y * SCALE);
  return ys.length ? Math.max(0.1, Math.max(...ys) - Math.min(...ys)) : 0.5;
}

/** レース：コース（RACE_COURSES）を 2 体の大きい方に合わせて作り、ゴールの距離を付ける */
export function buildRace(creature, strength, envKey, course, distance, other = null) {
  const size = other ? mergeSizes(spawnSize(creature), spawnSize(other)) : spawnSize(creature);
  const c = RACE_COURSES[course] || RACE_COURSES.flat;
  const a = buildWorld(creature, strength, c.objective, envKey, { courseSize: size });
  const base = a.arena || { terrain: [], fixtures: [], props: [] };
  a.arena = { ...base, finish: distance, markers: [...(base.markers || []), { x: distance }] };
  return a;
}

/**
 * 障害物レース（2 体同時）：同じコースを同じ世界で走る（ぶつかり合う）。
 * 2D は同じ線の上なので、A が前、B はその後ろから始める（試合では入れ替えてもう 1 本）。
 * ゴールはそれぞれのスタート（重心）から distance 先。A の build に opp を付けて返す
 */
export function buildContactRace(creature, strength, envKey, course, distance, opp = {}, spacing = 1) {
  const other = opp.creature || creature;
  const sa = spawnSize(creature);
  const size = mergeSizes(sa, spawnSize(other));
  const c = RACE_COURSES[course] || RACE_COURSES.flat;
  const gap = Math.max(0.1, 0.2 * size.length) * spacing;
  const a = buildWorld(creature, strength, c.objective, envKey, { courseSize: size, group: -1 });
  a.opp = buildWorld(other, opp.strength ?? strength, null, envKey, {
    world: a.world, ground: a.ground, group: -2, place: (sb) => sa.back - gap - sb.front,
  });
  a.groundBodies.forEach((b) => a.opp.groundBodies.add(b));
  const base = a.arena || { terrain: [], fixtures: [], props: [] };
  a.arena = { ...base, finish: distance, allowCoreTouch: true, markers: [...(base.markers || []), { x: distance }] };
  return a;
}

/**
 * サッカー：中央にボール、A（左、右向き）と左右反転した B（右、左向き）がボールをはさんで向かい合う。
 * 両端にゴール（x=±F）。A は右のゴールを、B は左のゴールを狙う。A の build に opp を付けて返す
 */
export function buildFootball(creature, strength = 1, envKey = null, opp = {}, spacing = 1) {
  const other = opp.creature || creature;
  const la = bodyLength(creature);
  const lb = bodyLength(other);
  const arena = footballArena(Math.max(la, lb), Math.max(bodyHeight(creature), bodyHeight(other)), '2d');
  const { r } = arena.football;
  const gap = Math.max(0.05, 0.15 * ((la + lb) / 2)) * spacing;
  const a = buildWorld(creature, strength, 'football', envKey, { group: -1, arena, place: (size) => -(size.front + r + gap) });
  a.opp = buildWorld(mirror(other), opp.strength ?? strength, null, envKey, {
    world: a.world,
    ground: a.ground,
    group: -2,
    sign: -1,
    place: (size) => -size.back + r + gap,
  });
  a.initial = snapshot([...a.bones, ...a.opp.bones, ...a.props].map((x) => x.body));
  return a;
}

/**
 * 綱引き・キング・オブ・ザ・ヒル・陣取り（src/contest.js）。A は -x 側、B は +x 側。
 * 綱引きは背中合わせ（A を左右反転して -x 向き、B はそのまま +x 向き）で、コアどうしを綱でつなぐ。
 * ほかは押し出し相撲と同じく向かい合う。A の build に opp を付けて返す
 */
export function buildContest(mode, creature, strength = 1, envKey = null, opp = {}, spacing = 1) {
  const other = opp.creature || creature;
  const L = Math.max(bodyLength(creature), bodyLength(other));
  const arena = contestArena(mode, L, Math.max(bodyHeight(creature), bodyHeight(other)), '2d');
  const gap = arena.gap * (mode === 'tug' ? spacing : 1) + (mode === 'tug' ? 0 : (spacing - 1) * 0.15 * L);
  const tug = mode === 'tug';
  const a = buildWorld(tug ? mirror(creature) : creature, strength, mode, envKey, {
    group: -1, arena, sign: tug ? -1 : 1, place: (size) => -(size.front + gap),
  });
  a.opp = buildWorld(tug ? other : mirror(other), opp.strength ?? strength, null, envKey, {
    world: a.world, ground: a.ground, group: -2, sign: tug ? 1 : -1, place: (size) => -size.back + gap,
  });
  if (tug) {
    const pa = a.core.getWorldCenter();
    const pb = a.opp.core.getWorldCenter();
    a.rope = a.world.createJoint(new RopeJoint({ collideConnected: true, maxLength: Vec2.distance(pa, pb), localAnchorA: a.core.getLocalCenter(), localAnchorB: a.opp.core.getLocalCenter() }, a.core, a.opp.core));
  }
  return a;
}

/**
 * バトルロイヤル（src/royale.js）：list = [{ creature, strength }]（選手の順）を、slots[i] の立ち位置に置く。
 * 1 人目の build に others（2 人目から）と all（全員）を付けて返す
 */
export function buildRoyale(list, envKey, slots) {
  const n = list.length;
  const L = Math.max(...list.map((f) => bodyLength(f.creature)));
  const bySlot = new Array(n);
  slots.forEach((sl, i) => { bySlot[sl] = bodyLength(list[i].creature); });
  const { ring, slots: places } = royaleLayout(bySlot, '2d');
  const arena = { ...duelArena(L, '2d'), ring, rings: [{ r: ring }], markers: [{ x: -ring }, { x: ring }] };
  let first = null;
  const all = list.map((f, i) => {
    const sl = places[slots[i]];
    const opts = { group: -(i + 1), sign: sl.mirror ? -1 : 1, place: (size) => sl.x - (size.front + size.back) / 2 };
    if (first) Object.assign(opts, { world: first.world, ground: first.ground });
    else opts.arena = arena;
    const b = buildWorld(sl.mirror ? mirror(f.creature) : f.creature, f.strength ?? 1, first ? null : 'royale', envKey, opts);
    if (!first) first = b;
    return b;
  });
  first.others = all.slice(1);
  first.all = all;
  return first;
}

/** 左右反転した体（関節の可動域も反転） */
function mirror(c) {
  return {
    ...c,
    nodes: c.nodes.map((n) => ({ ...n, x: -n.x })),
    joints: c.joints.map((j) => ({ ...j, lower: -j.upper, upper: -j.lower })),
  };
}

/** 剛体の位置と向きを覚える（サッカーで得点のあと元に戻すため） */
function snapshot(bodies) {
  return bodies.map((body) => ({ body, pos: body.getPosition().clone(), angle: body.getAngle() }));
}

/** 覚えた位置と向きに戻し、止める */
export function restore(initial) {
  for (const { body, pos, angle } of initial) {
    body.setTransform(pos, angle);
    body.setLinearVelocity(Vec2(0, 0));
    body.setAngularVelocity(0);
    body.setAwake(true);
  }
}

/** 体の前後の長さ(m)（土俵の大きさと立ち位置の間合いに使う） */
export function bodyLength(creature) {
  const xs = creature.nodes.map((n) => n.x * SCALE);
  return xs.length ? Math.max(0.1, Math.max(...xs) - Math.min(...xs)) : 0.5;
}

/**
 * 2 体で対決：A（左、右向き）と、左右反転した B（右、左向き）を向かい合わせに置く。
 * A の build に opp を付けて返す。
 * opp: { creature, strength }（なければ A と同じ）
 * spacing: 間合いの倍率（延長戦で広げる）
 */
export function buildDuel(creature, strength = 1, envKey = null, opp = {}, spacing = 1) {
  const other = opp.creature || creature;
  const la = bodyLength(creature);
  const lb = bodyLength(other);
  // 間合い：2 体の平均体長の 15%
  const gap = Math.max(0.05, 0.15 * ((la + lb) / 2)) * spacing;
  const a = buildWorld(creature, strength, 'duel', envKey, {
    group: -1,
    place: (size) => -(size.front + gap),
  });
  a.arena = { ...a.arena, ...duelArena(Math.max(la, lb), '2d') };
  a.opp = buildWorld(mirror(other), opp.strength ?? strength, null, envKey, {
    world: a.world,
    ground: a.ground,
    group: -2,
    sign: -1,
    place: (size) => -size.back + gap,
  });
  return a;
}

/**
 * 一番低い点（骨の太さを含む）が地面に触れる高さ、かつ重心がおおむね x=0 になる位置ずらし量(m)。
 */
export function spawnOffset(creature) {
  const nodes = nodeMap(creature);
  let minY = Infinity;
  let sumX = 0;
  let sumW = 0;
  for (const b of creature.bones) {
    const a = nodes.get(b.from);
    const c = nodes.get(b.to);
    if (!a || !c) continue;
    const r = (b.width * SCALE) / 2;
    // 物理座標では y が上向き
    const ya = -a.y * SCALE;
    const yc = -c.y * SCALE;
    // 箱の角の最下点：端点から法線方向に r ずれる
    const len = Math.hypot(c.x - a.x, c.y - a.y) || 1;
    const nx = Math.abs((c.x - a.x) / len); // 法線の y 成分の大きさ = |cos|
    minY = Math.min(minY, ya - r * nx, yc - r * nx);
    const m = len * b.width * b.density;
    sumX += ((a.x + c.x) / 2) * SCALE * m;
    sumW += m;
  }
  if (!Number.isFinite(minY)) return { x: 0, y: 0 };
  return { x: sumW > 0 ? -sumX / sumW : 0, y: -minY + PHYSICS.spawnClearance };
}
