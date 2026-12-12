// 目標の説明用の小さな図（SVG）。標準的な大きさの四つ足を仮に置いて、地形や物を描く。

import { arenaFor, footballArena } from '../arena.js';
import { OBJECTIVES } from '../objectives.js';
import { isContest, contestArena } from '../contest.js';

const SIZE = { front: 0.5, length: 1, height: 0.8, width: 0.5, core: { x: 0, z: 0, top: 0.68, length: 1, width: 0.16 } };

const C = {
  ground: '#2a3038',
  line: '#5a6470',
  fixture: '#4a525c',
  prop: '#e5b93b',
  body: '#338ced',
  leg: '#c9d1d9',
  arrow: '#0aac23',
};

const f = (v) => Number(v.toFixed(3));

function rect(o, fill, extra = '') {
  const deg = ((o.angle || 0) * 180) / Math.PI;
  return `<rect x="${f(-o.w / 2)}" y="${f(-o.h / 2)}" width="${f(o.w)}" height="${f(o.h)}" fill="${fill}" ${extra}
    transform="translate(${f(o.x)} ${f(o.y)}) rotate(${f(deg)})"/>`;
}

function creature(base, body = C.body) {
  const y = base + 0.6;
  const legs = [-0.45, -0.3, 0.3, 0.45]
    .map((x, i) => `<line x1="${x}" y1="${f(y)}" x2="${x + (i % 2 ? 0.08 : -0.08)}" y2="${f(base)}" stroke="${C.leg}" stroke-width="0.07" stroke-linecap="round"/>`)
    .join('');
  return `${legs}<line x1="-0.5" y1="${f(y)}" x2="0.5" y2="${f(y)}" stroke="${body}" stroke-width="0.16" stroke-linecap="round"/>`;
}

function arrow(x1, y1, x2, y2) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const h = 0.18;
  const p = (da) => `${f(x2 - h * Math.cos(a + da))},${f(y2 - h * Math.sin(a + da))}`;
  return `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${C.arrow}" stroke-width="0.05"/>
    <polygon points="${f(x2)},${f(y2)} ${p(0.45)} ${p(-0.45)}" fill="${C.arrow}"/>`;
}

