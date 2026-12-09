// Song planning: picks style, key, tempo, instruments and structure. A song can be
// planned freely (endless mode) or fitted to an exact length (export mode).
import { Rng, hashSeed } from './rng'
import { STYLE_MAP, STYLES } from './styles'
import { MODE_SCALES, pickProgression, pickRelatedProgression, type ModeId } from './theory'
import type { GenSettings, Section, SectionType, SetArc, SongPlan, StyleId, Timbre } from './types'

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

const CLUB_BODY: SectionType[] = ['A', 'B', 'break', 'build', 'B', 'A', 'B', 'break', 'build', 'B']

function buildClubStructure(rng: Rng, B: number): Section[] {
  if (B < 28) return buildStructure(rng, B)
  const out: { type: SectionType; bars: number }[] = []
  const intro = B >= 56 ? 8 : 4
  const outro = B >= 56 ? 8 : 4
  let body = B - intro - outro
  out.push({ type: 'intro', bars: intro })
  let i = 0
  while (body > 0) {
    const type = CLUB_BODY[i % CLUB_BODY.length]
    let size = type === 'build' ? (body >= 40 ? 4 : 2) : type === 'break' ? rng.pick([4, 8]) : 8
    size = Math.min(size, body)
    if (body - size > 0 && body - size < 4) size = body
    out.push({ type, bars: size })
    body -= size
    i++
  }
  // never end the body on a build
  const last = out[out.length - 1]
  if (last.type === 'build') last.type = 'B'
  out.push({ type: 'outro', bars: outro })
  let bar = 0
  return out.map((s) => {
    const r = { ...s, startBar: bar }
    bar += s.bars
    return r
  })
}

/**
 * Playlist theme: songs come in blocks that share an anchor style. Each new
 * block drifts to a neighbouring style (or, with more variety, anywhere).
 */
export function themeFor(seed: number, index: number, gen: GenSettings): StyleId {
  const enabled = gen.styles.length ? gen.styles : STYLES.map((s) => s.id)
  const v = gen.variety
  const blockLen = Math.round(4 + 8 * (1 - v))
  const block = Math.floor(index / blockLen)
  // with a set arc, each block's theme leans toward the styles that fit where the block sits in the arc
  let sw = styleWeights(gen, arcLevelAt(gen, 0))
  let theme = pickW(new Rng(hashSeed(seed, 'theme', 0)), enabled, sw)
  for (let b = 1; b <= block; b++) {
    if (gen.arc && gen.arc !== 'flat') sw = styleWeights(gen, arcLevelAt(gen, b * blockLen))
    const r = new Rng(hashSeed(seed, 'theme', b))
    if (r.chance(0.35 * (1 - v) * keepW(sw, theme))) continue // linger on the same theme
    const nb = STYLE_MAP[theme].neighbors.filter((x) => enabled.includes(x) && arcFits(gen, sw, x))
    const others = enabled.filter((x) => x !== theme)
    if (nb.length && r.chance(0.85 - 0.5 * v)) theme = pickW(r, nb, sw)
    else if (others.length) theme = pickW(r, others, sw)
  }
  return theme
}

function pickStyle(rng: Rng, theme: StyleId, gen: GenSettings, index: number): StyleId {
  const enabled = gen.styles.length ? gen.styles : STYLES.map((s) => s.id)
  const v = gen.variety
  const sw = styleWeights(gen, arcLevelAt(gen, index))
  if (rng.chance((1 - v) * keepW(sw, theme))) return theme
  const nb = STYLE_MAP[theme].neighbors.filter((x) => enabled.includes(x) && arcFits(gen, sw, x))
  if (nb.length && rng.chance(1 - v)) return pickW(rng, nb, sw)
  return pickW(rng, enabled, sw)
}

// ---- live-radio steering: taste (ratings) and time-of-day drift ----
// Both are optional GenSettings fields that only the live player sets. When
// they are absent every pick below consumes the RNG exactly like a plain
// pick, so seeds and exports plan the same songs as without them.

type Weights = Partial<Record<StyleId, number>> | null

