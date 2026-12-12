// 対戦画面：登録した選手どうしを戦わせる（1 対 1 と総当たり）。2D / 3D 共通。
// 種目：押し出し相撲・サッカー・レース（ルールは src/match.js）。
//
// kit: {
//   dim, storage（createStorage の戻り値）, normalize, motorCount(creature),
//   massOf(creature) → kg（Promise でも可）, createPool(size), createPlayer(canvas, opts),
//   cpus（押し出し相撲の CPU）, cpuSets（種目 → CPU）
// }
// CPU（弱・中・強・最強。src/cpu.js）は組み込みの選手として、いつも名簿の最初に並ぶ（消せない）。種目ごとに別の CPU。

import { OBJECTIVES, unitOf, VERSUS } from '../objectives.js';
import { RACE_COURSES, RACE_DISTANCE } from '../arena.js';
import { ENVIRONMENTS, ENV_KEYS } from '../environments.js';
import { defaultWorkerCount } from '../config.js';
import { cpuFighters, cpuShapes, levelLabel } from '../cpu.js';
import { playMatches, roundRobinPairs, standings, boutJob, footballJob, raceJob, normalizeFighter, HOW_LABEL, MATCH_DEFAULTS, EXTRA, MODES, MODE_KEYS } from '../match.js';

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
    : VERSUS.includes(so0.objective) ? hist[hist.length - 1] : run.ga.bestEver;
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

    const modeSel = this.$('#vs-mode');
    modeSel.innerHTML = MODE_KEYS.map((k) => `<option value="${k}">${MODES[k].label}</option>`).join('');
    modeSel.value = this.settings.mode;
    modeSel.onchange = () => {
      this.settings.mode = modeSel.value;
      this.settings.duration = MODES[modeSel.value].duration; // 種目ごとの標準の時間
      this.$('#vs-duration').value = this.settings.duration;
      this.$('#vs-course-label').hidden = modeSel.value !== 'race';
      this.renderRoster();
      this.updateStart();
    };
    const courseSel = this.$('#vs-course');
    courseSel.innerHTML = Object.entries(RACE_COURSES).map(([k, c]) => `<option value="${k}">${c.label}</option>`).join('');
    courseSel.value = this.settings.course;
    courseSel.onchange = () => { this.settings.course = courseSel.value; };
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

  /** 今の種目の CPU */
  cpus() {
    return (this.kit.cpuSets && this.kit.cpuSets[this.settings.mode]) || (this.settings.mode === 'duel' ? this.kit.cpus : {});
  }

  /** 登録した選手と CPU（名前 → 選手）。CPU と同じ名前の登録は CPU が優先 */
  fighters() {
    const all = { ...this.kit.storage.listFighters() };
    for (const f of cpuFighters(this.cpus())) all[f.name] = f;
    return all;
  }

  /** 名簿の並び：CPU（弱→最強）、そのあと登録した選手を名前順 */
  sortedNames(all) {
    const cpu = cpuFighters(this.cpus()).map((f) => f.name);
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
    const cpus = this.cpus();
    const cpuRows = cpuShapes(cpus).map((sh) => {
      const fs = sh.levels.map((l) => all[cpuFighters(cpus).find((f) => f.shape === sh.id && f.level === l).name]).filter(Boolean);
      if (!fs.length) return '';
      const st = [...new Set(fs.map((f) => `×${Number(f.strength).toFixed(2)}`))].join('・');
      return `<div class="fighter cpu">
        <b>CPU ${esc(sh.name)}</b>
        <span class="cpu-levels">${fs.map((f) => `<label class="check"><input type="checkbox" data-enter="${esc(f.name)}" ${this.entered.has(f.name) ? 'checked' : ''}> ${levelLabel(f.level)}</label>`).join('')}</span>
        <span class="muted small">組み込みの CPU（${MODES[this.settings.mode].label}用）・筋力 ${st}・モーター ${this.kit.motorCount(fs[0].creature)}・体重 <span data-mass="${esc(fs[0].name)}">…</span></span>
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
    const mode = options.mode || 'duel';
    const name = (i) => esc(fighters[i].name);
    const color = (side) => (side === 'a' ? BLUE : RED);
    const winnerText = (m, w) => (w ? `<b style="color:${color(w)}">${name(w === 'a' ? m.i : m.j)}</b> の勝ち` : '引き分け');
    const sec = (t) => `${t.toFixed(t < 10 ? 2 : 1)}秒`;
    const howText = (b) => {
      if (mode === 'race') {
        const one = (side) => (b.status[side] === 'finish' ? `ゴール ${sec(b.finish[side])}` : `${b.dist[side].toFixed(2)}m${b.status[side] === 'down' ? '（転倒）' : b.status[side] === 'exploded' ? '（爆発）' : b.status[side] === 'fell' ? '（落下）' : ''}`);
        return `<span style="color:${BLUE}">${one('a')}</span> ／ <span style="color:${RED}">${one('b')}</span>`;
      }
      if (mode === 'football') {
        // ボール支配：青から見たボールの平均の位置（+ なら赤の陣地）
        const v = Math.round(b.ball.a * 100);
        return `${b.goals.a} − ${b.goals.b}${b.golden && b.winner ? '（ゴールデンゴール）' : ''}<span class="muted small">　支配 ${v > 0 ? '青' : v < 0 ? '赤' : '—'}${v ? ` ${Math.abs(v)}%` : ''}</span>`;
      }
      return (HOW_LABEL[b.how] || '') + (b.fly >= 0.05 ? `（場外へ ${b.fly.toFixed(1)}m）` : '');
    };
    const tagOf = (bi) => (mode === 'race' ? '' : bi === 2 ? '延長' : mode === 'football' ? (bi === 0 ? '前半' : '後半') : `${bi + 1}本目`);
    const boutRows = (m, mi) => m.result.bouts.map((b, bi) => {
      const L = b.left === 'a' ? m.i : m.j;
      const R = b.left === 'a' ? m.j : m.i;
      const who = mode === 'race'
        ? `<span class="dot" style="background:${BLUE}"></span>${name(m.i)} vs <span class="dot" style="background:${RED}"></span>${name(m.j)}`
        : `<span class="dot" style="background:${color(b.left)}"></span>${name(L)}（左） vs ${name(R)}`;
      return `<tr>${mode === 'race' ? '' : `<td>${tagOf(bi)}</td>`}<td>${who}</td>
        <td>${winnerText(m, b.winner)}</td><td>${howText(b)}</td><td>${mode === 'race' && b.how === 'judge' ? '時間切れ' : sec(b.time)}</td>
        <td><button data-match="${mi}" data-bout="${bi}">見る</button></td></tr>`;
    }).join('');
    const env = ENVIRONMENTS[options.env];
    const envText = `環境：${env ? env.label : options.env}`;
    const cond = mode === 'race'
      ? `${envText}・コース：${(RACE_COURSES[options.course] || RACE_COURSES.flat).label}・${RACE_DISTANCE[this.kit.dim]}m・制限 ${options.duration} 秒（重心がゴールの線を越えたらゴール。どちらもゴールしなければ進んだ距離で判定）`
      : mode === 'football'
        ? `${envText}・前半・後半 各 ${options.duration} 秒（同点なら延長：間合い ${EXTRA.spacing} 倍・${options.duration * EXTRA.duration} 秒・先に 1 点取った方の勝ち。延長も 0−0 なら、ボールが平均してどちらの陣地にあったかで判定）`
        : `${envText}・1 本 ${options.duration} 秒（延長は間合い ${EXTRA.spacing} 倍・${options.duration * EXTRA.duration} 秒）`;
    // 試合の結果の数字：相撲は勝った本数、サッカーは得点（延長を含めない）、レースはなし
    const score = (m) => {
      if (mode === 'race') return '';
      if (mode === 'football') {
        const g = m.result.bouts.slice(0, 2).reduce((t, b) => ({ a: t.a + b.goals.a, b: t.b + b.goals.b }), { a: 0, b: 0 });
        return `（${g.a}−${g.b}${m.result.bouts.length > 2 ? '・延長' : ''}${m.result.judge ? '・判定' : ''}）`;
      }
      return `（${m.result.wins.a}−${m.result.wins.b}）`;
    };
    const tbLabel = { duel: '押出・転倒勝ち', football: '得失点差', race: 'ゴール勝ち' }[mode];
    const tbNote = { duel: '押し出し・転倒で勝った本数', football: '得失点差（延長を除く）', race: 'ゴールして勝った数' }[mode];
    let html = '';
    if (matches.length === 1) {
      const m = matches[0];
      const w = m.result.winner;
      html += `<h3>${w ? `<span style="color:${color(w)}">${name(w === 'a' ? m.i : m.j)}</span> の勝ち` : '引き分け'}${score(m)}</h3>
        <p class="muted small">${MODES[mode].label}　青：${name(m.i)} ／ 赤：${name(m.j)}　${cond}</p>
        <table class="vs-table"><tbody>${boutRows(m, 0)}</tbody></table>`;
    } else {
      html += `<h3>順位表（${MODES[mode].label}）</h3><p class="muted small">${cond}。勝ち 3・引き分け 1・負け 0 点。同点なら 直接対決 → ${tbNote}。</p>
        <table class="vs-table"><thead><tr><th>順位</th><th>選手</th><th>勝ち点</th><th>勝</th><th>分</th><th>負</th><th>${tbLabel}</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td>${r.rank}</td><td>${name(r.idx)}</td><td><b>${r.points}</b></td><td>${r.win}</td><td>${r.draw}</td><td>${r.lose}</td><td>${mode === 'football' && r.clean > 0 ? '+' : ''}${r.clean}</td></tr>`).join('')}
        </tbody></table>
        <h3>試合</h3>
        ${matches.map((m, mi) => {
          const w = m.result.winner;
          return `<details class="vs-match"><summary><span class="dot" style="background:${BLUE}"></span>${name(m.i)} vs <span class="dot" style="background:${RED}"></span>${name(m.j)} — ${w ? `<b>${name(w === 'a' ? m.i : m.j)}</b> の勝ち` : '引き分け'}${score(m)}</summary>
            <table class="vs-table"><tbody>${boutRows(m, mi)}</tbody></table></details>`;
        }).join('')}`;
    }
    this.$('#vs-result').innerHTML = html;
  }

  /** 取組を再生する */
  async watch(mi, bi, autoplay = true) {
    if (!this.results) return;
    const { fighters, matches, options } = this.results;
    const mode = options.mode || 'duel';
    const m = matches[mi];
    const b = m && m.result.bouts[bi];
    if (!b) return;
    let entries;
    if (mode === 'race') {
      // 2 体は別々の世界で走る。並べて描く
      const [A, B] = [fighters[m.i], fighters[m.j]];
      const opts = { env: options.env, duration: b.duration, course: b.course };
      const ja = raceJob(A, B, opts);
      const jb = raceJob(B, A, opts);
      this.$('#vs-now').textContent = `レース：${A.name} vs ${B.name}`;
      const offsetZ = this.kit.dim === '3d' ? 0.8 : 0;
      entries = [
        { ...ja, label: A.name, color: BLUE, versus: true },
        { ...jb, label: B.name, color: RED, versus: true, solid: true, offsetZ },
      ];
    } else {
      const [Li, Ri] = b.left === 'a' ? [m.i, m.j] : [m.j, m.i];
      const L = fighters[Li];
      const R = fighters[Ri];
      const job = mode === 'football'
        ? footballJob(L, R, { env: options.env, duration: b.duration, spacing: b.spacing, goldenGoal: b.golden })
        : boutJob(L, R, { env: options.env, duration: b.duration, spacing: b.spacing });
      const leftColor = b.left === 'a' ? BLUE : RED;
      const rightColor = b.left === 'a' ? RED : BLUE;
      const tag = bi === 2 ? '延長' : mode === 'football' ? (bi === 0 ? '前半' : '後半') : `${bi + 1}本目`;
      this.$('#vs-now').textContent = `${tag}：${L.name}（左） vs ${R.name}（右）`;
      entries = [{
        creature: job.creature,
        genome: job.genome,
        options: job.options,
        label: `${L.name} vs ${R.name}`,
        color: leftColor,
        oppColor: rightColor,
        versus: true,
        ...(mode === 'football' ? { footballText: {} } : { duelText: { win: `${L.name}の勝ち`, lose: `${R.name}の勝ち` } }),
      }];
    }
    await this.player.load(entries);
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
