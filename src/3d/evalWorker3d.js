// 3D 版の評価用 Worker。受信・送信の形は 2D 版（../worker/evalWorker.js）と同じ。

import { initPhysics, evaluate3dSync } from './physics3d.js';

const ready = initPhysics();

self.onmessage = async (e) => {
  const { jobId, creature, genomes, options, bouts } = e.data;
  try {
    await ready;
    if (bouts) {
      self.postMessage({ jobId, results: bouts.map((b) => evaluate3dSync(b.creature, b.genome, b.options)) });
      return;
    }
    const fitness = genomes.map((g) => evaluate3dSync(creature, g, options).fitness);
    self.postMessage({ jobId, fitness });
  } catch (err) {
    self.postMessage({ jobId, error: String(err && err.message ? err.message : err) });
  }
};