/** one RNG draw either way: uniform without weights, weighted with them */
function pickW<T extends string>(rng: Rng, arr: readonly T[], w: Partial<Record<T, number>> | null): T {
  return w ? rng.weighted(arr.map((x) => [x, w[x] ?? 1] as const)) : rng.pick(arr)
}
/** disliked styles are less likely to keep their slot (never more likely) */
const keepW = (w: Weights, s: StyleId) => (w ? Math.min(1, w[s] ?? 1) : 1)

const tasteMul = (score: number | undefined, k: number) => Math.exp(k * clamp(score ?? 0, -4, 4))

/** dayparts the drift slides through: anchor hour and energy / tempo nudges */
const DAYPARTS: { hour: number; energy: number; tempo: number }[] = [
  { hour: 8, energy: 0.12, tempo: 0.25 }, // morning: upbeat
  { hour: 14, energy: 0.06, tempo: 0.1 }, // afternoon
  { hour: 19.5, energy: -0.05, tempo: -0.1 }, // evening: dusky
  { hour: 1.5, energy: -0.22, tempo: -0.35 }, // late night: sleepy
]
/** style affinity per daypart (morning, afternoon, evening, late night) */
const DAYPART_STYLE: Record<StyleId, [number, number, number, number]> = {
  chillhop: [1.3, 1.3, 1, 0.7],
  jazz: [0.8, 1, 1.4, 1.1],
  sleepy: [0.25, 0.45, 0.9, 2.4],
  boombap: [1.1, 1.3, 1, 0.55],
  bossa: [1.8, 1.4, 0.9, 0.5],
  dusk: [0.45, 0.7, 1.8, 1.4],
  rainy: [0.6, 0.8, 1.2, 1.9],
  indie: [1.5, 1.4, 0.9, 0.4],
  techno: [0.5, 0.8, 1.3, 0.7],
  house: [0.9, 1.2, 1.3, 0.6],
  dnb: [0.7, 1, 1.3, 0.7],
  outrun: [0.5, 0.8, 1.6, 1.1],
  funk: [1.6, 1.4, 0.9, 0.4],
  dub: [0.9, 1.2, 1.1, 0.9],
  chip: [1.4, 1.4, 0.8, 0.4],
  citypop: [1.2, 1.3, 1.3, 0.6],
  koto: [1.1, 1, 1, 1.3],
  amapiano: [0.6, 1, 1.4, 0.7],
  afrobeat: [1.3, 1.4, 1.2, 0.45],
}

/** blend of the two dayparts around `hour` (cyclic, linear in between) */
function daypartMix(hour: number): [number, number][] {
  const h = ((hour % 24) + 24) % 24
  const order = [3, 0, 1, 2] // late night -> morning -> afternoon -> evening -> late night
  for (let i = 0; i < order.length; i++) {
    const a = order[i], b = order[(i + 1) % order.length]
    const ha = DAYPARTS[a].hour, hb = DAYPARTS[b].hour + (DAYPARTS[b].hour < ha ? 24 : 0)
    const hh = h < ha ? h + 24 : h
    if (hh >= ha && hh < hb) {
      const t = (hh - ha) / (hb - ha)
      const s = 0.5 - 0.5 * Math.cos(Math.PI * t) // ease in/out
      return [[a, 1 - s], [b, s]]
    }
  }
  return [[0, 1]]
}

/** how time-of-day drift biases the radio at local `hour` (0..24) */
export function driftBias(hour: number): { energy: number; tempo: number; styles: Record<StyleId, number> } {
  const mix = daypartMix(hour)
  let energy = 0, tempo = 0
  const styles = {} as Record<StyleId, number>
  for (const [d, w] of mix) {
    energy += w * DAYPARTS[d].energy
    tempo += w * DAYPARTS[d].tempo
  }
  for (const id of Object.keys(DAYPART_STYLE) as StyleId[]) {
    // geometric blend so a 2.4x favourite fades smoothly into a 0.5x one
    styles[id] = Math.exp(mix.reduce((acc, [d, w]) => acc + w * Math.log(DAYPART_STYLE[id][d]), 0))
  }
  return { energy, tempo, styles }
}

