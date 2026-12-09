// Listening-session state for the #tune page: persistence, trial specs,
// a prioritized render queue with a small clip cache, playback and results.
import { Master } from '../engine/fx'
import { hashSeed, Rng } from '../engine/rng'
import type { TuneKey } from '../engine/tuning'
import { DEFAULT_FX, type SongPlan } from '../engine/types'
import { planExcerpt, renderClip, type Clip } from './excerpt'
import { roundChoose, roundDone, roundInit, roundResult, stairChoose, stairDone, stairInit, stairPair, stairResult, type FlavorResult, type KnobResult, type Pick, type Round, type Stair } from './stair'
import { TESTS, type Subject, type Test } from './tests'

// ---------------------------------------------------------------- persisted state

export interface Saved {
  v: 1
  salt: number
  stairs: Record<string, Stair>
  rounds: Record<string, Round>
  skipped: string[]
  autoplay: boolean
}

const KEY = 'lofigen:tune'

export function freshState(): Saved {
  return { v: 1, salt: Math.floor(Math.random() * 1e9), stairs: {}, rounds: {}, skipped: [], autoplay: true }
}

export function loadState(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (s && s.v === 1) return { ...freshState(), ...s }
  } catch {
    /* corrupt: start over */
  }
  return freshState()
}

export function saveState(s: Saved) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* private mode: results live for this tab only */
  }
}

export function testDone(t: Test, s: Saved): boolean {
  if (t.kind === 'knob') return !!s.stairs[t.id] && stairDone(s.stairs[t.id])
  return !!s.rounds[t.id] && roundDone(s.rounds[t.id])
}

/** trials answered so far, and a rough expected total */
export function testProgress(t: Test, s: Saved): [number, number] {
  if (t.kind === 'flavor') {
    const n = (t.names.length * (t.names.length - 1)) / 2
    return [s.rounds[t.id]?.idx ?? 0, n]
  }
  const st = s.stairs[t.id]
  const done = st?.trials.length ?? 0
  return [done, st && stairDone(st) ? done : Math.max(6, done + 1)]
}

// ---------------------------------------------------------------- trials

export interface Variation {
  tune: Partial<Record<TuneKey, number>>
  variant?: { part: keyof SongPlan['tone']; v: number }
  label: string
}

export interface Trial {
  key: string
  test: Test
  n: number
  subject: Subject
  seed: number
  lo: Variation
  hi: Variation
  /** A is `hi` when set */
  swap: boolean
}

const fmtMult = (o: number) => `×${(2 ** o).toFixed(2)}`

function pickSubject(t: Test, s: Saved, n: number): Subject {
  const off = hashSeed(s.salt, t.id) % t.subjects.length
  return t.subjects[(n + off) % t.subjects.length]
}

/** the next trial of a test for a given state (null when the test is finished) */
export function trialFor(t: Test, s: Saved): Trial | null {
  if (t.kind === 'knob') {
    const st = s.stairs[t.id] ?? stairInit(t)
    if (stairDone(st)) return null
    const n = st.trials.length
    const [lo, hi] = stairPair(t, st)
    const subject = pickSubject(t, s, n)
    const key = `${t.id}|${n}|${lo}|${hi}`
    const v = (o: number): Variation => ({ tune: { [t.id]: Math.round(2 ** o * 1000) / 1000 }, label: fmtMult(o) })
    return { key, test: t, n, subject, seed: hashSeed('tune', s.salt, t.id, n), lo: v(lo), hi: v(hi), swap: !!(hashSeed(key, s.salt) & 1) }
  }
  const r = s.rounds[t.id] ?? roundInit(t, rngFor(t, s))
  if (roundDone(r)) return null
  const [a, b] = r.pairs[r.idx]
  const n = r.idx
  const key = `${t.id}|${n}|${a}|${b}`
  const v = (i: number): Variation => ({ tune: {}, variant: { part: t.part, v: (i + 0.5) / t.names.length }, label: t.names[i] })
  return { key, test: t, n, subject: pickSubject(t, s, n), seed: hashSeed('tune', s.salt, t.id, n), lo: v(a), hi: v(b), swap: !!(hashSeed(key, s.salt) & 1) }
}

