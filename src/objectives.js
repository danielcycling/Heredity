// 進化の目標（適応度の決め方）。2D/3D 共通。
// 体の形や動き方には口を出さず、重心(COM)や置いた物の動きだけで決める。
// arena: true の目標は地形や物を置く（src/arena.js）。unit は表示用。

import { CONTESTS, CONTEST_KEYS, isContest, contestState, contestUpdate, contestScore } from './contest.js';

/**
 * 再生ラベルの「→ 適応度」の部分（終わってから）。進化のグラフの値と同じ。
 * 得点と違うときは理由（コア接地の減点・爆発）も添える
 */
export function fitnessText(s) {
  if (!s.done) return '';
  const p = s.options.corePenalty;
  const why = s.exploded ? '（爆発で 0）' : s.coreTouched && s.score > 0 && p !== 1 ? `（コア接地で ×${p}）` : '';
  return `→ 適応度 ${s.fitness.toFixed(2)}${why}`;
}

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
  backward: {
    group: 'body',
    label: '後ろ歩き',
    short: '後退',
    help: '試行終了時に、重心が後ろ（左）へ進んだ距離。',
  },
  spin: {
    group: 'body',
    label: '回転',
    short: '回転',
    unit: '回',
    help: 'コアの向きが、その場で何回転したか（向きを変えた量の差し引き）。2D では宙返り、3D では水平方向の回転を数える。',
  },
  stop: {
    group: 'body',
    label: 'ゴール地点で止まる',
    short: '得点',
    unit: '点',
    arena: true,
    help: '前方の旗の位置（体長の 3 倍ほど先）に、最後の 1 秒間とどまる。旗との平均の距離が近いほど高得点（0〜10 点）。',
  },
  rightup: {
    group: 'body',
    label: '起き上がり',
    short: '得点',
    unit: '点',
    arena: true,
    help: '上下さかさまの姿勢から始める。最後の 1 秒間、コアが元の向き（起きた姿勢）にどれだけ近いか（0〜10 点）。この目標ではコアが地面に着いても終わらない。',
  },
  efficient: {
    group: 'body',
    label: '省エネ歩行',
    short: '効率',
    help: '前進距離 ÷（1 ＋ モーターが使ったエネルギー ÷ 体を自分の高さまで持ち上げるエネルギー）。少ない力で遠くへ進むほど高い。',
  },
  smooth: {
    group: 'body',
    label: '静かに歩く',
    short: '得点',
    help: '前進距離 − 重心が上下に動いた量の合計。跳ねずに滑らかに進むほど高い。',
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
  tilt: {
    group: 'terrain',
    label: '揺れる床',
    short: '距離',
    arena: true,
    help: '前方の床が板ごとにシーソーのように揺れる（先へ行くほど大きく、最後は ±25°）。前へ進んだ距離。',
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
  kickup: {
    group: 'object',
    label: 'ボール蹴り上げ',
    short: 'ボールの高さ',
    arena: true,
    help: '目の前の軽いボールを、どれだけ高く上げられたか（ボールの中心の最高到達点 − はじめの高さ）。',
  },
  sumo: {
    group: 'object',
    label: '押し相撲',
    short: '箱',
    arena: true,
    help: '目の前の、体重の半分の重さの箱を前へ押した距離。',
  },
  fetch: {
    group: 'object',
    label: 'ボールを持ち帰る',
    short: '得点',
    unit: '点',
    arena: true,
    help: '少し先のボールを手前（後ろ）へ運ぶ。ボールが戻った距離(m) ＋ ボールにどれだけ近づけたか(0〜1)。',
  },
  goal: {
    group: 'object',
    label: 'シュート',
    short: '得点',
    unit: '点',
    arena: true,
    help: '目の前のボールを前方のゴールに入れる。入れば 10〜20 点（早いほど高い）。入らなければ、ボールがゴールにどれだけ近づいたかで 0〜10 点。',
  },
  dominoes: {
    group: 'object',
    label: 'ドミノ倒し',
    short: '倒した数',
    unit: '枚',
    arena: true,
    help: '前方に並んだ 12 枚のドミノを何枚倒せたか（45° 傾けば 1 枚、それ未満は傾きに応じた端数）。間隔はだんだん広がり、後半は連鎖しない。',
  },
  carry: {
    group: 'object',
    label: '荷物運び',
    short: '距離',
    arena: true,
    help: 'コアの上に乗せた荷物（体重の 15%）を落とさずに、前へ進んだ距離。荷物が地面に着いたらそこで終わり。',
  },
  carry2: {
    group: 'object',
    label: '2 段の荷物運び',
    short: '距離',
    arena: true,
    help: 'コアの上に荷物を 2 段に積む（下は体重の 15%、上は 8%）。どちらも落とさずに前へ進んだ距離。どちらかが地面に着いたらそこで終わり。上の荷物は固定されていないので、揺らすと落ちる。',
  },
  longjump: {
    group: 'body',
    label: '幅跳び',
    short: '跳んだ距離',
    help: '体のどこも地面に触れていない間（1 回の跳躍）に、重心が前へ進んだ距離。その一番長いもの。助走してから跳ぶと伸びる。着地する前に試行が終わった跳躍は数えない。',
  },
};

/** 対決で勝負がついたあと、相手がどこまで飛ぶかを見る時間(秒) */
export const DUEL_FOLLOW = 1.5;

// 2 体で対決（同じ体どうし。相手は世代ごとに選ぶ）
OBJECTIVES.duel = {
  group: 'versus',
  label: '押し出し相撲',
  short: '得点',
  unit: '点',
  arena: true,
  help: '2 体が土俵で向かい合う。相手を土俵（円）の外へ出すか、相手のコアを地面に着けたら勝ち。勝てば 10〜20 点（早いほど高い）に、相手を土俵の外へ飛ばした距離の点（土俵の半径 1 つぶんで 10 点、上限なし。勝負がついたあと 1.5 秒の間に一番遠くまで行った位置で測る）を足す。負ければその負の値。時間切れなら、相手より中心に近いほど 0〜±5 点。相手は、下で形と強さを選ぶ練習相手の CPU と、集団から選んだ 3 体（同じ体。これまでの最強・前の世代の最強・抽選）。その平均が適応度になる。',
};

// サッカー（2 体とボール。相手は押し出し相撲と同じく練習相手の CPU と集団から選ぶ）
OBJECTIVES.football = {
  group: 'versus',
  label: 'サッカー',
  short: '得点',
  unit: '点',
  arena: true,
  help: '2 体がボールをはさんで向かい合う。ボールを相手のゴール（右端）に入れたら 1 点で、全員とボールを最初の位置に戻して続ける。点数は 10 ×（得点 − 失点）に、ボールの平均の位置（相手ゴールの線で +5、自分のゴールの線で −5）を足したもの。相手は、下で形と強さを選ぶ練習相手の CPU と、集団から選んだ 3 体。その平均が適応度になる。',
};

// レース（④ 対戦だけで使う。進化は「前進距離」や地形の目標で）
OBJECTIVES.race = {
  group: 'versus',
  label: 'レース',
  short: '距離',
  versusOnly: true,
  arena: true,
  help: 'スタートから決まった距離（2D 15m・3D 5m）先のゴールまで走る。重心がゴールの線を越えた時刻で競う。',
};

// 綱引き・キング・オブ・ザ・ヒル・陣取り（src/contest.js）
for (const k of CONTEST_KEYS) {
  OBJECTIVES[k] = { group: 'versus', label: CONTESTS[k].label, short: '得点', unit: '点', arena: true, help: CONTESTS[k].help };
}

// 障害物レース（2 体同時。④ 対戦だけで使う）。同じ世界で同じコースを走り、ぶつかり合う
OBJECTIVES.crace = {
  group: 'versus',
  label: '障害物レース（2 体同時）',
  short: '距離',
  versusOnly: true,
  arena: true,
  help: 'レースと同じコースを、2 体が同じ世界で同時に走る（ぶつかり合う）。重心が自分のスタートから決まった距離を越えた時刻で競う。',
};

// バトルロイヤル（3〜4 体。④ 対戦だけで使う。src/royale.js）
OBJECTIVES.royale = {
  group: 'versus',
  label: 'バトルロイヤル',
  short: '順位の点',
  unit: '点',
  versusOnly: true,
  arena: true,
  help: '3〜4 体が 1 つの土俵で同時に戦う。土俵の外へ出るか、コアが地面に着いたら脱落。最後まで残った方が上の順位。',
};

/** 2 体で戦う目標（相手の一覧 opponents を使う） */
export const VERSUS = ['duel', 'football', ...CONTEST_KEYS];

/** サッカーの得点の表示（例「2 − 1」）。entry.footballText で名前を付けられる */
export function footballText(sim, entry = {}) {
  const g = sim.tracker.goals;
  const n = entry.footballText || {};
  return `${n.a ? n.a + ' ' : ''}${g.a} − ${g.b}${n.b ? ' ' + n.b : ''}`;
}

/** 対決の結果の表示。entry.duelText で言い換えられる（対戦画面では「青の勝ち」など） */
export function duelText(sim, entry = {}) {
  const t = { win: '勝ち', lose: '負け', draw: '引き分け', ...(entry.duelText || {}) };
  const how = { out: '押し出し', down: '転倒' }[sim.tracker.duelHow];
  const r = t[sim.tracker.duelResult] || '';
  return r && how ? `${r}・${how}` : r;
}

export const GROUPS = [
  { key: 'body', label: '体の動き' },
  { key: 'terrain', label: '地形' },
  { key: 'object', label: '物' },
  { key: 'versus', label: '対決' },
];

/** その次元（'2d' / '3d'）の進化で選べる目標（対戦だけで使う目標は除く） */
export const objectivesFor = (dim) => OBJECTIVE_KEYS.filter((k) => (!OBJECTIVES[k].only || OBJECTIVES[k].only === dim) && !OBJECTIVES[k].versusOnly);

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
   * update() の env: { props: [{x,y,z,tilt}], reach: 体から props[0] までの最短距離,
   *   heading: コアの向き(rad), upright: コアの起き具合(-1〜1), work: モーターの仕事の累計(J), eref: 基準のエネルギー(J) }
   */
  constructor(objective, start, totalSteps, arena = null) {
    this.objective = OBJECTIVES[objective] ? objective : DEFAULT_OBJECTIVE;
    this.arena = arena;
    this.prop0 = null; // props[0] の開始位置
    this.reach0 = null;
    this.minReach = Infinity;
    this.fellAt = -1; // 箱が落ちたステップ
    this.goalAt = -1; // ゴールに入ったステップ
    this.maxPropRise = 0;
    this.goalDist0 = null;
    this.minGoalDist = Infinity;
    this.maxTilts = [];
    this.duelAt = -1; // 勝負がついたステップ
    this.duelResult = null; // 'win' | 'lose' | 'draw'
    this.duelEdge = 0;
    this.duelHow = null; // 'out'（押し出し）| 'down'（転倒）
    this.duelFar = 0; // 負けた側が土俵の中心から一番遠くまで行った距離（勝負がついたあとも DUEL_FOLLOW 秒測る）
    this.finishAt = -1; // レース：ゴールしたステップ
    this.goals = { a: 0, b: 0 }; // サッカー：得点（a が自分）
    this.goalLog = []; // サッカー：[{ step, side }]
    this.flightX = null; // 幅跳び：跳んだときの重心の x（宙にいる間）
    this.flightSteps = 0;
    this.bestFlight = 0; // 幅跳び：一番長い跳躍
    this.ballSum = 0; // サッカー：ボールの位置の合計（平均を点数に使う）
    this.turn = 0; // 向きの変化の合計（rad、符号つき）
    this.heading = null;
    this.vertical = 0; // 重心の上下の移動量の合計
    this.tail = []; // 最後の 1 秒間の記録（止まる・起き上がり）
    this.work = 0;
    this.eref = 1;
    this.start = { x: start.x, y: start.y, z: start.z || 0 };
    this.totalSteps = totalSteps;
    this.steps = 0;
    this.maxRise = 0;
    this.sumRise = 0;
    this.last = this.start;
    this.contest = isContest(this.objective) ? contestState() : null; // 綱引き・ヒル・陣取り
  }

  update(com, env) {
    this.steps++;
    if (this.contest && env) contestUpdate(this.contest, this.objective, env.contest, this.arena, this.steps);
    // 幅跳び：体が地面から離れた位置から、次に着いた位置まで（2 ステップ以上宙にいたときだけ）
    if (env && env.air !== undefined) {
      if (env.air) {
        if (this.flightX === null) this.flightX = com.x;
        this.flightSteps++;
      } else {
        if (this.flightX !== null && this.flightSteps >= 2) this.bestFlight = Math.max(this.bestFlight, com.x - this.flightX);
        this.flightX = null;
        this.flightSteps = 0;
      }
    }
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
      this.maxPropRise = Math.max(this.maxPropRise, p.y - this.prop0.y);
      env.props.forEach((q, i) => {
        this.maxTilts[i] = Math.max(this.maxTilts[i] || 0, q.tilt || 0);
      });
      const g = this.arena && this.arena.goal;
      if (g) {
        const inside = p.x > g.x0 && p.x < g.x1 && p.y < g.y1 && Math.abs(p.z || 0) < g.d / 2;
        if (inside && this.goalAt < 0) this.goalAt = this.steps;
        const dist = Math.hypot(Math.max(0, g.x0 - p.x), p.z || 0);
        if (this.goalDist0 === null) this.goalDist0 = dist;
        this.minGoalDist = Math.min(this.minGoalDist, dist);
      }
    }
    // 勝負がついたあと（追い打ちの時間）：負けた側が土俵の中心から一番遠くまで行った距離
    if (env && env.duel && this.duelAt >= 0 && this.duelResult !== 'draw') {
      const loser = this.duelResult === 'win' ? env.duel.b : env.duel.a;
      this.duelFar = Math.max(this.duelFar, loser.d);
    }
    if (env && env.duel && this.duelAt < 0) {
      const R = this.arena.ring;
      const { a, b } = env.duel;
      const aLose = a.d > R || a.down;
      const bLose = b.d > R || b.down;
      if (aLose || bLose) {
        this.duelAt = this.steps;
        this.duelResult = aLose && bLose ? 'draw' : bLose ? 'win' : 'lose';
        // 決まり手：負けた側が土俵の外に出たか（押し出し）、コアが地面に着いたか（転倒）
        const loser = bLose ? b : a;
        this.duelHow = aLose && bLose ? null : loser.d > R ? 'out' : 'down';
        this.duelFar = aLose && bLose ? 0 : loser.d;
      }
      // 時間切れのときの判定用：相手より中心に近いほど有利
      this.duelEdge = Math.max(-1, Math.min(1, (b.d - a.d) / R));
    }
    if (env && Number.isFinite(env.heading)) {
      if (this.heading !== null) this.turn += Math.atan2(Math.sin(env.heading - this.heading), Math.cos(env.heading - this.heading));
      this.heading = env.heading;
    }
    if (env && Number.isFinite(env.work)) {
      this.work = env.work;
      this.eref = env.eref || 1;
    }
    if (this.arena && this.arena.finish != null && this.finishAt < 0 && com.x - this.start.x >= this.arena.finish) {
      this.finishAt = this.steps;
    }
    if (env && Number.isFinite(env.ball)) this.ballSum += env.ball;
    this.vertical += Math.abs(com.y - this.last.y);
    if (this.objective === 'stop' || this.objective === 'rightup') {
      const tailSteps = Math.round(this.totalSteps / 10) || 1; // 10 秒の試行なら最後の 1 秒
      const v = this.objective === 'stop'
        ? Math.hypot(com.x - this.arena.target, (com.z || 0) - this.start.z)
        : env && Number.isFinite(env.upright) ? env.upright : -1;
      this.tailLast = v;
      if (this.steps > this.totalSteps - tailSteps) this.tail.push(v);
    }
    this.last = { x: com.x, y: com.y, z: com.z || 0 };
    const rise = com.y - this.start.y;
    if (rise > this.maxRise) this.maxRise = rise;
    this.sumRise += rise;
  }

  /** サッカー：得点を記録する（side: 'a' 自分 | 'b' 相手） */
  addGoal(side) {
    this.goals[side]++;
    this.goalLog.push({ step: this.steps, side });
  }

  /** サッカー：ボールの平均の位置（相手ゴールの線で 1、自分のゴールの線で −1） */
  get ballMean() {
    const F = this.arena && this.arena.football ? this.arena.football.F : 1;
    return this.steps ? Math.max(-1, Math.min(1, this.ballSum / this.steps / F)) : 0;
  }

  /** 相手を土俵の外へ飛ばした距離の点（半径 1 つぶんで 10 点） */
  get duelFlyScore() {
    const R = this.arena && this.arena.ring;
    return R ? (10 * Math.max(0, this.duelFar - R)) / R : 0;
  }

  /** 相手を土俵の外へ飛ばした距離(m) */
  get duelFly() {
    const R = this.arena && this.arena.ring;
    return R ? Math.max(0, this.duelFar - R) : 0;
  }

  get score() {
    const s = this.start;
    const p = this.last;
    switch (this.objective) {
      case 'roam':
        return Math.hypot(p.x - s.x, p.z - s.z);
      case 'jump':
        return this.maxRise;
      case 'longjump':
        return this.bestFlight;
      case 'stand':
        return this.sumRise / Math.max(1, this.totalSteps);
      case 'topple': {
        if (this.fellAt >= 0) return 10 + 10 * (1 - this.fellAt / Math.max(1, this.totalSteps));
        if (this.reach0 === null || this.reach0 <= 0) return 0;
        const closer = 1 - this.minReach / this.reach0;
        return 9.99 * Math.min(1, Math.max(0, closer));
      }
      case 'soccer':
      case 'sumo':
        return this.prop0 && this.propNow ? this.propNow.x - this.prop0.x : 0;
      case 'kickup':
        return this.maxPropRise;
      case 'fetch': {
        if (!this.prop0 || !this.propNow) return 0;
        const approach = this.reach0 > 0 ? Math.min(1, Math.max(0, 1 - this.minReach / this.reach0)) : 0;
        return approach + (this.prop0.x - this.propNow.x);
      }
      case 'goal': {
        if (this.goalAt >= 0) return 10 + 10 * (1 - this.goalAt / Math.max(1, this.totalSteps));
        if (!(this.goalDist0 > 0)) return 0;
        return 9.99 * Math.min(1, Math.max(0, 1 - this.minGoalDist / this.goalDist0));
      }
      case 'duel': {
        if (this.duelAt < 0 || this.duelResult === 'draw') return this.duelAt < 0 ? 5 * this.duelEdge : 0;
        // 勝ち：10 + 早さ 0〜10 + 相手を土俵の外へ飛ばした距離（土俵の半径 1 つぶんで 10 点。上限なし）
        const v = 10 + 10 * Math.max(0, 1 - this.duelAt / Math.max(1, this.totalSteps)) + this.duelFlyScore;
        return this.duelResult === 'win' ? v : -v;
      }
      case 'tug':
      case 'hill':
      case 'territory':
        return contestScore(this.contest, this.objective, this.totalSteps);
      case 'football':
        return 10 * (this.goals.a - this.goals.b) + 5 * this.ballMean;
      case 'race':
      case 'crace':
        // ゴールしたら ゴールの距離 ×（1 ＋ 残り時間の割合）。早いほど高い。ゴールしなければ進んだ距離
        if (this.finishAt >= 0) return this.arena.finish * (2 - this.finishAt / Math.max(1, this.totalSteps));
        return p.x - s.x;
      case 'backward':
        return s.x - p.x;
      case 'spin':
        return Math.abs(this.turn) / (2 * Math.PI);
      case 'stop': {
        if (this.tailLast === undefined) return 0;
        // 途中で終わったときは最後の位置で数える
        const err = this.tail.length ? this.tail.reduce((a, b) => a + b, 0) / this.tail.length : this.tailLast;
        const D = Math.max(1e-6, this.arena.target - s.x);
        return 10 * Math.max(0, 1 - err / D);
      }
      case 'rightup': {
        if (this.tailLast === undefined) return 0;
        const up = this.tail.length ? this.tail.reduce((a, b) => a + b, 0) / this.tail.length : this.tailLast;
        return 10 * Math.max(0, (1 + up) / 2);
      }
      case 'efficient':
        return (p.x - s.x) / (1 + this.work / Math.max(1e-6, this.eref));
      case 'smooth':
        return p.x - s.x - this.vertical;
      case 'dominoes':
        return this.maxTilts.reduce((sum, t) => sum + Math.min(1, t / (Math.PI / 4)), 0);
      default:
        return p.x - s.x;
    }
  }
}