/** combined style weights from taste, drift and the set arc's level, or null when none is set */
function styleWeights(gen: GenSettings, arcLevel = 0): Weights {
  const ts = gen.taste?.styles
  const hasTaste = !!ts && Object.values(ts).some((x) => x)
  if (!hasTaste && gen.drift === undefined && !arcLevel) return null
  const dr = gen.drift !== undefined ? driftBias(gen.drift).styles : null
  const w: Weights = {}
  for (const s of STYLES) w[s.id] = tasteMul(ts?.[s.id], 0.6) * (dr ? dr[s.id] : 1) * Math.exp(2.2 * arcLevel * STYLE_LIFT[s.id])
  if (arcLevel) {
    // relative to the best fit, so a theme that doesn't suit this part of the set doesn't linger
    const top = Math.max(...(gen.styles.length ? gen.styles : STYLES.map((s) => s.id)).map((s) => w[s] ?? 1))
    for (const s of STYLES) w[s.id] = w[s.id]! / top
  }
  return w
}

// ---- set arcs: an energy / tempo / style shape across a whole mix ----

export const ARCS: { id: SetArc; name: string; blurb: string }[] = [
  { id: 'flat', name: 'Flat', blurb: 'the same vibe all the way through' },
  { id: 'warmup', name: 'Warm-up → peak → cool-down', blurb: 'starts mellow, peaks about two thirds in, settles at the end' },
  { id: 'build', name: 'Slow build', blurb: 'starts calm and keeps climbing to the end' },
  { id: 'winddown', name: 'Wind down (sleep)', blurb: 'starts easy and keeps getting slower and softer' },
]

/** how lively a style is (-1 sleepy .. 1 peak-time club), for leaning the style choice along an arc */
const STYLE_LIFT: Record<StyleId, number> = {
  sleepy: -1, rainy: -0.8, dusk: -0.45, koto: -0.35, jazz: -0.25, bossa: -0.05, chillhop: 0.15, boombap: 0.35,
  dub: 0.3, citypop: 0.5, indie: 0.6, amapiano: 0.6, funk: 0.7, afrobeat: 0.7, outrun: 0.7, chip: 0.75, house: 0.85,
  techno: 1, dnb: 1,
}

const ease = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x, 0, 1))

/** the arc's level at position x (0..1 through the set): -1 calm .. 0 as set .. 1 peak */
export function arcLevel(arc: SetArc | undefined, x: number): number {
  x = clamp(x, 0, 1)
  switch (arc) {
    case 'warmup':
      return x < 0.62 ? -0.7 + 1.7 * ease(x / 0.62) : 1 - 1.8 * ease((x - 0.62) / 0.38)
    case 'build':
      return -0.8 + 1.8 * ease(x)
    case 'winddown':
      return 0.1 - 1.1 * ease(x)
    default:
      return 0
  }
}

/**
 * where song `index` sits in the set (0..1); the live radio's arc spans an hour
 * unless told otherwise, starting at song `arcStart` (when the shape was picked)
 */
export function arcPos(gen: GenSettings, index: number): number {
  return clamp(((index - (gen.arcStart ?? 0) + 0.5) * (gen.songLength + GAP)) / (gen.arcLength ?? 3600), 0, 1)
}

/** along an arc, a neighbouring style only counts as a neighbour if it suits this part of the set */
const arcFits = (gen: GenSettings, w: Weights, s: StyleId) => !w || !gen.arc || gen.arc === 'flat' || (w[s] ?? 1) >= 0.3

const arcLevelAt = (gen: GenSettings, index: number) => (gen.arc && gen.arc !== 'flat' ? arcLevel(gen.arc, arcPos(gen, index)) : 0)

/** instrument table reweighted by taste (same array back when there is none) */
function tasteInst<T extends string>(items: [T, number][], gen: GenSettings): [T, number][] {
  const ti = gen.taste?.instruments
  if (!ti || !items.some(([k]) => ti[k])) return items
  return items.map(([k, w]) => [k, w * tasteMul(ti[k], 0.5)])
}

