// 環境（どの目標とも組み合わせられる）。2D/3D 共通。
//   gravity: 重力の倍率（モーターの強さは通常の重力のまま計算するので、低重力では相対的に力持ちになる）
//   drag   : 流れに引きずられる強さ(1/s)。毎ステップ 体重 × drag ×（流れの速さ − 速度）の力がかかる
//   flow   : 流れの速さ(m/s、x 方向。前が +)
//   angularDrag: 回転の減衰(1/s)
//   friction: 地面（と地形）と体の間の摩擦の倍率（氷の上は 0.06 倍）

export const ENVIRONMENTS = {
  normal: { label: '通常', help: '' },
  lowgrav: { label: '低重力（0.3G）', gravity: 0.3, help: '重力が 0.3 倍。跳ぶと長く宙に浮く。' },
  highgrav: { label: '高重力（1.8G）', gravity: 1.8, help: '重力が 1.8 倍。体を支えるだけで精一杯になりやすい。' },
  water: { label: '水中', gravity: 0.3, drag: 2, angularDrag: 2, help: '浮力で重力が 0.3 倍、水の抵抗で速く動くほどブレーキがかかる。' },
  headwind: { label: '向かい風', drag: 0.4, flow: -3, help: '前から秒速 3m の風（止まっていると体重の約 1 割の力で後ろへ押される）。' },
  tailwind: { label: '追い風', drag: 0.4, flow: 3, help: '後ろから秒速 3m の風。' },
  ice: { label: '氷の上', friction: 0.06, help: '地面がつるつる（摩擦が 0.06 倍）。足をかけて押しても滑りやすい。' },
};

export const ENV_KEYS = Object.keys(ENVIRONMENTS);
export const DEFAULT_ENV = 'normal';

/** simOptions から環境の設定を取り出す（既定値を補う） */
export function envOf(options) {
  const key = options && ENVIRONMENTS[options.env] ? options.env : DEFAULT_ENV;
  const e = ENVIRONMENTS[key];
  return { key, gravity: e.gravity ?? 1, drag: e.drag ?? 0, flow: e.flow ?? 0, angularDrag: e.angularDrag ?? 0, friction: e.friction ?? 1 };
}
