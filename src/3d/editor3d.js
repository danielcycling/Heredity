// 3D エディタ：作業面の上に点を置き、点から点へドラッグして骨を作る。
//
//   ・何もないところをタップ：作業面の上に点を置く（何か選択中なら選択解除）
//   ・何もないところをドラッグ：視点を回す（右ドラッグ・Shift：移動、ホイール・ピンチ：拡大縮小）
//   ・点からドラッグ：骨を作る（線は、その点を通る作業面の上に引く）

import { LIMITS3D, AXES } from './config3d.js';
import {
  clone, nextId, nodeMap, bonesByNode, syncJoints3d, validate3d, motorJoints,
  boneLength3d, mirrorZ, DEFAULT_BONE3D,
} from './creature3d.js';
import { THREE, COLORS3D, OrbitCam, createStage, attachOrbitInput } from './render3d.js';

const PLANES = {
  xy: { label: '側面（前後×上下）', normal: new THREE.Vector3(0, 0, 1), key: 'z' },
  xz: { label: '床（前後×左右）', normal: new THREE.Vector3(0, 1, 0), key: 'y' },
  yz: { label: '正面（左右×上下）', normal: new THREE.Vector3(1, 0, 0), key: 'x' },
};

export class Editor3D {
  constructor(root, onChange) {
    this.root = root;
    this.canvas = root.querySelector('#editor-canvas');
    this.panel = root.querySelector('#editor-panel');
    this.errorsEl = root.querySelector('#editor-errors');
    this.statsEl = root.querySelector('#editor-stats');
    this.planeSel = root.querySelector('#plane-kind');
    this.planeOffset = root.querySelector('#plane-offset');
    this.onChange = onChange;
    this.creature = null;
    this.undoStack = [];
    this.selection = null;
    this.mode = 'build';
    this.drag = null;
    this.hover = null;
    this.pointers = new Map();
    this.touch = false;
    this.workPlane = { kind: 'xy', offset: 0 };
    this.validation = { ok: false, errors: [], badBones: new Set(), badNodes: new Set() };

    this.stage = createStage(this.canvas, { groundSize: 20 });
    this.stage.scene.fog = null;
    this.orbit = new OrbitCam(this.stage.camera);
    this.orbit.set(-0.6, 0.35, 2.4);
    this.orbitInput = attachOrbitInput(this.canvas, this.orbit, { leftRotates: false, onChange: () => this.render() });
    this.creatureGroup = new THREE.Group();
    this.stage.scene.add(this.creatureGroup);
    this.planeGroup = new THREE.Group();
    this.stage.scene.add(this.planeGroup);
    this.preview = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ color: COLORS3D.select }),
    );
    this.preview.visible = false;
    this.stage.scene.add(this.preview);
    this.ghostNode = new THREE.Mesh(
      new THREE.SphereGeometry(0.02, 12, 8),
      new THREE.MeshBasicMaterial({ color: COLORS3D.select, transparent: true, opacity: 0.6 }),
    );
    this.ghostNode.visible = false;
    this.stage.scene.add(this.ghostNode);
    this.raycaster = new THREE.Raycaster();

    this.canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.onMove(e));
    this.canvas.addEventListener('pointerup', (e) => this.onUp(e));
    this.canvas.addEventListener('pointercancel', (e) => {
      this.pointers.delete(e.pointerId);
      this.drag = null;
      this.preview.visible = false;
      this.render();
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.ghostNode.visible = false;
      this.hover = null;
      this.render();
    });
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
    if (this.planeSel) {
      this.planeSel.innerHTML = Object.entries(PLANES).map(([k, p]) => `<option value="${k}">${p.label}</option>`).join('');
      this.planeSel.onchange = () => this.setWorkPlane(this.planeSel.value, this.workPlane.offset);
      this.planeOffset.onchange = () => this.setWorkPlane(this.workPlane.kind, Number(this.planeOffset.value) || 0);
    }
    new ResizeObserver(() => this.render()).observe(this.canvas);
    this.buildPlaneVisual();
  }

  // ---- 状態 ----
  setCreature(creature, { keepUndo = false, fit = true } = {}) {
    this.creature = clone(creature);
    syncJoints3d(this.creature);
    if (!keepUndo) this.undoStack = [];
    this.selection = null;
    if (fit) this.fitView();
    this.changed(false);
  }

  setMode(mode) {
    this.mode = mode;
  }

  setWorkPlane(kind, offset) {
    this.workPlane = { kind, offset: Math.round(offset / LIMITS3D.snap) * LIMITS3D.snap };
    if (this.planeSel) {
      this.planeSel.value = kind;
      this.planeOffset.value = String(+this.workPlane.offset.toFixed(3));
    }
    this.buildPlaneVisual();
    this.render();
  }

  /** 選択中の点を通るように作業面を動かす */
  planeThroughSelection() {
    const n = this.selectedNode();
    if (!n) return;
    this.setWorkPlane(this.workPlane.kind, n[PLANES[this.workPlane.kind].key]);
  }

  setView(name) {
    const d = this.orbit.dist;
    if (name === 'side') this.orbit.set(0, 0.05, d);
    else if (name === 'front') this.orbit.set(Math.PI / 2, 0.05, d);
    else if (name === 'top') this.orbit.set(0, 1.5, d);
    else this.orbit.set(-0.6, 0.35, d);
    this.render();
  }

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
    Object.assign(this.creature, { nodes: [], bones: [], joints: [], core: null });
    this.selection = null;
    this.changed();
  }

  mirror() {
    this.snapshot();
    const added = mirrorZ(this.creature);
    this.changed();
    return added;
  }

  exists(sel) {
    const list = sel.type === 'node' ? this.creature.nodes : this.creature.bones;
    return list.some((x) => x.id === sel.id);
  }

  selectedNode() {
    const s = this.selection;
    return s && s.type === 'node' ? this.creature.nodes.find((n) => n.id === s.id) : null;
  }

  changed(notify = true) {
    syncJoints3d(this.creature);
    this.validation = validate3d(this.creature);
    this.rebuildMeshes();
    this.renderPanel();
    this.renderErrors();
    this.render();
    if (notify) this.onChange(this.creature);
  }

  fitView() {
    const ns = this.creature.nodes;
    if (!ns.length) {
      this.orbit.target.set(0, 0.3, 0);
      this.orbit.dist = 2.4;
      this.orbit.update();
      return;
    }
    const box = new THREE.Box3();
    for (const n of ns) box.expandByPoint(new THREE.Vector3(n.x, n.y, n.z));
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    this.orbit.target.copy(c);
    this.orbit.dist = Math.max(1.2, size * 1.8);
    this.orbit.update();
  }

  // ---- 3D と画面の変換 ----
  ndc(e) {
    const r = this.canvas.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  toScreen(p) {
    const v = new THREE.Vector3(p.x, p.y, p.z).project(this.stage.camera);
    return { x: ((v.x + 1) / 2) * this.canvas.clientWidth, y: ((1 - v.y) / 2) * this.canvas.clientHeight, z: v.z };
  }

  screenPos(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** 作業面（offset を through の座標に合わせることもできる）とマウスの交点。グリッドに合わせる */
  planePoint(e, through = null) {
    const P = PLANES[this.workPlane.kind];
    const offset = through ? through[P.key] : this.workPlane.offset;
    const plane = new THREE.Plane(P.normal, -offset);
    this.raycaster.setFromCamera(this.ndc(e), this.stage.camera);
    const hit = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    if (!hit) return null;
    const s = LIMITS3D.snap;
    const snap = (v) => Math.round(v / s) * s;
    const p = { x: snap(hit.x), y: snap(hit.y), z: snap(hit.z) };
    p[P.key] = offset; // 面の上に正確に載せる
    if (Math.abs(p.x) > 10 || Math.abs(p.y) > 10 || Math.abs(p.z) > 10) return null;
    return p;
  }

  hitNode(e, exceptId) {
    const s = this.screenPos(e);
    const r = this.touch ? 22 : 12;
    let best = null;
    let bd = Infinity;
    for (const n of this.creature.nodes) {
      if (n.id === exceptId) continue;
      const p = this.toScreen(n);
      if (p.z > 1) continue;
      const d = Math.hypot(p.x - s.x, p.y - s.y);
      if (d < r && d < bd) { bd = d; best = n; }
    }
    return best;
  }

  hitBone(e) {
    const s = this.screenPos(e);
    const nodes = nodeMap(this.creature);
    let best = null;
    let bd = Infinity;
    for (const b of this.creature.bones) {
      const a = nodes.get(b.from);
      const c = nodes.get(b.to);
      if (!a || !c) continue;
      const pa = this.toScreen(a);
      const pc = this.toScreen(c);
      const d = distToSegment(s, pa, pc);
      // 画面上での骨の太さ（だいたい）
      const mid = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2, z: (a.z + c.z) / 2 };
      const dist = this.stage.camera.position.distanceTo(new THREE.Vector3(mid.x, mid.y, mid.z));
      const pxPerM = this.canvas.clientHeight / (2 * dist * Math.tan((this.stage.camera.fov * Math.PI) / 360));
      const tol = Math.max(this.touch ? 14 : 7, (b.width / 2) * pxPerM);
      if (d < tol && d < bd) { bd = d; best = b; }
    }
    return best;
  }

  // ---- ポインター操作 ----
  onDown(e) {
    if (!this.creature) return;
    this.touch = e.pointerType === 'touch';
    this.pointers.set(e.pointerId, e);
    if (this.pointers.size >= 2) {
      // 2 本指は視点の操作（attachOrbitInput が担当）。こちらの操作は取りやめる
      if (this.drag && this.drag.snapshotTaken) this.undo();
      this.drag = null;
      this.preview.visible = false;
      this.render();
      return;
    }
    if (e.button !== 0 || e.shiftKey) return; // 右・中ボタン・Shift は視点操作
    this.canvas.setPointerCapture(e.pointerId);
    const node = this.hitNode(e);
    const bone = node ? null : this.hitBone(e);
    this.drag = { start: this.screenPos(e), node, bone, moved: false, rotating: false };
  }

  onMove(e) {
    if (!this.creature) return;
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, e);
    const d = this.drag;
    if (!d) {
      if (e.pointerType === 'touch' || this.pointers.size > 0) return;
      // ホバー表示と、点を置く位置の目安
      const node = this.hitNode(e);
      const bone = node ? null : this.hitBone(e);
      this.hover = node ? { type: 'node', id: node.id } : bone ? { type: 'bone', id: bone.id } : null;
      const p = !this.hover && this.mode === 'build' && !this.selection ? this.planePoint(e) : null;
      this.ghostNode.visible = !!p;
      if (p) this.ghostNode.position.set(p.x, p.y, p.z);
      this.canvas.style.cursor = this.hover ? 'pointer' : 'crosshair';
      this.rebuildHighlight();
      this.render();
      return;
    }
    const s = this.screenPos(e);
    if (!d.moved && Math.hypot(s.x - d.start.x, s.y - d.start.y) > (this.touch ? 8 : 4)) {
      d.moved = true;
      if (!d.node) {
        // 何もない所（や骨）のドラッグは視点の回転にする
        d.rotating = true;
        this.orbitInput.beginRotate(e);
      }
    }
    if (!d.moved || d.rotating) return;
    if (this.mode === 'move') {
      const p = this.planePoint(e, d.node);
      if (!p) return;
      if (!d.snapshotTaken) { this.snapshot(); d.snapshotTaken = true; }
      Object.assign(d.node, p);
      this.validation = validate3d(this.creature);
      this.rebuildMeshes();
      this.renderErrors();
    } else {
      const target = this.hitNode(e, d.node.id);
      const p = target || this.planePoint(e, d.node);
      if (p) {
        this.preview.geometry.setFromPoints([new THREE.Vector3(d.node.x, d.node.y, d.node.z), new THREE.Vector3(p.x, p.y, p.z)]);
        this.preview.visible = true;
        this.ghostNode.visible = !target;
        this.ghostNode.position.set(p.x, p.y, p.z);
      }
    }
    this.render();
  }

  onUp(e) {
    this.pointers.delete(e.pointerId);
    const d = this.drag;
    this.drag = null;
    this.preview.visible = false;
    this.ghostNode.visible = false;
    if (!d || !this.creature) { this.render(); return; }
    if (d.rotating) return;

    if (d.node) {
      if (!d.moved) return this.select({ type: 'node', id: d.node.id });
      if (this.mode === 'move') return this.changed();
      const target = this.hitNode(e, d.node.id);
      if (target) return this.addBone(d.node.id, target.id);
      const p = this.planePoint(e, d.node);
      if (!p || this.creature.nodes.length >= LIMITS3D.maxNodes) return this.render();
      this.snapshot();
      const n = { id: nextId(this.creature.nodes, 'n'), ...p };
      this.creature.nodes.push(n);
      return this.addBone(d.node.id, n.id, false);
    }
    if (d.bone && !d.moved) return this.select({ type: 'bone', id: d.bone.id });
    if (!d.moved) {
      if (this.mode === 'build' && !this.selection) {
        const p = this.planePoint(e);
        if (!p || this.creature.nodes.length >= LIMITS3D.maxNodes) return;
        this.snapshot();
        this.creature.nodes.push({ id: nextId(this.creature.nodes, 'n'), ...p });
        this.changed();
      } else {
        this.select(null);
      }
    }
  }

  addBone(from, to, takeSnapshot = true) {
    const key = [from, to].sort().join('|');
    if (this.creature.bones.some((b) => [b.from, b.to].sort().join('|') === key)) return this.changed();
    if (takeSnapshot) this.snapshot();
    const b = { id: nextId(this.creature.bones, 'b'), from, to, ...DEFAULT_BONE3D };
    this.creature.bones.push(b);
    if (!this.creature.core) this.creature.core = b.id;
    this.selection = { type: 'bone', id: b.id };
    this.changed();
  }

  select(sel) {
    this.selection = sel;
    this.renderPanel();
    this.rebuildHighlight();
    this.render();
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
      const used = new Set(c.bones.flatMap((b) => [b.from, b.to]));
      const ends = new Set(removed ? [removed.from, removed.to] : []);
      c.nodes = c.nodes.filter((n) => used.has(n.id) || !ends.has(n.id));
    }
    if (c.core && !c.bones.some((b) => b.id === c.core)) c.core = null;
    this.selection = null;
    this.changed();
  }

  // ---- 3D 表示 ----
  buildPlaneVisual() {
    const g = this.planeGroup;
    while (g.children.length) {
      const o = g.children.pop();
      o.geometry && o.geometry.dispose();
    }
    const size = 3;
    const grid = new THREE.GridHelper(size, size / 0.1, 0x2d5f8f, 0x24384d);
    grid.material.transparent = true;
    grid.material.opacity = 0.55;
    const fill = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshBasicMaterial({ color: 0x338ced, transparent: true, opacity: 0.05, side: THREE.DoubleSide, depthWrite: false }),
    );
    fill.rotation.x = -Math.PI / 2; // GridHelper と同じ XZ 面にそろえる
    const holder = new THREE.Group();
    holder.add(grid, fill);
    // GridHelper は XZ 面（床）にある。縦の面は回して、地面より上に多く出るよう持ち上げる
    const { kind, offset } = this.workPlane;
    const lift = size / 2 - 0.3;
    if (kind === 'xz') holder.position.set(0, offset + 0.0015, 0);
    else if (kind === 'xy') { holder.rotation.x = Math.PI / 2; holder.position.set(0, lift, offset); }
    else { holder.rotation.z = Math.PI / 2; holder.position.set(offset, lift, 0); }
    g.add(holder);
  }

  rebuildMeshes() {
    const g = this.creatureGroup;
    while (g.children.length) {
      const o = g.children.pop();
      o.geometry.dispose();
      o.material.dispose();
    }
    this.meshes = { nodes: new Map(), bones: new Map() };
    const nodes = nodeMap(this.creature);
    const { badBones, badNodes } = this.validation;
    for (const b of this.creature.bones) {
      const a = nodes.get(b.from);
      const c = nodes.get(b.to);
      if (!a || !c) continue;
      const va = new THREE.Vector3(a.x, a.y, a.z);
      const vc = new THREE.Vector3(c.x, c.y, c.z);
      const len = va.distanceTo(vc);
      const color = badBones.has(b.id) ? COLORS3D.bad : b.id === this.creature.core ? COLORS3D.core : COLORS3D.bone;
      const m = new THREE.Mesh(
        new THREE.CapsuleGeometry(b.width / 2, Math.max(0.001, len), 6, 14),
        new THREE.MeshStandardMaterial({ color, roughness: 0.55, emissive: 0x000000 }),
      );
      m.castShadow = true;
      m.position.copy(va).add(vc).multiplyScalar(0.5);
      if (len > 0) m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vc.clone().sub(va).normalize());
      g.add(m);
      this.meshes.bones.set(b.id, m);
    }
    const byNode = bonesByNode(this.creature);
    const motorNodes = new Set(motorJoints(this.creature).map((j) => j.node));
    const widthOf = new Map(this.creature.bones.map((b) => [b.id, b.width]));
    for (const n of this.creature.nodes) {
      const isJoint = (byNode.get(n.id) || []).length >= 2;
      // 骨より少しだけ太くして、表面のちらつきを防ぐ
      const radius = Math.max(0.03, ...(byNode.get(n.id) || []).map((id) => widthOf.get(id) / 2 + 0.008));
      const color = badNodes.has(n.id) ? COLORS3D.bad : motorNodes.has(n.id) ? COLORS3D.motor : isJoint ? COLORS3D.joint : 0x5a6470;
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(radius, 16, 10),
        new THREE.MeshStandardMaterial({ color, roughness: 0.4, emissive: 0x000000 }),
      );
      m.position.set(n.x, n.y, n.z);
      g.add(m);
      this.meshes.nodes.set(n.id, m);
    }
    this.rebuildHighlight();
  }

  rebuildHighlight() {
    if (!this.meshes) return;
    const glow = (sel, color) => {
      if (!sel) return;
      const m = (sel.type === 'node' ? this.meshes.nodes : this.meshes.bones).get(sel.id);
      if (m) m.material.emissive.setHex(color);
    };
    for (const m of [...this.meshes.nodes.values(), ...this.meshes.bones.values()]) m.material.emissive.setHex(0);
    glow(this.hover, 0x333333);
    glow(this.selection, 0x7a5300);
  }

  render() {
    if (!this.creature) return;
    this.stage.follow(this.orbit.target);
    this.stage.render();
  }

  // ---- パネル ----
  renderErrors() {
    const v = this.validation;
    const c = this.creature;
    this.statsEl.textContent =
      `点 ${c.nodes.length}/${LIMITS3D.maxNodes}・骨 ${c.bones.length}/${LIMITS3D.maxBones}・関節 ${c.joints.length}（モーター ${motorJoints(c).length}）`;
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
          <li><b>何もないところをタップ</b>：青い作業面の上に点を置く（何か選択中なら選択解除）</li>
          <li><b>点からドラッグ</b>：骨を作る。線はその点を通る作業面の上に引かれる</li>
          <li><b>作業面</b>：上のメニューで向き（側面・床・正面）と位置を切り替える。点を選んで「作業面をこの点に」でも合わせられる</li>
          <li><b>2本の骨が共有する点</b>：関節。タップで、振る向き・モーター・角度制限を設定</li>
          <li><b>骨をタップ</b>：太さ・密度、コアの指定</li>
          <li><b>左右対称にする</b>：片側（z がプラスの側）を作ってから押すと、反対側を作る</li>
          <li>何もないところをドラッグで視点を回す。右ドラッグ／Shift＋ドラッグで移動、ホイール・2本指で拡大縮小</li>
          <li>Delete キーで削除、Ctrl+Z で取り消し</li>
        </ul>`;
      return;
    }
    if (sel.type === 'bone') {
      const b = c.bones.find((x) => x.id === sel.id);
      const isCore = c.core === b.id;
      p.innerHTML = `
        <h3>骨 ${esc(b.id)} ${isCore ? '<span class="tag core">コア</span>' : ''}</h3>
        <p class="muted">長さ ${boneLength3d(c, b).toFixed(2)}m</p>
        <label>太さ（m） <input type="number" data-k="width" min="${LIMITS3D.minWidth}" max="${LIMITS3D.maxWidth}" step="0.01" value="${b.width}"></label>
        <label>密度 <input type="number" data-k="density" min="${LIMITS3D.minDensity}" max="${LIMITS3D.maxDensity}" step="0.1" value="${b.density}"></label>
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
      p.querySelector('[data-act=core]').onclick = () => { this.snapshot(); c.core = b.id; this.changed(); };
      p.querySelector('[data-act=delete]').onclick = () => this.deleteSelection();
      return;
    }
    const n = c.nodes.find((x) => x.id === sel.id);
    const joints = c.joints.filter((j) => j.node === n.id);
    const boneCount = (bonesByNode(c).get(n.id) || []).length;
    p.innerHTML = `
      <h3>点 ${esc(n.id)} ${joints.length ? '<span class="tag">関節</span>' : ''}</h3>
      <p class="muted">骨 ${boneCount} 本がつながっています</p>
      <div class="xyz">
        ${['x', 'y', 'z'].map((k) => `<label>${k} <input type="number" data-pos="${k}" step="${LIMITS3D.snap}" value="${+n[k].toFixed(3)}"></label>`).join('')}
      </div>
      <p class="muted small">x：前（＋）・後ろ　y：上　z：左右</p>
      <div class="row"><button data-act="plane">作業面をこの点に</button></div>
      ${joints.length === 0 ? '<p class="muted">2本以上の骨がつながると関節になります。</p>' : ''}
      ${joints.map((j, i) => `
        <fieldset data-i="${i}">
          <legend>${esc(j.boneA)} ↔ ${esc(j.boneB)}</legend>
          <label>振る向き <select data-k="axis">${Object.entries(AXES).map(([k, a]) => `<option value="${k}" ${j.axis === k ? 'selected' : ''}>${a.label}</option>`).join('')}</select></label>
          <label class="check"><input type="checkbox" data-k="motor" ${j.motor ? 'checked' : ''}> モーター</label>
          <label>下限 <input type="number" data-k="lower" min="-180" max="180" step="5" value="${j.lower}"> 度</label>
          <label>上限 <input type="number" data-k="upper" min="-180" max="180" step="5" value="${j.upper}"> 度</label>
          <p class="muted small">モーターなしで下限＝上限にすると、固定（くっついたまま）になります</p>
        </fieldset>`).join('')}
      <div class="row"><button data-act="delete" class="danger">点を削除</button></div>`;
    p.querySelectorAll('[data-pos]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const v = Number(inp.value);
        if (!Number.isFinite(v)) return;
        this.snapshot();
        n[inp.dataset.pos] = v;
        this.changed();
      });
    });
    p.querySelectorAll('fieldset').forEach((fs) => {
      const j = joints[Number(fs.dataset.i)];
      fs.querySelectorAll('input, select').forEach((inp) => {
        inp.addEventListener('change', () => {
          this.snapshot();
          const k = inp.dataset.k;
          if (k === 'motor') j.motor = inp.checked;
          else if (k === 'axis') j.axis = inp.value;
          else {
            const v = Number(inp.value);
            if (!Number.isFinite(v)) return;
            j[k] = v;
          }
          this.changed();
        });
      });
    });
    p.querySelector('[data-act=plane]').onclick = () => this.planeThroughSelection();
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
