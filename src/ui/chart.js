// 適応度の推移グラフ（最高と平均）。Canvas 2D、ホバーで値を表示。

import { fitCanvas } from './render.js';

const SERIES = [
  { key: 'best', label: '最高', color: '#338ced' },
  { key: 'avg', label: '平均', color: '#e76624' },
];
const INK = '#efefef';
const INK2 = '#9c9c9c';
const GRID = '#2a2f36';

export class FitnessChart {
  constructor(canvas, tooltip) {
    this.canvas = canvas;
    this.tooltip = tooltip;
    this.ctx = canvas.getContext('2d');
    this.data = [];
    this.unit = 'm';
    this.hover = -1;
    canvas.addEventListener('pointermove', (e) => this.onMove(e));
    canvas.addEventListener('pointerleave', () => {
      this.hover = -1;
      this.tooltip.hidden = true;
      this.draw();
    });
  }

  setData(history, unit = 'm') {
    this.unit = unit;
    this.data = history;
    this.draw();
  }

  layout() {
    const dpr = fitCanvas(this.canvas);
    const W = this.canvas.width;
    const H = this.canvas.height;
    const pad = { l: 44 * dpr, r: 44 * dpr, t: 12 * dpr, b: 26 * dpr };
    const n = this.data.length;
    let lo = 0;
    let hi = 1;
    for (const d of this.data) {
      for (const s of SERIES) {
        lo = Math.min(lo, d[s.key]);
        hi = Math.max(hi, d[s.key]);
      }
    }
    const step = niceStep((hi - lo) / 4);
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const xMax = Math.max(1, n - 1);
    return {
      dpr, W, H, pad, lo, hi, step, xMax,
      x: (i) => pad.l + (i / xMax) * (W - pad.l - pad.r),
      y: (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b),
    };
  }

  draw() {
    const { ctx } = this;
    if (!this.canvas.clientWidth) return;
    const L = this.layout();
    const { dpr, W, H, pad } = L;
    ctx.clearRect(0, 0, W, H);
    ctx.font = `${11 * dpr}px system-ui, sans-serif`;

    // 横の補助線と y 軸の目盛り
    ctx.lineWidth = 1;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let v = L.lo; v <= L.hi + 1e-9; v += L.step) {
      const y = Math.round(L.y(v)) + 0.5;
      ctx.strokeStyle = Math.abs(v) < 1e-9 ? INK2 : GRID;
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(W - pad.r, y);
      ctx.stroke();
      ctx.fillStyle = INK2;
      ctx.fillText(fmt(v) + this.unit, pad.l - 6 * dpr, y);
    }
    // x 軸（世代）
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const xStep = niceStep(L.xMax / 6, true);
    for (let i = 0; i <= L.xMax; i += xStep) {
      ctx.fillText(String(i), L.x(i), H - pad.b + 6 * dpr);
    }

    if (this.data.length === 0) {
      ctx.fillStyle = INK2;
      ctx.textBaseline = 'middle';
      ctx.fillText('まだ記録がありません', W / 2, H / 2);
      return;
    }

    // 線
    for (const s of SERIES) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2 * dpr;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      this.data.forEach((d, i) => {
        const x = L.x(i);
        const y = L.y(d[s.key]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      if (this.data.length === 1) {
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(L.x(0), L.y(this.data[0][s.key]), 4 * dpr, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 線の右端にラベル（重ならないようにずらす）
    const last = this.data[this.data.length - 1];
    const ends = SERIES.map((s) => ({ s, y: L.y(last[s.key]) })).sort((a, b) => a.y - b.y);
    const gap = 13 * dpr;
    for (let i = 1; i < ends.length; i++) {
      if (ends[i].y - ends[i - 1].y < gap) ends[i].y = ends[i - 1].y + gap;
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const { s, y } of ends) {
      ctx.fillStyle = INK;
      ctx.fillText(s.label, W - pad.r + 6 * dpr, y);
    }

    // ホバー：十字線と点
    if (this.hover >= 0 && this.hover < this.data.length) {
      const x = L.x(this.hover);
      ctx.strokeStyle = INK2;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, pad.t);
      ctx.lineTo(Math.round(x) + 0.5, H - pad.b);
      ctx.stroke();
      for (const s of SERIES) {
        const y = L.y(this.data[this.hover][s.key]);
        ctx.fillStyle = s.color;
        ctx.strokeStyle = '#191919';
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath();
        ctx.arc(x, y, 4.5 * dpr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  onMove(e) {
    if (this.data.length === 0) return;
    const L = this.layout();
    const rect = this.canvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) * L.dpr;
    const i = Math.round(((px - L.pad.l) / (L.W - L.pad.l - L.pad.r)) * L.xMax);
    this.hover = Math.max(0, Math.min(this.data.length - 1, i));
    const d = this.data[this.hover];
    this.tooltip.hidden = false;
    this.tooltip.innerHTML =
      `<b>第 ${d.generation} 世代</b>` +
      SERIES.map(
        (s) => `<div><span class="sw" style="background:${s.color}"></span>${s.label} <b>${d[s.key].toFixed(2)}${this.unit}</b></div>`,
      ).join('');
    const tx = L.x(this.hover) / L.dpr;
    const box = this.canvas.parentElement.getBoundingClientRect();
    const left = rect.left - box.left + tx;
    this.tooltip.style.left = `${Math.min(left + 12, box.width - 150)}px`;
    this.tooltip.style.top = `${rect.top - box.top + 8}px`;
    this.draw();
  }
}

function niceStep(raw, integer = false) {
  if (!(raw > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  const step = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
  return integer ? Math.max(1, Math.round(step)) : step;
}

function fmt(v) {
  return Math.abs(v) >= 10 || Number.isInteger(v) ? v.toFixed(0) : v.toFixed(1);
}
