// 保存：localStorage と JSON ファイルの書き出し・読み込み。

import { normalize } from './model/creature.js';

const KEY_CURRENT = 'heredity.current';
const KEY_LIBRARY = 'heredity.library';
const KEY_RUN = 'heredity.run';
export const FORMAT = 'heredity';
export const VERSION = 1;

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

/** 編集中の体 */
export function saveCurrent(creature, store) {
  return writeJSON(store, KEY_CURRENT, creature);
}

export function loadCurrent(store) {
  const raw = readJSON(store, KEY_CURRENT, null);
  if (!raw) return null;
  try {
    return normalize(raw);
  } catch {
    return null;
  }
}

/** 名前付きで保存した体の一覧 { [name]: creature } */
export function listLibrary(store) {
  return readJSON(store, KEY_LIBRARY, {});
}

export function saveToLibrary(creature, store) {
  const lib = listLibrary(store);
  lib[creature.name] = creature;
  return writeJSON(store, KEY_LIBRARY, lib);
}

export function deleteFromLibrary(name, store) {
  const lib = listLibrary(store);
  delete lib[name];
  return writeJSON(store, KEY_LIBRARY, lib);
}

/** 進化の結果（体＋世代ごとの最優秀） */
export function saveRun(run, store) {
  return writeJSON(store, KEY_RUN, run);
}

export function loadRun(store) {
  return readJSON(store, KEY_RUN, null);
}

/** ファイルに書き出す内容を作る */
export function toFileData(creature, history = null) {
  const data = { format: FORMAT, version: VERSION, creature };
  if (history && history.length) {
    data.history = history.map((h) => ({
      generation: h.generation,
      best: h.best,
      avg: h.avg,
      bestGenome: h.bestGenome,
    }));
  }
  return data;
}

/**
 * ファイルから読み込む。体だけの JSON と、書き出し形式の両方を受け付ける。
 * @returns {{ creature, history: Array|null }}
 */
export function fromFileData(text) {
  const data = typeof text === 'string' ? JSON.parse(text) : text;
  if (data && data.format === FORMAT) {
    const creature = normalize(data.creature);
    const history = Array.isArray(data.history) ? data.history : null;
    return { creature, history };
  }
  return { creature: normalize(data), history: null };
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