/** 目標の図の SVG 文字列 */
export function goalDiagram(objective) {
  const arena = objective === 'football' ? footballArena(SIZE.length, SIZE.height, '2d')
    : isContest(objective) ? contestArena(objective, SIZE.length, SIZE.height, '2d') : arenaFor(objective, SIZE, '2d');
  const base = (arena && arena.base) || 0;
  // 高台のコースでも全体が入るよう、縦横比 8:3 のまま広げる
  const y1 = Math.max(2.75, base + 1.6);
  const span = Math.max(8, ((y1 + 0.25) * 8) / 3);
  const two = objective === 'duel' || objective === 'football' || isContest(objective);
  const left = two ? -span / 2 : -1; // 対決は土俵の中心を真ん中に
  const VIEW = { x0: left, x1: left + span, y0: -0.25, y1 };
  const parts = [];
  // 地面（高台のコースでは溝の底）
  parts.push(`<rect x="${VIEW.x0}" y="-1" width="${VIEW.x1 - VIEW.x0}" height="1" fill="${C.ground}"/>`);
  parts.push(`<line x1="${VIEW.x0}" y1="0" x2="${VIEW.x1}" y2="0" stroke="${C.line}" stroke-width="0.03"/>`);
  if (arena) {
    for (const t of arena.terrain) {
      if (t.x - t.w / 2 > VIEW.x1 + 2 || t.x + t.w / 2 < VIEW.x0 - 2) continue;
      parts.push(rect(t, C.ground, `stroke="${C.line}" stroke-width="0.03"`));
    }
    // 揺れる床：傾けた姿で描く（板ごとに向きが違う）
    for (const t of arena.swings || []) {
      if (t.x - t.w / 2 > VIEW.x1 + 2) continue;
      parts.push(rect({ ...t, angle: t.amp * Math.sin(t.phase) * 2 }, C.ground, `stroke="${C.line}" stroke-width="0.03"`));
    }
    for (const o of arena.fixtures) parts.push(rect(o, C.fixture, `stroke="${C.leg}" stroke-width="0.03"${o.glass ? ' opacity="0.7"' : ''}`));
    for (const p of arena.props) {
      parts.push(p.kind === 'ball'
        ? `<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(p.r)}" fill="${C.prop}"/>`
        : rect(p, C.prop));
    }
  }
  // 起き上がりはさかさまの姿
  if (objective === 'football') {
    // 両端のゴール（線を越えたら得点）と、ボールをはさんだ 2 体
    const { F, r } = arena.football;
    const h = Math.max(0.6, r * 5);
    for (const sd of [-1, 1]) parts.push(`<polyline points="${f(sd * F)},0 ${f(sd * F)},${f(h)} ${f(sd * (F + 0.4))},${f(h)}" fill="none" stroke="${C.line}" stroke-width="0.06"/>`);
    parts.push(`<g transform="translate(-1.05 0)">${creature(0)}</g>`, `<g transform="translate(1.05 0) scale(-1 1)">${creature(0, '#e76624')}</g>`);
  } else if (objective === 'tug') {
    // 背中合わせで、コアどうしを綱でつなぐ
    parts.push(`<line x1="-0.9" y1="0.6" x2="0.9" y2="0.6" stroke="#d8c08a" stroke-width="0.05"/>`,
      `<g transform="translate(-1.4 0) scale(-1 1)">${creature(0)}</g>`, `<g transform="translate(1.4 0)">${creature(0, '#e76624')}</g>`);
  } else if (objective === 'hill') {
    const x = arena.gap + 0.5;
    parts.push(`<g transform="translate(${f(-x)} 0)">${creature(0)}</g>`, `<g transform="translate(${f(x)} 0) scale(-1 1)">${creature(0, '#e76624')}</g>`);
  } else if (objective === 'territory') {
    const x = arena.gap + 0.5;
    parts.push(`<g transform="translate(${f(-x)} 0)">${creature(0)}</g>`, `<g transform="translate(${f(x)} 0) scale(-1 1)">${creature(0, '#e76624')}</g>`);
  } else if (objective === 'duel') {
    parts.push(`<g transform="translate(-0.65 0)">${creature(0)}</g>`, `<g transform="translate(0.65 0) scale(-1 1)">${creature(0, '#e76624')}</g>`);
  } else {
    parts.push(objective === 'rightup'
      ? `<g transform="translate(0 ${f(base + 0.7)}) scale(1 -1)">${creature(0)}</g>`
      : creature(base));
  }
  for (const m of objective === 'football' ? [] : (arena && arena.markers) || []) {
    parts.push(`<line x1="${f(m.x)}" y1="0" x2="${f(m.x)}" y2="1.3" stroke="${C.prop}" stroke-width="0.04"/>
      <polygon points="${f(m.x)},1.3 ${f(m.x + 0.4)},1.15 ${f(m.x)},1.0" fill="${C.prop}"/>`);
  }
  // 何を競うかの矢印
  const y = base + 1.1;
  switch (objective) {
    case 'roam': parts.push(arrow(0, y, 1.6, y), arrow(0, y, -0.9, y)); break;
    case 'jump': parts.push(arrow(0, base + 1, 0, base + 2.2)); break;
    case 'longjump': {
      parts.push(`<path d="M 0.8 ${f(base + 1.1)} Q 2 ${f(base + 2.3)} 3.2 ${f(base + 1.1)}" fill="none" stroke="${C.arrow}" stroke-width="0.05"/>`, arrow(3.1, base + 1.25, 3.2, base + 1.1));
      break;
    }
    case 'stand': parts.push(arrow(0.8, base + 0.2, 0.8, base + 1.6)); break;
    case 'topple': parts.push(arrow(arena.props[0].x, arena.props[0].y + 0.5, arena.props[0].x + 0.6, 0.25)); break;
    case 'duel': parts.push(arrow(-0.2, 1.1, 1.6, 1.1)); break;
    case 'football': parts.push(arrow(0.1, 1.2, arena.football.F - 0.1, 1.2)); break;
    case 'tug': parts.push(arrow(-0.3, 1.2, -1.6, 1.2)); break;
    case 'hill': parts.push(arrow(-arena.gap - 0.3, 1.1, -0.2, arena.hill.h + 0.9)); break;
    case 'territory': parts.push(arrow(-arena.props[1].x, 0.7, arena.props[1].x + 0.6, 0.7)); break;
    case 'backward': parts.push(arrow(0.3, y, -0.95, y)); break;
    case 'spin': {
      const r = 0.45;
      parts.push(`<path d="M ${f(r)} ${f(y)} A ${r} ${r * 0.4} 0 1 1 ${f(-r)} ${f(y)}" fill="none" stroke="${C.arrow}" stroke-width="0.05"/>`,
        arrow(-r + 0.05, y + 0.12, -r, y));
      break;
    }
    case 'stop': parts.push(arrow(0.8, y, arena.target - 0.1, y)); break;
    case 'rightup': {
      const r = 0.7;
      parts.push(`<path d="M ${f(-r)} ${f(base + 0.3)} A ${r} ${r} 0 0 1 ${f(r)} ${f(base + 0.3)}" fill="none" stroke="${C.arrow}" stroke-width="0.05"/>`,
        arrow(r - 0.05, base + 0.4, r, base + 0.3));
      break;
    }
    case 'kickup': {
      const b = arena.props[0];
      parts.push(arrow(b.x, b.y + b.r + 0.1, b.x + 0.2, b.y + 1.8));
      break;
    }
    case 'sumo': case 'carry': case 'carry2': {
      const b = arena.props[0];
      parts.push(arrow(b.x, b.y + b.h / 2 + 0.25, b.x + 1.6, b.y + b.h / 2 + 0.25));
      break;
    }
    case 'fetch': {
      const b = arena.props[0];
      parts.push(arrow(b.x, b.y + 0.6, -0.6, b.y + 0.6));
      break;
    }
    case 'goal': {
      const b = arena.props[0];
      const g = arena.goal;
      parts.push(arrow(b.x + 0.1, b.y + 0.2, (g.x0 + g.x1) / 2, g.y1 * 0.6));
      break;
    }
    case 'soccer': parts.push(arrow(arena.props[0].x, arena.props[0].y + 0.5, arena.props[0].x + 2, arena.props[0].y + 0.5)); break;
    default: parts.push(arrow(0.8, y, 2.6, y));
  }
  const W = VIEW.x1 - VIEW.x0;
  const H = VIEW.y1 - VIEW.y0;
  return `<svg class="goal-diagram" viewBox="0 0 ${W} ${H}" role="img" aria-label="${OBJECTIVES[objective].label}の図">
    <g transform="translate(${-VIEW.x0} ${VIEW.y1}) scale(1 -1)">${parts.join('')}</g></svg>`;
}
