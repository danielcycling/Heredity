// サンプルの生き物。座標は px（y は下向き、0 付近が地面のつもり）。

import { normalize } from './model/creature.js';

const raw = [
  {
    name: '四つ足',
    nodes: [
      { id: 'n1', x: -70, y: -90 },
      { id: 'n2', x: 70, y: -90 },
      { id: 'n3', x: -80, y: -45 },
      { id: 'n4', x: -70, y: 0 },
      { id: 'n5', x: 60, y: -45 },
      { id: 'n6', x: 70, y: 0 },
      { id: 'n7', x: 110, y: -120 },
    ],
    bones: [
      { id: 'b1', from: 'n1', to: 'n2', width: 14, density: 1 },
      { id: 'b2', from: 'n1', to: 'n3', width: 8, density: 1 },
      { id: 'b3', from: 'n3', to: 'n4', width: 6, density: 1 },
      { id: 'b4', from: 'n2', to: 'n5', width: 8, density: 1 },
      { id: 'b5', from: 'n5', to: 'n6', width: 6, density: 1 },
      { id: 'b6', from: 'n2', to: 'n7', width: 6, density: 1 },
    ],
    joints: [
      { node: 'n1', boneA: 'b1', boneB: 'b2', motor: true, lower: -60, upper: 60 },
      { node: 'n3', boneA: 'b2', boneB: 'b3', motor: true, lower: -50, upper: 50 },
      { node: 'n2', boneA: 'b1', boneB: 'b4', motor: true, lower: -60, upper: 60 },
      { node: 'n5', boneA: 'b4', boneB: 'b5', motor: true, lower: -50, upper: 50 },
      { node: 'n2', boneA: 'b1', boneB: 'b6', motor: false, lower: -20, upper: 20 },
    ],
    core: 'b1',
  },
  {
    name: 'シャクトリムシ',
    nodes: [
      { id: 'n1', x: -110, y: 0 },
      { id: 'n2', x: -60, y: -55 },
      { id: 'n3', x: 60, y: -55 },
      { id: 'n4', x: 110, y: 0 },
    ],
    bones: [
      { id: 'b1', from: 'n1', to: 'n2', width: 8, density: 1 },
      { id: 'b2', from: 'n2', to: 'n3', width: 10, density: 1 },
      { id: 'b3', from: 'n3', to: 'n4', width: 8, density: 1 },
    ],
    joints: [
      { node: 'n2', boneA: 'b1', boneB: 'b2', motor: true, lower: -70, upper: 70 },
      { node: 'n3', boneA: 'b2', boneB: 'b3', motor: true, lower: -70, upper: 70 },
    ],
    core: 'b2',
  },
  {
    name: '三本足',
    nodes: [
      { id: 'n1', x: -60, y: -80 },
      { id: 'n2', x: 60, y: -80 },
      { id: 'n3', x: 0, y: -80 },
      { id: 'n4', x: -90, y: 0 },
      { id: 'n5', x: 0, y: 0 },
      { id: 'n6', x: 90, y: 0 },
    ],
    bones: [
      { id: 'b1', from: 'n1', to: 'n3', width: 12, density: 1 },
      { id: 'b2', from: 'n3', to: 'n2', width: 12, density: 1 },
      { id: 'b3', from: 'n1', to: 'n4', width: 7, density: 1 },
      { id: 'b4', from: 'n3', to: 'n5', width: 7, density: 1 },
      { id: 'b5', from: 'n2', to: 'n6', width: 7, density: 1 },
    ],
    joints: [
      { node: 'n1', boneA: 'b1', boneB: 'b3', motor: true, lower: -60, upper: 60 },
      { node: 'n3', boneA: 'b1', boneB: 'b2', motor: false, lower: -10, upper: 10 },
      { node: 'n3', boneA: 'b1', boneB: 'b4', motor: true, lower: -60, upper: 60 },
      { node: 'n2', boneA: 'b2', boneB: 'b5', motor: true, lower: -60, upper: 60 },
    ],
    core: 'b1',
  },
];

export const SAMPLES = raw.map((c) => normalize(c));

export function getSample(i = 0) {
  return JSON.parse(JSON.stringify(SAMPLES[i]));
}
