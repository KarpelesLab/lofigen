// Short musical excerpts for blind A/B trials: a real song planned by the
// engine with only the layers that matter, cut to its busiest bars for the
// part under test, rendered twice with two knob values (or two flavors) and
// loudness-matched so "louder" never wins by itself.
import { getAmbience } from '../engine/ambience'
import { compose } from '../engine/composer'
import { integratedLoudness } from '../engine/loudness'
import { planSong } from '../engine/planner'
import { renderSong } from '../engine/render'
import { hashSeed } from '../engine/rng'
import { STYLE_MAP } from '../engine/styles'
import { applyTuning, type TuneKey } from '../engine/tuning'
import { DEFAULT_GEN, type Layers, type SongPlan } from '../engine/types'
import type { Subject } from './tests'

const SR = 44100
/** excerpt length aimed for (whole bars) */
const WANT = 8
/** loudness of the music in an excerpt (raw, before the master chain) */
const LUFS = -14
/** ambience bed levels, a bit above the radio's defaults so the detail is audible */
const BED_GAIN = { vinyl: 0.7, fire: 0.5, waves: 0.5, rain: 0.5, night: 0.5, cafe: 0.5 } as const

export interface Clip {
  music: AudioBuffer
  bed: AudioBuffer | null
  bedGain: number
  bpm: number
}

export interface Excerpt {
  plan: SongPlan
  t0: number
  len: number
  /** "tenor sax · Jazz Café" */
  label: string
}

/** a song for the subject, with the excerpt window on its busiest bars of the focus part */
export function planExcerpt(sub: Subject, seed: number): Excerpt {
  for (let k = 0; k < 8; k++) {
    const layers = Object.fromEntries((['drums', 'bass', 'keys', 'lead', 'pad', 'extras'] as const).map((l) => [l, sub.layers.includes(l)])) as unknown as Layers
    const gen = { ...DEFAULT_GEN, styles: [sub.style], songLength: 32, layers }
    const plan = planSong(hashSeed(seed, k), 0, gen)
    Object.assign(plan, sub.set ?? {})
    // nothing that colours the whole excerpt: no doubling, crunch, filtered intro or tape stop
    Object.assign(plan, { keys2: null, crush: 0, introFilter: false, breakFilter: false, ending: 'ring', liftLast: 0, mixIn: false, mixOut: false })
    if (plan.drums === 'none' && sub.layers.includes('drums')) plan.drums = 'chillhop'
    const sc = compose(plan)
    const nb = Math.max(2, Math.round(WANT / plan.bar))
    const busy = new Array(plan.totalBars).fill(0)
    if (sub.focus === 'drums') for (const d of sc.drums) busy[Math.floor(d.t / plan.bar)] += d.kind === 'kick' || d.kind === 'snare' || d.kind.includes('hat') ? 1 : 0.2
    else for (const e of sc[sub.focus]) busy[Math.floor(e.t / plan.bar)] += Math.min(e.d, plan.beat * 2)
    // prefer the body of the song (intros, builds and outros thin out or sweep the filter)
    for (const sec of plan.sections)
      if (sec.type !== 'A' && sec.type !== 'B' && sec.type !== 'bridge') for (let j = sec.startBar; j < sec.startBar + sec.bars; j++) busy[j] *= 0.3
    let best = -1
    let bestScore = 0
    for (let b = 0; b + nb <= plan.totalBars; b++) {
      let s = 0
      for (let j = b; j < b + nb; j++) s += busy[j] ?? 0
      if (s > bestScore * 1.05) [best, bestScore] = [b, s]
    }
    if (best < 0) continue
    const t0 = best * plan.bar
    const len = nb * plan.bar
    // render only up to the end of the window (plus a ring-out)
    plan.musicLen = t0 + len
    plan.tail = 1.2
    return { plan, t0, len, label: `${sub.name} · ${STYLE_MAP[sub.style].name}` }
  }
  throw new Error(`no ${sub.focus} notes for ${sub.name}`)
}

const RING = 0.6

function crop(src: Float32Array[], sr: number, t0: number, len: number, gain = 1, loop = false): AudioBuffer {
  const n = Math.floor((len + RING) * sr)
  const out = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: sr })
  const s0 = Math.floor(t0 * sr)
  const fi = Math.floor(0.015 * sr)
  const fo = Math.floor(RING * sr)
  for (let c = 0; c < 2; c++) {
    const a = src[c]
    const d = out.getChannelData(c)
    for (let i = 0; i < n; i++) {
      const k = s0 + i
      const x = loop ? a[k % a.length] : (a[k] ?? 0)
      const env = Math.min(1, i / fi, (n - i) / fo)
      d[i] = x * gain * env
    }
  }
  return out
}

/** render an excerpt with some knob values (all others at default) and/or a flavor */
export async function renderClip(ex: Excerpt, tune: Partial<Record<TuneKey, number>>, variant?: { part: keyof SongPlan['tone']; v: number }, amb?: Subject['amb']): Promise<Clip> {
  const plan: SongPlan = structuredClone(ex.plan)
  if (variant) plan.tone[variant.part].variant = variant.v
  // the knobs are read while the voices are scheduled (throughout the render): callers serialize renders
  applyTuning(tune)
  try {
    const { buffer } = await renderSong(plan, SR, { raw: true })
    const ch = [buffer.getChannelData(0), buffer.getChannelData(1)]
    const s0 = Math.floor(ex.t0 * SR)
    const lufs = integratedLoudness(ch, SR, s0, Math.min(ch[0].length, s0 + Math.floor(ex.len * SR)))
    const g = Number.isFinite(lufs) ? Math.min(8, 10 ** ((LUFS - lufs) / 20)) : 1
    const music = crop(ch, SR, ex.t0, ex.len, g)
    let bed: AudioBuffer | null = null
    if (amb) {
      const b = getAmbience(amb, SR)
      // the same stretch of the bed for A and B (beds are generated from a fixed seed)
      bed = crop(b, SR, 4 + (plan.seed % 13), ex.len, 1, true)
    }
    return { music, bed, bedGain: amb ? BED_GAIN[amb] : 0, bpm: plan.bpm }
  } finally {
    applyTuning({})
  }
}

/** a whole song (preview), with and without the knob values */
export async function renderSongClip(plan: SongPlan, tune: Partial<Record<TuneKey, number>>): Promise<Clip> {
  applyTuning(tune)
  try {
    const { buffer } = await renderSong(structuredClone(plan), SR)
    const v = getAmbience('vinyl', SR)
    const n = buffer.length
    const bed = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: SR })
    for (let c = 0; c < 2; c++) {
      const d = bed.getChannelData(c)
      for (let i = 0; i < n; i++) d[i] = v[c][i % v[c].length]
    }
    return { music: buffer, bed, bedGain: 0.56, bpm: plan.bpm }
  } finally {
    applyTuning({})
  }
}
