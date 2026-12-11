// 3D 版のパラメータ。遺伝子・GA の設定は 2D 版（../config.js）と共通。

/** 座標の単位はメートル。y が上、x が前（進む向き）、z が左右 */
export const LIMITS3D = {
  maxBones: 30,
  maxNodes: 31,
  minBoneLength: 0.1, // m
  minWidth: 0.02, // m（骨の太さ＝カプセルの直径）
  maxWidth: 0.4,
  minDensity: 0.1,
  maxDensity: 10,
  snap: 0.05, // エディタのグリッド
};

export const PHYSICS3D = {
  dt: 1 / 60,
  gravity: -10,
  /** ソルバーの反復回数。少ないと関節がしなって体を支えられない */
  solverIterations: 8,
  internalPgsIterations: 4,
  friction: 1.0,
  groundFriction: 1.0,
  /** 密度 1 = 水と同じ 1000kg/m³ */
  densityScale: 1000,
  /**
   * 最大トルク = torqueFactor × g × (Σ(質量×長さ)（関節につながる骨）
   *                                + 体全体の質量 × つながる骨の長さの平均 × bodyWeightShare)
   */
  torqueFactor: 1.5,
  bodyWeightShare: 0.5,
  /** 位置モーター（トルクベース）。ばね定数 = 最大トルク × motorStiffness（/rad）、減衰も同様 */
  motorStiffness: 4,
  motorDamping: 0.3,
  spawnClearance: 0.01,
  maxSpeed: 60,
  /** 速すぎる状態がこのステップ数続いたら爆発とみなす（一瞬のはねは許す） */
  explodeSteps: 6,
  maxCoord: 2000,
  /** コアの接地とみなす距離(m) */
  touchDistance: 0.005,
};

/** 関節の軸（組み立てたときの向きで固定される） */
export const AXES = {
  z: { label: '前後に振る', vec: [0, 0, 1] },
  x: { label: '左右に振る', vec: [1, 0, 0] },
  y: { label: 'ひねる（水平に回す）', vec: [0, 1, 0] },
};
