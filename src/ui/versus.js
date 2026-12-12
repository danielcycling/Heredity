// 対戦画面：登録した選手どうしを土俵で戦わせる（1 対 1 と総当たり）。2D / 3D 共通。
//
// kit: {
//   dim, storage（createStorage の戻り値）, normalize, motorCount(creature),
//   massOf(creature) → kg（Promise でも可）, createPool(size), createPlayer(canvas, opts), cpus
// }
// CPU（弱・中・強・最強。src/cpu.js）は組み込みの選手として、いつも名簿の最初に並ぶ（消せない）。

import { OBJECTIVES, unitOf } from '../objectives.js';
import { ENVIRONMENTS, ENV_KEYS } from '../environments.js';
import { defaultWorkerCount } from '../config.js';
import { cpuFighters, cpuShapes, levelLabel } from '../cpu.js';
import { playMatches, roundRobinPairs, standings, boutJob, normalizeFighter, HOW_LABEL, MATCH_DEFAULTS, EXTRA } from '../match.js';

const BLUE = '#338ced';
const RED = '#e5484d'; // 赤コーナー（関節のオレンジと見分けやすい赤）
const MAX_PLAYERS = 8;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** 進化の記録から選手を作る */
export function fighterFromRun(run, gen = null) {
  if (!run) return null;
  // gen を省くと：対決で育てたなら最新の世代の最強（相手が強くなっていくので、昔の高得点は当てにならない）、
  // それ以外は歴代最高
  const hist = run.ga.history;
  const so0 = run.simOptions || {};
  const h = gen != null ? hist.find((x) => x.generation === gen)
    : so0.objective === 'duel' ? hist[hist.length - 1] : run.ga.bestEver;
  if (!h) return null;
  const so = run.simOptions || {};
  return {
    name: `${run.creature.name || '名前なし'}・第${h.generation}世代`,
    creature: JSON.parse(JSON.stringify(run.creature)),
    genome: h.bestGenome.slice(),
    strength: Number.isFinite(so.strength) ? so.strength : 1,
    objective: so.objective || 'distance',
    env: so.env || 'normal',
    generation: h.generation,
    fitness: h.best,
  };
}

/** 名前が重ならないようにする（「名前 (2)」など） */
export function uniqueName(name, taken) {
  if (!taken.has(name)) return name;
  for (let k = 2; ; k++) if (!taken.has(`${name} (${k})`)) return `${name} (${k})`;
}

export class VersusScreen {
  constructor(root, app, kit, toast = () => {}) {
    this.root = root;
    this.app = app;
    this.kit = kit;
    this.toast = toast;
    this.$ = (sel) => root.querySelector(sel);
    this.entered = new Set(); // 出場する選手の名前
    this.masses = new Map();
    this.results = null; // { fighters, matches, rows }
    this.running = false;
    this.settings = { ...MATCH_DEFAULTS };

    this.player = kit.createPlayer(this.$('#vs-canvas'), { scale: 60, onUpdate: () => this.updateButtons() });
    this.player.loop = false;
    new ResizeObserver(() => this.player.draw()).observe(this.$('#vs-canvas'));

    const envSel = this.$('#vs-env');
    envSel.innerHTML = ENV_KEYS.map((k) => `<option value="${k}">${ENVIRONMENTS[k].label}</option>`).join('');
    envSel.value = this.settings.env;
    envSel.onchange = () => { this.settings.env = envSel.value; };
    const dur = this.$('#vs-duration');
    dur.value = this.settings.duration;
    dur.onchange = () => {
      const v = Math.round(Number(dur.value));
      this.settings.duration = Number.isFinite(v) ? Math.min(60, Math.max(5, v)) : MATCH_DEFAULTS.duration;
      dur.value = this.settings.duration;
    };
    this.$('#vs-add-run').onclick = () => this.addFromRun();
    this.$('#vs-import').onclick = () => this.importFile();
    this.$('#vs-start').onclick = () => this.start();
    this.$('#vs-play').onclick = () => { this.player.toggle(); this.updateButtons(); };
    this.$('#vs-restart').onclick = () => { this.player.restart(); this.player.play(); this.updateButtons(); };
    const speed = this.$('#vs-speed');
    speed.onchange = () => { this.player.speed = Number(speed.value); };

    this.$('#vs-roster').addEventListener('click', (e) => this.onRosterClick(e));
    this.$('#vs-roster').addEventListener('change', (e) => {
      const name = e.target.dataset.enter;
      if (name == null) return;
      if (e.target.checked) {
        if (this.entered.size >= MAX_PLAYERS) {
          e.target.checked = false;
          this.toast(`出場できるのは ${MAX_PLAYERS} 人までです`);
          return;
        }
        this.entered.add(name);
      } else this.entered.delete(name);
      this.updateStart();
    });
    this.$('#vs-result').addEventListener('click', (e) => {
      const b = e.target.closest('[data-bout]');
      if (b) this.watch(Number(b.dataset.match), Number(b.dataset.bout));
    });
  }

