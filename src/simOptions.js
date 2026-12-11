// 進化の設定（目標・筋力・環境・試行時間）を、保存やファイルから読み込んだときに整える。
// 知らない目標や、その次元では使えない目標（2D の平均台など）は既定値に戻す。

import { SIM_DEFAULTS, STRENGTH_RANGE } from './config.js';
import { objectivesFor } from './objectives.js';
import { envOf } from './environments.js';

export function cleanSimOptions(raw, dim) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const duration = Number(o.duration);
  const strength = Number(o.strength);
  return {
    duration: Number.isFinite(duration) && duration > 0 ? Math.min(60, duration) : SIM_DEFAULTS.duration,
    objective: objectivesFor(dim).includes(o.objective) ? o.objective : SIM_DEFAULTS.objective,
    strength: Number.isFinite(strength)
      ? Math.min(STRENGTH_RANGE.max, Math.max(STRENGTH_RANGE.min, strength))
      : SIM_DEFAULTS.strength,
    env: envOf(o).key,
  };
}
