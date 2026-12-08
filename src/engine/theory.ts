// Harmony: chord qualities, progression banks and voice-leading.
import { Rng, hashSeed } from './rng'

export const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12)

export const QUALITIES: Record<string, number[]> = {
  maj7: [0, 4, 7, 11],
  maj9: [0, 4, 7, 11, 14],
  'maj7#11': [0, 4, 11, 14, 18],
  '6/9': [0, 4, 7, 9, 14],
  m7: [0, 3, 7, 10],
  m9: [0, 3, 7, 10, 14],
  m11: [0, 3, 7, 10, 17],
  m6: [0, 3, 7, 9, 14],
  mMaj7: [0, 3, 7, 11, 14],
  '7': [0, 4, 7, 10],
  '9': [0, 4, 7, 10, 14],
  '13': [0, 4, 10, 14, 21],
  '7b9': [0, 4, 7, 10, 13],
  '7#9': [0, 4, 10, 15],
  '7sus': [0, 5, 7, 10, 14],
  m7b5: [0, 3, 6, 10],
  add9: [0, 4, 7, 14],
  madd9: [0, 3, 7, 14],
  maj: [0, 4, 7],
  min: [0, 3, 7],
  sus2: [0, 2, 7],
  '5': [0, 7, 12],
  sus4: [0, 5, 7],
  // pentatonic-safe copies that low complexity never simplifies (madd9 -> m7 would
  // add a minor 7th that hirajoshi/yo don't have)
  kmadd9: [0, 3, 7, 14],
  kadd9: [0, 4, 7, 14],
  k7sus: [0, 5, 7, 10, 14],
}

/** "simple" fallbacks used when complexity is low */
const SIMPLIFY: Record<string, string> = {
  maj9: 'maj7', 'maj7#11': 'maj7', '6/9': 'maj7', m9: 'm7', m11: 'm7', m6: 'm7', mMaj7: 'm7',
  '9': '7', '13': '7', '7b9': '7', '7#9': '7', '7sus': '7', add9: 'maj7', madd9: 'm7',
}

export type Chord = [degree: number, quality: string]
export type ModeId = 'major' | 'minor' | 'dorian' | 'mixolydian' | 'lydian' | 'phrygian' | 'hirajoshi' | 'yo'

export const MODE_SCALES: Record<ModeId, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  // Japanese pentatonics: hirajoshi (minor, koto tuning) and yo (open, folk)
  hirajoshi: [0, 2, 3, 7, 8],
  yo: [0, 2, 5, 7, 9],
}
export const PENTATONIC: Record<ModeId, number[]> = {
  major: [0, 2, 4, 7, 9],
  minor: [0, 3, 5, 7, 10],
  dorian: [0, 3, 5, 7, 10],
  mixolydian: [0, 2, 4, 7, 9],
  lydian: [0, 2, 4, 7, 9],
  phrygian: [0, 3, 5, 7, 10],
  hirajoshi: [0, 2, 3, 7, 8],
  yo: [0, 2, 5, 7, 9],
}

export type ProgFlavor = 'chill' | 'jazz' | 'neosoul' | 'simple' | 'dreamy' | 'bossa' | 'rock' | 'techno' | 'funk' | 'dub' | 'chip' | 'citypop' | 'koto' | 'amapiano' | 'afrobeat'

interface ProgEntry {
  mode: ModeId
  flavors: ProgFlavor[]
  chords: Chord[]
}