  /** 登録した選手と CPU（名前 → 選手）。CPU と同じ名前の登録は CPU が優先 */
  fighters() {
    const all = { ...this.kit.storage.listFighters() };
    for (const f of cpuFighters(this.kit.cpus)) all[f.name] = f;
    return all;
  }

  /** 名簿の並び：CPU（弱→最強）、そのあと登録した選手を名前順 */
  sortedNames(all) {
    const cpu = cpuFighters(this.kit.cpus).map((f) => f.name);
    return cpu.filter((n) => all[n]).concat(Object.keys(all).filter((n) => !all[n].builtin).sort((a, b) => a.localeCompare(b, 'ja')));
  }

  onShow() {
    this.renderRoster();
    this.updateStart();
    this.updateButtons();
    if (this.player.sims.length) this.player.draw();
  }

  onHide() {
    this.player.pause();
    this.updateButtons();
  }

  // ---- 選手の登録 ----

  register(raw) {
    const f = normalizeFighter(raw, this.kit);
    const all = this.fighters();
    f.name = uniqueName(f.name, new Set(Object.keys(all)));
    this.kit.storage.saveFighter(f);
    if (this.entered.size < MAX_PLAYERS) this.entered.add(f.name);
    this.renderRoster();
    this.updateStart();
    return f;
  }

  addFromRun() {
    const f = fighterFromRun(this.app.getRun());
    if (!f) return this.toast('まだ進化の記録がありません');
    try {
      const saved = this.register(f);
      this.toast(`「${saved.name}」を登録しました`);
    } catch (err) {
      this.toast('登録できませんでした：' + err.message);
    }
  }

  async importFile() {
    try {
      const raw = this.kit.storage.fighterFromFileData(await this.kit.storage.pickJSONFile());
      const f = this.register(raw);
      this.toast(`「${f.name}」を登録しました`);
    } catch (err) {
      this.toast('読み込めませんでした：' + err.message);
    }
  }

  onRosterClick(e) {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const name = btn.dataset.name;
    const f = this.fighters()[name];
    if (!f) return;
    if (f.builtin && btn.dataset.act !== 'export') return; // CPU は消せない・名前を変えられない
    if (btn.dataset.act === 'export') {
      this.kit.storage.downloadJSON(`${name}.${this.kit.dim === '3d' ? 'fighter3d' : 'fighter'}.json`, this.kit.storage.fighterFileData(f));
    } else if (btn.dataset.act === 'delete') {
      if (!confirm(`選手「${name}」を削除しますか？`)) return;
      this.kit.storage.deleteFighter(name);
      this.entered.delete(name);
      this.renderRoster();
      this.updateStart();
    } else if (btn.dataset.act === 'rename') {
      const next = (prompt('新しい名前', name) || '').trim().slice(0, 40);
      if (!next || next === name) return;
      if (this.fighters()[next]) return this.toast(`「${next}」はもう使われています`);
      this.kit.storage.deleteFighter(name);
      this.kit.storage.saveFighter({ ...f, name: next });
      if (this.entered.delete(name)) this.entered.add(next);
      this.renderRoster();
      this.updateStart();
    }
  }

  async massOf(f) {
    const key = JSON.stringify(f.creature);
    if (!this.masses.has(key)) this.masses.set(key, await this.kit.massOf(f.creature));
    return this.masses.get(key);
  }

