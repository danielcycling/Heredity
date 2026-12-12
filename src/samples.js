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
  // 人間：胴体（コア）・頭・前後の脚と腕（横から見ているので、左右の手足が前後に重なる）。
  // 2 本足だと前後に倒れやすいので、足を少し前後に開いて立たせる。足はかかと＋つま先の 2 本で、足首を足裏の途中に置く。
  // モーターは角度制限の真ん中（＝今の姿勢）を中心に振れるので、制限は今の姿勢のまわりに対称にしてある。
  // 決まったリズムで関節を振るだけなので、じっと立ち続けることはできない。倒れずに前へ進む動きを進化で探す
  {
    name: '人間',
    nodes: [
      { id: 'pelvis', x: 0, y: -95 },
      { id: 'neck', x: 0, y: -165 },
      { id: 'head', x: 0, y: -195 },
      // 前の脚
      { id: 'knee1', x: 12, y: -50 },
      { id: 'ankle1', x: 20, y: -5 },
      { id: 'toe1', x: 45, y: -5 },
      { id: 'heel1', x: 4, y: -5 },
      // 後ろの脚
      { id: 'knee2', x: -12, y: -50 },
      { id: 'ankle2', x: -20, y: -5 },
      { id: 'toe2', x: 5, y: -5 },
      { id: 'heel2', x: -36, y: -5 },
      // 前の腕・後ろの腕
      { id: 'elbow1', x: 8, y: -131 },
      { id: 'hand1', x: 18, y: -101 },
      { id: 'elbow2', x: -8, y: -131 },
      { id: 'hand2', x: -18, y: -101 },
    ],
    bones: [
      { id: 'spine', from: 'pelvis', to: 'neck', width: 16, density: 1 },
      { id: 'head', from: 'neck', to: 'head', width: 18, density: 1 },
      { id: 'thigh1', from: 'pelvis', to: 'knee1', width: 9, density: 1 },
      { id: 'shin1', from: 'knee1', to: 'ankle1', width: 7, density: 1 },
      { id: 'foot1', from: 'ankle1', to: 'toe1', width: 5, density: 1 },
      { id: 'heelb1', from: 'ankle1', to: 'heel1', width: 5, density: 1 },
      { id: 'thigh2', from: 'pelvis', to: 'knee2', width: 9, density: 1 },
      { id: 'shin2', from: 'knee2', to: 'ankle2', width: 7, density: 1 },
      { id: 'foot2', from: 'ankle2', to: 'toe2', width: 5, density: 1 },
      { id: 'heelb2', from: 'ankle2', to: 'heel2', width: 5, density: 1 },
      { id: 'uarm1', from: 'neck', to: 'elbow1', width: 6, density: 1 },
      { id: 'farm1', from: 'elbow1', to: 'hand1', width: 5, density: 1 },
      { id: 'uarm2', from: 'neck', to: 'elbow2', width: 6, density: 1 },
      { id: 'farm2', from: 'elbow2', to: 'hand2', width: 5, density: 1 },
    ],
    joints: [
      { node: 'neck', boneA: 'spine', boneB: 'head', motor: false, lower: 0, upper: 0 },
      { node: 'pelvis', boneA: 'spine', boneB: 'thigh1', motor: true, lower: -50, upper: 50 },
      { node: 'knee1', boneA: 'thigh1', boneB: 'shin1', motor: true, lower: -40, upper: 40 },
      { node: 'ankle1', boneA: 'shin1', boneB: 'foot1', motor: true, lower: -30, upper: 30 },
      { node: 'ankle1', boneA: 'shin1', boneB: 'heelb1', motor: false, lower: 0, upper: 0 },
      { node: 'pelvis', boneA: 'spine', boneB: 'thigh2', motor: true, lower: -50, upper: 50 },
      { node: 'knee2', boneA: 'thigh2', boneB: 'shin2', motor: true, lower: -40, upper: 40 },
      { node: 'ankle2', boneA: 'shin2', boneB: 'foot2', motor: true, lower: -30, upper: 30 },
      { node: 'ankle2', boneA: 'shin2', boneB: 'heelb2', motor: false, lower: 0, upper: 0 },
      { node: 'neck', boneA: 'spine', boneB: 'uarm1', motor: true, lower: -70, upper: 70 },
      { node: 'elbow1', boneA: 'uarm1', boneB: 'farm1', motor: true, lower: -40, upper: 40 },
      { node: 'neck', boneA: 'spine', boneB: 'uarm2', motor: true, lower: -70, upper: 70 },
      { node: 'elbow2', boneA: 'uarm2', boneB: 'farm2', motor: true, lower: -40, upper: 40 },
    ],
    core: 'spine',
  },
];

export const SAMPLES = raw.map((c) => normalize(c));

export function getSample(i = 0) {
  return JSON.parse(JSON.stringify(SAMPLES[i]));
}
