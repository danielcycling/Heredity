// 3D 描画（Three.js）：シーン、軌道カメラ、生き物の表示、再生部品 Player3D。

import { OBJECTIVES, unitOf, duelText, footballText, fitnessText } from '../objectives.js';
import { contestText, contestSpan } from '../contest.js';
import { royaleText } from '../royale.js';
import { PHYSICS } from '../config.js';
import * as THREE from '../../vendor/three/three.module.js';
import { Simulation3D, initPhysics, boneTransform, jointWorldPosition } from './physics3d.js';

export { THREE };

export const COLORS3D = {
  sky: 0x14171c,
  ground: 0x2a3038,
  grid: 0x3a424c,
  bone: 0xc9d1d9,
  core: 0x338ced,
  ghost: 0xe76624,
  motor: 0xe76624,
  joint: 0x8b949e,
  start: 0x0aac23,
  bad: 0xeb6263,
  terrain: 0x3a424c,
  fixture: 0x4a525c,
  prop: 0xe5b93b,
  select: 0xf2a600,
};

/** 球座標のカメラ（自前の軌道操作用） */
export class OrbitCam {
  constructor(camera, target = new THREE.Vector3(0, 0.3, 0)) {
    this.camera = camera;
    this.target = target.clone();
    this.yaw = -0.6; // 水平の角度
    this.pitch = 0.35; // 見下ろす角度
    this.dist = 2.5;
    this.update();
  }

  rotate(dx, dy) {
    this.yaw -= dx * 0.008;
    this.pitch = Math.max(-0.2, Math.min(1.5, this.pitch + dy * 0.008));
    this.update();
  }

  zoom(f) {
    this.dist = Math.max(0.3, Math.min(60, this.dist * f));
    this.update();
  }

  /** 画面上の移動量(px)ぶん、視点の中心を動かす */
  pan(dx, dy, viewHeight) {
    const scale = (2 * this.dist * Math.tan((this.camera.fov * Math.PI) / 360)) / viewHeight;
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 1);
    this.target.addScaledVector(right, -dx * scale).addScaledVector(up, dy * scale);
    this.update();
  }

  set(yaw, pitch, dist) {
    this.yaw = yaw;
    this.pitch = pitch;
    if (dist) this.dist = dist;
    this.update();
  }

  update() {
    const c = Math.cos(this.pitch);
    this.camera.position.set(
      this.target.x + this.dist * c * Math.sin(this.yaw),
      this.target.y + this.dist * Math.sin(this.pitch),
      this.target.z + this.dist * c * Math.cos(this.yaw),
    );
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }
}

