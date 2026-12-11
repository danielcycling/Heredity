// 進化の目標（適応度の決め方）。2D/3D 共通。
// 体の形や動き方には口を出さず、重心(COM)や置いた物の動きだけで決める。
// arena: true の目標は地形や物を置く（src/arena.js）。unit は表示用。

export const OBJECTIVES = {
  distance: {
    group: 'body',
    label: '前進距離',
    short: '距離',
    help: '試行終了時に、重心が前（右）へ進んだ距離。',
  },
  roam: {
    group: 'body',
    label: '移動距離（向き自由）',
    short: '移動',
    help: '試行終了時に、重心が水平方向にどれだけ離れたか。後ろや横でもよい。',
  },
  jump: {
    group: 'body',
    label: '跳躍の高さ',
    short: '最高到達',
    help: '試行中に重心がいちばん高く上がったときの、開始時からの上昇量。',
  },
  stand: {
    group: 'body',
    label: '背伸び（重心の平均の高さ）',
    short: '平均の高さ',
    help: '試行時間全体で平均した、開始時からの重心の高さ。途中で終わった残りの時間は 0 として数える。',
  },
  topple: {
    group: 'object',
    label: '箱落とし',
    short: '得点',
    unit: '点',
    arena: true,
    help: '前方の台の上の箱を、できるだけ早く落とす。落とせば 10〜20 点（早いほど高い）。落とせなければ、箱にいちばん近づけた度合いで 0〜10 点。',
  },
  soccer: {
    group: 'object',
    label: 'ボール運び',
    short: 'ボール',
    arena: true,
    help: '前方に置いたボールを、前（右）へどれだけ運べたか。',
  },
  stairs: {
    group: 'terrain',
    label: '階段のぼり',
    short: '距離',
    arena: true,
    help: '前方の上り階段（体の大きさに合わせた段差）を越えて、重心が前へ進んだ距離。',
  },
  hurdles: {
    group: 'terrain',
    label: 'ハードル走',
    short: '距離',
    arena: true,
    help: '一定間隔に並んだハードル（動かない板）を越えて、前へ進んだ距離。',
  },
  ceiling: {
    group: 'terrain',
    label: '低い天井くぐり',
    short: '距離',
    arena: true,
    help: '体の高さの 6 割ほどの天井が続く。かがむか這うかして前へ進んだ距離。',
  },
  gaps: {
    group: 'terrain',
    label: '溝飛び越え',
    short: '距離',
    arena: true,
    help: '高台のコースに、だんだん広くなる溝が並ぶ。前へ進んだ距離。溝に落ちたらそこで終わり。',
  },
  slope: {
    group: 'terrain',
    label: '坂のぼり',
    short: '距離',
    arena: true,
    help: '5° ずつ急になる上り坂（最後は 40°）。前へ進んだ距離。',
  },
  bumpy: {
    group: 'terrain',
    label: 'でこぼこ道',
    short: '距離',
    arena: true,
    help: '石が散らばった道。前へ進んだ距離。石の配置は毎回同じ。',
  },
  beam: {
    group: 'terrain',
    label: '平均台',
    short: '距離',
    arena: true,
    only: '3d',
    help: '高台から、体の幅より細い台の上を進む。前へ進んだ距離。落ちたらそこで終わり。',
  },
  dropoff: {
    group: 'terrain',
    label: '段差おり',
    short: '距離',
    arena: true,
    help: '高台から、体の高さの 4 割ずつの下り段差をおりて前へ進んだ距離。コアをぶつけないように。',
  },
};

export const GROUPS = [
  { key: 'body', label: '体の動き' },
  { key: 'terrain', label: '地形' },
  { key: 'object', label: '物' },
];

/** その次元（'2d' / '3d'）で選べる目標 */
export const objectivesFor = (dim) => OBJECTIVE_KEYS.filter((k) => !OBJECTIVES[k].only || OBJECTIVES[k].only === dim);

export const unitOf = (k) => (OBJECTIVES[k] && OBJECTIVES[k].unit) || 'm';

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
  /**
   * arena: arenaFor() の結果（物を置く目標のみ）
   * update() の env: { props: [{x,y,z}], reach: 体から props[0] までの最短距離 }
   */
  constructor(objective, start, totalSteps, arena = null) {
    this.objective = OBJECTIVES[objective] ? objective : DEFAULT_OBJECTIVE;
    this.arena = arena;
    this.prop0 = null; // props[0] の開始位置
    this.reach0 = null;
    this.minReach = Infinity;
    this.fellAt = -1; // 箱が落ちたステップ
    this.start = { x: start.x, y: start.y, z: start.z || 0 };
    this.totalSteps = totalSteps;
    this.steps = 0;
    this.maxRise = 0;
    this.sumRise = 0;
    this.last = this.start;
  }

  update(com, env) {
    this.steps++;
    if (env && env.props && env.props.length) {
      const p = env.props[0];
      if (!this.prop0) this.prop0 = { ...p };
      this.propNow = p;
      if (Number.isFinite(env.reach)) {
        if (this.reach0 === null) this.reach0 = env.reach;
        this.minReach = Math.min(this.minReach, env.reach);
      }
      if (this.objective === 'topple' && this.fellAt < 0 && this.arena && p.y < this.arena.boxFallY) {
        this.fellAt = this.steps;
      }
    }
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
      case 'topple': {
        if (this.fellAt >= 0) return 10 + 10 * (1 - this.fellAt / Math.max(1, this.totalSteps));
        if (this.reach0 === null || this.reach0 <= 0) return 0;
        const closer = 1 - this.minReach / this.reach0;
        return 9.99 * Math.min(1, Math.max(0, closer));
      }
      case 'soccer':
        return this.prop0 && this.propNow ? this.propNow.x - this.prop0.x : 0;
      default:
        return p.x - s.x;
    }
  }
}