/** energy / tempo settings after taste and drift nudges */
function feel(gen: GenSettings): { energy: number; tempo: number } {
  let energy = gen.energy, tempo = gen.tempo
  if (gen.taste?.energy) energy = clamp(energy + gen.taste.energy, 0, 1)
  if (gen.taste?.tempo) tempo = clamp(tempo + gen.taste.tempo, -1, 1)
  if (gen.drift !== undefined) {
    const d = driftBias(gen.drift)
    energy = clamp(energy + d.energy, 0, 1)
    tempo = clamp(tempo + d.tempo, -1, 1)
  }
  return { energy, tempo }
}

// variant comes from its own stream so adding it shifted none of the other draws
const tone = (rng: Rng, vr: Rng): Timbre => ({ bright: rng.next(), decay: rng.next(), detune: rng.next(), character: rng.next(), variant: vr.next() })

export interface PlanContext {
  prev?: SongPlan
  /** exact musical length in seconds (export fitting) */
  fit?: number
  /** last song of an export: must end exactly, never mixes */
  last?: boolean
  /** the following song is the last of an export (so it won't mix in) */
  nextLast?: boolean
  /** "more like this": keep this song's sound, write new music */
  template?: SongPlan
}

/** bars of overlap when two club tracks are beat-matched */
export const MIX_BARS = 4
const MIN_CLUB_BARS = 28

/** style of song `index`, decided independently of everything else so neighbours can look ahead */
export function styleFor(seed: number, index: number, gen: GenSettings): StyleId {
  return pickStyle(new Rng(hashSeed(seed, 'style', index)), themeFor(seed, index, gen), gen, index)
}

const fitsTempo = (bpm: number, st: StyleId) => bpm >= STYLE_MAP[st].bpm[0] * 0.94 && bpm <= STYLE_MAP[st].bpm[1] * 1.06

/** when song `next` starts, given the previous song's start */
export function nextStart(prevStart: number, prev: SongPlan, next: SongPlan): number {
  return prev.mixOut && next.mixIn ? prevStart + prev.musicLen - MIX_BARS * prev.bar : prevStart + prev.musicLen + GAP
}