/** 背景・地面・光をそろえたシーン */
export function createStage(canvas, { groundSize = 400 } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(COLORS3D.sky);
  scene.fog = new THREE.Fog(COLORS3D.sky, 12, 40);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.02, 200);

  scene.add(new THREE.HemisphereLight(0xdde6f0, 0x20252b, 1.4));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(3, 6, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  const sc = sun.shadow.camera;
  sc.left = -3; sc.right = 3; sc.top = 3; sc.bottom = -3; sc.near = 0.5; sc.far = 20;
  scene.add(sun);
  scene.add(sun.target);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(groundSize, groundSize),
    new THREE.MeshStandardMaterial({ color: COLORS3D.ground, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  const grid = new THREE.GridHelper(groundSize, groundSize, COLORS3D.grid, COLORS3D.grid);
  grid.position.y = 0.001;
  grid.material.transparent = true;
  grid.material.opacity = 0.6;
  scene.add(grid);

  const stage = {
    renderer, scene, camera, sun, ground, grid,
    /** 光と影を、見ている場所に合わせて動かす */
    follow(p) {
      sun.position.set(p.x + 3, 6, p.z + 4);
      sun.target.position.set(p.x, 0, p.z);
    },
    resize() {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return false;
      const size = renderer.getSize(new THREE.Vector2());
      if (size.x !== w || size.y !== h) {
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }
      return true;
    },
    render() {
      if (stage.resize()) renderer.render(scene, camera);
    },
    dispose() {
      renderer.dispose();
    },
  };
  return stage;
}

/**
 * マウス・タッチで視点を動かす。
 *   ・左ドラッグ／1 本指：回転（opts.leftRotates が false なら呼び出し側に任せる）
 *   ・右ドラッグ／Shift＋ドラッグ／2 本指：移動、ピンチ・ホイール：拡大縮小
 */
export function attachOrbitInput(canvas, orbit, { leftRotates = true, onChange = () => {} } = {}) {
  const pointers = new Map();
  let mode = null;
  let last = null;
  let pinch = null;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    orbit.zoom(Math.exp(e.deltaY * 0.0012));
    onChange();
  }, { passive: false });
  canvas.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      mode = 'pinch';
      return;
    }
    if (e.button === 2 || e.shiftKey) mode = 'pan';
    else if (e.button === 1) mode = 'pan';
    else mode = leftRotates ? 'rotate' : null;
    if (mode) canvas.setPointerCapture(e.pointerId);
    last = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (mode === 'pinch' && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (pinch.d > 0) orbit.zoom(pinch.d / d);
      // 2 本指で動かすと回転
      orbit.rotate(mid.x - pinch.mid.x, mid.y - pinch.mid.y);
      pinch = { d, mid };
      onChange();
      return;
    }
    if (!mode || mode === 'pinch' || !last) return;
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    last = { x: e.clientX, y: e.clientY };
    if (mode === 'rotate') orbit.rotate(dx, dy);
    else if (mode === 'pan') orbit.pan(dx, dy, canvas.clientHeight);
    onChange();
  });
  const end = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      mode = null;
      pinch = null;
      last = null;
    }
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  return {
    /** 呼び出し側（エディタ）が、空白のドラッグを回転に回したいときに使う */
    beginRotate(e) {
      mode = 'rotate';
      last = { x: e.clientX, y: e.clientY };
    },
    get pinching() {
      return mode === 'pinch';
    },
  };
}

const capsuleCache = new Map();
function capsuleGeometry(radius, length) {
  const key = `${radius.toFixed(4)}|${length.toFixed(4)}`;
  if (!capsuleCache.has(key)) capsuleCache.set(key, new THREE.CapsuleGeometry(radius, length, 6, 14));
  return capsuleCache.get(key);
}

