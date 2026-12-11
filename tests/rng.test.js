import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Rng } from '../src/rng.js';

test('同じシードなら同じ列', () => {
  const a = new Rng(42);
  const b = new Rng(42);
  for (let i = 0; i < 1000; i++) assert.equal(a.next(), b.next());
});

test('違うシードなら違う列', () => {
  const a = new Rng(1);
  const b = new Rng(2);
  const sa = Array.from({ length: 10 }, () => a.next());
  const sb = Array.from({ length: 10 }, () => b.next());
  assert.notDeepEqual(sa, sb);
});

test('next は [0,1)、int は範囲内、平均はおおよそ 0.5', () => {
  const r = new Rng('seed');
  let sum = 0;
  for (let i = 0; i < 20000; i++) {
    const v = r.next();
    assert.ok(v >= 0 && v < 1);
    sum += v;
    const k = r.int(7);
    assert.ok(Number.isInteger(k) && k >= 0 && k < 7);
  }
  assert.ok(Math.abs(sum / 20000 - 0.5) < 0.01);
});

test('状態の保存と復元で続きが一致する', () => {
  const a = new Rng(7);
  for (let i = 0; i < 50; i++) a.next();
  const st = a.getState();
  const x = [a.next(), a.next(), a.next()];
  const b = new Rng(0);
  b.setState(st);
  assert.deepEqual([b.next(), b.next(), b.next()], x);
});
