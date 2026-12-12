// 1 個体を評価して適応度を返す。観察画面の再生も同じ Simulation を使うので、結果は一致する。

import { PHYSICS, SIM_DEFAULTS, GENES_PER_JOINT } from '../config.js';
import { buildWorld, buildDuel, buildFootball, buildRace, buildContest, buildContactRace, buildRoyale, restore } from './build.js';
import { royaleState, royaleUpdate, royaleRanks, royalePoints } from '../royale.js';
import { isContest, contestDecided, contestResult } from '../contest.js';
import { ScoreTracker, DUEL_FOLLOW, VERSUS } from '../objectives.js';
import { segmentDistance, RACE_DISTANCE, swingAngle } from '../arena.js';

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
    if (this.duel) this.built = buildDuel(creature, o.strength, o.env, opp, o.spacing || 1);
    else if (this.football) this.built = buildFootball(creature, o.strength, o.env, opp, o.spacing || 1);
    else if (this.royale) this.built = buildRoyale(o.royale, o.env, o.slots || o.royale.map((_, i) => i));
    else if (this.crace) this.built = buildContactRace(creature, o.strength, o.env, o.course, o.raceDistance || RACE_DISTANCE['2d'], opp, o.spacing || 1);
    else if (this.contest) this.built = buildContest(o.objective, creature, o.strength, o.env, opp, o.spacing || 1);
    else if (this.race) this.built = buildRace(creature, o.strength, o.env, o.course, o.raceDistance || RACE_DISTANCE['2d'], o.raceWith || null);
    else this.built = buildWorld(creature, o.strength, o.objective, o.env);
    this.kickoffStep = 0; // サッカー：最後に始めた（得点のあと戻した）ステップ。遺伝子の時計はここから
    this.totalSteps = Math.round(this.options.duration / PHYSICS.dt);
    if (genome.length !== this.built.motors.length * GENES_PER_JOINT) {
      throw new Error(
        `遺伝子の長さが合いません（${genome.length} ≠ モーター ${this.built.motors.length} × ${GENES_PER_JOINT}）`,
      );
    }
    const split = (g) => this.built.motors.map((_, i) => g.slice(i * GENES_PER_JOINT, (i + 1) * GENES_PER_JOINT));
    this.genes = split(genome);
    // 対決の相手の遺伝子（指定がなければ自分と同じ）
    if (this.two) {
      const opp = this.options.opponent || genome;
      const om = this.built.opp.motors;
      if (opp.length !== om.length * GENES_PER_JOINT) throw new Error('相手の遺伝子の長さが合いません');
      this.oppGenes = om.map((_, i) => opp.slice(i * GENES_PER_JOINT, (i + 1) * GENES_PER_JOINT));
    }
    if (this.royale) {
      this.otherGenes = this.built.others.map((b, k) => {
        const g = o.royale[k + 1].genome;
        if (g.length !== b.motors.length * GENES_PER_JOINT) throw new Error('相手の遺伝子の長さが合いません');
        return b.motors.map((_, i) => g.slice(i * GENES_PER_JOINT, (i + 1) * GENES_PER_JOINT));
      });
      this.royaleState = royaleState(o.royale.length);
    }
    this.stepCount = 0;
    this.coreAngle0 = this.built.core.getAngle();
    this.work = 0; // モーターの仕事の累計（省エネ歩行で使う）
    this.trackWork = this.options.objective === 'efficient';
    const start = this.centerOfMass();
    this.eref = this.built.bones.reduce((m, b) => m + b.body.getMass(), 0) * Math.abs(PHYSICS.gravity) * Math.max(0.1, start.y);
    this.startX = start.x;
    this.tracker = new ScoreTracker(this.options.objective, start, this.totalSteps, this.built.arena);
    // 障害物レース（2 体同時）：相手のゴールも数える
    if (this.crace) this.oppTracker = new ScoreTracker('crace', this.centerOfMass(this.built.opp.bones), this.totalSteps, this.built.arena);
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
    const t = (this.stepCount - this.kickoffStep) * PHYSICS.dt;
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
    if (this.two) this.driveMotors(this.built.opp.motors, this.oppGenes, t);
    if (this.royale) this.built.others.forEach((b, k) => this.driveMotors(b.motors, this.otherGenes[k], t));
    this.applyMedium();
    this.moveSwings();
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
    // 綱引き：勝負がついたら終わり
    if (this.contest && contestDecided(this.tracker.contest, this.tracker.objective)) {
      this.finish();
      return false;
    }
    // バトルロイヤル：残りが 1 体以下になったら終わり
    if (this.royale) {
      const bodies = this.built.all.map((b) => ({ d: Math.abs(this.centerOfMass(b.bones).x), down: this.coreTouchesGround(b) }));
      if (royaleUpdate(this.royaleState, bodies, this.built.arena.ring, this.stepCount) <= 1) {
        this.finish();
        return false;
      }
    }
    // 障害物レース（2 体同時）：どちらかがゴールしたら終わり
    if (this.crace) {
      const oc = this.centerOfMass(this.built.opp.bones);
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
    // サッカー：得点したら（延長のゴールデンゴールなら終わり）全員を元の位置に戻して再開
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

  /** サッカー：ボールがゴールに入ったか。'a'（A＝左の得点）| 'b' | null */
  goalCheck() {
    const { F } = this.built.arena.football;
    const x = this.built.props[0].body.getPosition().x;
    return x > F ? 'a' : x < -F ? 'b' : null;
  }

  /** サッカー：全員とボールを最初の位置に戻す（遺伝子の時計も最初から） */
  kickoff() {
    restore(this.built.initial);
    this.kickoffStep = this.stepCount;
    this.fastSteps = 0;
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
    if (this.two) for (const { body } of this.built.opp.bones) push(body);
    if (this.royale) for (const b of this.built.others) for (const { body } of b.bones) push(body);
  }

  /** 得点の計算に使う情報：コアの向き、置いた物の位置、体から 1 つ目の物までの最短距離など */
  env() {
    const { props, bones, core } = this.built;
    const a = core.getAngle();
    const base = { heading: a, upright: -Math.cos(a - this.coreAngle0), work: this.work, eref: this.eref };
    if (this.tracker.objective === 'longjump') base.air = !this.bodyOnGround();
    if (this.duel) {
      const b = this.centerOfMass(this.built.opp.bones);
      const me = this.centerOfMass();
      base.duel = {
        a: { d: Math.abs(me.x), down: this.coreTouchesGround(this.built) },
        b: { d: Math.abs(b.x), down: this.coreTouchesGround(this.built.opp) },
      };
    }
    if (this.contest) base.contest = this.contestEnv();
    if (!props.length) return base;
    if (this.football) base.ball = props[0].body.getPosition().x;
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

  /** 綱引き・ヒル・陣取りの記録に使う情報（src/contest.js の contestUpdate を参照） */
  contestEnv() {
    const { arena, props } = this.built;
    if (arena.tug) {
      const pa = this.built.core.getWorldCenter();
      const pb = this.built.opp.core.getWorldCenter();
      return { mid: (pa.x + pb.x) / 2 };
    }
    if (arena.hill) {
      const at = (c) => ({ r: Math.abs(c.x), on: Math.abs(c.x) < arena.hill.top && c.y > arena.hill.h });
      return { a: at(this.centerOfMass()), b: at(this.centerOfMass(this.built.opp.bones)) };
    }
    return { balls: props.map((p) => p.body.getPosition().x) };
  }

  checkExplosion() {
    const all = this.two ? [...this.built.bones, ...this.built.opp.bones] : this.royale ? this.built.all.flatMap((b) => b.bones) : this.built.bones;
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

  /** 揺れる床の板を、次のステップの終わりに目標の傾きになる角速度で回す */
  moveSwings() {
    const t1 = (this.stepCount + 1) * PHYSICS.dt;
    for (const s of this.built.swings || []) {
      s.body.setAngularVelocity((swingAngle(s, t1) - s.body.getAngle()) / PHYSICS.dt);
    }
  }

  /** 置いた物のどれかが地面に着いたか（荷物運び） */
  propOnGround() {
    const { props, groundBodies } = this.built;
    for (const p of props) {
      for (let ce = p.body.getContactList(); ce; ce = ce.next) {
        if (groundBodies.has(ce.other) && ce.contact.isTouching()) return true;
      }
    }
    return false;
  }

  /** 体のどこかが地面（地形を含む）に触れているか（幅跳び） */
  bodyOnGround() {
    const { bones, groundBodies } = this.built;
    for (const b of bones) {
      for (let ce = b.body.getContactList(); ce; ce = ce.next) {
        if (groundBodies.has(ce.other) && ce.contact.isTouching()) return true;
      }
    }
    return false;
  }

  coreTouchesGround(built = this.built) {
    const { core } = built;
    const groundBodies = built.groundBodies || this.built.groundBodies;
    for (let ce = core.getContactList(); ce; ce = ce.next) {
      if (groundBodies.has(ce.other) && ce.contact.isTouching()) return true;
    }
    return false;
  }

  finish() {
    this.done = true;
    if (this.exploded) {
      this.fitness = 0;
      return;
    }
    let d = this.score;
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
}

export function evaluate(creature, genome, options = {}) {
  // 対決：相手の一覧（opponents）があれば、それぞれと戦った平均。
  // 相手は遺伝子だけ（同じ体）か { genome, creature, strength }（別の体。CPU など）
  if (VERSUS.includes(options.objective) && options.opponents && options.opponents.length) {
    const results = options.opponents.map((opponent) => new Simulation(creature, genome, { ...options, opponents: null, ...oppOptions(opponent) }).run());
    return { ...results[0], fitness: results.reduce((a, r) => a + r.fitness, 0) / results.length, matches: results.length };
  }
  return new Simulation(creature, genome, options).run();
}

/** opponents の 1 件を評価オプションに直す */
function oppOptions(o) {
  return Array.isArray(o) ? { opponent: o } : { opponent: o.genome, oppCreature: o.creature, oppStrength: o.strength };
}
