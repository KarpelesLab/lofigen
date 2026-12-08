// Small, fast, seedable PRNG (mulberry32) plus helpers. Every random decision in
// the generator flows through one of these so a seed fully reproduces a mix.

export function hashSeed(...parts: (string | number)[]): number {
  let h = 2166136261 >>> 0
  for (const p of parts) {
    const s = String(p)
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    h ^= 0x9e3779b9
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  }
  return (h ^ (h >>> 13)) >>> 0
}

export class Rng {
  private s: number
  constructor(seed: number) {
    this.s = seed >>> 0 || 0x6d2b79f5
  }
  /** uniform [0,1) */
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next()
  }
  int(lo: number, hiExclusive: number): number {
    return lo + Math.floor(this.next() * (hiExclusive - lo))
  }
  chance(p: number): boolean {
    return this.next() < p
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)]
  }
  /** pick from {item: weight} or [item, weight][] */
  weighted<T>(items: readonly (readonly [T, number])[]): T {
    let total = 0
    for (const [, w] of items) total += Math.max(0, w)
    if (total <= 0) return items[0][0]
    let r = this.next() * total
    for (const [it, w] of items) {
      r -= Math.max(0, w)
      if (r <= 0) return it
    }
    return items[items.length - 1][0]
  }
  normal(mean = 0, sd = 1): number {
    const u = 1 - this.next()
    const v = this.next()
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
  }
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1))
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
    return arr
  }
  /** derive an independent stream */
  fork(label: string | number): Rng {
    return new Rng(hashSeed(this.s, label))
  }
}