// Degrees are semitones above the tonic.
const PROGS: ProgEntry[] = [
  // ---- major
  { mode: 'major', flavors: ['chill', 'jazz'], chords: [[2, 'm9'], [7, '13'], [0, 'maj9'], [9, 'm9']] },
  { mode: 'major', flavors: ['chill', 'simple'], chords: [[0, 'maj7'], [4, 'm7'], [9, 'm9'], [5, 'maj9']] },
  { mode: 'major', flavors: ['chill', 'neosoul'], chords: [[5, 'maj9'], [4, 'm7'], [2, 'm9'], [0, 'maj9']] },
  { mode: 'major', flavors: ['chill', 'dreamy'], chords: [[9, 'm9'], [5, 'maj7'], [0, '6/9'], [7, '7sus']] },
  { mode: 'major', flavors: ['chill', 'jazz'], chords: [[0, 'maj9'], [5, 'maj9'], [2, 'm11'], [7, '13']] },
  { mode: 'major', flavors: ['neosoul'], chords: [[5, 'maj7'], [7, '9'], [4, 'm7'], [9, 'm9']] },
  { mode: 'major', flavors: ['neosoul', 'chill'], chords: [[5, 'maj9'], [4, '7#9'], [9, 'm9'], [0, 'maj9']] },
  { mode: 'major', flavors: ['jazz'], chords: [[2, 'm9'], [7, '7b9'], [0, 'maj9'], [0, '6/9']] },
  { mode: 'major', flavors: ['jazz'], chords: [[0, 'maj9'], [9, '7b9'], [2, 'm9'], [7, '13']] },
  { mode: 'major', flavors: ['jazz', 'bossa'], chords: [[4, 'm7b5'], [9, '7b9'], [2, 'm9'], [7, '13']] },
  { mode: 'major', flavors: ['simple', 'dreamy'], chords: [[0, 'add9'], [7, 'add9'], [9, 'madd9'], [5, 'maj7']] },
  { mode: 'major', flavors: ['simple'], chords: [[5, 'maj7'], [0, 'maj7'], [5, 'maj7'], [7, '7sus']] },
  { mode: 'major', flavors: ['dreamy'], chords: [[0, 'maj9'], [4, 'm7'], [5, 'maj7#11'], [5, 'maj9']] },
  { mode: 'major', flavors: ['bossa'], chords: [[0, 'maj9'], [2, '9'], [2, 'm9'], [7, '7b9']] },
  { mode: 'major', flavors: ['bossa', 'jazz'], chords: [[0, '6/9'], [3, '7'], [2, 'm9'], [7, '13']] },
  // ---- minor
  { mode: 'minor', flavors: ['chill'], chords: [[0, 'm9'], [5, 'm9'], [10, '9'], [3, 'maj7']] },
  { mode: 'minor', flavors: ['chill', 'neosoul'], chords: [[0, 'm11'], [8, 'maj7'], [3, 'maj9'], [10, '13']] },
  { mode: 'minor', flavors: ['simple', 'chill'], chords: [[0, 'm9'], [3, 'maj7'], [5, 'm7'], [7, 'm7']] },
  { mode: 'minor', flavors: ['chill', 'dreamy'], chords: [[8, 'maj9'], [7, 'm7'], [5, 'm9'], [0, 'm9']] },
  { mode: 'minor', flavors: ['simple'], chords: [[0, 'm7'], [8, 'maj7'], [5, 'm7'], [7, 'm7']] },
  { mode: 'minor', flavors: ['jazz'], chords: [[2, 'm7b5'], [7, '7b9'], [0, 'm9'], [0, 'm6']] },
  { mode: 'minor', flavors: ['jazz', 'bossa'], chords: [[0, 'mMaj7'], [0, 'm7'], [5, '9'], [7, '7b9']] },
  { mode: 'minor', flavors: ['neosoul'], chords: [[8, 'maj7'], [10, '13'], [7, 'm7'], [0, 'm9']] },
  { mode: 'minor', flavors: ['dreamy'], chords: [[0, 'madd9'], [8, 'maj7#11'], [3, 'maj9'], [10, '7sus']] },
  // ---- dorian
  { mode: 'dorian', flavors: ['chill', 'neosoul'], chords: [[0, 'm9'], [5, '13'], [0, 'm9'], [5, '13']] },
  { mode: 'dorian', flavors: ['chill'], chords: [[0, 'm9'], [2, 'm7'], [3, 'maj9'], [5, '9']] },
  { mode: 'dorian', flavors: ['neosoul', 'jazz'], chords: [[0, 'm11'], [5, '9'], [10, 'maj9'], [3, 'maj7']] },
  { mode: 'dorian', flavors: ['dreamy', 'simple'], chords: [[0, 'm9'], [10, 'add9'], [5, 'add9'], [0, 'm9']] },
  // ---- mixolydian
  { mode: 'mixolydian', flavors: ['chill', 'neosoul'], chords: [[0, '9'], [10, 'maj7'], [5, 'maj9'], [0, '9']] },
  { mode: 'mixolydian', flavors: ['simple', 'dreamy'], chords: [[0, 'add9'], [10, 'add9'], [5, 'maj7'], [7, 'm7']] },
  // ---- lydian
  { mode: 'lydian', flavors: ['dreamy'], chords: [[0, 'maj7#11'], [2, '9'], [0, 'maj9'], [2, '9']] },
  { mode: 'lydian', flavors: ['dreamy', 'chill'], chords: [[0, 'maj9'], [2, 'add9'], [11, 'm7'], [9, 'm9']] },
  // ---- rock
  { mode: 'major', flavors: ['rock', 'chip'], chords: [[0, 'maj'], [7, 'maj'], [9, 'min'], [5, 'maj']] },
  { mode: 'major', flavors: ['rock', 'chip'], chords: [[0, 'maj'], [5, 'maj'], [9, 'min'], [7, 'maj']] },
  { mode: 'major', flavors: ['rock'], chords: [[5, 'maj'], [0, 'maj'], [7, 'maj'], [9, 'min']] },
  { mode: 'major', flavors: ['rock', 'simple'], chords: [[0, 'sus2'], [9, 'min'], [5, 'add9'], [7, 'sus2']] },
  { mode: 'mixolydian', flavors: ['rock'], chords: [[0, 'maj'], [10, 'maj'], [5, 'maj'], [0, 'maj']] },
  { mode: 'minor', flavors: ['rock', 'chip'], chords: [[0, 'min'], [8, 'maj'], [3, 'maj'], [10, 'maj']] },
  { mode: 'minor', flavors: ['rock', 'chip'], chords: [[0, 'min'], [10, 'maj'], [8, 'maj'], [10, 'maj']] },
  { mode: 'dorian', flavors: ['rock'], chords: [[0, 'min'], [5, 'maj'], [0, 'min'], [5, 'maj']] },
  // ---- techno / house (vamps)
  { mode: 'minor', flavors: ['techno'], chords: [[0, 'm7'], [0, 'm7'], [0, 'm7'], [0, 'm7']] },
  { mode: 'minor', flavors: ['techno'], chords: [[0, 'm9'], [0, 'm9'], [8, 'maj7'], [10, '7sus']] },
  { mode: 'phrygian', flavors: ['techno'], chords: [[0, 'm7'], [1, 'maj7'], [0, 'm7'], [1, 'maj7']] },
  { mode: 'phrygian', flavors: ['techno', 'dub'], chords: [[0, 'min'], [0, 'min'], [1, 'maj'], [0, 'min']] },
  { mode: 'dorian', flavors: ['techno', 'funk'], chords: [[0, 'm9'], [0, 'm9'], [5, '9'], [5, '9']] },
  { mode: 'minor', flavors: ['techno', 'dreamy'], chords: [[0, 'm9'], [3, 'maj9'], [0, 'm9'], [3, 'maj9']] },
  // ---- funk
  { mode: 'mixolydian', flavors: ['funk'], chords: [[0, '9'], [0, '9'], [5, '9'], [0, '9']] },
  { mode: 'dorian', flavors: ['funk'], chords: [[0, 'm7'], [0, 'm7'], [5, '9'], [5, '9']] },
  { mode: 'mixolydian', flavors: ['funk'], chords: [[0, '7#9'], [0, '7#9'], [5, '9'], [7, '9']] },
  { mode: 'dorian', flavors: ['funk', 'neosoul'], chords: [[0, 'm11'], [3, 'maj7'], [5, '13'], [5, '7sus']] },
  // ---- dub / reggae
  { mode: 'minor', flavors: ['dub'], chords: [[0, 'min'], [0, 'min'], [5, 'min'], [7, 'min']] },
  { mode: 'minor', flavors: ['dub'], chords: [[0, 'm7'], [10, 'maj'], [0, 'm7'], [10, 'maj']] },
  { mode: 'major', flavors: ['dub'], chords: [[0, 'maj'], [5, 'maj'], [7, 'maj'], [5, 'maj']] },
  { mode: 'dorian', flavors: ['dub'], chords: [[0, 'm7'], [5, 'maj'], [0, 'm7'], [5, 'maj']] },
  // ---- chip
  { mode: 'major', flavors: ['chip'], chords: [[0, 'maj'], [9, 'min'], [2, 'min'], [7, 'maj']] },
  { mode: 'minor', flavors: ['chip'], chords: [[0, 'min'], [5, 'min'], [7, 'maj'], [0, 'min']] },
  // ---- city pop (royal road IV-V-iii-vi, "just the two of us" IV-III7-vi, ii-V-iii-VI)
  { mode: 'major', flavors: ['citypop'], chords: [[5, 'maj9'], [7, '13'], [4, 'm7'], [9, 'm9']] },
  { mode: 'major', flavors: ['citypop'], chords: [[5, 'maj9'], [4, '7#9'], [9, 'm9'], [0, '9']] },
  { mode: 'major', flavors: ['citypop'], chords: [[2, 'm9'], [7, '13'], [4, 'm7'], [9, '7b9']] },
  { mode: 'major', flavors: ['citypop'], chords: [[0, 'maj9'], [9, 'm9'], [5, 'maj9'], [7, '7sus']] },
  { mode: 'major', flavors: ['citypop'], chords: [[5, 'maj7#11'], [7, '9'], [9, 'm9'], [2, 'm9']] },
  { mode: 'dorian', flavors: ['citypop'], chords: [[0, 'm9'], [5, '9'], [10, 'maj9'], [3, 'maj9']] },
  { mode: 'minor', flavors: ['citypop'], chords: [[8, 'maj9'], [10, '13'], [7, 'm7'], [0, 'm9']] },
  // ---- koto (chords built only from the pentatonic's own tones)
  { mode: 'hirajoshi', flavors: ['koto'], chords: [[0, 'kmadd9'], [8, 'maj7'], [0, 'kmadd9'], [7, 'sus4']] },
  { mode: 'hirajoshi', flavors: ['koto'], chords: [[8, 'maj7'], [7, 'sus4'], [0, 'kmadd9'], [0, 'sus2']] },
  { mode: 'hirajoshi', flavors: ['koto'], chords: [[0, 'sus2'], [8, 'maj7'], [7, 'sus4'], [0, 'min']] },
  { mode: 'yo', flavors: ['koto'], chords: [[0, 'sus2'], [5, 'kadd9'], [2, 'm7'], [7, 'k7sus']] },
  { mode: 'yo', flavors: ['koto'], chords: [[2, 'm11'], [0, 'sus2'], [5, 'kadd9'], [7, 'sus4']] },
  { mode: 'yo', flavors: ['koto'], chords: [[5, 'kadd9'], [7, 'k7sus'], [2, 'm7'], [0, 'sus2']] },
  { mode: 'minor', flavors: ['koto'], chords: [[0, 'm9'], [8, 'maj7'], [5, 'm7'], [0, 'm9']] },
  // ---- amapiano (jazzy two/four-chord vamps)
  { mode: 'minor', flavors: ['amapiano'], chords: [[0, 'm9'], [0, 'm9'], [5, 'm9'], [5, 'm9']] },
  { mode: 'minor', flavors: ['amapiano'], chords: [[0, 'm11'], [8, 'maj9'], [3, 'maj9'], [10, '13']] },
  { mode: 'dorian', flavors: ['amapiano'], chords: [[0, 'm9'], [5, '13'], [0, 'm9'], [10, 'maj9']] },
  { mode: 'dorian', flavors: ['amapiano'], chords: [[0, 'm11'], [2, 'm7'], [3, 'maj9'], [2, 'm7']] },
  { mode: 'major', flavors: ['amapiano'], chords: [[0, 'maj9'], [9, 'm9'], [2, 'm9'], [7, '13']] },
  { mode: 'major', flavors: ['amapiano'], chords: [[5, 'maj9'], [4, 'm7'], [2, 'm9'], [0, '6/9']] },
  // ---- afrobeat (long one- and two-chord vamps: i7 - IV9, i - bVII)
  { mode: 'dorian', flavors: ['afrobeat'], chords: [[0, 'm7'], [0, 'm7'], [0, 'm7'], [5, '9']] },
  { mode: 'dorian', flavors: ['afrobeat'], chords: [[0, 'm9'], [5, '9'], [0, 'm9'], [5, '9']] },
  { mode: 'dorian', flavors: ['afrobeat'], chords: [[0, 'm7'], [0, 'm7'], [5, '7'], [5, '7']] },
  { mode: 'dorian', flavors: ['afrobeat'], chords: [[0, 'm11'], [0, 'm11'], [10, 'maj'], [5, '9']] },
  { mode: 'minor', flavors: ['afrobeat'], chords: [[0, 'm7'], [10, 'maj'], [0, 'm7'], [10, 'maj']] },
  { mode: 'minor', flavors: ['afrobeat'], chords: [[0, 'm7'], [0, 'm7'], [8, 'maj7'], [10, '7sus']] },
  { mode: 'mixolydian', flavors: ['afrobeat'], chords: [[0, '7'], [0, '7'], [10, 'maj'], [0, '7']] },
  { mode: 'mixolydian', flavors: ['afrobeat'], chords: [[0, '9'], [5, 'maj'], [0, '9'], [10, 'maj']] },
]