/** シミュレーション中の生き物を表示する */
export class CreatureView {
  constructor(scene, built, { color = COLORS3D.core, ghost = false, tint = 0, statics = !ghost } = {}) {
    this.scene = scene;
    this.built = built;
    this.group = new THREE.Group();
    const opacity = ghost ? 0.35 : 1;
    const mat = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, transparent: ghost, opacity, depthWrite: !ghost });
    // tint：骨に体の色を混ぜる割合（対決で、どちらの体かわかるように）
    this.boneMat = mat(ghost ? color : new THREE.Color(COLORS3D.bone).lerp(new THREE.Color(color), tint));
    this.coreMat = mat(color);
    this.motorMat = mat(COLORS3D.motor);
    this.jointMat = mat(COLORS3D.joint);
    this.boneMeshes = built.bones.map((b) => {
      const m = new THREE.Mesh(capsuleGeometry(b.width / 2, b.length), b.isCore ? this.coreMat : this.boneMat);
      m.castShadow = !ghost;
      this.group.add(m);
      return m;
    });
    this.jointMeshes = built.joints.map((j) => {
      // 骨より少しだけ太くして、表面のちらつきを防ぐ
      const r = Math.max(...[j.def.boneA, j.def.boneB].map((id) => built.bones.find((b) => b.id === id).width)) / 2 + 0.008;
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), j.def.motor ? this.motorMat : this.jointMat);
      this.group.add(m);
      return m;
    });
    // 目標で置いた地形・台・物。地形と台は主役のぶんだけ描く
    this.extraGeo = [];
    this.extraMat = [];
    this.propMeshes = [];
    this.swingMeshes = [];
    this.ropeLine = null;
    if (built.rope && statics) {
      // 綱引きの綱
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const m = new THREE.LineBasicMaterial({ color: 0xd8c08a });
      this.extraGeo.push(g);
      this.extraMat.push(m);
      this.ropeLine = new THREE.Line(g, m);
      this.ropeLine.frustumCulled = false;
      this.group.add(this.ropeLine);
    }
    if (built.arena) {
      const geo = (g) => (this.extraGeo.push(g), g);
      const mk = (c, o = {}) => {
        const m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, ...o });
        this.extraMat.push(m);
        return m;
      };
      if (statics) {
        const tMat = mk(COLORS3D.terrain);
        const place = (o, mat) => {
          const m = new THREE.Mesh(geo(new THREE.BoxGeometry(o.w, o.h, o.d)), mat);
          m.position.set(o.x, o.y, o.z || 0);
          m.rotation.z = o.angle || 0;
          m.receiveShadow = true;
          this.group.add(m);
          return m;
        };
        for (const t of built.arena.terrain) place(t, tMat).castShadow = true;
        for (const sw of built.swings || []) {
          const m = place(sw, tMat);
          m.castShadow = true;
          this.swingMeshes.push(m);
        }
        const fMat = mk(COLORS3D.fixture);
        // 天井などは半透明にして、中の生き物が見えるように
        const gMat = mk(COLORS3D.fixture, { transparent: true, opacity: 0.35, depthWrite: false });
        for (const f of built.fixtures) {
          const m = place(f, f.glass ? gMat : fMat);
          m.castShadow = !f.glass;
        }
        // 土俵
        for (const r of built.arena.rings || []) {
          const ring = new THREE.Mesh(geo(new THREE.RingGeometry(r.r - 0.03, r.r + 0.03, 96)), mk(COLORS3D.prop));
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 0.003;
          this.group.add(ring);
        }
        // 旗（目標地点）
        const flagMat = mk(COLORS3D.prop);
        for (const mk2 of built.arena.markers || []) {
          // line: 地面の線だけ（綱引き・陣取り。旗は 2 体の間で邪魔になる）
          if (!mk2.line) {
            const pole = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.015, 0.015, 1.2, 8)), flagMat);
            pole.position.set(mk2.x, 0.6, 0);
            pole.castShadow = true;
            const flag = new THREE.Mesh(geo(new THREE.BoxGeometry(0.35, 0.22, 0.01)), flagMat);
            flag.position.set(mk2.x + 0.18, 1.08, 0);
            this.group.add(pole, flag);
          }
          // 地面の線
          const line = new THREE.Mesh(geo(new THREE.BoxGeometry(0.03, 0.004, 3)), flagMat);
          line.position.set(mk2.x, 0.002, 0);
          this.group.add(line);
        }
      }
      const pMat = mk(ghost ? color : COLORS3D.prop, { transparent: ghost, opacity, depthWrite: !ghost });
      for (const p of built.props) {
        const g = p.kind === 'ball' ? new THREE.SphereGeometry(p.r, 20, 14) : new THREE.BoxGeometry(p.w, p.h, p.d);
        const m = new THREE.Mesh(geo(g), pMat);
        m.castShadow = !ghost;
        this.group.add(m);
        this.propMeshes.push(m);
      }
    }
    scene.add(this.group);
    this.update();
  }

  update() {
    if (this.ropeLine) {
      const pa = boneTransform(this.built.rope.a).pos;
      const pb = boneTransform(this.built.rope.b).pos;
      const arr = this.ropeLine.geometry.attributes.position;
      arr.setXYZ(0, pa.x, pa.y, pa.z);
      arr.setXYZ(1, pb.x, pb.y, pb.z);
      arr.needsUpdate = true;
    }
    this.swingMeshes.forEach((m, i) => {
      const q = this.built.swings[i].body.rotation();
      m.quaternion.set(q.x, q.y, q.z, q.w);
    });
    this.built.props.forEach((p, i) => {
      const t = p.body.translation();
      const q = p.body.rotation();
      this.propMeshes[i].position.set(t.x, t.y, t.z);
      this.propMeshes[i].quaternion.set(q.x, q.y, q.z, q.w);
    });
    this.built.bones.forEach((b, i) => {
      const { pos, rot } = boneTransform(b);
      this.boneMeshes[i].position.set(pos.x, pos.y, pos.z);
      this.boneMeshes[i].quaternion.set(rot.x, rot.y, rot.z, rot.w);
    });
    this.built.joints.forEach((j, i) => {
      const p = jointWorldPosition(j);
      this.jointMeshes[i].position.set(p.x, p.y, p.z);
    });
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.isMesh && o.geometry.type === 'SphereGeometry' && !this.extraGeo.includes(o.geometry)) o.geometry.dispose();
    });
    for (const m of [this.boneMat, this.coreMat, this.motorMat, this.jointMat]) m.dispose();
    for (const g of this.extraGeo) g.dispose();
    for (const m of this.extraMat) m.dispose();
  }
}

