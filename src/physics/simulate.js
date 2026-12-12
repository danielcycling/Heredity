// 1 個体を評価して適応度を返す。観察画面の再生も同じ Simulation を使うので、結果は一致する。

import { PHYSICS, SIM_DEFAULTS, GENES_PER_JOINT } from '../config.js';
import { buildWorld, buildDuel } from './build.js';
import { ScoreTracker, DUEL_FOLLOW } from '../objectives.js';
import { segmentDistance } from '../arena.js';

/**
 * 遺伝子から各モーターの目標角度を計算する。
 * θ*(t) = mid + A × half × sin(2πt/T + φ)
 */
export function targetAngle(motor, gene, t) {
  const [A, T, phi] = gene;
  return motor.mid + (motor.sign || 1) * A * motor.half * Math.sin((2 * Math.PI * t) / T + phi);
}

export class Simulation {
  /**
   * @param creature 正規化・検証済みの体データ
   * @param genome  長さ = モーター数 × 3 の数値配列
   */
  constructor(creature, genome, options = {}) {
    this.options = { ...SIM_DEFAULTS, ...options };
    this.creature = creature;
    this.genome = genome;
    this.duel = this.options.objective === 'duel';
    this.built = this.duel
      ? buildDuel(creature, this.options.strength, this.options.env,
        { creature: this.options.oppCreature, strength: this.options.oppStrength }, this.options.spacing || 1)
      : buildWorld(creature, this.options.strength, this.options.objective, this.options.env);
    this.totalSteps = Math.round(this.options.duration / PHYSICS.dt);
    if (genome.length !== this.built.motors.length * GENES_PER_JOINT) {
      throw new Error(
        `遺伝子の長さが合いません（${genome.length} ≠ モーター ${this.built.motors.length} × ${GENES_PER_JOINT}）`,
      );
    }
    const split = (g) => this.built.motors.map((_, i) => g.slice(i * GENES_PER_JOINT, (i + 1) * GENES_PER_JOINT));
    this.genes = split(genome);
    // 対決の相手の遺伝子（指定がなければ自分と同じ）
    if (this.duel) {
      const opp = this.options.opponent || genome;
      const om = this.built.opp.motors;
      if (opp.length !== om.length * GENES_PER_JOINT) throw new Error('相手の遺伝子の長さが合いません');
      this.oppGenes = om.map((_, i) => opp.slice(i * GENES_PER_JOINT, (i + 1) * GENES_PER_JOINT));
    }
    this.stepCount = 0;
    this.coreAngle0 = this.built.core.getAngle();
    this.work = 0; // モーターの仕事の累計（省エネ歩行で使う）
    this.trackWork = this.options.objective === 'efficient';
    const start = this.centerOfMass();
    this.eref = this.built.bones.reduce((m, b) => m + b.body.getMass(), 0) * Math.abs(PHYSICS.gravity) * Math.max(0.1, start.y);
    this.startX = start.x;
    this.tracker = new ScoreTracker(this.options.objective, start, this.totalSteps, this.built.arena);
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
    return this.tracker.score;
  }

  get time() {
    return this.stepCount * PHYSICS.dt;
  }

  centerOfMass(bones = this.built.bones) {
    let m = 0;
    let x = 0;
    let y = 0;
    for (const { body } of bones) {
      const bm = body.getMass();
      const c = body.getWorldCenter();
      m += bm;
      x += c.x * bm;
      y += c.y * bm;
    }
    return { x: x / m, y: y / m };
  }

