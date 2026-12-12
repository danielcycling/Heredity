// 3D 版：画面の切り替えと、アプリ全体の状態（編集中の体・進化の結果）。

import { Editor3D, esc } from './editor3d.js';
import { EvolveScreen } from '../ui/evolve.js';
import { ReplayScreen } from '../ui/replay.js';
import { VersusScreen } from '../ui/versus.js';
import { SAMPLES3D, getSample3d } from './samples3d.js';
import { GeneticAlgorithm } from '../ga/ga.js';
import { cleanSimOptions } from '../simOptions.js';
import { EvalPool } from '../worker/pool.js';
import { createStorage } from '../storage.js';
import { motorJoints, emptyCreature3d, sameBody, validate3d, normalize3d } from './creature3d.js';
import { evaluate3d, initPhysics, buildWorld3d } from './physics3d.js';
import { Player3D } from './render3d.js';
import { RACE_CPU, FOOTBALL_CPU } from './cpuSports3d.js';
import { TUG_CPU, HILL_CPU, TERRITORY_CPU } from './cpuContests3d.js';
import { CPU_DATA } from './cpuData3d.js';

const storage = createStorage({ prefix: 'heredity3d', format: 'heredity3d', normalize: normalize3d });

const state = {
  creature: storage.loadCurrent() || getSample3d(0),
  run: null,
};

try {
  const saved = storage.loadRun();
  if (saved && saved.ga) {
    const ga = GeneticAlgorithm.fromJSON(saved.ga);
    state.run = { creature: saved.creature, simOptions: cleanSimOptions(saved.simOptions, '3d'), ga };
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
      const ga = r.ga.toJSON();
      storage.saveRun({ creature: r.creature, simOptions: r.simOptions, ga: { ...ga, history: ga.history.slice(-500) } });
    }
  },
};

// ---- エディタ ----
const editorRoot = document.getElementById('screen-editor');
const nameInput = document.getElementById('creature-name');
const editor = new Editor3D(editorRoot, (c) => {
  state.creature = c;
  storage.saveCurrent(c);
  nameInput.value = c.name;
});
nameInput.addEventListener('change', () => {
  state.creature.name = nameInput.value.trim() || '名前なし';
  editor.creature.name = state.creature.name;
  storage.saveCurrent(state.creature);
});

function setCreature(c) {
  editor.snapshot();
  editor.setCreature(c, { keepUndo: true });
  state.creature = editor.creature;
  storage.saveCurrent(state.creature);
  nameInput.value = state.creature.name;
}

document.querySelectorAll('[name=editor-mode]').forEach((r) => {
  r.addEventListener('change', () => editor.setMode(r.value));
});
document.getElementById('btn-undo').onclick = () => editor.undo();
document.getElementById('btn-clear').onclick = () => {
  if (confirm('すべて消しますか？（取り消しで戻せます）')) editor.clearAll();
};
document.getElementById('btn-fit').onclick = () => { editor.fitView(); editor.render(); };
document.getElementById('btn-mirror').onclick = () => {
  const n = editor.mirror();
  toast(n ? `反対側に骨を ${n} 本作りました` : '追加する骨はありませんでした（z がプラスの側に作ってから押してください）');
};
document.getElementById('plane-minus').onclick = () => editor.setWorkPlane(editor.workPlane.kind, editor.workPlane.offset - 0.05);
document.getElementById('plane-plus').onclick = () => editor.setWorkPlane(editor.workPlane.kind, editor.workPlane.offset + 0.05);
document.querySelectorAll('[data-view]').forEach((b) => {
  b.onclick = () => editor.setView(b.dataset.view);
});

const sampleSel = document.getElementById('sample-select');
sampleSel.innerHTML = '<option value="">サンプル…</option>' +
  SAMPLES3D.map((s, i) => `<option value="${i}">${esc(s.name)}</option>`).join('') +
  '<option value="new">（白紙から作る）</option>';
sampleSel.onchange = () => {
  const v = sampleSel.value;
  sampleSel.value = '';
  if (v === '') return;
  setCreature(v === 'new' ? emptyCreature3d() : getSample3d(Number(v)));
};

const librarySel = document.getElementById('library-select');
function refreshLibrary() {
  const names = Object.keys(storage.listLibrary()).sort();
  librarySel.innerHTML = '<option value="">保存した体…</option>' +
    names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
}
librarySel.onchange = () => {
  const name = librarySel.value;
  librarySel.value = '';
  if (!name) return;
  try {
    setCreature(storage.fromFileData(storage.listLibrary()[name]).creature);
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
  if (!storage.listLibrary()[state.creature.name]) return toast(`「${state.creature.name}」は保存されていません`);
  if (!confirm(`保存した「${state.creature.name}」を削除しますか？`)) return;
  storage.deleteFromLibrary(state.creature.name);
  refreshLibrary();
};
document.getElementById('btn-export').onclick = () => {
  const run = state.run;
  const withRun = run && sameBody(run.creature, state.creature);
  const data = storage.toFileData(state.creature, withRun ? run.ga.history : null, withRun ? run.simOptions : null);
  storage.downloadJSON(`${state.creature.name || 'creature'}-3d.json`, data);
};
document.getElementById('btn-import').onclick = async () => {
  try {
    const { creature, history, simOptions } = storage.fromFileData(await storage.pickJSONFile());
    setCreature(creature);
    if (history && history.length) {
      const ga = new GeneticAlgorithm(motorJoints(state.creature).length);
      ga.history = history;
      ga.generation = history[history.length - 1].generation + 1;
      const best = ga.bestEver;
      if (best) ga.population[0] = best.bestGenome.slice();
      state.run = { creature: JSON.parse(JSON.stringify(state.creature)), simOptions: cleanSimOptions(simOptions, '3d'), ga };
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
  dim: '3d',
  validate: validate3d,
  sameBody,
  motorCount: (c) => motorJoints(c).length,
  createPool: (size) => new EvalPool(size, { workerUrl: new URL('./evalWorker3d.js', import.meta.url), evaluate: evaluate3d }),
  createPlayer: (canvas, opts) => new Player3D(canvas, opts),
  storage,
  cpus: CPU_DATA, // 押し出し相撲の CPU の選手（src/cpu.js）
  // 種目ごとの CPU。障害物レースはレースの CPU、バトルロイヤルは押し出し相撲の CPU を使う
  cpuSets: { duel: CPU_DATA, race: RACE_CPU, football: FOOTBALL_CPU, crace: RACE_CPU, tug: TUG_CPU, hill: HILL_CPU, territory: TERRITORY_CPU, royale: CPU_DATA },
  normalize: normalize3d,
  async massOf(c) {
    await initPhysics();
    const b = buildWorld3d(c);
    const m = b.bodyList.reduce((sum, x) => sum + x.mass(), 0);
    b.world.free();
    return m;
  },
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
  editor: { el: editorRoot, onShow: () => editor.render(), onHide: () => {} },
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

editor.setCreature(state.creature);
state.creature = editor.creature;
nameInput.value = state.creature.name;
refreshLibrary();
show(screens[location.hash.slice(1)] ? location.hash.slice(1) : 'editor');