export function planSong(seed: number, index: number, gen: GenSettings, pc: PlanContext = {}): SongPlan {
  const rng = new Rng(hashSeed(seed, 'song', index))
  const T = pc.template
  const prev = pc.prev
  const theme = T?.theme ?? themeFor(seed, index, gen)
  const styleId = T?.style ?? styleFor(seed, index, gen)
  const st = STYLE_MAP[styleId]
  const form = st.form ?? 'song'
  // set arc: lift (or calm) the energy, tempo and density where this song sits in the set
  const arcL = T ? 0 : arcLevelAt(gen, index)
  const cx = arcL ? clamp(gen.complexity + 0.1 * arcL, 0, 1) : gen.complexity
  let { energy: en, tempo: tempoSet } = feel(gen)
  if (arcL) {
    en = clamp(en + 0.3 * arcL, 0, 1)
    tempoSet = clamp(tempoSet + 0.5 * arcL, -1, 1)
  }

  // beat-matched mix from the previous club track?
  const mixIn =
    !T && !pc.last && !!prev?.mixOut && form === 'club' && fitsTempo(prev.bpm, styleId) && (pc.fit === undefined || (pc.fit * prev.bpm) / 240 >= MIN_CLUB_BARS)

  // harmonic key choice: stay, or move by a fourth/fifth/relative step
  let key = rng.int(0, 12)
  if (T) key = (T.key + rng.weighted([[0, 3], [5, 1], [7, 1]] as const)) % 12
  else if (prev && mixIn) key = (prev.key + rng.weighted([[0, 2], [5, 1], [7, 1]] as const)) % 12
  else if (prev && rng.chance(0.65)) key = (prev.key + rng.pick([5, 7, 2, 10, 3, 9])) % 12
  else if (prev && key === prev.key) key = (key + rng.pick([2, 3, 5, 7, 9])) % 12

  const wantMode = T?.mode ?? rng.weighted(st.modes)
  const progA = pickProgression(rng, st.flavors, wantMode, cx)
  const mode: ModeId = progA.mode
  const progB = rng.chance(0.75) ? pickRelatedProgression(rng, mode, st.flavors, cx, progA.chords) : progA.chords
  const progBridge = pickRelatedProgression(rng, mode, st.flavors, cx, progB)

  let [lo, hi] = st.bpm
  // aim for a tempo the next club track can match
  const nextStyle = styleFor(seed, index + 1, gen)
  const nst = STYLE_MAP[nextStyle]
  const wantsMixOut = !T && !pc.last && !pc.nextLast && form === 'club' && (nst.form ?? 'song') === 'club'
  if (wantsMixOut && !mixIn) {
    const ilo = Math.max(lo, nst.bpm[0])
    const ihi = Math.min(hi, nst.bpm[1])
    if (ilo <= ihi && rng.chance(0.85)) [lo, hi] = [ilo, ihi]
  }
  const bias = clamp(0.5 + 0.35 * tempoSet + 0.2 * (en - 0.5) + rng.normal(0, 0.18), 0, 1)
  let bpm = T ? T.bpm * rng.range(0.97, 1.03) : mixIn ? prev!.bpm : lo + (hi - lo) * bias

  const target = pc.fit ?? clamp(gen.songLength * rng.range(0.78, 1.22), 30, 900)
  let totalBars = Math.max(2, Math.round((target * bpm) / 240))
  if (mixIn) totalBars = Math.max(MIN_CLUB_BARS, totalBars) // tempo is locked: length is approximate
  else if (pc.fit) bpm = (totalBars * 240) / pc.fit
  else bpm = Math.round(bpm * 10) / 10
  const beat = 60 / bpm
  const bar = beat * 4
  const mixOut = wantsMixOut && totalBars >= MIN_CLUB_BARS && fitsTempo(bpm, nextStyle)
  const sections = form === 'club' ? buildClubStructure(rng, totalBars) : buildStructure(rng, totalBars)

  const swingStyle = rng.range(st.swing[0], st.swing[1])
  const swing = clamp(0.5 + (swingStyle - 0.5) * gen.swing * 2, 0.5, 0.72)

  let drums = rng.weighted(st.drums)
  if (en < 0.25 && drums !== 'none' && rng.chance(0.5)) drums = 'ambient'
  if (en > 0.75 && drums === 'ambient' && rng.chance(0.6)) drums = 'halftime'

  const keys = rng.weighted(tasteInst(st.keys, gen))
  let comp = rng.weighted(st.comps)
  if (keys === 'distguitar') comp = 'power'
  else if (comp === 'power') comp = 'strum'
  if (keys === 'clav' && rng.chance(0.7)) comp = 'scratch'
  else if (comp === 'scratch' && keys !== 'clav' && keys !== 'guitar') comp = 'stabs'
  const bass = rng.weighted(tasteInst(st.bass, gen))
  let bassline = rng.weighted(st.basslines)
  if (bass === 'acid') bassline = 'acid'
  else if (bass === 'reese' && form === 'club') bassline = 'reese'
  else if (bassline === 'acid') bassline = 'offbeat'
  const dbl = st.doubles?.filter(([k]) => k !== keys) ?? []
  const keys2 = dbl.length && rng.chance(st.doubleChance ?? 0.35) ? rng.weighted(tasteInst(dbl, gen)) : null
  const tr = rng.fork('tone')
  const vr = rng.fork('variant')

  const crush = rng.chance(st.crushChance) ? rng.range(0.25, 0.75) : 0
  let lead = rng.weighted(tasteInst(st.leads, gen))
  if ((lead as string) === keys) lead = rng.weighted(tasteInst(st.leads, gen))
  const hasB = sections.some((s) => s.type === 'B')
  const ending: SongPlan['ending'] = mixOut
    ? 'mix'
    : pc.last
      ? rng.chance(0.8)
        ? 'ring'
        : 'fade'
      : rng.chance(st.tapeStopChance)
        ? 'tapestop'
        : rng.chance(0.3)
          ? 'fade'
          : 'ring'

  const plan: SongPlan = {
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
    keys,
    lead,
    bass,
    pad: rng.weighted(tasteInst(st.pads, gen)),
    drums,
    kit: rng.weighted(st.kits),
    comp,
    bassline,
    energy: clamp(en + rng.normal(0, 0.1), 0, 1),
    complexity: clamp(cx + rng.normal(0, 0.1), 0, 1),
    pump: gen.pump,
    layers: { ...gen.layers },
    reverb: st.reverb,
    crush,
    introFilter: rng.chance(form === 'club' ? 0.75 : 0.55),
    breakFilter: rng.chance(form === 'club' ? 0.85 : 0.5),
    ending,
    liftLast: hasB && cx > 0.45 && form === 'song' && rng.chance(0.18) ? rng.pick([1, 2]) : 0,
    form,
    keysEcho: st.keysEcho ?? 0,
    keys2,
    extras: st.extras ?? ['bell', 'musicbox', 'vibes', 'guitar', 'kalimba', 'marimba'],
    theme,
    tone: { keys: tone(tr, vr), lead: tone(tr, vr), bass: tone(tr, vr), pad: tone(tr, vr), drums: tone(tr, vr) },
    mixIn,
    mixOut,
    playlistSeed: seed,
  }
  if (gen.imperfection) plan.imperfection = clamp(gen.imperfection, 0, 1)
  if (gen.arc && gen.arc !== 'flat' && !T) plan.arcAt = { pos: arcPos(gen, index), level: arcL }
  if (T) {
    // keep the template's sound: instruments, timbre, kit, groove
    const keep = ['keys', 'keys2', 'lead', 'bass', 'pad', 'drums', 'kit', 'comp', 'bassline', 'tone', 'swing', 'crush', 'keysEcho', 'extras', 'theme', 'hue'] as const
    for (const k of keep) (plan as unknown as Record<string, unknown>)[k] = structuredClone(T[k])
    plan.seed = hashSeed(T.seed, 'like', index)
    plan.likeOf = T.likeOf ?? T.title
  }
  return plan
}

