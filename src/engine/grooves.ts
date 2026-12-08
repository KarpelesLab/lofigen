// Pattern generators for the City Pop, Koto, Amapiano and Afrobeat styles: chord comping,
// bass lines and drum feels. composer.ts calls into these from the `default:`
// branches of its comp / bass line / drum feel switches, one bar at a time.
// Per-song pattern choices are drawn lazily from the part's Rng on first use
// (so they are deterministic) and cached against that Rng instance.
import type { DrumKind, NoteEv } from './composer'
import type { Rng } from './rng'
import { MODE_SCALES, chordPcs } from './theory'
import type { BassLine, CompStyle, DrumFeel, Section, SongPlan } from './types'

/** the parts of composer's per-bar context the grooves need */
export interface GBar {
  bi: number
  k: number
  sec: Section
  t0: number
  root: number
  q: string
  key: number
  voicing: number[]
  nextRoot: number
  last: boolean
  final: boolean
}

interface Common<B extends GBar> {
  plan: SongPlan
  b: B
  bars: B[]
  /** straight beat position in the bar -> seconds offset (with swing) */
  sw: (p: number) => number
  rng: Rng
}

export interface KeysCtx<B extends GBar = GBar> extends Common<B> {
  vel: number
  /** play the bar's voicing (or `notes`) as a chord, rolled by `strum` seconds */
  chord: (b: B, t: number, d: number, v: number, strum?: number, notes?: number[]) => void
  note: (e: NoteEv) => void
  /** a note for the second chord instrument (plan.keys2) */
  double: (e: NoteEv) => void
}

export interface BassCtx<B extends GBar = GBar> extends Common<B> {
  fade: number
  bassMidi: (pc: number) => number
  note: (e: NoteEv) => void
}

export interface DrumCtx<B extends GBar = GBar> extends Common<B> {
  put: (t: number, kind: DrumKind, v: number) => void
  /** the drum event list (to set a tom's playback rate after `put`) */
  events: { rate?: number }[]
  dense: boolean
  sparse: boolean
  bare: boolean
  dropout: boolean
  fillBar: boolean
}

const cache = new WeakMap<Rng, Map<string, unknown>>()
/** per-song state drawn on first use; `key` separates several states on one Rng */
function once<T>(rng: Rng, make: () => T, key = ''): T {
  let m = cache.get(rng)
  if (!m) cache.set(rng, (m = new Map()))
  if (!m.has(key)) m.set(key, make())
  return m.get(key) as T
}

const GUITARISH = ['cleangtr', 'guitar', 'koto']

// ================================================================ keys
export function grooveKeys<B extends GBar>(comp: CompStyle, c: KeysCtx<B>): void {
  if (comp === 'citypop') cityKeys(c)
  else if (comp === 'koto') kotoKeys(c)
  else if (comp === 'amapiano') amaKeys(c)
  else if (comp === 'afrobeat') afroKeys(c)
}

function cityKeys<B extends GBar>(c: KeysCtx<B>) {
  const { b, bars, sw, plan, vel, rng } = c
  const beat = plan.beat
  const st = once(rng, () => ({
    // 16th-step guitar cuts [step, accent]
    cuts: rng.pick([
      [[2, 1], [6, 1], [10, 1], [14, 1]],
      [[0, 1], [3, 0.8], [6, 1], [10, 1], [11, 0.7], [14, 1]],
      [[2, 1], [5, 0.8], [8, 0.9], [10, 1], [13, 0.8]],
      [[0, 0.9], [2, 1], [7, 0.8], [10, 1], [12, 0.7], [14, 1]],
    ] as [number, number][][]),
    ghosts: rng.chance(0.6),
    // electric piano pushes [beat, length in beats, accent]
    eps: rng.pick([
      [[0, 1.4, 1], [1.75, 0.4, 0.7], [2.5, 1.2, 0.9]],
      [[0, 0.6, 1], [0.75, 0.5, 0.75], [2, 1.4, 0.9]],
      [[0, 2.2, 1], [2.75, 0.6, 0.8]],
      [[0, 0.9, 1], [1.5, 0.4, 0.75], [2.25, 0.4, 0.7], [3, 0.6, 0.8]],
    ] as [number, number, number][][]),
  }))
  const nb = bars[b.bi + 1]
  const push = !b.last && !!nb && nb.root !== b.root && !nb.final
  if (GUITARISH.includes(plan.keys)) {
    const top = b.voicing.slice(-3)
    const hits = new Set(st.cuts.map(([s]) => s))
    for (const [s, a] of st.cuts) c.chord(b, b.t0 + sw(s / 4), 0.16 * beat, vel * a * rng.range(0.9, 1), 0.005, top)
    if (st.ghosts)
      for (let s = 1; s < 16; s += 2) if (!hits.has(s) && rng.chance(0.45)) c.chord(b, b.t0 + sw(s / 4), 0.05 * beat, vel * 0.3, 0.003, top.slice(-2))
    return
  }
  for (const [p, d, a] of st.eps) {
    if (push && p >= 3) continue
    c.chord(b, b.t0 + sw(p), (push ? Math.min(d, 3.4 - p) : d) * beat, vel * a, 0.008)
  }
  if (push) c.chord(nb, b.t0 + sw(3.5), 1.4 * beat, vel * 0.95, 0.008)
  // sparkly top-note pickup now and then
  if (rng.chance(0.25 * plan.complexity)) {
    const t = b.voicing[b.voicing.length - 1]
    c.note({ t: b.t0 + sw(3.25), m: t + 2, d: 0.2 * beat, v: vel * 0.45, pan: 0.4 })
    c.note({ t: b.t0 + sw(3.5), m: t, d: 0.4 * beat, v: vel * 0.5, pan: 0.4 })
  }
}