function rngFor(t: Test, s: Saved) {
  const r = new Rng(hashSeed('round', s.salt, t.id))
  return () => r.next()
}

/** apply a listener's choice to a copy of the state */
export function choose(s: Saved, tr: Trial, pick: Pick): Saved {
  const n: Saved = { ...s, stairs: { ...s.stairs }, rounds: { ...s.rounds } }
  const t = tr.test
  if (t.kind === 'knob') n.stairs[t.id] = stairChoose(t, s.stairs[t.id] ?? stairInit(t), pick, tr.subject.name)
  else n.rounds[t.id] = roundChoose(s.rounds[t.id] ?? roundInit(t, rngFor(t, s)), pick, tr.subject.name)
  return n
}

// ---------------------------------------------------------------- rendering

export interface Pair {
  lo: Clip
  hi: Clip
  label: string
  len: number
}

interface Job {
  key: string
  prio: number
  run: () => Promise<Pair>
  done: (p: Pair) => void
  fail: (e: unknown) => void
}

/**
 * Renders one job at a time (the knobs are global while a render runs) and
 * the most urgent first: the trial on screen, then the likely next ones.
 */
export class Renderer {
  private cache = new Map<string, Promise<Pair>>()
  private jobs: Job[] = []
  private busy = false

  get(tr: Trial, prio: number): Promise<Pair> {
    const hit = this.cache.get(tr.key)
    if (hit) {
      const j = this.jobs.find((x) => x.key === tr.key)
      if (j) j.prio = Math.max(j.prio, prio)
      this.cache.delete(tr.key)
      this.cache.set(tr.key, hit)
      return hit
    }
    const p = new Promise<Pair>((done, fail) => {
      this.jobs.push({ key: tr.key, prio, done, fail, run: () => renderPair(tr) })
    })
    p.catch(() => this.cache.delete(tr.key))
    this.cache.set(tr.key, p)
    // a few pairs (~7 MB each) at most
    while (this.cache.size > 10) {
      const old = this.cache.keys().next().value!
      this.cache.delete(old)
      const j = this.jobs.find((x) => x.key === old)
      if (j) {
        this.jobs.splice(this.jobs.indexOf(j), 1)
        j.fail(new Error('evicted'))
      }
    }
    void this.pump()
    return p
  }

  /** run anything else through the same queue (preview renders) */
  run<T>(fn: () => Promise<T>, prio: number): Promise<T> {
    return new Promise<T>((done, fail) => {
      this.jobs.push({ key: `fn${Math.random()}`, prio, done: done as (p: unknown) => void, fail, run: fn as unknown as () => Promise<Pair> })
      void this.pump()
    })
  }

  private async pump() {
    if (this.busy) return
    this.busy = true
    try {
      while (this.jobs.length) {
        let k = 0
        for (let i = 1; i < this.jobs.length; i++) if (this.jobs[i].prio > this.jobs[k].prio) k = i
        const [j] = this.jobs.splice(k, 1)
        try {
          j.done(await j.run())
        } catch (e) {
          j.fail(e)
        }
        // let the page breathe between renders
        await new Promise((r) => setTimeout(r, 0))
      }
    } finally {
      this.busy = false
    }
  }
}

async function renderPair(tr: Trial): Promise<Pair> {
  const ex = planExcerpt(tr.subject, tr.seed)
  const lo = await renderClip(ex, tr.lo.tune, tr.lo.variant, tr.subject.amb)
  const hi = await renderClip(ex, tr.hi.tune, tr.hi.variant, tr.subject.amb)
  return { lo, hi, label: ex.label, len: ex.len }
}

// ---------------------------------------------------------------- playback

export class Deck {
  private ctx: AudioContext | null = null
  private master: Master | null = null
  private srcs: AudioBufferSourceNode[] = []
  private token = 0
  started = 0
  duration = 0
  offset = 0

