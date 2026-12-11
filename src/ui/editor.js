// エディタ画面：点を置き、点から点へドラッグして骨を作る。

import { LIMITS, SCALE } from '../config.js';
import {
  clone, nextId, nodeMap, boneLength, bonesByNode, syncJoints, validate, motorJoints, DEFAULT_BONE,
} from '../model/creature.js';
import { fitCanvas, roundRect } from './render.js';

const C = {
  bg: '#14171c',
  grid: '#232830',
  ground: '#5a6470',
  bone: '#c9d1d9',
  core: '#338ced',
  bad: '#eb6263',
  motor: '#e76624',
  node: '#8b949e',
  select: '#f2a600',
  text: '#9c9c9c',
};
const NODE_R = 7;
const SNAP = 5;

export class Editor {
  /**
   * @param root   エディタ画面の要素
   * @param onChange(creature) 変更のたびに呼ばれる
   */
  constructor(root, onChange) {
    this.root = root;
    this.canvas = root.querySelector('#editor-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.panel = root.querySelector('#editor-panel');
    this.errorsEl = root.querySelector('#editor-errors');
    this.statsEl = root.querySelector('#editor-stats');
    this.onChange = onChange;
    this.creature = null;
    this.undoStack = [];
    this.selection = null; // { type:'node'|'bone', id }
    this.mode = 'build'; // 'build' | 'move'
    this.drag = null;
    this.hover = null;
    this.pointers = new Map(); // 画面に触れている指（ピンチ用）
    this.pinch = null;
    this.touch = false; // 直近の操作が指かどうか（当たり判定を広げる）
    this.view = { x: 0, y: -60, zoom: 1.5 };
    this.validation = { ok: false, errors: [], badBones: new Set(), badNodes: new Set() };

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.onMove(e));
    this.canvas.addEventListener('pointerup', (e) => this.onUp(e));
    this.canvas.addEventListener('pointercancel', (e) => {
      this.pointers.delete(e.pointerId);
      this.drag = null;
      this.pinch = null;
      this.draw();
    });
    this.canvas.addEventListener('pointerleave', () => { this.hover = null; this.draw(); });
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const f = Math.exp(-e.deltaY * 0.0015);
      this.view.zoom = Math.min(5, Math.max(0.4, this.view.zoom * f));
      this.draw();
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (!this.root.classList.contains('active')) return;
      if (e.target.closest('input, select, textarea')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.selection) {
        e.preventDefault();
        this.deleteSelection();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        this.undo();
      }
    });
    new ResizeObserver(() => this.draw()).observe(this.canvas);
  }

  setCreature(creature, { keepUndo = false, fit = true } = {}) {
    this.creature = clone(creature);
    syncJoints(this.creature);
    if (!keepUndo) this.undoStack = [];
    this.selection = null;
    if (fit) this.fitView();
    this.changed(false);
  }

  setMode(mode) {
    this.mode = mode;
    this.draw();
  }

  /** 変更の直前に呼ぶ（取り消し用のスナップショット） */
  snapshot() {
    this.undoStack.push(JSON.stringify(this.creature));
    if (this.undoStack.length > 200) this.undoStack.shift();
  }

  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.creature = JSON.parse(s);
    if (this.selection && !this.exists(this.selection)) this.selection = null;
    this.changed();
  }

  clearAll() {
    this.snapshot();
    this.creature.nodes = [];
    this.creature.bones = [];
    this.creature.joints = [];
    this.creature.core = null;
    this.selection = null;
    this.changed();
  }

  exists(sel) {
    const list = sel.type === 'node' ? this.creature.nodes : this.creature.bones;
    return list.some((x) => x.id === sel.id);
  }

  changed(notify = true) {
    syncJoints(this.creature);
    this.validation = validate(this.creature);
    this.renderPanel();
    this.renderErrors();
    this.draw();
    if (notify) this.onChange(this.creature);
  }

  fitView() {
    const ns = this.creature.nodes;
    if (!ns.length) {
      this.view = { x: 0, y: -60, zoom: 1.5 };
      return;
    }
    const xs = ns.map((n) => n.x);
    const ys = ns.map((n) => n.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys, 0);
    this.view.x = (minX + maxX) / 2;
    this.view.y = (minY + maxY) / 2;
    const w = this.canvas.clientWidth || 600;
    const h = this.canvas.clientHeight || 400;
    this.view.zoom = Math.min(3, Math.max(0.5, Math.min(w / (maxX - minX + 200), h / (maxY - minY + 160))));
  }

  // ---- 座標変換 ----
  toScreen(x, y) {
    return {
      x: (x - this.view.x) * this.view.zoom + this.canvas.clientWidth / 2,
      y: (y - this.view.y) * this.view.zoom + this.canvas.clientHeight / 2,
    };
  }

  toWorld(sx, sy) {
    return {
      x: (sx - this.canvas.clientWidth / 2) / this.view.zoom + this.view.x,
      y: (sy - this.canvas.clientHeight / 2) / this.view.zoom + this.view.y,
    };
  }

  eventPos(e) {
    const r = this.canvas.getBoundingClientRect();
    const sx = e.clientX - r.left;
    const sy = e.clientY - r.top;
    return { sx, sy, ...this.toWorld(sx, sy) };
  }

  snap(v) {
    return Math.round(v / SNAP) * SNAP;
  }

  // ---- 当たり判定 ----
  hitNode(p, exceptId) {
    const r = (this.touch ? 22 : NODE_R + 4) / this.view.zoom;
    let best = null;
    let bd = Infinity;
    for (const n of this.creature.nodes) {
      if (n.id === exceptId) continue;
      const d = Math.hypot(n.x - p.x, n.y - p.y);
      if (d < r && d < bd) { bd = d; best = n; }
    }
    return best;
  }

  hitBone(p) {
    const nodes = nodeMap(this.creature);
    let best = null;
    let bd = Infinity;
    for (const b of this.creature.bones) {
      const a = nodes.get(b.from);
      const c = nodes.get(b.to);
      if (!a || !c) continue;
      const d = distToSegment(p, a, c);
      const tol = Math.max(b.width / 2, (this.touch ? 14 : 6) / this.view.zoom);
      if (d < tol && d < bd) { bd = d; best = b; }
    }
    return best;
  }

  // ---- ポインター操作 ----
  onDown(e) {
    if (!this.creature) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.touch = e.pointerType === 'touch';
    const p = this.eventPos(e);
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 2) {
      // 2 本指：ピンチで拡大縮小・移動。1 本目の指の操作は取りやめる
      if (this.drag && this.drag.snapshotTaken) this.undo();
      this.drag = null;
      const [a, b] = [...this.pointers.values()];
      const mid = { sx: (a.sx + b.sx) / 2, sy: (a.sy + b.sy) / 2 };
      this.pinch = {
        dist0: Math.hypot(a.sx - b.sx, a.sy - b.sy) || 1,
        zoom0: this.view.zoom,
        anchor: this.toWorld(mid.sx, mid.sy),
      };
      this.draw();
      return;
    }
    if (this.pointers.size > 2 || this.pinch) return;
    const node = this.hitNode(p);
    const bone = node ? null : this.hitBone(p);
    // 何もないところ（または右ボタン・Shift）をドラッグすると画面移動
    const pan = (!node && !bone) || e.button === 1 || e.button === 2 || e.shiftKey;
    this.drag = { start: p, cur: p, node: pan ? null : node, bone: pan ? null : bone, moved: false, pan, view0: { ...this.view } };
  }

  onMove(e) {
    if (!this.creature) return;
    const p = this.eventPos(e);
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, p);
    if (this.pinch) {
      if (this.pointers.size < 2) return;
      const [a, b] = [...this.pointers.values()];
      const dist = Math.hypot(a.sx - b.sx, a.sy - b.sy) || 1;
      const mid = { sx: (a.sx + b.sx) / 2, sy: (a.sy + b.sy) / 2 };
      this.view.zoom = Math.min(5, Math.max(0.4, (this.pinch.zoom0 * dist) / this.pinch.dist0));
      // 指の中点の下に、ピンチ開始時と同じ点が来るようにする
      this.view.x = this.pinch.anchor.x - (mid.sx - this.canvas.clientWidth / 2) / this.view.zoom;
      this.view.y = this.pinch.anchor.y - (mid.sy - this.canvas.clientHeight / 2) / this.view.zoom;
      this.draw();
      return;
    }
    if (!this.drag) {
      if (e.pointerType === 'touch') return;
      const node = this.hitNode(p);
      this.hover = node ? { type: 'node', id: node.id } : (() => {
        const b = this.hitBone(p);
        return b ? { type: 'bone', id: b.id } : null;
      })();
      this.canvas.style.cursor = this.hover ? 'pointer' : 'crosshair';
      this.draw();
      return;
    }
    const d = this.drag;
    if (Math.hypot(p.sx - d.start.sx, p.sy - d.start.sy) > (this.touch ? 8 : 4)) d.moved = true;
    d.cur = p;
    if (d.pan) {
      this.view.x = d.view0.x - (p.sx - d.start.sx) / this.view.zoom;
      this.view.y = d.view0.y - (p.sy - d.start.sy) / this.view.zoom;
    } else if (d.node && this.mode === 'move' && d.moved) {
      if (!d.snapshotTaken) { this.snapshot(); d.snapshotTaken = true; }
      d.node.x = this.snap(p.x);
      d.node.y = this.snap(p.y);
      this.validation = validate(this.creature);
      this.renderErrors();
    }
    this.draw();
  }

  onUp(e) {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      // 指がすべて離れるまでピンチ扱い（残った指で点を置いたりしない）
      if (this.pointers.size === 0) this.pinch = null;
      return;
    }
    const d = this.drag;
    this.drag = null;
    if (!d || !this.creature) return;
    const p = this.eventPos(e);
    if (d.pan && d.moved) { this.draw(); return; }

    if (d.node && this.mode === 'move') {
      if (d.moved) this.changed();
      else this.select({ type: 'node', id: d.node.id });
      return;
    }

    if (d.node) {
      if (!d.moved) {
        this.select({ type: 'node', id: d.node.id });
        return;
      }
      // 点から点へドラッグ → 骨
      const target = this.hitNode(p, d.node.id);
      if (target) {
        this.addBone(d.node.id, target.id);
      } else if (this.creature.nodes.length < LIMITS.maxNodes) {
        this.snapshot();
        const n = { id: nextId(this.creature.nodes, 'n'), x: this.snap(p.x), y: this.snap(p.y) };
        this.creature.nodes.push(n);
        this.addBone(d.node.id, n.id, false);
      }
      return;
    }

    if (d.bone && !d.moved) {
      this.select({ type: 'bone', id: d.bone.id });
      return;
    }

    if (!d.moved) {
      if (this.mode === 'build' && !this.selection) {
        if (this.creature.nodes.length >= LIMITS.maxNodes) return;
        this.snapshot();
        const n = { id: nextId(this.creature.nodes, 'n'), x: this.snap(p.x), y: this.snap(p.y) };
        this.creature.nodes.push(n);
        this.selection = null;
        this.changed();
      } else {
        // 何か選択中なら、空白クリックは選択解除だけにする
        this.select(null);
      }
    }
  }

  addBone(from, to, takeSnapshot = true) {
    const key = [from, to].sort().join('|');
    if (this.creature.bones.some((b) => [b.from, b.to].sort().join('|') === key)) {
      this.changed();
      return;
    }
    if (takeSnapshot) this.snapshot();
    const b = { id: nextId(this.creature.bones, 'b'), from, to, ...DEFAULT_BONE };
    this.creature.bones.push(b);
    // 最初の骨は自動でコアにする
    if (!this.creature.core) this.creature.core = b.id;
    this.selection = { type: 'bone', id: b.id };
    this.changed();
  }

  select(sel) {
    this.selection = sel;
    this.renderPanel();
    this.draw();
  }

  deleteSelection() {
    const sel = this.selection;
    if (!sel) return;
    this.snapshot();
    const c = this.creature;
    if (sel.type === 'node') {
      c.nodes = c.nodes.filter((n) => n.id !== sel.id);
      c.bones = c.bones.filter((b) => b.from !== sel.id && b.to !== sel.id);
    } else {
      const removed = c.bones.find((b) => b.id === sel.id);
      c.bones = c.bones.filter((b) => b.id !== sel.id);
      // 骨を消して孤立した端点も消す
      const used = new Set(c.bones.flatMap((b) => [b.from, b.to]));
      const ends = new Set(removed ? [removed.from, removed.to] : []);
      c.nodes = c.nodes.filter((n) => used.has(n.id) || !ends.has(n.id));
    }
    if (c.core && !c.bones.some((b) => b.id === c.core)) c.core = null;
    this.selection = null;
    this.changed();
  }

  // ---- 描画 ----
  draw() {
    const { ctx, canvas } = this;
    if (!canvas.clientWidth || !this.creature) return;
    const dpr = fitCanvas(canvas);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = canvas.clientWidth;
    const H = canvas.clientHeight;
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, W, H);

    // グリッド（50px = 1m ごと）
    const step = 1 / SCALE / 2; // 25px
    const tl = this.toWorld(0, 0);
    const br = this.toWorld(W, H);
    ctx.strokeStyle = C.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.floor(tl.x / step) * step; x <= br.x; x += step) {
      const s = this.toScreen(x, 0).x;
      ctx.moveTo(Math.round(s) + 0.5, 0);
      ctx.lineTo(Math.round(s) + 0.5, H);
    }
    for (let y = Math.floor(tl.y / step) * step; y <= br.y; y += step) {
      const s = this.toScreen(0, y).y;
      ctx.moveTo(0, Math.round(s) + 0.5);
      ctx.lineTo(W, Math.round(s) + 0.5);
    }
    ctx.stroke();

    // 地面の目安
    const gy = this.toScreen(0, 0).y;
    ctx.strokeStyle = C.ground;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(W, gy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = C.text;
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('地面の目安（実際は一番低い点が地面に触れる高さに置かれます）', 8, gy - 4);

    const nodes = nodeMap(this.creature);
    const { badBones, badNodes } = this.validation;
    const sel = this.selection;
    const hov = this.hover;

    // 骨
    for (const b of this.creature.bones) {
      const a = nodes.get(b.from);
      const c = nodes.get(b.to);
      if (!a || !c) continue;
      const p1 = this.toScreen(a.x, a.y);
      const p2 = this.toScreen(c.x, c.y);
      const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const w = Math.max(3, b.width * this.view.zoom);
      ctx.save();
      ctx.translate((p1.x + p2.x) / 2, (p1.y + p2.y) / 2);
      ctx.rotate(Math.atan2(p2.y - p1.y, p2.x - p1.x));
      ctx.beginPath();
      roundRect(ctx, -len / 2, -w / 2, len, w, Math.min(w / 2, 4));
      ctx.fillStyle = badBones.has(b.id) ? C.bad : b.id === this.creature.core ? C.core : C.bone;
      ctx.fill();
      const isSel = sel && sel.type === 'bone' && sel.id === b.id;
      const isHov = hov && hov.type === 'bone' && hov.id === b.id;
      if (isSel || isHov) {
        ctx.strokeStyle = isSel ? C.select : '#ffffff88';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 点
    const byNode = bonesByNode(this.creature);
    const motorNodes = new Set(motorJoints(this.creature).map((j) => j.node));
    for (const n of this.creature.nodes) {
      const p = this.toScreen(n.x, n.y);
      const isJoint = (byNode.get(n.id) || []).length >= 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, NODE_R, 0, Math.PI * 2);
      ctx.fillStyle = badNodes.has(n.id) ? C.bad : motorNodes.has(n.id) ? C.motor : isJoint ? C.node : '#5a6470';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#0e1014';
      ctx.stroke();
      const isSel = sel && sel.type === 'node' && sel.id === n.id;
      const isHov = hov && hov.type === 'node' && hov.id === n.id;
      if (isSel || isHov) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, NODE_R + 4, 0, Math.PI * 2);
        ctx.strokeStyle = isSel ? C.select : '#ffffff88';
        ctx.stroke();
      }
    }

    // ドラッグ中の骨のプレビュー
    const d = this.drag;
    if (d && d.node && d.moved && this.mode === 'build') {
      const p1 = this.toScreen(d.node.x, d.node.y);
      const target = this.hitNode(d.cur, d.node.id);
      const end = target ? { x: target.x, y: target.y } : { x: this.snap(d.cur.x), y: this.snap(d.cur.y) };
      const p2 = this.toScreen(end.x, end.y);
      const tooShort = Math.hypot(end.x - d.node.x, end.y - d.node.y) < LIMITS.minBoneLength;
      ctx.strokeStyle = tooShort ? C.bad : C.select;
      ctx.lineWidth = Math.max(2, DEFAULT_BONE.width * this.view.zoom);
      ctx.globalAlpha = 0.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineCap = 'butt';
    }
  }

  // ---- 右側のパネル ----
  renderErrors() {
    const v = this.validation;
    const c = this.creature;
    this.statsEl.textContent =
      `点 ${c.nodes.length}/${LIMITS.maxNodes}・骨 ${c.bones.length}/${LIMITS.maxBones}・関節 ${c.joints.length}（モーター ${motorJoints(c).length}）`;
    if (v.ok) {
      this.errorsEl.className = 'errors ok';
      this.errorsEl.innerHTML = '✓ この体で進化させられます';
    } else {
      this.errorsEl.className = 'errors';
      this.errorsEl.innerHTML = '<ul>' + v.errors.map((e) => `<li>${esc(e.message)}</li>`).join('') + '</ul>';
    }
  }

  renderPanel() {
    const sel = this.selection;
    const c = this.creature;
    const p = this.panel;
    if (!sel || !this.exists(sel)) {
      p.innerHTML = `
        <h3>使い方</h3>
        <ul class="help">
          <li><b>何もないところをクリック</b>：点を置く（何か選択中なら選択解除）</li>
          <li><b>点から点へドラッグ</b>：骨を作る（何もないところで離すと、新しい点ごと作る）</li>
          <li><b>2本の骨が共有する点</b>：関節。クリックでモーターと角度制限を設定</li>
          <li><b>骨をクリック</b>：太さ・密度、コアの指定</li>
          <li>「動かす」モードで点をドラッグして移動</li>
          <li>何もないところをドラッグで画面移動、ホイール（スマホは2本指ピンチ）で拡大縮小</li>
          <li>Delete キーで選択中のものを削除、Ctrl+Z で取り消し</li>
        </ul>`;
      return;
    }
    if (sel.type === 'bone') {
      const b = c.bones.find((x) => x.id === sel.id);
      const len = boneLength(c, b);
      const isCore = c.core === b.id;
      p.innerHTML = `
        <h3>骨 ${esc(b.id)} ${isCore ? '<span class="tag core">コア</span>' : ''}</h3>
        <p class="muted">長さ ${len.toFixed(0)}px（${(len * SCALE).toFixed(2)}m）</p>
        <label>太さ <input type="number" data-k="width" min="${LIMITS.minWidth}" max="${LIMITS.maxWidth}" step="1" value="${b.width}"></label>
        <label>密度 <input type="number" data-k="density" min="${LIMITS.minDensity}" max="${LIMITS.maxDensity}" step="0.1" value="${b.density}"></label>
        <div class="row">
          <button data-act="core" ${isCore ? 'disabled' : ''}>コア（胴体）にする</button>
          <button data-act="delete" class="danger">削除</button>
        </div>`;
      p.querySelectorAll('input').forEach((inp) => {
        inp.addEventListener('change', () => {
          const v = Number(inp.value);
          if (!Number.isFinite(v)) return;
          this.snapshot();
          b[inp.dataset.k] = v;
          this.changed();
        });
      });
      p.querySelector('[data-act=core]').onclick = () => {
        this.snapshot();
        c.core = b.id;
        this.changed();
      };
      p.querySelector('[data-act=delete]').onclick = () => this.deleteSelection();
      return;
    }
    // 点
    const n = c.nodes.find((x) => x.id === sel.id);
    const joints = c.joints.filter((j) => j.node === n.id);
    const boneCount = (bonesByNode(c).get(n.id) || []).length;
    p.innerHTML = `
      <h3>点 ${esc(n.id)} ${joints.length ? '<span class="tag">関節</span>' : ''}</h3>
      <p class="muted">骨 ${boneCount} 本がつながっています</p>
      ${joints.length === 0 ? '<p class="muted">2本以上の骨がつながると関節になります。</p>' : ''}
      ${joints.map((j, i) => `
        <fieldset data-i="${i}">
          <legend>${esc(j.boneA)} ↔ ${esc(j.boneB)}</legend>
          <label class="check"><input type="checkbox" data-k="motor" ${j.motor ? 'checked' : ''}> モーター</label>
          <label>下限 <input type="number" data-k="lower" min="-180" max="180" step="5" value="${j.lower}"> 度</label>
          <label>上限 <input type="number" data-k="upper" min="-180" max="180" step="5" value="${j.upper}"> 度</label>
        </fieldset>`).join('')}
      <div class="row"><button data-act="delete" class="danger">点を削除</button></div>`;
    p.querySelectorAll('fieldset').forEach((fs) => {
      const j = joints[Number(fs.dataset.i)];
      fs.querySelectorAll('input').forEach((inp) => {
        inp.addEventListener('change', () => {
          this.snapshot();
          if (inp.dataset.k === 'motor') j.motor = inp.checked;
          else {
            const v = Number(inp.value);
            if (!Number.isFinite(v)) return;
            j[inp.dataset.k] = v;
          }
          this.changed();
        });
      });
    });
    p.querySelector('[data-act=delete]').onclick = () => this.deleteSelection();
  }
}

function distToSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}