  renderRoster() {
    const all = this.fighters();
    const names = this.sortedNames(all);
    for (const n of [...this.entered]) if (!all[n]) this.entered.delete(n);
    const box = this.$('#vs-roster');
    const note = names.some((n) => !all[n].builtin) ? ''
      : '<p class="muted">自分の選手は「今の進化の最高を登録」か「選手ファイルを読み込む」で登録できます。「③ 観る」からも、選んだ世代を登録できます。</p>';
    // CPU は形ごとに 1 行。強さごとのチェックで出場させる
    const cpuRows = cpuShapes(this.kit.cpus).map((sh) => {
      const fs = sh.levels.map((l) => all[cpuFighters(this.kit.cpus).find((f) => f.shape === sh.id && f.level === l).name]).filter(Boolean);
      if (!fs.length) return '';
      const st = [...new Set(fs.map((f) => `×${Number(f.strength).toFixed(2)}`))].join('・');
      return `<div class="fighter cpu">
        <b>CPU ${esc(sh.name)}</b>
        <span class="cpu-levels">${fs.map((f) => `<label class="check"><input type="checkbox" data-enter="${esc(f.name)}" ${this.entered.has(f.name) ? 'checked' : ''}> ${levelLabel(f.level)}</label>`).join('')}</span>
        <span class="muted small">組み込みの CPU・筋力 ${st}・モーター ${this.kit.motorCount(fs[0].creature)}・体重 <span data-mass="${esc(fs[0].name)}">…</span></span>
      </div>`;
    }).join('');
    box.innerHTML = cpuRows + note + names.filter((n) => !all[n].builtin).map((n) => {
      const f = all[n];
      const o = OBJECTIVES[f.objective];
      const env = ENVIRONMENTS[f.env];
      const info = [
        o ? `${o.label}で育った` : '',
        env && f.env !== 'normal' ? env.label : '',
        `筋力 ×${Number(f.strength).toFixed(2)}`,
        `モーター ${this.kit.motorCount(f.creature)}`,
        f.generation != null ? `第${f.generation}世代` : '',
        f.fitness != null && o ? `${Number(f.fitness).toFixed(2)}${unitOf(f.objective)}` : '',
      ].filter(Boolean).join('・');
      return `<div class="fighter">
        <label class="check"><input type="checkbox" data-enter="${esc(n)}" ${this.entered.has(n) ? 'checked' : ''}> <b>${esc(n)}</b></label>
        <span class="muted small">${esc(info)}・体重 <span data-mass="${esc(n)}">…</span></span>
        <span class="fighter-btns">
          <button data-act="rename" data-name="${esc(n)}">名前</button>
          <button data-act="export" data-name="${esc(n)}">書き出し</button>
          <button data-act="delete" data-name="${esc(n)}">削除</button>
        </span>
      </div>`;
    }).join('');
    for (const n of names) {
      if (!box.querySelector(`[data-mass="${CSS.escape(n)}"]`)) continue;
      Promise.resolve(this.massOf(all[n])).then((m) => {
        const el = [...box.querySelectorAll('[data-mass]')].find((x) => x.dataset.mass === n);
        if (el) el.textContent = `${m.toFixed(m < 10 ? 2 : 1)} kg`;
      }).catch(() => {});
    }
  }

  updateStart() {
    const n = this.entered.size;
    const btn = this.$('#vs-start');
    btn.disabled = this.running || n < 2;
    btn.textContent = this.running ? '計算中…' : n === 2 ? '試合開始（1 対 1）' : n > 2 ? `総当たり開始（${n} 人・${(n * (n - 1)) / 2} 試合）` : '試合開始';
    this.$('#vs-hint').hidden = n >= 2;
    this.$('#vs-hint').textContent = n < 2 ? '出場する選手に 2 人以上チェックを入れてください（2 人なら 1 対 1、3〜8 人なら総当たり）。' : '';
  }

  // ---- 試合 ----

  async start() {
    if (this.running) return;
    const all = this.fighters();
    const names = this.sortedNames(all).filter((n) => this.entered.has(n));
    if (names.length < 2) return;
    let fighters;
    try {
      fighters = names.map((n) => normalizeFighter(all[n], this.kit));
    } catch (err) {
      return this.toast('選手のデータが壊れています：' + err.message);
    }
    this.running = true;
    this.updateStart();
    const prog = this.$('#vs-progress');
    prog.hidden = false;
    prog.value = 0;
    if (!this.pool) this.pool = this.kit.createPool(defaultWorkerCount());
    try {
      const pairs = roundRobinPairs(fighters.length);
      const options = { ...this.settings };
      const matches = await playMatches(fighters, pairs, options, (jobs) => this.pool.runBouts(jobs), (done, total) => {
        prog.max = total;
        prog.value = done;
      });
      this.results = { fighters, matches, options, rows: standings(fighters, matches) };
      this.renderResults();
      // 最初の取組を表示しておく
      this.watch(0, 0, false);
    } catch (err) {
      console.error(err);
      this.toast('試合の計算でエラーが起きました：' + err.message);
    }
    prog.hidden = true;
    this.running = false;
    this.updateStart();
  }

