// Worker のプール。個体群を Worker の数に分けて並列に評価する。
// Worker が使えない環境ではメインスレッドで評価する。2D・3D 共通。
//
//   new EvalPool(size, { workerUrl, evaluate })
//     workerUrl: 評価用 Worker のスクリプト（module worker）
//     evaluate(creature, genome, options) → { fitness } またはその Promise（フォールバック用）

let jobCounter = 0;

export class EvalPool {
  constructor(size, { workerUrl, evaluate }) {
    this.size = Math.max(1, size | 0);
    this.evaluate = evaluate;
    this.workers = [];
    this.fallback = typeof Worker === 'undefined';
    if (!this.fallback) {
      try {
        for (let i = 0; i < this.size; i++) {
          this.workers.push(new Worker(workerUrl, { type: 'module' }));
        }
      } catch (err) {
        console.warn('Worker を起動できなかったのでメインスレッドで評価します', err);
        this.terminate();
        this.fallback = true;
      }
    }
  }

  /** @returns {Promise<number[]>} genomes と同じ順の適応度 */
  async evaluateAll(creature, genomes, options) {
    if (this.fallback || this.workers.length === 0) {
      const out = [];
      for (let i = 0; i < genomes.length; i++) {
        out.push((await this.evaluate(creature, genomes[i], options)).fitness);
        // UI を固めないよう、ときどき処理を返す
        if (i % 10 === 9) await new Promise((r) => setTimeout(r, 0));
      }
      return out;
    }
    const n = this.workers.length;
    const chunk = Math.ceil(genomes.length / n);
    const parts = [];
    for (let w = 0; w < n; w++) {
      const slice = genomes.slice(w * chunk, (w + 1) * chunk);
      if (slice.length === 0) continue;
      parts.push(this.run(this.workers[w], creature, slice, options));
    }
    const results = await Promise.all(parts);
    return results.flat();
  }

  /**
   * 対戦の取組をまとめて計算する。bouts: [{ creature, genome, options }]
   * @returns {Promise<object[]>} 各取組の result()（bouts と同じ順）
   */
  async runBouts(bouts) {
    if (this.fallback || this.workers.length === 0) {
      const out = [];
      for (const b of bouts) {
        out.push(await this.evaluate(b.creature, b.genome, b.options));
        await new Promise((r) => setTimeout(r, 0));
      }
      return out;
    }
    // 取組ごとの重さが違うので、少しずつ配る
    const out = new Array(bouts.length);
    let next = 0;
    const CHUNK = 2;
    const loop = async (worker) => {
      while (next < bouts.length) {
        const start = next;
        next += CHUNK;
        const slice = bouts.slice(start, start + CHUNK);
        const res = await this.post(worker, { bouts: slice }, 'results');
        res.forEach((r, k) => { out[start + k] = r; });
      }
    };
    await Promise.all(this.workers.map(loop));
    return out;
  }

  run(worker, creature, genomes, options) {
    return this.post(worker, { creature, genomes, options }, 'fitness');
  }

  post(worker, payload, field) {
    const jobId = ++jobCounter;
    return new Promise((resolve, reject) => {
      const onMessage = (e) => {
        if (e.data.jobId !== jobId) return;
        cleanup();
        if (e.data.error) reject(new Error(e.data.error));
        else resolve(e.data[field]);
      };
      const onError = (e) => {
        cleanup();
        reject(new Error(e.message || 'Worker でエラーが起きました'));
      };
      const cleanup = () => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.postMessage({ jobId, ...payload });
    });
  }

  terminate() {
    for (const w of this.workers) w.terminate();
    this.workers = [];
  }
}