function kotoKeys<B extends GBar>(c: KeysCtx<B>) {
  const { b, sw, plan, vel, rng } = c
  const beat = plan.beat
  const st = once(rng, () => ({
    // single-string plucks after the opening roll: [beat, index into the ladder]
    pat: rng.pick([
      [[1, 3], [1.5, 4], [2.5, 2], [3, 3]],
      [[1, 2], [2, 4], [2.5, 3], [3.5, 1]],
      [[1.5, 3], [2, 5], [3, 4]],
      [[0.5, 2], [1, 3], [2, 4], [2.75, 5], [3, 3]],
    ] as [number, number][][]),
    up: rng.chance(0.5),
  }))
  // a ladder of chord tones over two octaves, starting low
  const pcs = b.voicing.map((m) => m % 12)
  const ladder: number[] = []
  for (let m = 50; m <= 86 && ladder.length < 9; m++) if (pcs.includes(m % 12)) ladder.push(m)
  const low = 43 + ((b.root - 7 + 12) % 12)
  // opening: low root + fifth, then a quick upward roll of the voicing
  if (b.k % 2 === 0 || b.sec.bars === 1 || rng.chance(0.3)) {
    c.note({ t: b.t0, m: low, d: 2 * beat, v: vel * 0.75, pan: -0.4 })
    c.note({ t: b.t0 + 0.015, m: low + 7, d: 2 * beat, v: vel * 0.55, pan: -0.3 })
  }
  c.chord(b, b.t0 + sw(0), 1.5 * beat, vel * 0.85, 0.045, ladder.slice(1, 4))
  const flip = !st.up && b.bi % 2 === 1
  for (const [p, i] of st.pat) {
    const j = Math.max(0, Math.min(ladder.length - 1, flip ? ladder.length - 1 - i : i))
    const m = ladder[j]
    c.note({ t: b.t0 + sw(p) + rng.normal(0, 0.006), m, d: 1.2 * beat, v: vel * rng.range(0.7, 0.9), pan: -0.4 + (0.8 * j) / ladder.length })
    // hiki-iro style grace: a quick neighbouring string just before
    if (rng.chance(0.12 * (1 + plan.complexity))) c.note({ t: b.t0 + sw(p) - 0.06, m: ladder[Math.max(0, j - 1)], d: 0.15, v: vel * 0.45, pan: 0 })
  }
  // section ends: a falling glissando-like run across the strings
  if (b.last && !b.final && rng.chance(0.55)) {
    const top = ladder.length - 1
    for (let i = 0; i < 6; i++) c.note({ t: b.t0 + sw(3 + i / 6), m: ladder[Math.max(0, top - i)], d: 0.5 * beat, v: vel * (0.75 - i * 0.06), pan: 0.4 - i * 0.12 })
  }
}