export function pickProgression(rng: Rng, flavors: ProgFlavor[], mode: ModeId | null, complexity: number): { mode: ModeId; chords: Chord[] } {
  let pool = PROGS.filter((p) => p.flavors.some((f) => flavors.includes(f)) && (!mode || p.mode === mode))
  if (!pool.length) pool = PROGS.filter((p) => !mode || p.mode === mode)
  if (!pool.length) pool = PROGS
  const e = rng.pick(pool)
  const chords = e.chords.map(([d, q]): Chord => {
    // lower complexity -> strip extensions sometimes
    if (SIMPLIFY[q] && rng.chance(Math.max(0, 0.55 - complexity) * 1.6)) return [d, SIMPLIFY[q]]
    return [d, q]
  })
  return { mode: e.mode, chords }
}

/** Related progression in the same mode for B/bridge sections. */
export function pickRelatedProgression(rng: Rng, mode: ModeId, flavors: ProgFlavor[], complexity: number, avoid: Chord[]): Chord[] {
  for (let i = 0; i < 6; i++) {
    const p = pickProgression(rng, flavors, mode, complexity)
    if (p.chords.map(String).join() !== avoid.map(String).join()) return p.chords
  }
  // rotate the existing one as a fallback (starts on a different chord)
  const k = 1 + rng.int(0, avoid.length - 1)
  return [...avoid.slice(k), ...avoid.slice(0, k)]
}

