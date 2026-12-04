// Deterministic PRNG (mulberry32). State is a single uint32 stored in GameState.

export function seedToState(seed: number): number {
  // Mix the seed so that nearby seeds produce dissimilar streams.
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** Returns [float in [0,1), nextState]. */
export function nextFloat(state: number): [number, number] {
  let a = (state + 0x6d2b79f5) >>> 0;
  const next = a;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const f = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  a = next;
  return [f, a];
}

/** Small helper bound to a mutable holder so engine code can call rng.int(n). */
export class Rng {
  constructor(public state: number) {}
  float(): number {
    const [f, s] = nextFloat(this.state);
    this.state = s;
    return f;
  }
  /** Integer in [0, n). */
  int(n: number): number {
    if (n <= 0) return 0;
    return Math.floor(this.float() * n);
  }
  pick<T>(arr: readonly T[]): T {
    return arr[this.int(arr.length)];
  }
  shuffle<T>(arr: T[]): T[] {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
}