function amaKeys<B extends GBar>(c: KeysCtx<B>) {
  const { b, sw, plan, vel, rng } = c
  const beat = plan.beat
  const st = once(rng, () => ({
    // 2-bar piano patterns: [16th step over 2 bars, length in 16ths, accent]
    pat: rng.pick([
      [[0, 10, 1], [10, 4, 0.8], [22, 8, 0.85]],
      [[0, 5, 1], [6, 4, 0.85], [12, 6, 0.8], [22, 4, 0.75], [28, 4, 0.7]],
      [[3, 3, 0.9], [6, 8, 1], [19, 3, 0.85], [22, 8, 0.9]],
      [[0, 14, 1], [14, 2, 0.6], [16 + 6, 6, 0.85], [16 + 12, 4, 0.75]],
    ] as [number, number, number][][]),
    melody: rng.chance(0.5 + 0.3 * plan.complexity),
  }))
  const half = b.bi % 2
  for (const [s, len, a] of st.pat) {
    if ((s >= 16) !== (half === 1)) continue
    c.chord(b, b.t0 + sw((s % 16) / 4), (len / 4) * beat, vel * a, 0.012)
  }
  // a lonely high single-note answer (the "piano lick")
  if (st.melody && half === 1 && rng.chance(0.6)) {
    const top = b.voicing[b.voicing.length - 1]
    const pcs = chordPcs(b.root, b.q)
    const up = [top + 12, top + 10, top + 7].find((m) => pcs.includes(m % 12)) ?? top + 12
    c.note({ t: b.t0 + sw(3.5), m: Math.min(up, 88), d: 0.6 * beat, v: vel * 0.55, pan: 0.45 })
    c.note({ t: b.t0 + sw(3.75), m: Math.min(top + 12, 88), d: 0.8 * beat, v: vel * 0.5, pan: 0.45 })
  }
}

// ================================================================ bass
export function grooveBass<B extends GBar>(line: BassLine, c: BassCtx<B>): void {
  if (line === 'citypop') cityBass(c)
  else if (line === 'koto') kotoBass(c)
  else if (line === 'logdrum') logBass(c)
  else if (line === 'afrobeat') afroBass(c)
}

function cityBass(c: BassCtx) {
  const { b, sw, plan, rng, fade, bassMidi } = c
  const beat = plan.beat
  // [beat, length in beats, velocity, interval]; 'a' = approach note into the next chord
  const pat = once(rng, () =>
    rng.pick([
      [[0, 0.7, 1, 0], [0.75, 0.2, 0.95, 12], [1.5, 0.4, 0.8, 0], [2.5, 0.4, 0.85, 7], [3.25, 0.2, 0.95, 12], [3.75, 0.2, 0.75, 'a']],
      [[0, 0.45, 1, 0], [0.5, 0.2, 0.6, 0], [1, 0.2, 0.95, 12], [1.75, 0.6, 0.85, 0], [2.75, 0.2, 0.95, 12], [3, 0.4, 0.8, 7], [3.75, 0.2, 0.75, 'a']],
      [[0, 1.2, 1, 0], [1.5, 0.2, 0.95, 12], [2, 0.4, 0.8, 0], [2.5, 0.4, 0.8, 7], [3, 0.4, 0.85, 10], [3.5, 0.4, 0.75, 'a']],
    ] as [number, number, number, number | 'a'][][]),
  )
  const bm = bassMidi(b.root)
  const pcs = chordPcs(b.root, b.q)
  const nm = bassMidi(b.nextRoot)
  for (const [o, d, v, iv] of pat) {
    let m: number
    if (iv === 'a') {
      if (b.nextRoot === b.root) m = bm + 7
      else {
        const near = [nm - 12, nm, nm + 12].reduce((x, y) => (Math.abs(y - bm) < Math.abs(x - bm) ? y : x))
        m = near + (near > bm ? -1 : 1)
      }
    } else m = bm + (iv === 10 && !pcs.includes((b.root + 10) % 12) ? 7 : iv)
    c.note({ t: b.t0 + sw(o), m, d: d * beat, v: v * fade * rng.range(0.9, 1) })
  }
}

function kotoBass(c: BassCtx) {
  const { b, bars, sw, plan, rng, fade, bassMidi } = c
  const beat = plan.beat
  const bm = bassMidi(b.root)
  const prev = bars[b.bi - 1]
  const changed = !prev || prev.root !== b.root || prev.q !== b.q
  if (changed || b.k % 2 === 0) {
    c.note({ t: b.t0, m: bm, d: 2.6 * beat, v: 0.9 * fade })
    if (rng.chance(0.6)) c.note({ t: b.t0 + sw(rng.pick([2.5, 3])), m: bm + (bm + 7 > 47 ? -5 : 7), d: 1.1 * beat, v: 0.6 * fade })
  } else if (rng.chance(0.5)) c.note({ t: b.t0 + sw(2), m: bm, d: 1.8 * beat, v: 0.7 * fade })
}