// ------------------------------------------------------------ reharmonization

/** chances (per opportunity, before the complexity scale) of each harmonic colour */
export interface HarmColor {
  /** V/x on the last bar of a chord held 2+ bars, or iii -> III7 style dominants */
  secDom: number
  /** ii–V of the next section's first chord on the last bars of a section */
  iiV: number
  /** modal mixture: IV -> iv, ii -> iiø in major, v -> V7 in minor */
  borrow: number
  /** bII7 instead of a dominant resolving down a fifth */
  tritone: number
}

const NO_COLOR: HarmColor = { secDom: 0, iiV: 0, borrow: 0, tritone: 0 }
const FLAVOR_COLOR: Record<ProgFlavor, HarmColor> = {
  jazz: { secDom: 0.45, iiV: 0.5, borrow: 0.3, tritone: 0.45 },
  bossa: { secDom: 0.35, iiV: 0.4, borrow: 0.25, tritone: 0.35 },
  neosoul: { secDom: 0.25, iiV: 0.25, borrow: 0.3, tritone: 0.1 },
  chill: { secDom: 0.2, iiV: 0.2, borrow: 0.3, tritone: 0 },
  dreamy: { secDom: 0.12, iiV: 0.12, borrow: 0.35, tritone: 0 },
  simple: { secDom: 0.1, iiV: 0.1, borrow: 0.25, tritone: 0 },
  rock: { secDom: 0.12, iiV: 0, borrow: 0.3, tritone: 0 },
  chip: { secDom: 0.15, iiV: 0.05, borrow: 0.15, tritone: 0 },
  techno: NO_COLOR,
  funk: NO_COLOR,
  dub: NO_COLOR,
  citypop: { secDom: 0.35, iiV: 0.35, borrow: 0.3, tritone: 0.1 },
  // pentatonic koto harmony must stay inside its scale
  koto: NO_COLOR,
  amapiano: NO_COLOR,
  // one- and two-chord vamps
  afrobeat: NO_COLOR,
}