  get now() {
    return this.ctx?.currentTime ?? 0
  }

  private ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'playback' })
      // the radio's master chain at its defaults (no ambience: beds come with the clips)
      this.master = new Master(this.ctx, { ...DEFAULT_FX, vinyl: 0 }, 0, { jam: false })
      this.master.output.connect(this.ctx.destination)
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  /** play a clip from `offset` seconds; resolves true when it ends, false if stopped */
  play(clip: Clip, offset = 0): Promise<boolean> {
    const ctx = this.ensure()
    this.stop()
    const tok = ++this.token
    this.master!.setTempo(clip.bpm)
    const t = ctx.currentTime + 0.03
    const m = ctx.createBufferSource()
    m.buffer = clip.music
    m.connect(this.master!.input)
    m.start(t, offset)
    this.srcs = [m]
    if (clip.bed) {
      const b = ctx.createBufferSource()
      b.buffer = clip.bed
      const g = ctx.createGain()
      g.gain.value = clip.bedGain
      b.connect(g).connect(ctx.destination)
      b.start(t, offset)
      this.srcs.push(b)
    }
    this.started = t - offset
    this.offset = offset
    this.duration = clip.music.duration
    return new Promise((res) => {
      m.onended = () => res(tok === this.token)
    })
  }

  stop() {
    this.token++
    for (const s of this.srcs) {
      try {
        s.stop()
      } catch {
        /* not started */
      }
      s.disconnect()
    }
    this.srcs = []
  }

  get position() {
    return this.srcs.length ? Math.max(0, this.now - this.started) : 0
  }
}

// ---------------------------------------------------------------- results

export interface Results {
  'lofigen-tuning': 1
  knobs: Record<string, KnobResult>
  flavors: Record<string, FlavorResult>
  summary: string[]
}

export function preferredTuning(s: Saved): Partial<Record<TuneKey, number>> {
  const out: Partial<Record<TuneKey, number>> = {}
  for (const t of TESTS)
    if (t.kind === 'knob') {
      const r = stairResult(t, s.stairs[t.id], false)
      if (r.trials && r.multiplier !== 1) out[t.id] = r.multiplier
    }
  return out
}

const word = (c: number) => (c >= 0.7 ? 'confident' : c >= 0.4 ? 'fairly sure' : 'unsure')

export function results(s: Saved): Results {
  const knobs: Record<string, KnobResult> = {}
  const flavors: Record<string, FlavorResult> = {}
  const summary: string[] = []
  const untested: string[] = []
  for (const t of TESTS) {
    const skipped = s.skipped.includes(t.id)
    if (t.kind === 'knob') {
      const r = stairResult(t, s.stairs[t.id], skipped)
      knobs[t.id] = r
      if (!r.trials) {
        untested.push(t.id)
        continue
      }
      const dir = r.multiplier > 1.04 ? 'more' : r.multiplier < 0.96 ? 'less' : 'keep as is'
      const lim = r.atLimit ? `, at the ${r.atLimit} end of the tested range` : ''
      summary.push(`${t.id} ×${r.multiplier.toFixed(2)} (${dir}; ${word(r.confidence)} ${r.confidence.toFixed(2)}, ${r.trials} trials${r.status === 'converged' ? '' : `, ${r.status}`}${lim}; heard on ${r.heardOn.join(', ')})`)
    } else {
      const r = roundResult(t, s.rounds[t.id], skipped)
      flavors[t.id] = r
      if (!r.trials) {
        untested.push(t.id)
        continue
      }
      const sc = Object.entries(r.scores).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ')
      summary.push(`${t.id}: ${r.best ? `prefers ${r.best}` : 'no clear favourite'} (${sc}; ${r.trials} trials${r.status === 'done' ? '' : `, ${r.status}`})`)
    }
  }
  if (untested.length) summary.push(`not tested: ${untested.join(', ')}`)
  return { 'lofigen-tuning': 1, knobs, flavors, summary }
}
