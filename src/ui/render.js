// 物理ワールドの描画（Canvas 2D）。

export const COLORS = {
  sky: '#14171c',
  skyGrid: '#1f242b',
  ground: '#2a3038',
  groundLine: '#5a6470',
  text: '#9c9c9c',
  bone: '#c9d1d9',
  boneEdge: '#0e1014',
  core: '#338ced',
  motor: '#e76624',
  joint: '#8b949e',
  start: '#0aac23',
  fixture: '#4a525c',
  prop: '#e5b93b',
  propEdge: '#7a5f14',
  bad: '#eb6263',
};

/** canvas のピクセル数を表示サイズ × devicePixelRatio に合わせる */
export function fitCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return dpr;
}

/**
 * camera: { x, y (m, 画面中央に来る点), scale (CSS px / m) }
 * world → screen: sx = (x - cam.x) * s + W/2, sy = H*groundRatio - (y) * s ...
 * 見やすさのため y は「地面が画面下から 25% の位置」に固定する。
 */
export function makeView(canvas, camera) {
  const dpr = fitCanvas(canvas);
  const W = canvas.width;
  const H = canvas.height;
  const s = camera.scale * dpr;
  const groundY = H * 0.75 + camera.y * s;
  return {
    W, H, s, dpr,
    sx: (x) => (x - camera.x) * s + W / 2,
    sy: (y) => groundY - y * s,
    wx: (px) => (px - W / 2) / s + camera.x,
  };
}