/** How adventurous the harmony may get for a style (club forms stay static). */
export function harmonyColor(flavors: ProgFlavor[], complexity: number, club: boolean): HarmColor {
  // club forms and vamp-based styles (techno, funk, dub) keep their static harmony
  if (club || !flavors.length || FLAVOR_COLOR[flavors[0]] === NO_COLOR) return NO_COLOR
  const out = { ...NO_COLOR }
  let wsum = 0
  flavors.forEach((f, i) => {
    const w = i === 0 ? 2 : 1
    wsum += w
    for (const k of Object.keys(out) as (keyof HarmColor)[]) out[k] += FLAVOR_COLOR[f][k] * w
  })
  const s = 0.35 + Math.max(0, Math.min(1, complexity))
  for (const k of Object.keys(out) as (keyof HarmColor)[]) out[k] = Math.min(0.9, (out[k] / wsum) * s)
  return out
}

export interface HarmBar {
  /** absolute pitch class of the chord root */
  root: number
  q: string
  /** tonic pitch class in effect for this bar */
  key: number
  /** section type, and bar index within the section */
  sec: string
  k: number
  /** index of the section in the song */
  si: number
  /** fixed chord (e.g. the final tonic), never rewritten */
  lock?: boolean
}

const DOMINANT = new Set(['7', '9', '13', '7b9', '7#9'])
const TRIADS = new Set(['maj', 'min', 'sus2', '5'])
const isMinor = (q: string) => q.startsWith('m') && !q.startsWith('maj')
const MAJORISH_MODES: ModeId[] = ['major', 'lydian', 'mixolydian']

/**
 * Colour a per-bar chord sequence in place: borrowed chords, secondary
 * dominants, ii–V turnarounds into section changes and tritone substitutions.
 * Decisions hash the section type and position in the progression cycle, so a
 * repeated section is reharmonized the same way every time it comes back.
 */