function logBass(c: BassCtx) {
  const { b, bars, sw, plan, rng, fade, bassMidi } = c
  const beat = plan.beat
  // [16th step over 2 bars, length in 16ths, interval, glide into the next hit]
  const pat = once(rng, () =>
    rng.pick([
      [[0, 2, 0], [3, 2, 0], [6, 3, 12, 1], [10, 2, 7], [13, 3, 0], [18, 2, 0], [22, 2, 0], [24, 3, 12, 1], [28, 4, 7, 1]],
      [[0, 3, 0], [4, 2, 7], [7, 3, 0, 1], [11, 2, 12], [14, 2, 3], [16, 3, 0], [20, 2, 7], [23, 4, 12, 1], [29, 3, 7]],
      [[3, 3, 0], [6, 4, 0, 1], [11, 2, 7], [14, 2, 12], [19, 3, 0], [22, 3, 12, 1], [26, 2, 7], [28, 2, 3], [30, 2, 0]],
    ] as [number, number, number, number?][][]),
  )
  const third = chordPcs(b.root, b.q).includes((b.root + 3) % 12) ? 3 : 4
  const bm = bassMidi(b.root)
  const half = b.bi % 2
  const mine = pat.filter(([s]) => (s >= 16) === (half === 1))
  const pitch = (iv: number) => bm + (iv === 3 ? third : iv)
  mine.forEach(([s, len, iv, glide], i) => {
    let slide: number | undefined
    if (glide) {
      const nxt = mine[i + 1]
      const nb = bars[b.bi + 1]
      slide = nxt ? pitch(nxt[2]) : nb ? bassMidi(nb.root) : undefined
      if (slide === pitch(iv)) slide = undefined
    }
    c.note({ t: b.t0 + sw((s % 16) / 4), m: pitch(iv), d: (len / 4) * beat, v: (s % 4 === 0 ? 1 : 0.85) * fade * rng.range(0.9, 1), slide })
  })
}

// ================================================================ drums
export function grooveDrums<B extends GBar>(feel: DrumFeel, c: DrumCtx<B>): void {
  if (feel === 'citypop') cityDrums(c)
  else if (feel === 'zen') zenDrums(c)
  else if (feel === 'amapiano') amaDrums(c)
  else if (feel === 'afrobeat') afroDrums(c)
}

function cityDrums(c: DrumCtx) {
  const { b, bars, sw, rng, put, dense, dropout, fillBar, plan } = c
  const st = once(rng, () => ({
    kicks: rng.pick([[0, 8, 10], [0, 6, 8], [0, 7, 8, 14], [0, 4, 8, 12]]),
    discoHat: rng.chance(0.5),
  }))
  const at = (s: number) => b.t0 + sw(s / 4)
  const cut = (s: number) => dropout && s >= 8
  const prev = bars[b.bi - 1]
  if (b.k === 0 && prev && prev.sec !== b.sec && (b.sec.type === 'B' || prev.sec.type === 'intro')) put(b.t0, 'crash', 0.75)
  const ks = dense ? [0, 4, 8, 12] : st.kicks
  for (const s of ks) if (!cut(s)) put(at(s), 'kick', s === 0 ? 1 : 0.9)
  for (const s of [4, 12]) {
    if (cut(s) || (fillBar && s === 12)) continue
    put(at(s), 'snare', rng.range(0.85, 0.95))
    put(at(s) + 0.004, 'clap', 0.55)
  }
  if (rng.chance(0.3 + 0.3 * plan.energy)) put(at(rng.pick([7, 15])), 'snare', 0.2)
  for (let s = 0; s < 16; s++) {
    if (cut(s)) continue
    const open = s % 4 === 2 && (dense && st.discoHat)
    if (s % 2 === 1 && !dense && plan.energy < 0.4 && rng.chance(0.5)) continue
    put(at(s), open ? 'ohat' : 'hat', (open ? 0.5 : s % 4 === 0 ? 0.7 : s % 2 === 0 ? 0.55 : 0.32) * rng.range(0.85, 1))
  }
  // tambourine-ish shaker on the backbeat
  for (const s of dense ? [4, 6, 12, 14] : [4, 12]) if (!cut(s)) put(at(s), 'shaker', 0.8)
  if (dense && rng.chance(0.5)) put(at(rng.pick([3, 11])), 'perc', 0.35)
  if (fillBar) {
    const n = rng.pick([4, 6])
    for (let i = 0; i < n; i++) {
      put(at(16 - n + i), 'tom', 0.55 + (0.3 * i) / n)
      c.events[c.events.length - 1].rate = 1.4 - (0.6 * i) / n
    }
  }
}

