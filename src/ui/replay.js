// 観察画面：最優秀個体の再生。スロー・早送り、過去の世代との見比べ。

import { objectiveOf, unitOf, VERSUS } from '../objectives.js';
import { fighterFromRun } from './versus.js';
import { cpuShapes, parseCpuId, levelLabel, cpuName, cpuOpponent } from '../cpu.js';

const COLOR_A = '#338ced';
const COLOR_B = '#e76624';

export class ReplayScreen {
  /** kit: { createPlayer(canvas, opts), cpus }（2D/3D で違う再生部品と CPU） */
  constructor(root, app, kit) {
    this.root = root;
    this.app = app;
    this.kit = kit;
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
    const obj = objectiveOf(run && run.simOptions);
    const duel = VERSUS.includes(obj);
    const cpus = this.cpusFor(obj);
    // 押し出し相撲・サッカー：B は CPU か、ほかの世代（「なし」は使わない）
    const cpuOpts = duel ? cpuShapes(cpus).map((sh) => `<optgroup label="CPU ${sh.name}">${sh.levels.map((l) => `<option value="cpu:${sh.id}:${l}">CPU ${sh.name}（${levelLabel(l)}）</option>`).join('')}</optgroup>`).join('') : '';
    this.selB.innerHTML = (duel ? cpuOpts + `<optgroup label="世代">${opts}</optgroup>` : '<option value="">なし</option>' + opts);
    // 選択を保つ。なければ A は歴代最高、B はなし（押し出し相撲は練習相手の CPU）
    if (prevA && hist.some((h) => String(h.generation) === prevA)) this.selA.value = prevA;
    else if (ever) this.selA.value = String(ever.generation);
    if (prevB && [...this.selB.options].some((o) => o.value === prevB) && (duel || !prevB.startsWith('cpu:'))) this.selB.value = prevB;
    else if (duel && cpuShapes(cpus).length) { const p = parseCpuId(cpus, run.simOptions.sparring); this.selB.value = `cpu:${p.shape}:${p.level}`; }
    this.$('#replay-empty').hidden = hist.length > 0;
  }

  load(onlyIfChanged = false) {
    const run = this.app.getRun();
    const key = `${run ? run.ga.history.length : 0}|${run ? JSON.stringify(run.simOptions) : ""}|${this.selA.value}|${this.selB.value}|${run ? JSON.stringify(run.creature).length : 0}`;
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
    const cpuId = this.selB.value.startsWith('cpu:') ? this.selB.value.slice(4) : null;
    const b = this.selB.value && !cpuId ? byGen(this.selB.value) : null;
    if (VERSUS.includes(objectiveOf(run.simOptions))) {
      // 対決：A と B（CPU かほかの世代）を戦わせる
      if (a) {
        const cpus = this.cpusFor(objectiveOf(run.simOptions));
        const cpu = cpuId ? cpuOpponent(cpus, cpuId) : null;
        entries[0].options = cpu
          ? { ...run.simOptions, opponent: cpu.genome, oppCreature: cpu.creature, oppStrength: cpu.strength }
          : { ...run.simOptions, opponent: b ? b.bestGenome : a.bestGenome };
        entries[0].label = `A: 第${a.generation}世代（青） vs ${cpu ? cpuName(cpus, cpuId) : b ? `B: 第${b.generation}世代` : '同じ個体'}（オレンジ）`;
      }
    } else if (b) {
      entries.push({ creature: run.creature, genome: b.bestGenome, options: run.simOptions, label: `B: 第${b.generation}世代`, color: COLOR_B });
    }
    this.player.speed = Number(this.speed.value);
    this.player.load(entries);
  }

  /** 目標（種目）ごとの CPU */
  cpusFor(objective) {
    return (this.kit.cpuSets && this.kit.cpuSets[objective]) || (objective === 'duel' ? this.kit.cpus : {});
  }

  updateButtons() {
    this.$('#replay-play').textContent = this.player.playing ? '一時停止' : '再生';
  }
}
