// CPU：こちらで用意した押し出し相撲の選手（弱・中・強・最強）。2D / 3D 共通の扱い。
//
// 体と遺伝子は src/cpuData.js（2D）と src/3d/cpuData3d.js（3D）にある。どれもエディタで作れる体、
// 遺伝子の範囲（GENE_RANGES）、筋力の範囲（×0.2〜×3）の中に収まっていて、
// ユーザーの進化でも同じものに届きうる（特別な力や、作れない体は使っていない）。
//
//  - 弱：サンプルの四つ足が、大きく手足を振るだけ（進化させていない）
//  - 中：サンプルの四つ足を、押し出し相撲で少しだけ進化させたもの
//  - 強：サンプルの四つ足を、押し出し相撲で長く進化させたもの
//  - 最強：体から考えた重い選手（密度・太さ・筋力を上限まで使う）を、ほかの CPU や候補と戦わせて育てたもの
//
// 進化の「練習相手」と、④ 対戦の組み込みの選手に使う。

import { GENES_PER_JOINT } from './config.js';

export const CPU_LEVELS = [
  { id: 'weak', label: '弱' },
  { id: 'mid', label: '中' },
  { id: 'strong', label: '強' },
  { id: 'max', label: '最強' },
];
export const DEFAULT_CPU = 'mid';
const IDS = CPU_LEVELS.map((l) => l.id);

export const isCpuId = (id) => IDS.includes(id);
export const cpuName = (id) => `CPU（${(CPU_LEVELS.find((l) => l.id === id) || CPU_LEVELS[1]).label}）`;

/** 練習相手として使う形 { genome, creature, strength }（評価の opponents にそのまま入れられる） */
export function cpuOpponent(data, id) {
  const d = data && data[isCpuId(id) ? id : DEFAULT_CPU];
  return d ? { genome: d.genome, creature: d.creature, strength: d.strength } : null;
}

/** ④ 対戦の組み込みの選手（消せない・名前を変えられない） */
export function cpuFighters(data) {
  return CPU_LEVELS.filter((l) => data && data[l.id]).map((l) => {
    const d = data[l.id];
    return {
      name: cpuName(l.id),
      creature: d.creature,
      genome: d.genome,
      strength: d.strength,
      objective: 'duel',
      env: 'normal',
      builtin: true,
      cpu: l.id,
    };
  });
}

/** データの確認（テスト用）：遺伝子の長さ */
export function cpuGenomeOk(d, motorCount) {
  return Array.isArray(d.genome) && d.genome.length === motorCount * GENES_PER_JOINT && d.genome.every(Number.isFinite);
}