export function drawBackground(ctx, view, opts = {}) {
  const { W, H, s, dpr } = view;
  const ox = opts.originX || 0; // 目盛りの 0m の位置
  ctx.fillStyle = COLORS.sky;
  ctx.fillRect(0, 0, W, H);

  const k0 = Math.floor(view.wx(0) - ox);
  const k1 = Math.ceil(view.wx(W) - ox);
  const gy = view.sy(0);
  ctx.lineWidth = 1;
  // 5m ごとの縦線
  ctx.strokeStyle = COLORS.skyGrid;
  for (let k = k0; k <= k1; k++) {
    if (k % 5 !== 0) continue;
    const px = Math.round(view.sx(ox + k)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, gy);
    ctx.stroke();
  }

  ctx.fillStyle = COLORS.ground;
  ctx.fillRect(0, gy, W, H - gy);
  ctx.strokeStyle = COLORS.groundLine;
  ctx.lineWidth = 2 * dpr;
  ctx.beginPath();
  ctx.moveTo(0, gy);
  ctx.lineTo(W, gy);
  ctx.stroke();

  // 地面の目盛り（1m ごと、5m ごとに数字）
  ctx.lineWidth = 1;
  ctx.font = `${11 * dpr}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = COLORS.text;
  for (let k = k0; k <= k1; k++) {
    const px = Math.round(view.sx(ox + k)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(px, gy);
    ctx.lineTo(px, gy + (k % 5 === 0 ? 10 : 5) * dpr);
    ctx.stroke();
    if (k % 5 === 0 && s > 8) ctx.fillText(`${k}m`, px, gy + 14 * dpr);
  }

  if (opts.originX != null) {
    const px = view.sx(opts.originX);
    ctx.strokeStyle = COLORS.start;
    ctx.setLineDash([4 * dpr, 4 * dpr]);
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, gy);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

/** シミュレーション中の生き物を描く。opts.alpha で半透明（比較用のゴースト） */
/** 2 つの色 '#rrggbb' を混ぜる（t = 0 で a、1 で b） */
export function mixColor(a, b, t) {
  const p = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const ok = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
  if (!ok(a) || !ok(b)) return a;
  const [x, y] = [p(a), p(b)];
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

export function drawCreature(ctx, view, built, opts = {}) {
  const { s, dpr } = view;
  ctx.save();
  ctx.globalAlpha = opts.alpha ?? 1;
  for (const bone of built.bones) {
    const p = bone.body.getPosition();
    const a = bone.body.getAngle();
    const len = bone.length * s;
    const w = Math.max(2 * dpr, bone.width * s);
    ctx.save();
    ctx.translate(view.sx(p.x), view.sy(p.y));
    ctx.rotate(-a);
    ctx.fillStyle = bone.isCore ? opts.coreColor || COLORS.core : opts.boneColor || COLORS.bone;
    ctx.strokeStyle = COLORS.boneEdge;
    ctx.lineWidth = 1 * dpr;
    ctx.beginPath();
    roundRect(ctx, -len / 2, -w / 2, len, w, Math.min(w / 2, 4 * dpr));
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  for (const j of built.joints) {
    const p = j.joint.getAnchorA();
    ctx.fillStyle = j.def.motor ? COLORS.motor : COLORS.joint;
    ctx.beginPath();
    ctx.arc(view.sx(p.x), view.sy(p.y), (j.def.motor ? 4 : 3) * dpr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** 目標で置いた地形・台・物を描く。地形と台は主役のぶんだけ、物は opts.alpha で半透明にもできる */
export function drawArena(ctx, view, built, opts = {}) {
  const { s, dpr } = view;
  if (!built.arena) return;
  ctx.save();
  if (opts.statics !== false) {
    // 地形（地面と同じ色、上面に線）と動かない物
    const rect = (o, fill, edge) => {
      ctx.save();
      ctx.translate(view.sx(o.x), view.sy(o.y));
      ctx.rotate(-(o.angle || 0));
      const w = o.w * s;
      const h = o.h * s;
      ctx.fillStyle = fill;
      ctx.fillRect(-w / 2, -h / 2, w, h);
      if (edge) {
        ctx.strokeStyle = edge;
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath();
        ctx.moveTo(-w / 2, h / 2);
        ctx.lineTo(-w / 2, -h / 2);
        ctx.lineTo(w / 2, -h / 2);
        ctx.lineTo(w / 2, h / 2);
        ctx.stroke();
      }
      ctx.restore();
    };
    for (const t of built.arena.terrain) rect(t, COLORS.ground, COLORS.groundLine);
    for (const s of built.swings || []) {
      const p = s.body.getPosition();
      rect({ ...s, x: p.x, y: p.y, angle: s.body.getAngle() }, COLORS.ground, COLORS.groundLine);
    }
    for (const f of built.fixtures) rect(f, COLORS.fixture);
    // 綱引きの綱
    if (built.rope) {
      const pa = built.rope.getAnchorA();
      const pb = built.rope.getAnchorB();
      ctx.strokeStyle = '#d8c08a';
      ctx.lineWidth = 3 * dpr;
      ctx.beginPath();
      ctx.moveTo(view.sx(pa.x), view.sy(pa.y));
      ctx.lineTo(view.sx(pb.x), view.sy(pb.y));
      ctx.stroke();
    }
    // 旗（目標地点）
    // サッカーのゴール（線を越えたら得点。奥に網）
    const fb = built.arena.football;
    if (fb) {
      const h = Math.max(0.6, fb.r * 5);
      for (const side of [-1, 1]) {
        const x = view.sx(side * fb.F);
        const xb = view.sx(side * (fb.F + Math.max(0.3, fb.r * 3)));
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(Math.min(x, xb), view.sy(h), Math.abs(xb - x), view.sy(0) - view.sy(h));
        ctx.strokeStyle = '#efefef';
        ctx.lineWidth = 3 * dpr;
        ctx.beginPath();
        ctx.moveTo(x, view.sy(0));
        ctx.lineTo(x, view.sy(h));
        ctx.lineTo(xb, view.sy(h));
        ctx.stroke();
      }
    }
    for (const m of fb ? [] : built.arena.markers || []) {
      const x = view.sx(m.x);
      const y0 = view.sy(0);
      const y1 = view.sy(0) - 70 * dpr;
      ctx.strokeStyle = COLORS.prop;
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
      ctx.stroke();
      ctx.fillStyle = COLORS.prop;
      ctx.beginPath();
      ctx.moveTo(x, y1);
      ctx.lineTo(x + 22 * dpr, y1 + 8 * dpr);
      ctx.lineTo(x, y1 + 16 * dpr);
      ctx.fill();
    }
  }
  ctx.globalAlpha = opts.alpha ?? 1;
  for (const p of built.props) {
    const c = p.body.getPosition();
    const a = p.body.getAngle();
    ctx.save();
    ctx.translate(view.sx(c.x), view.sy(c.y));
    ctx.rotate(-a);
    ctx.fillStyle = COLORS.prop;
    ctx.strokeStyle = COLORS.propEdge;
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath();
    if (p.kind === 'ball') {
      ctx.arc(0, 0, p.r * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // 回転が分かるように半径の線
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(p.r * s, 0);
      ctx.stroke();
    } else {
      ctx.rect((-p.w / 2) * s, (-p.h / 2) * s, p.w * s, p.h * s);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}
