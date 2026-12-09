// Adaptive staircase (knobs) and round-robin (flavors). Pure state transitions,
// so the page can persist them and speculatively prepare the next trial.
import type { FlavorTest, KnobTest } from './tests'

export type Pick = 'lo' | 'hi' | 'same'

/** knob staircase, in octaves of the multiplier (0 = ×1) */
export interface Stair {
  c: number
  s: number
  trials: { lo: number; hi: number; pick: Pick; subject: string }[]
  lastDir: number
  reversals: number
}

export const MAX_TRIALS = 8
/** below this half-spacing (×1.07 either side) the pair is about one just-noticeable step */
export const MIN_STEP = 0.1
const MAX_SAMES = 3

export const stairInit = (t: KnobTest): Stair => ({ c: 0, s: t.step0, trials: [], lastDir: 0, reversals: 0 })

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const r3 = (x: number) => Math.round(x * 1000) / 1000

/** the two values (octaves) to compare next: centred on the estimate, shifted inside the range */
export function stairPair(t: KnobTest, st: Stair): [number, number] {
  let lo = st.c - st.s
  let hi = st.c + st.s
  if (lo < t.min) [lo, hi] = [t.min, Math.min(t.max, t.min + 2 * st.s)]
  if (hi > t.max) [lo, hi] = [Math.max(t.min, t.max - 2 * st.s), t.max]
  return [r3(lo), r3(hi)]
}

/**
 * Move to the preferred value; halve the step when the direction reverses
 * (the preference lies between the last two choices). "Same" means the pair
 * straddles the preferred value (or the knob barely matters): stay, narrow.
 */
export function stairChoose(t: KnobTest, st: Stair, pick: Pick, subject: string): Stair {
  const [lo, hi] = stairPair(t, st)
  const n: Stair = { ...st, trials: [...st.trials, { lo, hi, pick, subject }] }
  if (pick === 'same') {
    n.c = r3((lo + hi) / 2)
    n.s = r3(st.s * 0.6)
    return n
  }
  const dir = pick === 'hi' ? 1 : -1
  if (st.lastDir && dir !== st.lastDir) {
    n.reversals++
    n.s = r3(st.s * 0.5)
  }
  n.lastDir = dir
  n.c = clamp(pick === 'hi' ? hi : lo, t.min, t.max)
  return n
}

export function stairDone(st: Stair): boolean {
  return st.trials.length >= MAX_TRIALS || st.s < MIN_STEP || st.trials.filter((x) => x.pick === 'same').length >= MAX_SAMES
}

export interface KnobResult {
  multiplier: number
  /** 0..1: how decided and how settled the listener was */
  confidence: number
  trials: number
  /** the last pair compared (multipliers), i.e. the uncertainty band */
  band: [number, number]
  status: 'converged' | 'partial' | 'skipped' | 'untested'
  atLimit?: 'low' | 'high'
  heardOn: string[]
}

const mult = (o: number) => Math.round(2 ** o * 100) / 100

export function stairResult(t: KnobTest, st: Stair | undefined, skipped: boolean): KnobResult {
  const trials = st?.trials.length ?? 0
  if (!st || !trials)
    return { multiplier: 1, confidence: 0, trials: 0, band: [1, 1], status: skipped ? 'skipped' : 'untested', heardOn: [] }
  const decisive = st.trials.filter((x) => x.pick !== 'same').length
  const converged = stairDone(st)
  const [lo, hi] = stairPair(t, st)
  // decided choices, enough of them, and a step that got small (or kept agreeing)
  const conf = (decisive / trials) * Math.min(1, trials / 5) * (converged ? 1 : 0.75)
  const r: KnobResult = {
    multiplier: mult(st.c),
    confidence: Math.round(conf * 100) / 100,
    trials,
    band: [mult(lo), mult(hi)],
    status: converged ? 'converged' : skipped ? 'skipped' : 'partial',
    heardOn: [...new Set(st.trials.map((x) => x.subject))],
  }
  if (st.c <= t.min + 1e-6) r.atLimit = 'low'
  if (st.c >= t.max - 1e-6) r.atLimit = 'high'
  return r
}

// ---------------------------------------------------------------- flavors

export interface Round {
  /** every pair of flavors once, in a shuffled order and orientation */
  pairs: [number, number][]
  idx: number
  /** 1 per win, 0.5 each for "same" */
  score: number[]
  trials: { a: number; b: number; pick: Pick; subject: string }[]
}

export function roundInit(t: FlavorTest, rand: () => number): Round {
  const n = t.names.length
  const pairs: [number, number][] = []
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) pairs.push(rand() < 0.5 ? [i, j] : [j, i])
  for (let i = pairs.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[pairs[i], pairs[j]] = [pairs[j], pairs[i]]
  }
  return { pairs, idx: 0, score: new Array(n).fill(0), trials: [] }
}

/** 'lo' = the pair's first flavor, 'hi' = the second */
export function roundChoose(r: Round, pick: Pick, subject: string): Round {
  const [a, b] = r.pairs[r.idx]
  const score = [...r.score]
  if (pick === 'lo') score[a] += 1
  else if (pick === 'hi') score[b] += 1
  else {
    score[a] += 0.5
    score[b] += 0.5
  }
  return { ...r, idx: r.idx + 1, score, trials: [...r.trials, { a, b, pick, subject }] }
}

export const roundDone = (r: Round) => r.idx >= r.pairs.length

export interface FlavorResult {
  best: string | null
  /** flavor -> share of its comparisons won (0..1) */
  scores: Record<string, number>
  confidence: number
  trials: number
  status: 'done' | 'partial' | 'skipped' | 'untested'
}

export function roundResult(t: FlavorTest, r: Round | undefined, skipped: boolean): FlavorResult {
  const trials = r?.trials.length ?? 0
  if (!r || !trials) return { best: null, scores: {}, confidence: 0, trials: 0, status: skipped ? 'skipped' : 'untested' }
  const played = new Array(t.names.length).fill(0)
  for (const x of r.trials) {
    played[x.a]++
    played[x.b]++
  }
  const share = r.score.map((s, i) => (played[i] ? s / played[i] : 0))
  const order = share.map((_, i) => i).sort((a, b) => share[b] - share[a])
  const scores: Record<string, number> = {}
  for (const i of order) scores[t.names[i]] = Math.round(share[i] * 100) / 100
  const gap = share[order[0]] - (share[order[1]] ?? 0)
  return {
    best: gap > 0 ? t.names[order[0]] : null,
    scores,
    confidence: Math.round(gap * Math.min(1, trials / r.pairs.length) * 100) / 100,
    trials,
    status: roundDone(r) ? 'done' : skipped ? 'skipped' : 'partial',
  }
}
