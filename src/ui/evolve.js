// 進化画面：GA を回し、世代・最高記録・平均とグラフを表示する。

import { GA_DEFAULTS, SIM_DEFAULTS, STRENGTH_RANGE, defaultWorkerCount } from '../config.js';
import { OBJECTIVES, GROUPS, objectiveOf, objectivesFor, unitOf } from '../objectives.js';
import { goalDiagram } from './goalDiagram.js';
import { ENVIRONMENTS, ENV_KEYS, envOf } from '../environments.js';
import { GeneticAlgorithm } from '../ga/ga.js';
import { createScarecrow, pickOpponents } from '../ga/sparring.js';
import { FitnessChart } from './chart.js';

const clone = (x) => JSON.parse(JSON.stringify(x));

const FIELDS = [
  { k: 'populationSize', label: '個体数', min: 4, max: 2000, step: 1, int: true },
  { k: 'eliteCount', label: 'エリート保存', min: 0, max: 100, step: 1, int: true },
  { k: 'tournamentSize', label: 'トーナメントの大きさ', min: 1, max: 20, step: 1, int: true },
  { k: 'mutationRate', label: '突然変異率', min: 0, max: 1, step: 0.01 },
  { k: 'mutationStrength', label: '突然変異の強さ（範囲比 ±）', min: 0, max: 1, step: 0.01 },
  { k: 'seed', label: '乱数シード', min: 0, max: 2 ** 31, step: 1, int: true },
  { k: 'duration', label: '試行時間（秒）', min: 1, max: 60, step: 1, sim: true },
  { k: 'workers', label: 'Worker の数', min: 1, max: 64, step: 1, int: true, worker: true },
];

export class EvolveScreen {
  /**
   * app: { getCreature(), getRun(), setRun(run), saveRun() }
   * run: { creature, simOptions, ga: GeneticAlgorithm }
   * kit: 2D/3D で違う部分 { validate, motorCount, sameBody, createPool(size), createPlayer(canvas, opts) }
   */
  constructor(root, app, kit) {
    this.root = root;
    this.app = app;
    this.kit = kit;
    this.running = false;
    this.pool = null;
    this.poolSize = 0;
    this.settings = {
      ...GA_DEFAULTS,
      duration: SIM_DEFAULTS.duration,
      objective: SIM_DEFAULTS.objective,
      strength: SIM_DEFAULTS.strength,
      env: SIM_DEFAULTS.env,
      workers: defaultWorkerCount(),
    };
    // 保存されていた進化があれば、その目標と筋力を初期値にする
    this.syncSettings();

    this.$ = (sel) => root.querySelector(sel);
    this.chart = new FitnessChart(this.$('#chart'), this.$('#chart-tip'));
    this.player = kit.createPlayer(this.$('#evolve-preview'), { scale: 45 });
    this.previewGen = -1;

    this.$('#evo-start').onclick = () => this.start();
    this.$('#evo-pause').onclick = () => this.pause();
    this.$('#evo-reset').onclick = () => this.reset();
    this.renderSettings();
    this.renderGoal();
    new ResizeObserver(() => { this.chart.draw(); this.player.draw(); }).observe(this.$('#chart'));
  }

