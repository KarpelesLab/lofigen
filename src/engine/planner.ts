// Song planning: picks style, key, tempo, instruments and structure. A song can be
// planned freely (endless mode) or fitted to an exact length (export mode).
import { Rng, hashSeed } from './rng'
import { STYLE_MAP, STYLES } from './styles'
import { MODE_SCALES, pickProgression, pickRelatedProgression, type ModeId } from './theory'
import type { GenSettings, Section, SectionType, SongPlan, StyleId } from './types'

/** ring-out rendered after the last bar */
export const TAIL = 3.5
/** pause between the end of a song's last bar and the next song's downbeat */
export const GAP = 1.0

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))

const ADJ = [
  'late', 'quiet', 'sleepy', 'golden', 'faded', 'paper', 'velvet', 'hazy', 'warm', 'lazy', 'soft', 'distant',
  'little', 'slow', 'blue', 'amber', 'dusty', 'gentle', 'lost', 'half-awake', 'secondhand', 'pastel', 'rainy',
  'midnight', 'sunday', 'cozy', 'sunlit', 'misty', 'mellow', 'empty', 'borrowed', 'unsent', 'tangerine', 'lavender',
]
const NOUN = [
  'bus home', 'window', 'tea', 'notebook', 'streetlights', 'balcony', 'cassette', 'rooftops', 'umbrella', 'library',
  'train ride', 'polaroids', 'clouds', 'laundromat', 'corner café', 'letters', 'houseplants', 'radiator', 'sweater',
  'study session', 'park bench', 'record shop', 'ferry', 'sidewalk', 'lanterns', 'daydream', 'postcard', 'kitchen',
  'puddles', 'skyline', 'snowfall', 'bicycle', 'memories', 'evening', 'cat nap', 'window seat', 'vending machine',
]
const PATTERNS = [
  (a: string, n: string) => `${a} ${n}`,
  (a: string, n: string) => `${n}, ${a}`,
  (a: string, n: string) => `${a} ${n}`,
  (_a: string, n: string) => `${n} at 3am`,
  (a: string, n: string) => `${a} ${n} (demo)`,
  (_a: string, n: string) => `after the ${n}`,
  (a: string, _n: string) => `${a} thoughts`,
]

function makeTitle(rng: Rng): string {
  const a = rng.pick(ADJ)
  const n = rng.pick(NOUN)
  return rng.weighted(PATTERNS.map((p, i) => [p, i < 3 ? 4 : 1] as const))(a, n)
}

const BODY_TEMPLATES: SectionType[][] = [
  ['A', 'B', 'A', 'break', 'B', 'B'],
  ['A', 'A', 'B', 'break', 'A', 'B'],
  ['A', 'B', 'bridge', 'B', 'A', 'B'],
  ['A', 'B', 'break', 'B', 'bridge', 'B'],
  ['A', 'B', 'A', 'B', 'break', 'B'],
]

function buildStructure(rng: Rng, B: number): Section[] {
  const out: { type: SectionType; bars: number }[] = []
  const intro = B >= 24 ? rng.pick([2, 4, 4]) : B >= 10 ? 2 : B >= 4 ? 1 : 0
  const outro = B >= 24 ? rng.pick([2, 4]) : B >= 8 ? 2 : B >= 3 ? 1 : 0
  let body = B - intro - outro
  if (intro) out.push({ type: 'intro', bars: intro })
  if (body < 12 && body >= 4) {
    // short song: just a verse and a hook
    const a = Math.floor(body / 2)
    out.push({ type: 'A', bars: a }, { type: 'B', bars: body - a })
    body = 0
  }
  const tpl = rng.pick(BODY_TEMPLATES)
  const chunk = body >= 32 ? 8 : body >= 12 ? 4 : Math.max(1, body)
  let i = 0
  while (body > 0) {
    let size = Math.min(body, tpl[i % tpl.length] === 'break' ? Math.min(chunk, 4 + (chunk > 4 ? rng.int(0, 2) * 4 : 0)) : chunk)
    if (body - size > 0 && body - size < Math.min(4, chunk)) size = body // absorb small remainder
    let type = tpl[i % tpl.length]
    if (out.length && out[out.length - 1].type === 'break' && type === 'break') type = 'B'
    out.push({ type, bars: size })
    body -= size
    i++
  }
  if (outro) out.push({ type: 'outro', bars: outro })
  let bar = 0
  return out.map((s) => {
    const r = { ...s, startBar: bar }
    bar += s.bars
    return r
  })
}

export interface PlanContext {
  prevKey?: number
  prevStyle?: StyleId
  /** exact musical length in seconds (export fitting) */
  fit?: number
  last?: boolean
}

