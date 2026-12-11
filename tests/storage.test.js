import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as storage from '../src/storage.js';
import { SAMPLES } from '../src/samples.js';
import { cleanSimOptions } from '../src/simOptions.js';

class MemoryStore {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
}

test('編集中の体を保存して読み込める', () => {
  const s = new MemoryStore();
  storage.saveCurrent(SAMPLES[1], s);
  assert.deepEqual(storage.loadCurrent(s), SAMPLES[1]);
});

test('ライブラリへの保存と削除', () => {
  const s = new MemoryStore();
  storage.saveToLibrary(SAMPLES[0], s);
  storage.saveToLibrary(SAMPLES[2], s);
  assert.deepEqual(Object.keys(storage.listLibrary(s)).sort(), [SAMPLES[0].name, SAMPLES[2].name].sort());
  storage.deleteFromLibrary(SAMPLES[0].name, s);
  assert.deepEqual(Object.keys(storage.listLibrary(s)), [SAMPLES[2].name]);
});

test('ファイル形式：書き出し → 読み込みで元に戻る（記録つき）', () => {
  const history = [{ generation: 0, best: 1.5, avg: 0.2, worst: -1, bestGenome: [0.5, 1, 2] }];
  const data = JSON.stringify(storage.toFileData(SAMPLES[0], history));
  const back = storage.fromFileData(data);
  assert.deepEqual(back.creature, SAMPLES[0]);
  assert.equal(back.history.length, 1);
  assert.deepEqual(back.history[0].bestGenome, [0.5, 1, 2]);
});

test('書き出したファイルに目標・筋力・環境も入る', () => {
  const history = [{ generation: 0, best: 1, avg: 0, bestGenome: [0.5, 1, 2] }];
  const so = { duration: 8, objective: 'jump', strength: 1.5, env: 'lowgrav' };
  const back = storage.fromFileData(JSON.stringify(storage.toFileData(SAMPLES[0], history, so)));
  assert.deepEqual(cleanSimOptions(back.simOptions, '2d'), so);
});

test('設定の読み込み：おかしな値や使えない目標は既定値に戻す', () => {
  assert.deepEqual(cleanSimOptions(null, '2d'), { duration: 10, objective: 'distance', strength: 1, env: 'normal' });
  const o = cleanSimOptions({ duration: -1, objective: 'beam', strength: 99, env: 'space' }, '2d');
  assert.deepEqual(o, { duration: 10, objective: 'distance', strength: 3, env: 'normal' });
  assert.equal(cleanSimOptions({ objective: 'beam' }, '3d').objective, 'beam');
});

test('体だけの JSON も読み込める', () => {
  const back = storage.fromFileData(JSON.stringify(SAMPLES[1]));
  assert.deepEqual(back.creature, SAMPLES[1]);
  assert.equal(back.history, null);
});

test('壊れた保存データは null', () => {
  const s = new MemoryStore();
  s.setItem('heredity.current', '{not json');
  assert.equal(storage.loadCurrent(s), null);
});
