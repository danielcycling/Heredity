// 保存：localStorage と JSON ファイルの書き出し・読み込み。
// createStorage で保存先の名前と体データの正規化関数を変えられる（2D / 3D で別々に保存する）。

import { normalize as normalize2d } from './model/creature.js';

function getStore(store) {
  if (store) return store;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function readJSON(store, key, fallback) {
  const s = getStore(store);
  if (!s) return fallback;
  try {
    const v = s.getItem(key);
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}

function writeJSON(store, key, value) {
  const s = getStore(store);
  if (!s) return false;
  try {
    s.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    console.warn('保存に失敗しました', err);
    return false;
  }
}

/**
 * @param prefix    localStorage のキーの頭（例 'heredity'）
 * @param format    書き出しファイルの format 欄
 * @param normalize 体データの正規化（壊れていれば例外）
 */
export function createStorage({ prefix, format, normalize, version = 1 }) {
  const KEY_CURRENT = `${prefix}.current`;
  const KEY_LIBRARY = `${prefix}.library`;
  const KEY_RUN = `${prefix}.run`;
  const KEY_FIGHTERS = `${prefix}.fighters`;
  const FIGHTER_FORMAT = `${format}-fighter`;

  const api = {
    FORMAT: format,
    VERSION: version,

    /** 編集中の体 */
    saveCurrent: (creature, store) => writeJSON(store, KEY_CURRENT, creature),
    loadCurrent(store) {
      const raw = readJSON(store, KEY_CURRENT, null);
      if (!raw) return null;
      try {
        return normalize(raw);
      } catch {
        return null;
      }
    },

    /** 名前付きで保存した体の一覧 { [name]: creature } */
    listLibrary: (store) => readJSON(store, KEY_LIBRARY, {}),
    saveToLibrary(creature, store) {
      const lib = api.listLibrary(store);
      lib[creature.name] = creature;
      return writeJSON(store, KEY_LIBRARY, lib);
    },
    deleteFromLibrary(name, store) {
      const lib = api.listLibrary(store);
      delete lib[name];
      return writeJSON(store, KEY_LIBRARY, lib);
    },

    /** 進化の結果（体＋GA の状態） */
    saveRun: (run, store) => writeJSON(store, KEY_RUN, run),
    loadRun: (store) => readJSON(store, KEY_RUN, null),

    /** ファイルに書き出す内容を作る */
    toFileData(creature, history = null, simOptions = null) {
      const data = { format, version, creature };
      if (simOptions) data.simOptions = simOptions;
      if (history && history.length) {
        data.history = history.map((h) => ({
          generation: h.generation,
          best: h.best,
          avg: h.avg,
          bestGenome: h.bestGenome,
        }));
      }
      return data;
    },

    /**
     * ファイルから読み込む。体だけの JSON と、書き出し形式の両方を受け付ける。
     * @returns {{ creature, history: Array|null, simOptions: object|null }}
     */
    fromFileData(text) {
      const data = typeof text === 'string' ? JSON.parse(text) : text;
      if (data && typeof data.format === 'string' && data.creature) {
        if (data.format !== format) throw new Error(`このファイルは「${data.format}」用です`);
        const creature = normalize(data.creature);
        const history = Array.isArray(data.history) ? data.history : null;
        const simOptions = data.simOptions && typeof data.simOptions === 'object' ? data.simOptions : null;
        return { creature, history, simOptions };
      }
      return { creature: normalize(data), history: null, simOptions: null };
    },

    /** 対戦の選手（名前 → 選手データ） */
    FIGHTER_FORMAT,
    listFighters: (store) => readJSON(store, KEY_FIGHTERS, {}),
    saveFighter(fighter, store) {
      const all = api.listFighters(store);
      all[fighter.name] = fighter;
      return writeJSON(store, KEY_FIGHTERS, all);
    },
    deleteFighter(name, store) {
      const all = api.listFighters(store);
      delete all[name];
      return writeJSON(store, KEY_FIGHTERS, all);
    },
    fighterFileData: (fighter) => ({ format: FIGHTER_FORMAT, version, fighter }),
    /** 選手ファイルを読む（中身の確認は呼び出し側の normalizeFighter で） */
    fighterFromFileData(text) {
      const data = typeof text === 'string' ? JSON.parse(text) : text;
      if (!data || data.format !== FIGHTER_FORMAT || !data.fighter) {
        if (data && typeof data.format === 'string') throw new Error(`このファイルは「${data.format}」用です（選手ファイルではありません）`);
        throw new Error('選手ファイルではありません');
      }
      return data.fighter;
    },

    downloadJSON,
    pickJSONFile,
  };
  return api;
}

export function downloadJSON(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function pickJSONFile() {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = () => {
      const file = input.files && input.files[0];
      if (!file) return reject(new Error('ファイルが選ばれていません'));
      file.text().then(resolve, reject);
    };
    input.click();
  });
}

// 2D 版の既定の保存先
const storage2d = createStorage({ prefix: 'heredity', format: 'heredity', normalize: normalize2d });
export const {
  FORMAT, VERSION, saveCurrent, loadCurrent, listLibrary, saveToLibrary, deleteFromLibrary,
  saveRun, loadRun, toFileData, fromFileData,
  FIGHTER_FORMAT, listFighters, saveFighter, deleteFighter, fighterFileData, fighterFromFileData,
} = storage2d;