  renderResults() {
    const { fighters, matches, rows, options } = this.results;
    const name = (i) => esc(fighters[i].name);
    const howText = (b) => (HOW_LABEL[b.how] || '') + (b.fly >= 0.05 ? `（場外へ ${b.fly.toFixed(1)}m）` : '');
    const boutRows = (m, mi) => m.result.bouts.map((b, bi) => {
      const L = b.left === 'a' ? m.i : m.j;
      const R = b.left === 'a' ? m.j : m.i;
      const who = b.winner ? `<b style="color:${b.winner === 'a' ? BLUE : RED}">${name(b.winner === 'a' ? m.i : m.j)}</b> の勝ち` : '引き分け';
      const tag = bi === 2 ? '延長' : `${bi + 1}本目`;
      return `<tr><td>${tag}</td><td><span class="dot" style="background:${b.left === 'a' ? BLUE : RED}"></span>${name(L)}（左） vs ${name(R)}</td>
        <td>${who}</td><td>${howText(b)}</td><td>${b.time.toFixed(1)}秒</td>
        <td><button data-match="${mi}" data-bout="${bi}">見る</button></td></tr>`;
    }).join('');
    const env = ENVIRONMENTS[options.env];
    const cond = `環境：${env ? env.label : options.env}・1 本 ${options.duration} 秒（延長は間合い ${EXTRA.spacing} 倍・${options.duration * EXTRA.duration} 秒）`;
    let html = '';
    if (matches.length === 1) {
      const m = matches[0];
      const w = m.result.winner;
      html += `<h3>${w ? `<span style="color:${w === 'a' ? BLUE : RED}">${name(w === 'a' ? m.i : m.j)}</span> の勝ち（${Math.max(m.result.wins.a, m.result.wins.b)}−${Math.min(m.result.wins.a, m.result.wins.b)}）` : `引き分け（${m.result.wins.a}−${m.result.wins.b}）`}</h3>
        <p class="muted small">青：${name(m.i)} ／ 赤：${name(m.j)}　${cond}</p>
        <table class="vs-table"><tbody>${boutRows(m, 0)}</tbody></table>`;
    } else {
      html += `<h3>順位表</h3><p class="muted small">${cond}。勝ち 3・引き分け 1・負け 0 点。同点なら 直接対決 → 押し出し・転倒で勝った本数。</p>
        <table class="vs-table"><thead><tr><th>順位</th><th>選手</th><th>勝ち点</th><th>勝</th><th>分</th><th>負</th><th>押出・転倒勝ち</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td>${r.rank}</td><td>${name(r.idx)}</td><td><b>${r.points}</b></td><td>${r.win}</td><td>${r.draw}</td><td>${r.lose}</td><td>${r.clean}</td></tr>`).join('')}
        </tbody></table>
        <h3>試合</h3>
        ${matches.map((m, mi) => {
          const w = m.result.winner;
          return `<details class="vs-match"><summary><span class="dot" style="background:${BLUE}"></span>${name(m.i)} vs <span class="dot" style="background:${RED}"></span>${name(m.j)} — ${w ? `<b>${name(w === 'a' ? m.i : m.j)}</b> の勝ち` : '引き分け'}（${m.result.wins.a}−${m.result.wins.b}）</summary>
            <table class="vs-table"><tbody>${boutRows(m, mi)}</tbody></table></details>`;
        }).join('')}`;
    }
    this.$('#vs-result').innerHTML = html;
  }

  /** 取組を再生する */
  async watch(mi, bi, autoplay = true) {
    if (!this.results) return;
    const { fighters, matches, options } = this.results;
    const m = matches[mi];
    const b = m && m.result.bouts[bi];
    if (!b) return;
    const [Li, Ri] = b.left === 'a' ? [m.i, m.j] : [m.j, m.i];
    const L = fighters[Li];
    const R = fighters[Ri];
    const job = boutJob(L, R, { env: options.env, duration: b.duration, spacing: b.spacing });
    const leftColor = b.left === 'a' ? BLUE : RED;
    const rightColor = b.left === 'a' ? RED : BLUE;
    this.$('#vs-now').textContent = `${bi === 2 ? '延長' : `${bi + 1}本目`}：${L.name}（左） vs ${R.name}（右）`;
    await this.player.load([{
      creature: job.creature,
      genome: job.genome,
      options: job.options,
      label: `${L.name} vs ${R.name}`,
      color: leftColor,
      oppColor: rightColor,
      duelText: { win: `${L.name}の勝ち`, lose: `${R.name}の勝ち` },
    }]);
    this.player.speed = Number(this.$('#vs-speed').value);
    if (autoplay) {
      this.player.play();
      this.$('#vs-canvas').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    this.updateButtons();
  }

  updateButtons() {
    this.$('#vs-play').textContent = this.player.playing ? '一時停止' : '再生';
  }
}