export function reharmonize(bars: HarmBar[], mode: ModeId, color: HarmColor, seed: number, cycle: number): number {
  if (!bars.length || (color.secDom <= 0 && color.iiV <= 0 && color.borrow <= 0 && color.tritone <= 0)) return 0
  const roll = (p: number, ...tag: (string | number)[]) => p > 0 && new Rng(hashSeed(seed, 'harm', ...tag)).next() < p
  const pickBy = <T>(arr: T[], ...tag: (string | number)[]) => new Rng(hashSeed(seed, 'harmpick', ...tag)).pick(arr)
  const orig = bars.map((b) => ({ root: b.root, q: b.q }))
  const changed = new Set<number>()
  const set = (i: number, root: number, q: string) => {
    if (i < 0 || i >= bars.length || bars[i].lock || changed.has(i)) return false
    bars[i].root = ((root % 12) + 12) % 12
    bars[i].q = q
    changed.add(i)
    return true
  }
  // slots: runs of the same chord inside one section
  const slots: { s: number; e: number }[] = []
  for (let i = 0; i < bars.length; i++) {
    const last = slots[slots.length - 1]
    if (last && bars[last.s].si === bars[i].si && orig[last.s].root === orig[i].root && orig[last.s].q === orig[i].q) last.e = i + 1
    else slots.push({ s: i, e: i + 1 })
  }
  const triadic = orig.every((c) => TRIADS.has(c.q))
  const jazzy = color.tritone > 0.15
  const domFor = (target: string, ...tag: (string | number)[]) =>
    triadic ? '7' : isMinor(target) ? (jazzy ? '7b9' : '7') : pickBy(jazzy ? ['13', '9', '7b9'] : ['9', '7', '13'], ...tag)

  const secLen = (si: number) => bars.filter((b) => b.si === si).length

  // ---- pass 1: ii–V turnarounds into the next section
  for (let j = 0; j + 1 < slots.length; j++) {
    const { s, e } = slots[j]
    const n = e - s
    const b0 = bars[s]
    const nx = slots[j + 1]
    const c = orig[s]
    const T = orig[nx.s]
    const len = secLen(b0.si)
    if (b0.lock || bars[nx.s].si === b0.si || bars[nx.s].lock || len < 4) continue
    if (T.q === 'm7b5' || T.root === c.root || (DOMINANT.has(c.q) && c.root === (T.root + 7) % 12)) continue
    if (!roll(color.iiV, 'iiV', b0.sec, bars[nx.s].sec, len)) continue
    const i2 = n >= 2 ? e - 2 : len >= 8 && bars[s - 1]?.si === b0.si && bars[s - 1].k >= 2 ? s - 1 : -1
    if (i2 < 0) continue
    set(i2, T.root + 2, triadic ? 'min' : isMinor(T.q) ? 'm7b5' : pickBy(['m9', 'm7', 'm11'], 'iiq', b0.sec))
    set(e - 1, T.root + 7, domFor(T.q, 'iiVq', b0.sec))
  }

  // ---- pass 2: borrowed chords and secondary dominants (aimed at the chord that now follows)
  for (let j = 0; j < slots.length; j++) {
    const { s, e } = slots[j]
    const n = e - s
    const b0 = bars[s]
    if (b0.lock || changed.has(e - 1)) continue
    const c = orig[s]
    const rel = (c.root - b0.key + 12) % 12
    const tag = [b0.sec, b0.k % cycle, n]
    const nx = slots[j + 1]
    const T = nx ? { root: bars[nx.s].root, q: bars[nx.s].q } : null
    const tRel = nx && T ? (T.root - bars[nx.s].key + 12) % 12 : -1

    // modal mixture
    if (MAJORISH_MODES.includes(mode) && rel === 5 && !isMinor(c.q) && !DOMINANT.has(c.q) && roll(color.borrow * (n >= 2 ? 1 : 0.5), 'iv', ...tag)) {
      const q = triadic ? 'min' : pickBy(['m6', 'm7', 'm9'], 'ivq', ...tag)
      set(n >= 2 ? e - 1 : s, c.root, q)
      continue
    }
    if (mode === 'major' && rel === 2 && isMinor(c.q) && c.q !== 'm7b5' && !triadic && tRel === 7 && roll(color.borrow * 0.6, 'iiø', ...tag)) {
      for (let i = s; i < e; i++) set(i, c.root, 'm7b5')
      continue
    }
    if ((mode === 'minor' || mode === 'dorian' || mode === 'phrygian') && rel === 7 && isMinor(c.q) && tRel === 0 && roll(Math.max(color.borrow, color.secDom), 'V7', ...tag)) {
      set(e - 1, c.root, triadic ? '7' : jazzy ? '7b9' : '7')
      continue
    }

    // secondary dominants
    if (!T || T.root === c.root || T.q === 'm7b5') continue
    const finalCadence = !!nx && !!bars[nx.s].lock
    const p = finalCadence ? Math.min(0.8, color.secDom * 1.8) : color.secDom
    if (c.root === (T.root + 7) % 12) {
      // already a fifth above: turn a minor chord into the dominant (iii -> III7 -> vi)
      if (isMinor(c.q) && c.q !== 'm7b5' && rel !== 0 && roll(p, 'sdq', ...tag)) for (let i = s; i < e; i++) set(i, c.root, domFor(T.q, 'sdq', ...tag))
    } else if ((n >= 2 || finalCadence) && roll(p, 'sd', ...tag, T.root - b0.key)) set(e - 1, T.root + 7, domFor(T.q, 'sd', ...tag))
  }

  // ---- tritone substitution of dominants resolving down a fifth
  if (color.tritone > 0)
    for (let i = 0; i + 1 < bars.length; i++) {
      const b = bars[i]
      const nb = bars[i + 1]
      if (!DOMINANT.has(b.q) || nb.root !== (b.root + 5) % 12) continue
      if (b.lock || nb.root === b.root) continue
      if (!roll(color.tritone, 'tt', b.sec, b.k % cycle)) continue
      b.root = (b.root + 6) % 12
      b.q = triadic ? '7' : pickBy(['9', '13', '7'], 'ttq', b.sec, b.k % cycle)
      changed.add(i)
    }
  return changed.size
}