  /** 1 ステップ進める。終了していたら false */
  step() {
    if (this.done) return false;
    const t = this.time;
    const { motors, world } = this.built;
    for (let i = 0; i < motors.length; i++) {
      const m = motors[i];
      const target = targetAngle(m, this.genes[i], t);
      const err = target - m.joint.getJointAngle();
      let speed = PHYSICS.kp * err;
      if (speed > PHYSICS.maxMotorSpeed) speed = PHYSICS.maxMotorSpeed;
      else if (speed < -PHYSICS.maxMotorSpeed) speed = -PHYSICS.maxMotorSpeed;
      m.joint.setMotorSpeed(speed);
    }
    if (this.duel) this.driveMotors(this.built.opp.motors, this.oppGenes, t);
    this.applyMedium();
    world.step(PHYSICS.dt, PHYSICS.velocityIterations, PHYSICS.positionIterations);
    this.stepCount++;
    if (this.trackWork) {
      for (const m of motors) {
        const j = m.joint;
        const w = j.getBodyB().getAngularVelocity() - j.getBodyA().getAngularVelocity();
        this.work += Math.abs(j.getMotorTorque(1 / PHYSICS.dt) * w) * PHYSICS.dt;
      }
    }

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
      && (this.tracker.duelResult === 'draw' || this.tracker.steps - this.tracker.duelAt >= Math.round(DUEL_FOLLOW / PHYSICS.dt))) {
      this.finish();
      return false;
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

  driveMotors(motors, genes, t) {
    for (let i = 0; i < motors.length; i++) {
      const m = motors[i];
      const err = targetAngle(m, genes[i], t) - m.joint.getJointAngle();
      m.joint.setMotorSpeed(Math.max(-PHYSICS.maxMotorSpeed, Math.min(PHYSICS.maxMotorSpeed, PHYSICS.kp * err)));
    }
  }

  /** 環境の流れ（水・風）：体と物を流れの速さへ引きずる */
  applyMedium() {
    const { drag, flow } = this.built.env;
    if (!drag) return;
    const k = drag * PHYSICS.dt;
    const push = (body) => {
      const v = body.getLinearVelocity();
      const m = body.getMass();
      body.applyLinearImpulse({ x: m * k * (flow - v.x), y: m * k * -v.y }, body.getWorldCenter(), true);
    };
    for (const { body } of this.built.bones) push(body);
    for (const { body } of this.built.props) push(body);
    if (this.duel) for (const { body } of this.built.opp.bones) push(body);
  }

  /** 得点の計算に使う情報：コアの向き、置いた物の位置、体から 1 つ目の物までの最短距離など */
  env() {
    const { props, bones, core } = this.built;
    const a = core.getAngle();
    const base = { heading: a, upright: -Math.cos(a - this.coreAngle0), work: this.work, eref: this.eref };
    if (this.duel) {
      const b = this.centerOfMass(this.built.opp.bones);
      const me = this.centerOfMass();
      base.duel = {
        a: { d: Math.abs(me.x), down: this.coreTouchesGround(this.built) },
        b: { d: Math.abs(b.x), down: this.coreTouchesGround(this.built.opp) },
      };
    }
    if (!props.length) return base;
    const pos = props.map((p) => {
      const c = p.body.getPosition();
      // 傾き：0〜π。角度を -π〜π に直して絶対値
      const a = Math.atan2(Math.sin(p.body.getAngle()), Math.cos(p.body.getAngle()));
      return { x: c.x, y: c.y, tilt: Math.abs(a) };
    });
    const t = pos[0];
    let reach = Infinity;
    for (const b of bones) {
      const c = b.body.getPosition();
      const a = b.body.getAngle();
      const hx = (Math.cos(a) * b.length) / 2;
      const hy = (Math.sin(a) * b.length) / 2;
      reach = Math.min(reach, segmentDistance(t, c.x - hx, c.y - hy, c.x + hx, c.y + hy, 0, 0));
    }
    return { ...base, props: pos, reach };
  }

  checkExplosion() {
    const all = this.duel ? [...this.built.bones, ...this.built.opp.bones] : this.built.bones;
    let fast = false;
    for (const { body } of all) {
      const p = body.getPosition();
      const v = body.getLinearVelocity();
      const w = body.getAngularVelocity();
      if (
        !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
        !Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(w) ||
        Math.abs(p.x) > PHYSICS.maxCoord || Math.abs(p.y) > PHYSICS.maxCoord
      ) {
        return true;
      }
      if (Math.hypot(v.x, v.y) > PHYSICS.maxSpeed || Math.abs(w) > PHYSICS.maxSpeed * 4) fast = true;
    }
    // 軽い骨が一瞬だけ速く振れるのは爆発ではない。速すぎる状態が続いたときだけ爆発とみなす
    this.fastSteps = fast ? (this.fastSteps || 0) + 1 : 0;
    return this.fastSteps >= PHYSICS.explodeSteps;
  }

  propOnGround() {
    const { props, ground } = this.built;
    for (let ce = props[0].body.getContactList(); ce; ce = ce.next) {
      if (ce.other === ground && ce.contact.isTouching()) return true;
    }
    return false;
  }

  coreTouchesGround(built = this.built) {
    const { core, ground } = built;
    for (let ce = core.getContactList(); ce; ce = ce.next) {
      if (ce.other === ground && ce.contact.isTouching()) return true;
    }
    return false;
  }

  finish() {
    this.done = true;
    if (this.exploded) {
      this.fitness = 0;
      return;
    }
    let d = this.tracker.score;
    // ペナルティはプラスの得点にだけ掛ける（後退距離を半分にすると得をしてしまうため）
    if (this.coreTouched && d > 0) d *= this.options.corePenalty;
    this.fitness = d;
  }

  /** 最後まで回す */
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
    };
  }
}

export function evaluate(creature, genome, options = {}) {
  // 対決：相手の一覧（opponents）があれば、それぞれと戦った平均。
  // 相手は遺伝子だけ（同じ体）か { genome, creature, strength }（別の体。CPU など）
  if (options.objective === 'duel' && options.opponents && options.opponents.length) {
    const results = options.opponents.map((opponent) => new Simulation(creature, genome, { ...options, opponents: null, ...oppOptions(opponent) }).run());
    return { ...results[0], fitness: results.reduce((a, r) => a + r.fitness, 0) / results.length, matches: results.length };
  }
  return new Simulation(creature, genome, options).run();
}

/** opponents の 1 件を評価オプションに直す */
function oppOptions(o) {
  return Array.isArray(o) ? { opponent: o } : { opponent: o.genome, oppCreature: o.creature, oppStrength: o.strength };
}