function zenDrums(c: DrumCtx) {
  const { b, sw, rng, put, dense, dropout, fillBar } = c
  if (b.sec.type === 'bridge') return zenBridge(c)
  const st = once(rng, () => ({
    wood: rng.pick([[3, 6, 11, 14], [2, 7, 10], [6, 11, 14], [3, 10, 13]]),
    kick2: rng.pick([10, 11, 6]),
  }))
  const at = (s: number) => b.t0 + sw(s / 4)
  const cut = (s: number) => dropout && s >= 8
  put(at(0), 'kick', 0.85)
  if (!cut(st.kick2) && (dense || rng.chance(0.5))) put(at(st.kick2), 'kick', 0.6)
  if (!cut(8) && !fillBar) put(at(8), 'snare', 0.55)
  for (const s of st.wood) if (!cut(s) && (dense || rng.chance(0.75))) put(at(s), 'rim', rng.range(0.35, 0.5))
  for (let s = 2; s < 16; s += dense ? 2 : 4) if (!cut(s)) put(at(s), 'shaker', (s % 4 === 2 ? 0.5 : 0.35) * rng.range(0.85, 1))
  if (dense && b.k % 4 === 0) put(at(0), 'perc', 0.55)
  if (fillBar) {
    // taiko roll, speeding up into the next section
    const pat = rng.pick([[8, 11, 13, 14, 15], [10, 12, 14, 15], [8, 12, 14, 15]])
    pat.forEach((s, i) => put(at(s), 'perc', 0.4 + (0.5 * i) / pat.length))
  }
}

/** koto bridge: the beat drops away to a few woodblocks and slow taiko swells */
function zenBridge(c: DrumCtx) {
  const { b, sw, rng, put } = c
  const st = once(rng, () => ({
    wood: rng.pick([[6, 14], [3, 10], [6, 11], [2, 10, 13]]),
    // bars between taiko swells
    every: rng.pick([2, 4]),
  }), 'bridge')
  const at = (s: number) => b.t0 + sw(s / 4)
  // a deep taiko stroke opens the bridge and every other bar
  if (b.k % 2 === 0) {
    put(at(0), 'perc', b.k === 0 ? 0.8 : 0.6)
    put(at(0) + 0.005, 'kick', b.k === 0 ? 0.55 : 0.4)
  }
  // woodblocks, each with a quieter answer a few 16ths later now and then
  for (const s of st.wood) {
    if (rng.chance(0.2)) continue
    put(at(s), 'rim', rng.range(0.3, 0.42))
    if (s + 3 < 16 && rng.chance(0.3)) put(at(s + 3), 'rim', 0.18)
  }
  // swell: soft taiko strokes speeding up and growing into the next downbeat
  if (b.last || b.k % st.every === st.every - 1) {
    const steps = b.last ? [4, 7, 9, 11, 12, 13, 14, 15] : [8, 11, 13, 14, 15]
    steps.forEach((s, i) => {
      put(at(s), 'perc', 0.15 + (0.55 * (i + 1)) / steps.length)
      // slightly lower strokes for the body of the swell
      c.events[c.events.length - 1].rate = 0.92 + (0.08 * i) / steps.length
    })
  }
}

function amaDrums(c: DrumCtx) {
  const { b, sw, rng, put, dense, sparse, bare, dropout, fillBar } = c
  const st = once(rng, () => ({
    rims: rng.pick([[3, 6, 11, 14], [2, 7, 10, 15], [3, 6, 10, 13], [6, 11, 14]]),
    congas: rng.pick([[7, 10, 15], [3, 9, 14], [5, 11, 13]]),
  }))
  const at = (s: number) => b.t0 + sw(s / 4)
  const cut = (s: number) => dropout && s >= 8
  for (const s of bare ? [0, 8] : [0, 4, 8, 12]) if (!cut(s)) put(at(s), 'kick', s === 0 ? 0.9 : 0.8)
  // the shaker is the engine of the groove: 16ths with a lilt
  for (let s = 0; s < 16; s++) if (!cut(s)) put(at(s), 'shaker', (s % 4 === 2 ? 1 : s % 2 ? 0.55 : 0.7) * rng.range(0.85, 1))
  if (bare) return
  for (const s of [2, 6, 10, 14]) if (!cut(s)) put(at(s), 'hat', 0.45 * rng.range(0.85, 1))
  if (!sparse) {
    for (const s of [4, 12]) if (!cut(s) && (dense || s === 12)) put(at(s), 'clap', 0.7)
    for (const s of st.rims) if (!cut(s)) put(at(s), 'rim', rng.range(0.4, 0.55))
    if (dense) for (const s of st.congas) if (!cut(s) && rng.chance(0.75)) put(at(s), 'perc', rng.range(0.35, 0.5))
  }
  if (fillBar) [12, 13, 14, 15].forEach((s, i) => put(at(s), 'perc', 0.35 + 0.12 * i))
}

