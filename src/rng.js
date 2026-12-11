// シード付き乱数（sfc32）。同じシードなら同じ列を返す。

function hashSeed(seed) {
  // 数値・文字列どちらのシードも 32bit に畳み込む（xmur3）
  const str = String(seed);
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

export class Rng {
  constructor(seed = 1) {
    const s = hashSeed(seed);
    this.a = s();
    this.b = s();
    this.c = s();
    this.d = s();
    for (let i = 0; i < 15; i++) this.nextUint32();
  }

  nextUint32() {
    let { a, b, c, d } = this;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    this.a = a; this.b = b; this.c = c; this.d = d;
    return t >>> 0;
  }

  /** [0, 1) */
  next() {
    return this.nextUint32() / 4294967296;
  }

  /** [min, max) */
  range(min, max) {
    return min + (max - min) * this.next();
  }

  /** 0..n-1 の整数 */
  int(n) {
    return Math.floor(this.next() * n);
  }

  chance(p) {
    return this.next() < p;
  }

  getState() {
    return [this.a, this.b, this.c, this.d];
  }

  setState([a, b, c, d]) {
    this.a = a; this.b = b; this.c = c; this.d = d;
  }
}