/** 2D 版の Player と同じ使い方の 3D 再生部品 */
export class Player3D {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.speed = 1;
    this.loop = opts.loop ?? true;
    this.onUpdate = opts.onUpdate || (() => {});
    this.sims = [];
    this.views = [];
    this.entries = [];
    this.playing = false;
    this.acc = 0;
    this.holdFrames = 0;
    this.raf = 0;
    this.tick = this.tick.bind(this);
    this.stage = createStage(canvas);
    this.orbit = new OrbitCam(this.stage.camera);
    this.orbit.set(-0.5, 0.3, 2.6);
    attachOrbitInput(canvas, this.orbit, { onChange: () => this.draw() });
    // 左上の文字
    const parent = canvas.parentElement;
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    this.label = document.createElement('div');
    this.label.className = 'overlay-label';
    parent.appendChild(this.label);
    // スタートライン
    const line = new THREE.Mesh(
      new THREE.PlaneGeometry(0.02, 6),
      new THREE.MeshBasicMaterial({ color: COLORS3D.start, transparent: true, opacity: 0.8 }),
    );
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.002;
    this.startLine = line;
    this.stage.scene.add(line);
  }

  async load(entries) {
    await initPhysics();
    this.entries = entries;
    this.restart();
  }

  restart() {
    this.disposeSims();
    this.sims = this.entries.map((e) => new Simulation3D(e.creature, e.genome, e.options));
    const hex = (c, d) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? parseInt(c.slice(1), 16) : d);
    // solid の 2 体目（レース）は半透明にせず、横にずらして並べる（別々の世界なので重ならない）
    this.views = this.sims.map((s, i) => {
      const e = this.entries[i];
      const v = new CreatureView(this.stage.scene, s.built, {
        color: i === 0 || e.solid ? hex(e.color, COLORS3D.core) : COLORS3D.ghost,
        ghost: i > 0 && !e.solid,
        tint: s.built.opp || e.solid || e.versus ? 0.3 : 0,
        statics: i === 0,
      });
      if (i > 0 && e.solid) v.group.position.z = e.offsetZ || 0;
      return v;
    });
    // 対決の相手（ふだんはオレンジ）
    this.sims.forEach((s, i) => {
      if (s.built.opp) this.views.push(new CreatureView(this.stage.scene, s.built.opp, { color: hex(this.entries[i].oppColor, COLORS3D.ghost), tint: 0.3 }));
      // バトルロイヤルのほかの選手
      (s.built.others || []).forEach((b, k) => {
        this.views.push(new CreatureView(this.stage.scene, b, { color: hex((this.entries[i].royaleColors || [])[k + 1], COLORS3D.ghost), tint: 0.3, statics: false }));
      });
    });
    this.acc = 0;
    this.holdFrames = 0;
    if (this.sims[0]) {
      const c = this.sims[0].centerOfMass();
      // 生き物の大きさに合わせて、見る高さと距離を決める
      const ys = this.sims[0].built.bones.map((bn) => bn.body.translation().y + bn.localPos.y);
      const height = Math.max(0.3, Math.max(...ys) - Math.min(...ys) + 0.3);
      const two = this.sims[0].two || this.sims[0].royale; // 何体かが同じ土俵（中心を見る）
      this.orbit.target.set(two ? 0 : c.x, c.y, two ? 0 : c.z);
      this.orbit.dist = Math.max(2.4, height * 2.4);
      // 対決は土俵全体が見えるくらい離れる
      const arena = this.sims[0].built.arena;
      const s0 = this.sims[0];
      const ring = !arena ? 0 : s0.duel || s0.royale ? arena.ring : s0.football ? arena.football.F + arena.football.depth : contestSpan(arena);
      if (ring) this.orbit.dist = Math.max(this.orbit.dist, ring * 1.8);
      this.baseDist = this.orbit.dist;
      this.orbit.update();
      this.startLine.position.x = this.sims[0].startX;
      this.startLine.visible = !two; // 対決にスタートラインはない
    }
    this.draw();
    this.onUpdate(this);
  }

  disposeSims() {
    for (const v of this.views) v.dispose();
    for (const s of this.sims) s.dispose();
    this.views = [];
    this.sims = [];
  }

  clear() {
    this.entries = [];
    this.disposeSims();
    this.draw();
  }

  play() {
    if (this.playing) return;
    this.playing = true;
    this.raf = requestAnimationFrame(this.tick);
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  get done() {
    return this.sims.length > 0 && this.sims.every((s) => s.done);
  }

  tick() {
    if (!this.playing) return;
    if (this.sims.length) {
      if (this.done) {
        if (this.loop && ++this.holdFrames > 90) this.restart();
      } else {
        this.acc += this.speed;
        while (this.acc >= 1) {
          this.acc -= 1;
          for (const s of this.sims) s.step();
        }
      }
      this.draw();
      this.onUpdate(this);
    }
    this.raf = requestAnimationFrame(this.tick);
  }

  draw() {
    const main = this.sims[0];
    if (main) {
      for (const v of this.views) v.update();
      const c = main.centerOfMass();
      if (main.two) {
        // 対決は 2 体の真ん中を見る（サッカーはボールとの真ん中）
        const o = main.centerOfMass(main.built.opp.bodyList);
        c.x = (c.x + o.x) / 2;
        c.z = (c.z + o.z) / 2;
        if (main.football) {
          const b = main.built.props[0].body.translation();
          c.x = (c.x + b.x) / 2;
          c.z = (c.z + b.z) / 2;
        }
      } else if (main.royale) {
        c.x = 0; // バトルロイヤルは土俵の中心を見る
        c.z = 0;
      } else if (main.race && this.sims[1]) {
        // レースは 2 体の真ん中（2 体目は横にずらして描いている）
        const o = this.sims[1].centerOfMass();
        c.x = (c.x + o.x) / 2;
        c.z = (c.z + o.z + (this.entries[1].offsetZ || 0)) / 2;
        // 差が開いたら、2 体とも入るように引く
        const want = Math.max(this.baseDist || 2.4, Math.abs(main.centerOfMass().x - o.x) * 1.3 + 1);
        this.orbit.dist += (want - this.orbit.dist) * 0.05;
      }
      if (Number.isFinite(c.x)) {
        // カメラは主役の重心を追う
        const dx = (c.x - this.orbit.target.x) * 0.12;
        const dz = (c.z - this.orbit.target.z) * 0.12;
        this.orbit.target.x += dx;
        this.orbit.target.z += dz;
        this.orbit.target.y += (Math.max(0.2, c.y) - this.orbit.target.y) * 0.05;
        this.orbit.update();
        this.stage.follow(this.orbit.target);
      }
    }
    this.stage.render();
    this.label.innerHTML = main
      ? this.sims.map((s, i) => {
          const e = this.entries[i];
          const flags = [s.exploded ? '爆発' : '', s.coreTouched ? 'コア接地' : '', s.tracker.fellAt >= 0 ? '箱を落とした' : '', s.fell ? '落下' : '', s.duel ? duelText(s, e) : '', s.football ? footballText(s, e) : '', s.contest ? contestText(s, PHYSICS.dt, e) : '', s.royale ? royaleText(s) : '', s.race && s.tracker.finishAt >= 0 ? `ゴール ${(s.tracker.finishAt * PHYSICS.dt).toFixed(2)}秒` : '', s.dropped ? '荷物を落とした' : '', s.tracker.goalAt >= 0 ? 'ゴール' : ''].filter(Boolean).join('・');
          const color = i === 0 || e.solid ? e.color || '#338ced' : '#e76624';
          if (e.duelText || e.versus) return `<div><span class="dot" style="background:${color}"></span>${e.label || ''}　${s.time.toFixed(1)}秒${s.race ? `　${s.distance.toFixed(2)}m` : ''}${flags ? `（${flags}）` : ''}</div>`;
          return `<div><span class="dot" style="background:${color}"></span>${e.label || ''}　${s.time.toFixed(1)}秒　${OBJECTIVES[s.tracker.objective].short} ${s.score.toFixed(2)}${unitOf(s.tracker.objective)}${s.done ? `　${fitnessText(s)}` : ''}${flags ? `（${flags}）` : ''}</div>`;
        }).join('')
      : '<div class="muted">再生する個体がありません</div>';
  }
}