export function chordPcs(root: number, quality: string): number[] {
  return (QUALITIES[quality] ?? QUALITIES.maj7).map((i) => (root + i) % 12)
}

/** Total semitone movement between two voicings (sorted pairing if same size, else nearest-note both ways). */
export function voiceMovement(a: number[], b: number[]): number {
  if (a.length === b.length) return a.reduce((s, x, i) => s + Math.abs(x - b[i]), 0)
  let s = 0
  for (const x of b) s += Math.min(...a.map((y) => Math.abs(x - y)))
  for (const y of a) s += Math.min(...b.map((x) => Math.abs(x - y)))
  return s / 2
}

/**
 * Pick chord tones (dropping the root on 5-note chords, the bass covers it)
 * and choose the octave placement that moves least from the previous voicing:
 * every placement inside the register window is scored on total voice
 * movement (common tones held for free), top-voice motion, drift away from the
 * register centre, and spacing (no low semitone clusters, no hollow gaps).
 */
export function voiceChord(root: number, quality: string, prev: number[] | null, center = 64, lo = 55, hi = 77): number[] {
  const ivs = QUALITIES[quality] ?? QUALITIES.maj7
  const use = ivs.length >= 5 ? ivs.slice(1) : ivs
  const pcs = [...new Set(use.map((iv) => (root + iv) % 12))]
  const opts = pcs.map((pc) => {
    const o: number[] = []
    for (let m = pc + 36; m <= 96; m += 12) if (m >= lo && m <= hi) o.push(m)
    if (!o.length) o.push(pc + 12 * Math.round((center - pc) / 12))
    return o
  })
  let best: number[] = []
  let bestCost = Infinity
  const cur: number[] = []
  const score = (v: number[]) => {
    const mean = v.reduce((a, b) => a + b, 0) / v.length
    const drift = Math.abs(mean - center)
    let c = drift * (prev ? 0.4 : 1) + Math.max(0, drift - 4) ** 2 * 0.6
    for (let i = 1; i < v.length; i++) {
      const gap = v[i] - v[i - 1]
      if (gap === 1 && v[i - 1] < 60) c += 20 // muddy low cluster
      if (gap <= 2 && v[i - 1] < 52) c += 3
      if (gap > 9) c += (gap - 9) * 0.6 // hollow
    }
    const span = v[v.length - 1] - v[0]
    if (span > 16) c += span - 16
    if (prev && prev.length) {
      c += voiceMovement(prev, v)
      c += 0.5 * Math.abs(v[v.length - 1] - prev[prev.length - 1]) // keep the top line smooth
    }
    return c
  }
  const walk = (i: number) => {
    if (i === opts.length) {
      const v = [...cur].sort((a, b) => a - b)
      const c = score(v)
      if (c < bestCost - 1e-9) {
        bestCost = c
        best = v
      }
      return
    }
    for (const m of opts[i]) {
      cur.push(m)
      walk(i + 1)
      cur.pop()
    }
  }
  walk(0)
  return best
}

