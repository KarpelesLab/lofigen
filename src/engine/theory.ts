// Harmony: chord qualities, progression banks and voice-leading.
import type { Rng } from './rng'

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
}

/** "simple" fallbacks used when complexity is low */
const SIMPLIFY: Record<string, string> = {
  maj9: 'maj7', 'maj7#11': 'maj7', '6/9': 'maj7', m9: 'm7', m11: 'm7', m6: 'm7', mMaj7: 'm7',
  '9': '7', '13': '7', '7b9': '7', '7#9': '7', '7sus': '7', add9: 'maj7', madd9: 'm7',
}

export type Chord = [degree: number, quality: string]
export type ModeId = 'major' | 'minor' | 'dorian' | 'mixolydian' | 'lydian' | 'phrygian'

export const MODE_SCALES: Record<ModeId, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
}
export const PENTATONIC: Record<ModeId, number[]> = {
  major: [0, 2, 4, 7, 9],
  minor: [0, 3, 5, 7, 10],
  dorian: [0, 3, 5, 7, 10],
  mixolydian: [0, 2, 4, 7, 9],
  lydian: [0, 2, 4, 7, 9],
  phrygian: [0, 3, 5, 7, 10],
}

export type ProgFlavor = 'chill' | 'jazz' | 'neosoul' | 'simple' | 'dreamy' | 'bossa' | 'rock' | 'techno' | 'funk' | 'dub' | 'chip'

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
    let c = drift * (prev ? 0.15 : 1) + Math.max(0, drift - 5) ** 2 * 0.5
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