// ================================================================ afrobeat
/** pentatonic-ish riff ladder over a chord root: minor, dominant or major colour */
function afroLadder(root: number, q: string): number[] {
  const pcs = chordPcs(root, q)
  const has = (iv: number) => pcs.includes((root + iv) % 12)
  const iv = has(3) ? [0, 3, 5, 7, 10] : has(10) ? [0, 4, 7, 9, 10] : [0, 2, 4, 7, 9]
  // tenor-guitar register: root between E4 and D#5
  const base = 64 + ((root - 4 + 12) % 12)
  return [...iv.map((x) => base + x), ...iv.map((x) => base + 12 + x)]
}

function afroKeys<B extends GBar>(c: KeysCtx<B>) {
  const { b, sw, plan, vel, rng } = c
  const beat = plan.beat
  const type = b.sec.type
  const st = once(rng, () => {
    // rhythm guitar: chord chops on 16ths [step, accent]
    const chops = rng.pick([
      [[2, 1], [3, 0.55], [6, 0.9], [10, 1], [11, 0.55], [14, 0.9]],
      [[1, 0.6], [2, 1], [5, 0.75], [6, 1], [9, 0.6], [10, 1], [13, 0.75], [14, 1]],
      [[0, 0.8], [3, 1], [6, 0.9], [8, 0.7], [11, 1], [14, 0.9]],
      [[2, 1], [4, 0.6], [7, 1], [10, 1], [12, 0.6], [15, 0.9]],
    ] as [number, number][][])
    // tenor guitar: a one-bar single-note riff that fills the gaps of the chops
    const taken = new Set(chops.map(([s]) => s))
    const free = Array.from({ length: 16 }, (_, s) => s).filter((s) => !taken.has(s))
    const steps = free.filter((s) => s === free[0] || rng.chance(s % 2 ? 0.75 : 0.6)).slice(0, 9)
    let d = rng.int(0, 2)
    const degs = steps.map(() => {
      const cur = d
      d = Math.max(0, Math.min(6, d + rng.pick([-1, -1, 0, 1, 1, 2, -2])))
      return cur
    })
    // organ / horn riff over two bars: [16th step, length in 16ths, accent]
    const stabs = rng.pick([
      [[6, 2, 1], [10, 2, 0.9], [22, 2, 1], [26, 4, 0.9]],
      [[0, 3, 1], [3, 1, 0.8], [14, 2, 1], [30, 2, 0.9]],
      [[4, 2, 1], [7, 3, 1], [20, 2, 1], [23, 3, 1], [28, 4, 0.8]],
      [[2, 2, 0.9], [6, 6, 1], [18, 2, 0.9], [22, 2, 1], [26, 2, 0.8], [29, 3, 1]],
    ] as [number, number, number][][])
    // second-bar answer: same rhythm, the tail of the figure moved a step
    return { chops, steps, degs, shift: rng.pick([1, -1, 2]), stabs, ghosts: rng.chance(0.65) }
  })
  const at = (s: number) => b.t0 + sw(s / 4)
  const half = b.bi % 2
  // the tenor riff starts the intro and carries the break alone; the bridge strips
  // back to the rhythm chops
  const g1 = !(type === 'intro' && b.k < b.sec.bars / 2) && type !== 'break'
  const g2 = type !== 'bridge'
  if (g1) {
    // rhythm guitar (left): the top of the voicing, folded into the middle register
    const top = b.voicing.slice(-3).map((m) => (m > 77 ? m - 12 : m < 58 ? m + 12 : m))
    const hits = new Set(st.chops.map(([s]) => s))
    for (const [s, a] of st.chops)
      // down-strokes on the 8ths, up-strokes on the in-between 16ths, ~8 ms per string
      top.forEach((m, j) => c.note({ t: Math.max(0, at(s) + (s % 2 ? top.length - 1 - j : j) * 0.008 + rng.normal(0, 0.002)), m, d: 0.14 * beat, v: vel * a * rng.range(0.85, 1) * (j === top.length - 1 ? 1 : 0.8), pan: -0.6 }))
    if (st.ghosts && type !== 'intro')
      for (let s = 0; s < 16; s++)
        if (!hits.has(s) && rng.chance(type === 'B' ? 0.4 : 0.25)) c.note({ t: at(s), m: top[top.length - 1], d: 0.04 * beat, v: vel * 0.28, pan: -0.6 })
  }
  if (g2) {
    // tenor guitar (right): the riff, transposed onto the current chord
    const lad = afroLadder(b.root, b.q)
    st.steps.forEach((s, i) => {
      const tail = half === 1 && i >= st.steps.length / 2
      const j = Math.max(0, Math.min(lad.length - 1, st.degs[i] + (tail ? st.shift : 0)))
      c.note({ t: Math.max(0, at(s) + rng.normal(0, 0.003)), m: lad[j], d: (s % 2 ? 0.12 : 0.18) * beat, v: vel * (s % 4 === 0 ? 0.78 : 0.65) * rng.range(0.88, 1), pan: 0.6 })
    })
  }
  // second instrument: organ or horn section riff
  if (!plan.keys2 || type === 'intro' || type === 'break') return
  const horns = plan.keys2 === 'horns'
  const notes = horns ? b.voicing.slice(-3).map((m) => (m < 62 ? m + 12 : m)) : b.voicing
  const dv = vel * (horns ? 0.95 : 0.8)
  if (type === 'bridge') {
    // long swells: held organ chords / soft horn pads every two bars
    if (b.k % 2 === 0) notes.forEach((m, j) => c.double({ t: b.t0 + j * 0.01, m, d: 2 * plan.bar * 0.95, v: dv * 0.6, pan: 0.2 }))
    return
  }
  for (const [s, len, a] of st.stabs) {
    if ((s >= 16) !== (half === 1)) continue
    // A sections mostly answer in the second bar of each pair; B plays the whole riff
    if (type === 'A' && half === 0 && rng.chance(0.7)) continue
    notes.forEach((m, j) => c.double({ t: at(s % 16) + j * 0.006, m, d: (len / 4) * beat * 0.9, v: dv * a, pan: horns ? -0.15 + 0.15 * j : 0.25 }))
  }
}