export const NOTE_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B']

// ------------------------------------------------------------ melodic motifs

/** One note of a hook: start and length in beats over a 2-bar cell, pitch in scale steps from the first note. */
export interface MotifNote {
  p: number
  d: number
  s: number
}
export type Motif = MotifNote[]

/** A 2-bar hook on an 8th grid with a stepwise contour that stays within about an octave. */
export function makeMotif(rng: Rng, density: number): Motif {
  const out: Motif = []
  for (let p = 0; p < 8; ) {
    if (rng.chance(1 - density) || (p === 0 && rng.chance(0.3))) {
      p += rng.pick([0.5, 1])
      continue
    }
    const d = rng.weighted([[0.5, 4], [1, 4], [1.5, 2], [2, 1.5], [3, 0.7]] as const)
    out.push({ p, d: Math.min(d, 8 - p), s: 0 })
    p += d
  }
  if (out.length < 3) {
    out.length = 0
    out.push({ p: 0, d: 1, s: 0 }, { p: 1.5, d: 1, s: 0 }, { p: 4, d: 2, s: 0 })
  }
  let s = 0
  out.forEach((n, i) => {
    if (i) s += rng.weighted([[-2, 1], [-1, 3], [0, 1], [1, 3], [2, 1], [3, 0.4], [-3, 0.4]] as const)
    if (s > 4) s = 8 - s
    if (s < -3) s = -6 - s
    n.s = s
  })
  // lean the last note back toward home
  const last = out[out.length - 1]
  if (Math.abs(last.s) > 2) last.s -= Math.sign(last.s)
  return out
}

/** The playlist's hook library: 3-6 motifs fixed by the playlist seed and theme. */
export function playlistMotifs(seed: number, theme: string): Motif[] {
  const rng = new Rng(hashSeed(seed, 'motifs', theme))
  return Array.from({ length: rng.int(3, 7) }, () => makeMotif(rng, rng.range(0.4, 0.7)))
}

/** Same tune, re-phrased: anticipate a downbeat, split a long note, or merge a quick pair. */
export function varyRhythm(m: Motif, rng: Rng, density: number): Motif {
  let out = m.map((n) => ({ ...n }))
  const ops = 1 + (rng.chance(0.4) ? 1 : 0) + (density < 0.45 ? 1 : 0)
  for (let k = 0; k < ops; k++) {
    const op = density < 0.45 && k === ops - 1 ? 'merge' : rng.pick(['anticipate', 'split', 'merge'] as const)
    if (op === 'anticipate') {
      const c = out.filter((n, i) => i > 0 && n.p % 1 === 0 && out[i - 1].p + out[i - 1].d <= n.p - 0.5)
      if (c.length) {
        const n = rng.pick(c)
        n.p -= 0.5
        n.d += 0.5
      }
    } else if (op === 'split') {
      const c = out.filter((n) => n.d >= 1.5)
      if (c.length) {
        const n = rng.pick(c)
        const h = Math.round(n.d) / 2
        out.push({ p: n.p + h, d: n.d - h, s: n.s + rng.pick([0, 1, -1]) })
        n.d = h
      }
    } else if (out.length > 3) {
      const i = rng.int(0, out.length - 1)
      out[i].d = out[i + 1].p + out[i + 1].d - out[i].p
      out = out.filter((_, j) => j !== i + 1)
    }
    out.sort((a, b) => a.p - b.p)
  }
  return out
}

export const seqMotif = (m: Motif, k: number): Motif => m.map((n) => ({ ...n, s: n.s + k }))
/** melodic inversion, mirrored around the middle of the hook's range so it fills the same span */
export function invertMotif(m: Motif): Motif {
  const ss = m.map((n) => n.s)
  const axis = Math.max(...ss) + Math.min(...ss)
  return m.map((n) => ({ ...n, s: axis - n.s }))
}
/** shift the rhythm later by `off` beats (notes pushed past the cell are dropped) */
export const displaceMotif = (m: Motif, off: number): Motif =>
  m.filter((n) => n.p + off < 8).map((n) => ({ ...n, p: n.p + off, d: Math.min(n.d, 8 - n.p - off) }))
/** the first bar of the hook, then the same bar sequenced by `k` steps */
export function fragmentMotif(m: Motif, k: number): Motif {
  const head = m.filter((n) => n.p < 4).map((n) => ({ ...n, d: Math.min(n.d, 4 - n.p) }))
  if (head.length < 2) return seqMotif(m, k)
  return [...head, ...head.map((n) => ({ ...n, p: n.p + 4, s: n.s + k }))]
}
