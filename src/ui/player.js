// シミュレーションを再生して描画する部品。観察画面と進化画面のプレビューで使う。
// 主役 1 体＋比較用のゴースト 1 体まで。

import { OBJECTIVES, unitOf, duelText, footballText, fitnessText } from '../objectives.js';
import { contestText, contestSpan } from '../contest.js';
import { royaleText } from '../royale.js';
import { Simulation } from '../physics/simulate.js';
import { PHYSICS } from '../config.js';
import { drawBackground, drawCreature, drawArena, makeView, COLORS, mixColor } from './render.js';

export class Player {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.speed = 1; // 1 フレームあたりのステップ数（0.25 = スロー）
    this.loop = opts.loop ?? true;
    this.scale = opts.scale ?? 60; // px / m
    this.onUpdate = opts.onUpdate || (() => {});
    this.sims = [];
    this.entries = [];
    this.playing = false;
    this.acc = 0;
    this.holdFrames = 0;
    this.camera = { x: 0, y: 0, scale: this.scale };
    this.raf = 0;
    this.tick = this.tick.bind(this);
    this.labels = [];
  }

  /**
   * entries: [{ creature, genome, options, label, color, solid }] 先頭が主役、2 体目はゴースト
   * （solid: true なら半透明にしない。レースで 2 体を並べて走らせるとき）
   */
  load(entries) {
    this.entries = entries;
    this.restart();
  }

  restart() {
    this.sims = this.entries.map((e) => new Simulation(e.creature, e.genome, e.options));
    this.acc = 0;
    this.holdFrames = 0;
    if (this.sims[0]) {
      const c = this.sims[0].centerOfMass();
      this.camera.x = this.sims[0].two || this.sims[0].royale ? 0 : c.x;
      this.camera.y = Math.max(0, c.y - 2);
    }
    this.draw();
    this.onUpdate(this);
  }

  clear() {
    this.entries = [];
    this.sims = [];
    this.draw();
  }

  play() {
    if (this.playing) return;
    this.playing = true;
    this.raf = requestAnimationFrame(this.tick);
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  get done() {
    return this.sims.length > 0 && this.sims.every((s) => s.done);
  }

  tick() {
    if (!this.playing) return;
    if (this.sims.length) {
      if (this.done) {
        if (this.loop && ++this.holdFrames > 90) this.restart();
      } else {
        this.acc += this.speed;
        while (this.acc >= 1) {
          this.acc -= 1;
          for (const s of this.sims) s.step();
        }
      }
      this.draw();
      this.onUpdate(this);
    }
    this.raf = requestAnimationFrame(this.tick);
  }

  draw() {
    const { ctx, canvas } = this;
    if (!canvas.clientWidth) return;
    const main = this.sims[0];
    if (main) {
      // カメラは主役の重心を追う（なめらかに）。対決は 2 体の真ん中
      const c = main.centerOfMass();
      if (main.two) c.x = (c.x + main.centerOfMass(main.built.opp.bones).x) / 2;
      else if (main.race && this.sims[1]) c.x = (c.x + this.sims[1].centerOfMass().x) / 2; // レースは 2 体の真ん中
      if (Number.isFinite(c.x)) this.camera.x += (c.x - this.camera.x) * 0.15;
      // 階段などで高い所へ行ったら、上にもついていく（ふだんは地面を固定）
      const ty = Number.isFinite(c.y) ? Math.max(0, c.y - 2) : 0;
      this.camera.y += (ty - this.camera.y) * 0.1;
    }
    // 対決は土俵全体が入るように縮める（狭い画面のとき）
    // サッカーは両方のゴールが入るように
    const arena = main && main.built.arena;
    const ring = main && arena ? (main.duel || main.royale ? arena.ring : main.football ? arena.football.F + 0.6 : contestSpan(arena)) : 0;
    this.camera.scale = ring ? Math.min(this.scale, canvas.clientWidth / (2.3 * ring)) : this.scale;
    if (main && (main.football || main.royale || (arena && (arena.territory || arena.hill)))) this.camera.x = 0;
    const view = makeView(canvas, this.camera);
    drawBackground(ctx, view, { originX: main ? (main.two || main.royale ? 0 : main.startX) : 0 }); // 対決は土俵の中心が 0m
    if (!main) {
      ctx.fillStyle = COLORS.text;
      ctx.font = `${14 * view.dpr}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('再生する個体がありません', view.W / 2, view.H / 2);
      return;
    }
    drawArena(ctx, view, main.built);
    for (let i = this.sims.length - 1; i >= 1; i--) drawArena(ctx, view, this.sims[i].built, { statics: false, alpha: this.entries[i].solid ? 1 : 0.4 });
    // 対決では、どちらの体かわかるように骨にも少し色をつける（コアが枠の中に隠れる体もあるので）
    const tint = (c) => mixColor(COLORS.bone, c, 0.3);
    this.sims.forEach((sim, i) => {
      const c = this.entries[i].oppColor || '#e76624';
      if (sim.built.opp) drawCreature(ctx, view, sim.built.opp, { coreColor: c, boneColor: tint(c) });
      // バトルロイヤルのほかの選手
      (sim.built.others || []).forEach((b, k) => {
        const col = (this.entries[i].royaleColors || [])[k + 1] || '#e76624';
        drawCreature(ctx, view, b, { coreColor: col, boneColor: tint(col) });
      });
    });
    for (let i = this.sims.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      drawCreature(ctx, view, this.sims[i].built, {
        alpha: i === 0 || e.solid ? 1 : 0.4,
        coreColor: e.color,
        boneColor: (this.sims[i].built.opp || e.solid || e.versus) && e.color ? tint(e.color) : undefined,
      });
    }
    // 左上に状態
    ctx.font = `${12 * view.dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    let y = 8 * view.dpr;
    for (let i = 0; i < this.sims.length; i++) {
      const s = this.sims[i];
      const e = this.entries[i];
      const flags = [s.exploded ? '爆発' : '', s.coreTouched ? 'コア接地' : '', s.tracker.fellAt >= 0 ? '箱を落とした' : '', s.fell ? '落下' : '', s.duel ? duelText(s, e) : '', s.football ? footballText(s, e) : '', s.contest ? contestText(s, PHYSICS.dt, e) : '', s.royale ? royaleText(s) : '', s.race && s.tracker.finishAt >= 0 ? `ゴール ${(s.tracker.finishAt * PHYSICS.dt).toFixed(2)}秒` : '', s.dropped ? '荷物を落とした' : '', s.tracker.goalAt >= 0 ? 'ゴール' : ''].filter(Boolean).join('・');
      ctx.fillStyle = e.color || COLORS.core;
      ctx.fillRect(8 * view.dpr, y + 3 * view.dpr, 10 * view.dpr, 10 * view.dpr);
      ctx.fillStyle = '#efefef';
      ctx.fillText(
        e.duelText || e.versus // 対戦画面：適応度は出さず、勝敗・得点・進んだ距離だけ
          ? `${e.label || ''}  ${s.time.toFixed(1)}秒${s.race ? `  ${s.distance.toFixed(2)}m` : ''}${flags ? `（${flags}）` : ''}`
          : `${e.label || ''}  ${s.time.toFixed(1)}秒  ${OBJECTIVES[s.tracker.objective].short} ${s.score.toFixed(2)}${unitOf(s.tracker.objective)}${s.done ? `  ${fitnessText(s)}` : ''}${flags ? `（${flags}）` : ''}`,
        24 * view.dpr,
        y,
      );
      y += 18 * view.dpr;
    }
  }
}