function afroBass(c: BassCtx) {
  const { b, sw, plan, rng, fade, bassMidi } = c
  const beat = plan.beat
  // busy two-bar ostinato: [16th step over 2 bars, length in 16ths, interval]
  const pat = once(rng, () =>
    rng.pick([
      [[0, 2, 0], [3, 1, 0], [4, 2, 12], [6, 2, 10], [8, 2, 7], [10, 1, 5], [11, 2, 3], [14, 2, 0], [16, 2, 0], [19, 1, 0], [20, 2, 12], [22, 2, 10], [24, 2, 7], [27, 2, 10], [29, 1, 7], [30, 2, 5]],
      [[0, 3, 0], [3, 2, 7], [6, 2, 10], [8, 1, 12], [10, 3, 10], [13, 3, 7], [16, 3, 0], [19, 2, 3], [22, 2, 5], [24, 2, 7], [26, 2, 5], [28, 2, 3], [30, 2, -2]],
      [[0, 2, 0], [2, 1, 0], [4, 2, 3], [6, 2, 5], [9, 3, 7], [12, 2, 5], [14, 2, 3], [16, 2, 0], [18, 1, 0], [20, 2, -2], [22, 2, 0], [25, 3, 7], [28, 2, 10], [30, 2, 12]],
      [[0, 1, 0], [1, 1, 0], [3, 2, 12], [6, 1, 0], [7, 2, 10], [10, 2, 7], [12, 2, 5], [14, 1, 7], [16, 1, 0], [17, 1, 0], [19, 2, 12], [22, 1, 0], [23, 2, 10], [26, 2, 12], [28, 2, 10], [30, 2, 7]],
    ] as [number, number, number][][]),
  )
  const type = b.sec.type
  const bm = bassMidi(b.root)
  const pcs = chordPcs(b.root, b.q)
  const scale = MODE_SCALES[plan.mode].map((x) => (x + b.key) % 12)
  // keep every note on the chord or in the mode (thirds follow the chord)
  const fit = (iv: number) => {
    if (iv === 3 || iv === 4) return pcs.includes((b.root + 3) % 12) ? 3 : 4
    const pc = (((b.root + iv) % 12) + 12) % 12
    return pcs.includes(pc) || scale.includes(pc) ? iv : iv - 1
  }
  const half = b.bi % 2
  for (const [s, len, iv] of pat) {
    if ((s >= 16) !== (half === 1)) continue
    const p = s % 16
    // the break keeps just the downbeats, the bridge thins out to eighths
    if (type === 'break' && p % 8 !== 0) continue
    if (type === 'bridge' && p % 2 === 1) continue
    c.note({ t: b.t0 + sw(p / 4), m: bm + fit(iv), d: (len / 4) * beat * 0.85, v: (p % 4 === 0 ? 0.78 : 0.64) * fade * rng.range(0.9, 1) })
  }
}

