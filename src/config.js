// パラメータ一式。UI から変更できるものは GA_DEFAULTS / SIM_DEFAULTS に置く。

/** エディタ座標(px) → 物理座標(m) の倍率。50px = 1m */
export const SCALE = 0.02;

export const LIMITS = {
  maxBones: 30,
  maxNodes: 31,
  minBoneLength: 15, // px。これ未満は物理が不安定になる
  minWidth: 2,
  maxWidth: 40,
  minDensity: 0.1,
  maxDensity: 10,
};

export const PHYSICS = {
  dt: 1 / 60,
  velocityIterations: 8,
  positionIterations: 3,
  gravity: -10,
  friction: 0.9,
  groundFriction: 0.9,
  /** 最大トルク = torqueFactor × g × Σ(質量×長さ)（関節につながる骨） */
  torqueFactor: 1.2,
  /** P 制御の比例ゲイン（rad/s per rad） */
  kp: 12,
  /** モーター速度の上限 rad/s */
  maxMotorSpeed: 12,
  /** 配置時、最下点を地面からどれだけ浮かせるか(m) */
  spawnClearance: 0.01,
  /** 爆発判定 */
  maxSpeed: 60, // m/s
  /** 速すぎる状態がこのステップ数続いたら爆発とみなす（一瞬のはねは許す） */
  explodeSteps: 6,
  maxCoord: 2000, // m
};

/** 遺伝子 1 関節ぶんの範囲。[振幅A, 周期T, 位相φ] */
export const GENE_RANGES = [
  { name: 'A', min: 0, max: 1, wrap: false },
  { name: 'T', min: 0.3, max: 2.0, wrap: false },
  { name: 'phi', min: 0, max: Math.PI * 2, wrap: true },
];
export const GENES_PER_JOINT = GENE_RANGES.length;

export const SIM_DEFAULTS = {
  duration: 10, // 秒（600 ステップ）
  corePenalty: 0.5, // コア接地時に得点に掛ける倍率
  objective: 'distance', // 進化の目標（src/objectives.js）
  strength: 1, // 筋力の倍率。モーターの最大トルクに掛ける
  env: 'normal', // 環境（src/environments.js）
};

/** 筋力スライダーの範囲 */
export const STRENGTH_RANGE = { min: 0.2, max: 3, step: 0.05 };

export const GA_DEFAULTS = {
  populationSize: 100,
  eliteCount: 5,
  tournamentSize: 3,
  mutationRate: 0.1,
  mutationStrength: 0.1, // 範囲に対する割合（±）
  seed: 12345,
};

export function defaultWorkerCount() {
  const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2;
  return Math.max(1, cores - 1);
}