  renderSettings() {
    const box = this.$('#evo-settings');
    box.innerHTML = FIELDS.map(
      (f) => `<label>${f.label}<input type="number" data-k="${f.k}" min="${f.min}" max="${f.max}" step="${f.step}" value="${this.settings[f.k]}"></label>`,
    ).join('') + '<p class="muted">個体数・エリート・シード・試行時間の変更は、リセット後に反映されます。突然変異とトーナメントは次の世代から反映されます。</p>';
    box.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('change', () => {
        const f = FIELDS.find((x) => x.k === inp.dataset.k);
        let v = Number(inp.value);
        if (!Number.isFinite(v)) v = this.settings[f.k];
        v = Math.min(f.max, Math.max(f.min, f.int ? Math.round(v) : v));
        inp.value = v;
        this.settings[f.k] = v;
        const run = this.app.getRun();
        if (run && ['mutationRate', 'mutationStrength', 'tournamentSize'].includes(f.k)) {
          run.ga.params[f.k] = v;
        }
      });
    });
  }

  renderGoal() {
    const box = this.$('#evo-goal');
    const r = STRENGTH_RANGE;
    const available = objectivesFor(this.kit.dim || '2d');
    if (!available.includes(this.settings.objective)) this.settings.objective = available[0];
    box.innerHTML = `
      <label>目標<select id="goal-objective">${GROUPS.map((g) =>
        `<optgroup label="${g.label}">${available.filter((k) => OBJECTIVES[k].group === g.key).map((k) => `<option value="${k}">${OBJECTIVES[k].label}</option>`).join('')}</optgroup>`).join('')}</select></label>
      <div id="goal-diagram"></div>
      <p class="muted hint" id="goal-help"></p>
      <label>筋力<input type="range" id="goal-strength" min="${r.min}" max="${r.max}" step="${r.step}"><span class="range-val" id="goal-strength-val"></span></label>
      <p class="muted hint">モーターの最大トルクの倍率。弱いと地をはうように、強いと跳ねるように進化しやすくなります。</p>
      <label>環境<select id="goal-env">${ENV_KEYS.map((k) => `<option value="${k}">${ENVIRONMENTS[k].label}</option>`).join('')}</select></label>
      <p class="muted hint" id="goal-env-help"></p>
      <p class="message warn" id="goal-stale" hidden>今の進化とは目標・筋力・環境の設定が違います。「リセット」すると新しい設定で始まります。</p>`;
    const sel = this.$('#goal-objective');
    const rng = this.$('#goal-strength');
    const envSel = this.$('#goal-env');
    envSel.value = this.settings.env;
    sel.value = this.settings.objective;
    rng.value = this.settings.strength;
    const update = () => {
      this.$('#goal-help').textContent = OBJECTIVES[this.settings.objective].help;
      this.$('#goal-diagram').innerHTML = goalDiagram(this.settings.objective);
      const eh = ENVIRONMENTS[this.settings.env].help;
      this.$('#goal-env-help').textContent = eh;
      this.$('#goal-env-help').hidden = !eh;
      this.$('#goal-strength-val').textContent = `×${this.settings.strength.toFixed(2)}`;
      this.refresh();
    };
    sel.onchange = () => { this.settings.objective = sel.value; update(); };
    rng.oninput = () => { this.settings.strength = Number(rng.value); update(); };
    envSel.onchange = () => { this.settings.env = envSel.value; update(); };
    update();
  }

  /** 目標・筋力の設定が今の進化と違うか */
  goalChanged() {
    const run = this.app.getRun();
    if (!run || run.ga.generation === 0) return false;
    const o = { ...SIM_DEFAULTS, ...run.simOptions };
    return objectiveOf(o) !== this.settings.objective
      || Math.abs(o.strength - this.settings.strength) > 1e-9
      || envOf(o).key !== this.settings.env;
  }

  /** 進化の結果が入れ替わったら（ファイルの読み込みなど）、目標・筋力・環境をそれに合わせる */
  syncSettings() {
    const run = this.app.getRun();
    if (run === this.syncedRun) return false;
    this.syncedRun = run;
    if (!run || !run.simOptions) return false;
    this.settings.objective = objectiveOf(run.simOptions);
    if (Number.isFinite(run.simOptions.strength)) this.settings.strength = run.simOptions.strength;
    this.settings.env = envOf(run.simOptions).key;
    return true;
  }

  onShow() {
    if (this.syncSettings()) this.renderGoal();
    this.refresh();
    if (this.player.sims.length) this.player.play();
  }

  /** 体が編集されて、今の進化結果と合わなくなったか */
  isStale() {
    const run = this.app.getRun();
    return !!run && !this.kit.sameBody(run.creature, this.app.getCreature());
  }

  ensurePool() {
    if (!this.pool || this.poolSize !== this.settings.workers) {
      if (this.pool) this.pool.terminate();
      this.pool = this.kit.createPool(this.settings.workers);
      this.poolSize = this.settings.workers;
    }
    return this.pool;
  }

  newRun() {
    const creature = clone(this.app.getCreature());
    const v = this.kit.validate(creature);
    if (!v.ok) {
      this.showMessage('体に問題があります。エディタで直してください：' + v.errors.map((e) => e.message).join(' / '), true);
      return null;
    }
    const motors = this.kit.motorCount(creature);
    const ga = new GeneticAlgorithm(motors, {
      populationSize: this.settings.populationSize,
      eliteCount: this.settings.eliteCount,
      tournamentSize: this.settings.tournamentSize,
      mutationRate: this.settings.mutationRate,
      mutationStrength: this.settings.mutationStrength,
      seed: this.settings.seed,
    });
    const simOptions = {
      duration: this.settings.duration,
      objective: this.settings.objective,
      strength: this.settings.strength,
      env: this.settings.env,
    };
    const run = { creature, simOptions, ga };
    this.app.setRun(run);
    this.syncedRun = run;
    this.previewGen = -1;
    return run;
  }

  async start() {
    if (this.running) return;
    // 一時停止しても、計算中の世代は最後まで続く。その間に再開されたら、前のループが終わるのを待つ
    // （同じ GA を 2 つのループが同時に進めないように、ループごとに番号を持たせる）
    this.running = true;
    const token = this.token = (this.token || 0) + 1;
    this.refresh();
    if (this.loopBusy) await this.loopBusy;
    if (this.token !== token) return; // 待っている間に一時停止・リセットされた
    let run = this.app.getRun();
    if (!run || this.isStale()) run = this.newRun();
    if (!run) {
      this.running = false;
      this.refresh();
      return;
    }
    this.showMessage('');
    this.refresh();
    const pool = this.ensurePool();
    const duel = objectiveOf(run.simOptions) === 'duel';
    const loop = (async () => {
      try {
        // 押し出し相撲：毎世代の相手に加える「かかし」を用意する（最初に 1 回だけ）
        if (duel && !run.scarecrow) {
          this.showMessage('練習相手のかかしを用意しています…');
          run.scarecrow = await createScarecrow(run.ga.motorCount, run.ga.params.seed,
            (genomes, opponent) => pool.evaluateAll(run.creature, genomes, { ...run.simOptions, opponent }));
          this.showMessage('');
        }
        while (this.token === token) {
          const t0 = performance.now();
          const options = duel ? { ...run.simOptions, opponents: pickOpponents(run.ga, run.scarecrow) } : run.simOptions;
          await run.ga.step((pop) => pool.evaluateAll(run.creature, pop, options));
          this.lastGenMs = performance.now() - t0;
          if (this.app.getRun() !== run) break; // 途中でリセットされた
          if (run.ga.generation % 5 === 0) this.app.saveRun();
          this.refresh();
          await new Promise((r) => setTimeout(r, 0));
        }
      } catch (err) {
        console.error(err);
        this.showMessage('評価中にエラーが起きました：' + err.message, true);
      }
    })();
    this.loopBusy = loop;
    await loop;
    if (this.loopBusy === loop) this.loopBusy = null;
    if (this.token === token) this.running = false;
    this.app.saveRun();
    this.refresh();
  }

  pause() {
    this.running = false;
    this.token = (this.token || 0) + 1;
    this.refresh();
  }

  reset() {
    this.running = false;
    this.token = (this.token || 0) + 1;
    this.app.setRun(null);
    this.syncedRun = null;
    this.app.saveRun();
    this.previewGen = -1;
    this.player.pause();
    this.player.clear();
    this.showMessage('');
    this.refresh();
  }

  showMessage(text, isError = false) {
    const el = this.$('#evo-message');
    el.textContent = text;
    el.className = 'message' + (isError ? ' error' : '');
    el.hidden = !text;
  }

  refresh() {
    const run = this.app.getRun();
    const hist = run ? run.ga.history : [];
    const last = hist[hist.length - 1];
    const ever = run ? run.ga.bestEver : null;
    const set = (id, v) => { this.$(id).textContent = v; };
    set('#stat-gen', run ? String(run.ga.generation) : '—');
    const u = unitOf(objectiveOf(run ? run.simOptions : this.settings));
    set('#stat-best', last ? `${last.best.toFixed(2)} ${u}` : '—');
    set('#stat-ever', ever ? `${ever.best.toFixed(2)} ${u}（第${ever.generation}世代）` : '—');
    set('#stat-avg', last ? `${last.avg.toFixed(2)} ${u}` : '—');
    set('#stat-speed', this.running && this.lastGenMs ? `${(this.lastGenMs / 1000).toFixed(2)} 秒/世代` : '');
    const so = run ? { ...SIM_DEFAULTS, ...run.simOptions } : null;
    set('#evo-creature', run
      ? `対象：${run.creature.name}（目標 ${OBJECTIVES[objectiveOf(so)].label}・筋力 ×${so.strength.toFixed(2)}${envOf(so).key !== 'normal' ? `・${ENVIRONMENTS[envOf(so).key].label}` : ''}・モーター ${run.ga.motorCount}・個体数 ${run.ga.params.populationSize}）`
      : `対象：${this.app.getCreature().name}`);
    const stale = this.$('#goal-stale');
    if (stale) stale.hidden = !this.goalChanged();

    this.$('#evo-start').disabled = this.running;
    this.$('#evo-start').textContent = run && !this.isStale() && run.ga.generation > 0 ? '再開' : '開始';
    this.$('#evo-pause').disabled = !this.running;
    this.$('#evo-reset').disabled = !run;
    this.$('#evo-stale').hidden = !this.isStale();
    this.chart.setData(hist, u);

    // プレビュー：これまでの最優秀が更新されたら差し替える（押し出し相撲は、かかしと戦うところ）
    if (ever && ever.generation !== this.previewGen && this.root.classList.contains('active')) {
      this.previewGen = ever.generation;
      const sc = objectiveOf(run.simOptions) === 'duel' ? run.scarecrow : null;
      this.player.load([{
        creature: run.creature,
        genome: ever.bestGenome,
        options: sc ? { ...run.simOptions, opponent: sc } : run.simOptions,
        label: `第${ever.generation}世代の最優秀${sc ? ' vs かかし' : ''}`,
        color: '#338ced',
      }]);
      this.player.play();
    }
    this.renderTable(hist);
  }

  renderTable(hist) {
    // 表での表示（最新 10 世代）
    const rows = hist.slice(-10).reverse();
    this.$('#evo-table tbody').innerHTML = rows
      .map((h) => `<tr><td>${h.generation}</td><td>${h.best.toFixed(2)}</td><td>${h.avg.toFixed(2)}</td></tr>`)
      .join('') || '<tr><td colspan="3" class="muted">まだ記録がありません</td></tr>';
  }

  onHide() {
    this.player.pause();
  }
}