function afroDrums(c: DrumCtx) {
  const { b, bars, sw, rng, put, dense, dropout, fillBar, plan } = c
  const st = once(rng, () => ({
    kicks: rng.pick([[0, 6, 10], [0, 7, 10, 13], [0, 3, 8, 11], [0, 10, 14], [0, 6, 8, 11]]),
    // the bell timeline: [16th step, low bell]
    bell: rng.pick([
      [[0, 0], [2, 1], [4, 0], [7, 0], [9, 1], [11, 0], [14, 0]],
      [[0, 0], [3, 0], [6, 0], [10, 0], [12, 1]],
      [[0, 0], [2, 0], [5, 1], [7, 0], [8, 0], [10, 0], [13, 1], [15, 0]],
      [[0, 1], [2, 0], [3, 0], [6, 0], [8, 1], [10, 0], [11, 0], [14, 0]],
    ] as [number, number][][]),
    // congas: [16th step, 0 low tumba / 1 open conga / 2 high slap]
    congas: rng.pick([
      [[3, 1], [6, 0], [7, 0], [11, 1], [14, 0], [15, 0]],
      [[2, 2], [3, 1], [6, 1], [10, 2], [11, 1], [13, 0], [14, 0]],
      [[0, 0], [4, 2], [6, 1], [7, 1], [12, 2], [14, 1], [15, 1]],
    ] as [number, number][][]),
    // open hats on the off-beats, Tony Allen style
    ohat: rng.pick([[2, 10], [6, 14], [14], [2, 6, 10, 14]]),
  }))
  const at = (s: number) => b.t0 + sw(s / 4)
  const cut = (s: number) => dropout && s >= 8
  const conga = (s: number, p: number, v: number) => {
    put(at(s), 'perc', v * (p === 2 ? 0.85 : 0.72))
    c.events[c.events.length - 1].rate = [0.68, 0.86, 1.08][p]
  }
  const bells = () => {
    for (const [s, low] of st.bell) {
      if (cut(s)) continue
      put(at(s), 'bell', (s === 0 ? 0.9 : 0.7) * rng.range(0.85, 1))
      if (low) c.events[c.events.length - 1].rate = 0.79
    }
  }
  const shekere = (step: number) => {
    for (let s = 0; s < 16; s += step) if (!cut(s)) put(at(s), 'shaker', (s % 4 === 2 ? 1 : s % 2 ? 0.45 : 0.6) * rng.range(0.85, 1))
  }
  if (b.sec.type === 'bridge') {
    // percussion breakdown: bell, shekere and talking congas over a lone kick
    put(at(0), 'kick', 0.85)
    if (b.k % 2 === 1) put(at(10), 'kick', 0.6)
    bells()
    shekere(1)
    for (const [s, p] of st.congas) conga(s, p, rng.range(0.5, 0.7))
    if (rng.chance(0.5)) conga(rng.pick([1, 5, 9]), 2, 0.4)
    if (b.last) [12, 13, 14, 15].forEach((s, i) => put(at(s), 'snare', 0.3 + 0.15 * i))
    return
  }
  const prev = bars[b.bi - 1]
  if (b.k === 0 && prev && prev.sec !== b.sec && (b.sec.type === 'B' || prev.sec.type === 'bridge')) put(b.t0, 'crash', 0.7)
  for (const s of st.kicks) if (!cut(s)) put(at(s), 'kick', s === 0 ? 1 : 0.85)
  if (dense && !cut(15) && rng.chance(0.4)) put(at(15), 'kick', 0.6)
  for (const s of [4, 12]) if (!cut(s) && !(fillBar && s === 12)) put(at(s), 'snare', rng.range(0.82, 0.95))
  // ghost-note chatter on the snare
  for (const s of [2, 7, 9, 10, 15]) if (!cut(s) && rng.chance(0.2 + 0.35 * plan.energy)) put(at(s), 'snare', rng.range(0.12, 0.24))
  const opens = new Set(st.ohat)
  for (let s = 0; s < 16; s++) {
    if (cut(s)) continue
    if (opens.has(s)) put(at(s), 'ohat', 0.5 * rng.range(0.85, 1))
    else if (dense || s % 2 === 0 || rng.chance(0.5)) put(at(s), 'hat', (s % 4 === 0 ? 0.6 : s % 2 ? 0.3 : 0.45) * rng.range(0.85, 1))
  }
  shekere(dense ? 1 : 2)
  bells()
  for (const [s, p] of st.congas) if (!cut(s) && (dense || rng.chance(0.7))) conga(s, p, rng.range(0.45, 0.6))
  if (fillBar) {
    // snare pickup rolling down the toms into the next section
    const n = rng.pick([4, 6])
    for (let i = 0; i < n; i++) {
      const s = 16 - n + i
      if (i < n / 2) put(at(s), 'snare', 0.4 + 0.1 * i)
      else {
        put(at(s), 'tom', 0.6 + (0.3 * i) / n)
        c.events[c.events.length - 1].rate = 1.35 - (0.5 * i) / n
      }
    }
  }
}
