// 観察画面：最優秀個体の再生。スロー・早送り、過去の世代との見比べ。

import { objectiveOf, unitOf } from '../objectives.js';
import { fighterFromRun } from './versus.js';

const COLOR_A = '#338ced';
const COLOR_B = '#e76624';

export class ReplayScreen {
  /** kit: { createPlayer(canvas, opts) }（2D/3D で違う再生部品） */
  constructor(root, app, kit) {
    this.root = root;
    this.app = app;
    this.$ = (sel) => root.querySelector(sel);
    this.player = kit.createPlayer(this.$('#replay-canvas'), {
      scale: 60,
      onUpdate: () => this.updateButtons(),
    });
    this.selA = this.$('#replay-a');
    this.selB = this.$('#replay-b');
    this.speed = this.$('#replay-speed');
    this.selA.onchange = () => this.load();
    this.selB.onchange = () => this.load();
    this.speed.onchange = () => { this.player.speed = Number(this.speed.value); };
    this.$('#replay-play').onclick = () => { this.player.toggle(); this.updateButtons(); };
    this.$('#replay-restart').onclick = () => { this.player.restart(); this.player.play(); this.updateButtons(); };
    this.$('#replay-loop').onchange = (e) => { this.player.loop = e.target.checked; };
    new ResizeObserver(() => this.player.draw()).observe(this.$('#replay-canvas'));
    this.lastKey = '';
    const fb = this.$('#replay-fighter');
    if (fb) {
      fb.onclick = () => {
        const f = fighterFromRun(app.getRun(), Number(this.selA.value));
        if (f && app.addFighter) app.addFighter(f);
      };
    }
  }

  onShow() {
    this.fillOptions();
    this.load(true);
    this.player.play();
    this.updateButtons();
  }

  onHide() {
    this.player.pause();
  }

  fillOptions() {
    const run = this.app.getRun();
    const hist = run ? run.ga.history : [];
    const ever = run ? run.ga.bestEver : null;
    const prevA = this.selA.value;
    const prevB = this.selB.value;
    const u = unitOf(objectiveOf(run && run.simOptions));
    const opts = hist
      .slice()
      .reverse()
      .map((h) => `<option value="${h.generation}">第${h.generation}世代（${h.best.toFixed(2)}${u}）${ever && ever.generation === h.generation ? ' ★最高' : ''}</option>`)
      .join('');
    this.selA.innerHTML = opts;
    const duel = objectiveOf(run && run.simOptions) === 'duel';
    this.selB.innerHTML = `<option value="">${duel && run.scarecrow ? 'かかし' : 'なし'}</option>` + opts;
    // 選択を保つ。なければ A は歴代最高、B はなし
    if (prevA && hist.some((h) => String(h.generation) === prevA)) this.selA.value = prevA;
    else if (ever) this.selA.value = String(ever.generation);
    if (prevB && hist.some((h) => String(h.generation) === prevB)) this.selB.value = prevB;
    this.$('#replay-empty').hidden = hist.length > 0;
  }

  load(onlyIfChanged = false) {
    const run = this.app.getRun();
    const key = `${run && run.scarecrow ? 1 : 0}|${run ? run.ga.history.length : 0}|${run ? JSON.stringify(run.simOptions) : ""}|${this.selA.value}|${this.selB.value}|${run ? JSON.stringify(run.creature).length : 0}`;
    if (onlyIfChanged && key === this.lastKey && this.player.sims.length) return;
    this.lastKey = key;
    if (!run || run.ga.history.length === 0) {
      this.player.clear();
      return;
    }
    const byGen = (g) => run.ga.history.find((h) => String(h.generation) === g);
    const entries = [];
    const a = byGen(this.selA.value);
    if (a) entries.push({ creature: run.creature, genome: a.bestGenome, options: run.simOptions, label: `A: 第${a.generation}世代`, color: COLOR_A });
    const b = this.selB.value ? byGen(this.selB.value) : null;
    if (objectiveOf(run.simOptions) === 'duel') {
      // 対決：A と B を戦わせる。B がなしなら かかし（なければ A 自身）
      if (a) {
        const sc = b ? null : run.scarecrow;
        entries[0].options = { ...run.simOptions, opponent: b ? b.bestGenome : sc || a.bestGenome };
        entries[0].label = `A: 第${a.generation}世代（青） vs ${b ? `B: 第${b.generation}世代` : sc ? 'かかし' : '同じ個体'}（オレンジ）`;
      }
    } else if (b) {
      entries.push({ creature: run.creature, genome: b.bestGenome, options: run.simOptions, label: `B: 第${b.generation}世代`, color: COLOR_B });
    }
    this.player.speed = Number(this.speed.value);
    this.player.load(entries);
  }

  updateButtons() {
    this.$('#replay-play').textContent = this.player.playing ? '一時停止' : '再生';
  }
}