/** Plan a sequence of songs whose total length is exactly `duration` seconds. */
export function planMix(seed: number, gen: GenSettings, duration: number): { songs: SongPlan[]; starts: number[] } {
  const rng = new Rng(hashSeed(seed, 'mix', duration))
  const avail = duration - TAIL
  let n = Math.max(1, Math.round((avail + GAP) / (gen.songLength + GAP)))
  // never make songs shorter than ~20s of music
  while (n > 1 && (avail - (n - 1) * GAP) / n < 20) n--
  // a set arc spans exactly this mix: song i sits at (i + 0.5) / n
  if (gen.arc && gen.arc !== 'flat') gen = { ...gen, arcLength: n * (gen.songLength + GAP), arcStart: 0 }
  const w = Array.from({ length: n }, () => rng.range(0.8, 1.2))
  const songs: SongPlan[] = []
  const starts: number[] = []
  for (let i = 0; i < n; i++) {
    const prev = songs[i - 1]
    const ps = starts[i - 1] ?? 0
    const last = i === n - 1
    // estimated start (exact unless this song gets beat-matched in)
    const est = prev ? ps + prev.musicLen + (prev.mixOut ? -MIX_BARS * prev.bar : GAP) : 0
    const left = n - i
    const wsum = w.slice(i).reduce((a, b) => a + b, 0)
    const fit = last ? avail - (prev ? ps + prev.musicLen + GAP : 0) : ((avail - est - (left - 1) * GAP) * w[i]) / wsum
    const p = planSong(seed, i, gen, { fit, prev, last, nextLast: i + 1 === n - 1 })
    songs.push(p)
    starts.push(prev ? nextStart(ps, prev, p) : 0)
  }
  return { songs, starts }
}

/** Each playlist (seed) decides whether it's "on a record": none, or a light 10–20% crackle. */
export function playlistVinyl(seed: number): number {
  const r = new Rng(hashSeed(seed, 'vinyl'))
  return r.chance(0.4) ? 0 : Math.round(r.range(0.1, 0.2) * 100) / 100
}

export function modeLabel(mode: ModeId): string {
  return mode === 'major' ? 'major' : mode === 'minor' ? 'minor' : mode
}

export { MODE_SCALES }