export function planSong(seed: number, index: number, gen: GenSettings, pc: PlanContext = {}): SongPlan {
  const rng = new Rng(hashSeed(seed, 'song', index))
  const enabled = gen.styles.length ? gen.styles : STYLES.map((s) => s.id)
  let styleId = rng.pick(enabled)
  if (enabled.length > 1 && styleId === pc.prevStyle && rng.chance(0.6)) styleId = rng.pick(enabled.filter((s) => s !== styleId))
  const st = STYLE_MAP[styleId]
  const cx = gen.complexity
  const en = gen.energy

  let key = rng.int(0, 12)
  if (pc.prevKey !== undefined && key === pc.prevKey) key = (key + rng.pick([2, 3, 5, 7, 9])) % 12

  const wantMode = rng.weighted(st.modes)
  const progA = pickProgression(rng, st.flavors, wantMode, cx)
  const mode: ModeId = progA.mode
  const progB = rng.chance(0.75) ? pickRelatedProgression(rng, mode, st.flavors, cx, progA.chords) : progA.chords
  const progBridge = pickRelatedProgression(rng, mode, st.flavors, cx, progB)

  const [lo, hi] = st.bpm
  const bias = clamp(0.5 + 0.35 * gen.tempo + 0.2 * (en - 0.5) + rng.normal(0, 0.18), 0, 1)
  let bpm = lo + (hi - lo) * bias

  const target = pc.fit ?? clamp(gen.songLength * rng.range(0.78, 1.22), 30, 900)
  const totalBars = Math.max(2, Math.round((target * bpm) / 240))
  if (pc.fit) bpm = (totalBars * 240) / pc.fit
  else bpm = Math.round(bpm * 10) / 10
  const beat = 60 / bpm
  const bar = beat * 4
  const sections = buildStructure(rng, totalBars)

  const swingStyle = rng.range(st.swing[0], st.swing[1])
  const swing = clamp(0.5 + (swingStyle - 0.5) * gen.swing * 2, 0.5, 0.72)

  let drums = rng.weighted(st.drums)
  if (en < 0.25 && drums !== 'none' && rng.chance(0.5)) drums = 'ambient'
  if (en > 0.75 && drums === 'ambient' && rng.chance(0.6)) drums = 'halftime'

  const crush = rng.chance(st.crushChance) ? rng.range(0.25, 0.75) : 0
  const lead = rng.weighted(st.leads)
  const hasB = sections.some((s) => s.type === 'B')
  const ending = pc.last ? (rng.chance(0.8) ? 'ring' : 'fade') : rng.chance(st.tapeStopChance) ? 'tapestop' : rng.chance(0.3) ? 'fade' : 'ring'

  return {
    index,
    seed: hashSeed(seed, 'song', index),
    title: makeTitle(rng.fork('title')),
    style: st.id,
    styleName: st.name,
    hue: st.hue,
    key,
    mode,
    bpm,
    swing,
    beat,
    bar,
    sections,
    totalBars,
    musicLen: totalBars * bar,
    tail: TAIL,
    progA: progA.chords,
    progB,
    progBridge,
    chordBars: bpm > 96 || rng.chance(0.3) ? 2 : 1,
    keys: rng.weighted(st.keys),
    lead,
    bass: rng.weighted(st.bass),
    pad: rng.weighted(st.pads),
    drums,
    kit: rng.weighted(st.kits),
    comp: rng.weighted(st.comps),
    bassline: rng.weighted(st.basslines),
    energy: clamp(en + rng.normal(0, 0.1), 0, 1),
    complexity: clamp(cx + rng.normal(0, 0.1), 0, 1),
    pump: gen.pump,
    layers: { ...gen.layers },
    reverb: st.reverb,
    crush,
    introFilter: rng.chance(0.55),
    breakFilter: rng.chance(0.5),
    ending,
    liftLast: hasB && cx > 0.45 && rng.chance(0.18) ? rng.pick([1, 2]) : 0,
  }
}

/** Plan a sequence of songs whose total length is exactly `duration` seconds. */
export function planMix(seed: number, gen: GenSettings, duration: number): { songs: SongPlan[]; starts: number[] } {
  const rng = new Rng(hashSeed(seed, 'mix', duration))
  const avail = duration - TAIL
  let n = Math.max(1, Math.round((avail + GAP) / (gen.songLength + GAP)))
  // never make songs shorter than ~20s of music
  while (n > 1 && (avail - (n - 1) * GAP) / n < 20) n--
  const music = avail - (n - 1) * GAP
  const w = Array.from({ length: n }, () => rng.range(0.8, 1.2))
  const ws = w.reduce((a, b) => a + b, 0)
  const songs: SongPlan[] = []
  const starts: number[] = []
  let t = 0
  for (let i = 0; i < n; i++) {
    const fit = (music * w[i]) / ws
    const prev = songs[i - 1]
    const p = planSong(seed, i, gen, { fit, prevKey: prev?.key, prevStyle: prev?.style, last: i === n - 1 })
    songs.push(p)
    starts.push(t)
    t += p.musicLen + GAP
  }
  return { songs, starts }
}

export function modeLabel(mode: ModeId): string {
  return mode === 'major' ? 'major' : mode === 'minor' ? 'minor' : mode
}

export { MODE_SCALES }
