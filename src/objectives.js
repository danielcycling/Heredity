// 進化の目標（適応度の決め方）。2D/3D 共通。
// どれも単位は m。重心(COM)の動きだけで決まり、体の形や動き方には口を出さない。

export const OBJECTIVES = {
  distance: {
    label: '前進距離',
    short: '距離',
    help: '試行終了時に、重心が前（右）へ進んだ距離。',
  },
  roam: {
    label: '移動距離（向き自由）',
    short: '移動',
    help: '試行終了時に、重心が水平方向にどれだけ離れたか。後ろや横でもよい。',
  },
  jump: {
    label: '跳躍の高さ',
    short: '最高到達',
    help: '試行中に重心がいちばん高く上がったときの、開始時からの上昇量。',
  },
  stand: {
    label: '背伸び（重心の平均の高さ）',
    short: '平均の高さ',
    help: '試行時間全体で平均した、開始時からの重心の高さ。途中で終わった残りの時間は 0 として数える。',
  },
};

export const OBJECTIVE_KEYS = Object.keys(OBJECTIVES);
export const DEFAULT_OBJECTIVE = 'distance';

export function objectiveOf(options) {
  const k = options && options.objective;
  return OBJECTIVES[k] ? k : DEFAULT_OBJECTIVE;
}

/**
 * 重心の軌跡から得点を出す。
 * start / update には { x, y, z? } を渡す（2D は z なし）。
 */
export class ScoreTracker {
  constructor(objective, start, totalSteps) {
    this.objective = OBJECTIVES[objective] ? objective : DEFAULT_OBJECTIVE;
    this.start = { x: start.x, y: start.y, z: start.z || 0 };
    this.totalSteps = totalSteps;
    this.steps = 0;
    this.maxRise = 0;
    this.sumRise = 0;
    this.last = this.start;
  }

  update(com) {
    this.steps++;
    this.last = { x: com.x, y: com.y, z: com.z || 0 };
    const rise = com.y - this.start.y;
    if (rise > this.maxRise) this.maxRise = rise;
    this.sumRise += rise;
  }

  /** 今の得点（試行途中でも呼べる） */
  get score() {
    const s = this.start;
    const p = this.last;
    switch (this.objective) {
      case 'roam':
        return Math.hypot(p.x - s.x, p.z - s.z);
      case 'jump':
        return this.maxRise;
      case 'stand':
        return this.sumRise / Math.max(1, this.totalSteps);
      default:
        return p.x - s.x;
    }
  }
}
