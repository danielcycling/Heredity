// 画面の切り替えと、アプリ全体の状態（編集中の体・進化の結果）をまとめる。

import { Editor, esc } from './ui/editor.js';
import { EvolveScreen } from './ui/evolve.js';
import { ReplayScreen } from './ui/replay.js';
import { VersusScreen } from './ui/versus.js';
import { buildWorld } from './physics/build.js';
import { SAMPLES, getSample } from './samples.js';
import { GeneticAlgorithm } from './ga/ga.js';
import { cleanSimOptions } from './simOptions.js';
import { motorJoints, emptyCreature, sameBody, validate, normalize } from './model/creature.js';
import { EvalPool } from './worker/pool.js';
import { evaluate } from './physics/simulate.js';
import { Player } from './ui/player.js';
import * as storage from './storage.js';
import { RACE_CPU, FOOTBALL_CPU } from './cpuSports.js';
import { TUG_CPU, HILL_CPU, TERRITORY_CPU } from './cpuContests.js';
import { CPU_DATA } from './cpuData.js';

const state = {
  creature: storage.loadCurrent() || getSample(0),
  run: null,
};

// 保存してあった進化の結果を復元
try {
  const saved = storage.loadRun();
  if (saved && saved.ga) {
    const ga = GeneticAlgorithm.fromJSON(saved.ga);
    state.run = { creature: saved.creature, simOptions: cleanSimOptions(saved.simOptions, '2d'), ga };
  }
} catch (err) {
  console.warn('進化の記録を読み込めませんでした', err);
}

const app = {
  toast: (t) => toast(t),
  getCreature: () => state.creature,
  getRun: () => state.run,
  setRun(run) {
    state.run = run;
  },
  saveRun() {
    const r = state.run;
    const ok = storage.saveRun(r ? { creature: r.creature, simOptions: r.simOptions, ga: r.ga.toJSON() } : null);
    if (!ok && r) {
      // 容量オーバーなどのときは、個体群を省いて記録だけ残す
      const ga = r.ga.toJSON();
      storage.saveRun({ creature: r.creature, simOptions: r.simOptions, ga: { ...ga, history: ga.history.slice(-500) } });
    }
  },
};

// ---- エディタ ----
const editorRoot = document.getElementById('screen-editor');
const editor = new Editor(editorRoot, (c) => {
  state.creature = c;
  storage.saveCurrent(c);
  nameInput.value = c.name;
});
const nameInput = document.getElementById('creature-name');
nameInput.addEventListener('change', () => {
  state.creature.name = nameInput.value.trim() || '名前なし';
  editor.creature.name = state.creature.name;
  storage.saveCurrent(state.creature);
});

document.querySelectorAll('[name=editor-mode]').forEach((r) => {
  r.addEventListener('change', () => editor.setMode(r.value));
});
document.getElementById('btn-undo').onclick = () => editor.undo();
document.getElementById('btn-clear').onclick = () => {
  if (confirm('すべて消しますか？（取り消しで戻せます）')) editor.clearAll();
};
document.getElementById('btn-fit').onclick = () => { editor.fitView(); editor.draw(); };

const sampleSel = document.getElementById('sample-select');
sampleSel.innerHTML = '<option value="">サンプル…</option>' +
  SAMPLES.map((s, i) => `<option value="${i}">${esc(s.name)}</option>`).join('') +
  '<option value="new">（白紙から作る）</option>';
sampleSel.onchange = () => {
  const v = sampleSel.value;
  sampleSel.value = '';
  if (v === '') return;
  editor.snapshot();
  const c = v === 'new' ? emptyCreature() : getSample(Number(v));
  editor.setCreature(c, { keepUndo: true });
  state.creature = editor.creature;
  storage.saveCurrent(state.creature);
  nameInput.value = state.creature.name;
};

