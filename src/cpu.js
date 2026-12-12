// CPU：こちらで用意した押し出し相撲の選手。2D / 3D 共通の扱い。
//
// いくつかの「形」があり、形ごとに強さ（弱・中・強）を持つ。いちばん強い「最強」は特別な形が 1 体だけ持つ。
// 体と遺伝子は src/cpuData.js（2D）と src/3d/cpuData3d.js（3D）にある。どれもエディタで作れる体、
// 遺伝子の範囲（GENE_RANGES）、筋力の範囲（×0.2〜×3）の中に収まっていて、
// ユーザーの進化でも同じものに届きうる（特別な力や、作れない体は使っていない）。
//
//  - 弱：その形が大きく手足を振るだけ（進化させていない）
//  - 中：その形を押し出し相撲で少しだけ進化させたもの
//  - 強：その形を押し出し相撲で長く進化させたもの
//  - 最強：重い体（密度・太さ・筋力を上限まで使う）を、ほかの候補と戦わせて育てたもの
//
// データの形：{ [形の id]: { name, creature, levels: { weak|mid|strong|max: { strength, genome } } } }
// CPU の id は「形:強さ」（例 'guard:mid'）。進化の「練習相手」と、④ 対戦の組み込みの選手に使う。

import { GENES_PER_JOINT } from './config.js';

export const CPU_LEVELS = [
  { id: 'weak', label: '弱' },
  { id: 'mid', label: '中' },
  { id: 'strong', label: '強' },
  { id: 'max', label: '最強' },
];
const LEVEL_IDS = CPU_LEVELS.map((l) => l.id);
export const levelLabel = (level) => (CPU_LEVELS.find((l) => l.id === level) || CPU_LEVELS[1]).label;

/** 形の一覧 [{ id, name, levels: ['weak', ...] }]（データの順） */
export function cpuShapes(data) {
  return Object.entries(data || {}).map(([id, s]) => ({ id, name: s.name, levels: LEVEL_IDS.filter((l) => s.levels[l]) }));
}

/** 既定の練習相手：最初の形の「中」 */
export function defaultCpuId(data) {
  const s = cpuShapes(data)[0];
  return s ? `${s.id}:${s.levels.includes('mid') ? 'mid' : s.levels[0]}` : 'guard:mid';
}

/**
 * id を { shape, level } にする。知らない id は既定に戻す。
 * 古い保存の 'weak' / 'mid' / 'strong' / 'max'（形のない強さだけ）は、その強さを持つ最初の形にする
 */
export function parseCpuId(data, id) {
  const shapes = cpuShapes(data);
  if (typeof id === 'string') {
    const [shape, level] = id.includes(':') ? id.split(':') : [null, id];
    const s = shape ? shapes.find((x) => x.id === shape) : shapes.find((x) => x.levels.includes(level));
    if (s && s.levels.includes(level)) return { shape: s.id, level };
  }
  const [shape, level] = defaultCpuId(data).split(':');
  return { shape, level };
}

/** 2D・3D どちらにもある既定の練習相手 */
export const DEFAULT_CPU = 'guard:mid';

export const cpuIdOk = (id) => typeof id === 'string' && /^([a-z0-9_]+:)?(weak|mid|strong|max)$/.test(id);

export function cpuName(data, id) {
  const { shape, level } = parseCpuId(data, id);
  const s = data && data[shape];
  return `CPU ${s ? s.name : ''}（${levelLabel(level)}）`;
}

/** 練習相手として使う形 { genome, creature, strength }（評価の opponents にそのまま入れられる） */
export function cpuOpponent(data, id) {
  const { shape, level } = parseCpuId(data, id);
  const s = data && data[shape];
  const d = s && s.levels[level];
  return d ? { genome: d.genome, creature: s.creature, strength: d.strength } : null;
}

/** すべての CPU（形の順、形の中は弱→強） */
export function cpuList(data) {
  return cpuShapes(data).flatMap((s) => s.levels.map((level) => {
    const id = `${s.id}:${level}`;
    const d = data[s.id].levels[level];
    return { id, shape: s.id, shapeName: s.name, level, name: cpuName(data, id), creature: data[s.id].creature, genome: d.genome, strength: d.strength };
  }));
}

/** ④ 対戦の組み込みの選手（消せない・名前を変えられない） */
export function cpuFighters(data) {
  return cpuList(data).map((c) => ({
    name: c.name,
    creature: c.creature,
    genome: c.genome,
    strength: c.strength,
    objective: 'duel',
    env: 'normal',
    builtin: true,
    cpu: c.id,
    shape: c.shape,
    level: c.level,
  }));
}

/** データの確認（テスト用）：遺伝子の長さ */
export function cpuGenomeOk(d, motorCount) {
  return Array.isArray(d.genome) && d.genome.length === motorCount * GENES_PER_JOINT && d.genome.every(Number.isFinite);
}