const librarySel = document.getElementById('library-select');
function refreshLibrary() {
  const lib = storage.listLibrary();
  const names = Object.keys(lib).sort();
  librarySel.innerHTML = '<option value="">保存した体…</option>' +
    names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
}
librarySel.onchange = () => {
  const name = librarySel.value;
  librarySel.value = '';
  if (!name) return;
  const lib = storage.listLibrary();
  try {
    const { creature } = storage.fromFileData(lib[name]);
    editor.snapshot();
    editor.setCreature(creature, { keepUndo: true });
    state.creature = editor.creature;
    storage.saveCurrent(state.creature);
    nameInput.value = state.creature.name;
    toast(`「${name}」を読み込みました`);
  } catch (err) {
    toast('読み込めませんでした：' + err.message);
  }
};
document.getElementById('btn-save').onclick = () => {
  storage.saveToLibrary(state.creature);
  refreshLibrary();
  toast(`「${state.creature.name}」として保存しました`);
};
document.getElementById('btn-delete-saved').onclick = () => {
  const lib = storage.listLibrary();
  if (!lib[state.creature.name]) return toast(`「${state.creature.name}」は保存されていません`);
  if (!confirm(`保存した「${state.creature.name}」を削除しますか？`)) return;
  storage.deleteFromLibrary(state.creature.name);
  refreshLibrary();
};
document.getElementById('btn-export').onclick = () => {
  const run = state.run;
  const withRun = run && sameBody(run.creature, state.creature);
  const data = storage.toFileData(state.creature, withRun ? run.ga.history : null, withRun ? run.simOptions : null);
  storage.downloadJSON(`${state.creature.name || 'creature'}.json`, data);
};
document.getElementById('btn-import').onclick = async () => {
  try {
    const text = await storage.pickJSONFile();
    const { creature, history, simOptions } = storage.fromFileData(text);
    editor.snapshot();
    editor.setCreature(creature, { keepUndo: true });
    state.creature = editor.creature;
    storage.saveCurrent(state.creature);
    nameInput.value = state.creature.name;
    if (history && history.length) {
      // 記録つきのファイルなら、観察できるように進化の結果として取り込む
      const ga = new GeneticAlgorithm(motorJoints(state.creature).length);
      ga.history = history;
      ga.generation = history[history.length - 1].generation + 1;
      const best = ga.bestEver;
      if (best) ga.population[0] = best.bestGenome.slice();
      state.run = { creature: JSON.parse(JSON.stringify(state.creature)), simOptions: cleanSimOptions(simOptions, '2d'), ga };
      app.saveRun();
      toast(`読み込みました（${history.length} 世代ぶんの記録つき）`);
    } else {
      toast('読み込みました');
    }
  } catch (err) {
    toast('読み込めませんでした：' + err.message);
  }
};

// ---- 進化・観察 ----
const kit = {
  dim: '2d',
  validate,
  sameBody,
  motorCount: (c) => motorJoints(c).length,
  createPool: (size) => new EvalPool(size, { workerUrl: new URL('./worker/evalWorker.js', import.meta.url), evaluate }),
  createPlayer: (canvas, opts) => new Player(canvas, opts),
  storage,
  cpus: CPU_DATA, // 押し出し相撲の CPU の選手（src/cpu.js）
  // 種目ごとの CPU。障害物レースはレースの CPU、バトルロイヤルは押し出し相撲の CPU を使う
  cpuSets: { duel: CPU_DATA, race: RACE_CPU, football: FOOTBALL_CPU, crace: RACE_CPU, tug: TUG_CPU, hill: HILL_CPU, territory: TERRITORY_CPU, royale: CPU_DATA },
  normalize,
  massOf: (c) => buildWorld(c).bones.reduce((m, b) => m + b.body.getMass(), 0),
};
const evolve = new EvolveScreen(document.getElementById('screen-evolve'), app, kit);
const replay = new ReplayScreen(document.getElementById('screen-replay'), app, kit);
const versus = new VersusScreen(document.getElementById('screen-versus'), app, kit, (t) => toast(t));
app.addFighter = (f) => {
  try {
    const saved = versus.register(f);
    toast(`「${saved.name}」を ④ 対戦 の選手に登録しました`);
  } catch (err) {
    toast('登録できませんでした：' + err.message);
  }
};

// ---- タブ ----
const screens = {
  editor: { el: editorRoot, onShow: () => editor.draw(), onHide: () => {} },
  evolve: { el: evolve.root, onShow: () => evolve.onShow(), onHide: () => evolve.onHide() },
  replay: { el: replay.root, onShow: () => replay.onShow(), onHide: () => replay.onHide() },
  versus: { el: versus.root, onShow: () => versus.onShow(), onHide: () => versus.onHide() },
};
let current = null;
function show(name) {
  if (current === name) return;
  if (current) {
    screens[current].el.classList.remove('active');
    screens[current].onHide();
  }
  current = name;
  screens[name].el.classList.add('active');
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.screen === name));
  screens[name].onShow();
  if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
}
document.querySelectorAll('.tabs button').forEach((b) => {
  b.onclick = () => show(b.dataset.screen);
});
window.addEventListener('hashchange', () => {
  const name = location.hash.slice(1);
  if (screens[name]) show(name);
});

function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, 2500);
}

// 起動
editor.setCreature(state.creature);
state.creature = editor.creature;
nameInput.value = state.creature.name;
refreshLibrary();
show(screens[location.hash.slice(1)] ? location.hash.slice(1) : 'editor');
