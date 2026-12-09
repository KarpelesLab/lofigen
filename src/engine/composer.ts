// Turns a SongPlan into concrete timed note/drum events.
import { Rng, hashSeed } from './rng'
import {
  MODE_SCALES, PENTATONIC, QUALITIES, chordPcs, displaceMotif, fragmentMotif, harmonyColor, invertMotif, makeMotif,
  playlistMotifs, reharmonize, seqMotif, varyRhythm, voiceChord, type Chord, type HarmBar, type Motif,
} from './theory'
import { STYLE_MAP } from './styles'
import type { LeadInst, Section, SongPlan } from './types'
import { grooveBass, grooveDrums, grooveKeys } from './grooves'

export interface NoteEv {
  t: number
  m: number
  d: number
  v: number
  /** stereo slot -1..1 */
  pan?: number
  /** 808 glide target */
  slide?: number
  /** glide into this note from the previous one (acid) */
  glide?: boolean
  /** filter cutoff 0..1 (acid) */
  cut?: number
  /** accent (acid) */
  acc?: boolean
}

export type DrumKind = 'kick' | 'snare' | 'rim' | 'hat' | 'ohat' | 'phat' | 'shaker' | 'ride' | 'brush' | 'perc' | 'crash' | 'clap' | 'tom' | 'riser' | 'bell'

export interface DrumEv {
  t: number
  kind: DrumKind
  v: number
  /** playback rate (toms) */
  rate?: number
  /** duration in seconds (riser) */
  d?: number
}

export interface AutoPoint {
  t: number
  v: number
  ramp: boolean
  /** linear instead of exponential ramp */
  lin?: boolean
}

export interface Score {
  keys: NoteEv[]
  keys2: NoteEv[]
  lead: NoteEv[]
  bass: NoteEv[]
  pad: NoteEv[]
  extra: NoteEv[]
  extraInst: LeadInst
  drums: DrumEv[]
  kicks: number[]
  filter: AutoPoint[]
  gain: AutoPoint[]
  tapeStopAt: number | null
  /** the playlist motif this song plays (library index), the layers it surfaces on, and the notes quoted outside the lead */
  motif: { lib: number; layers: ('lead' | 'extra' | 'keys')[]; quoted: NoteEv[] } | null
  /** tape-speed wobble windows (rendered as a pitch wow that ends back in time); absent: none */
  wobble?: { t: number; d: number; depth: number }[]
  /** how many human mistakes were written in, by kind (absent when the song has none) */
  flaws?: Flaws
}

export interface Flaws {
  /** chord stabs played a little early or late */
  stabs: number
  /** lead notes fluffed and bent into pitch */
  fluffs: number
  /** drum fills rushed or dragged */
  fills: number
  /** extra ghost snares */
  ghosts: number
  /** hats left out */
  hats: number
  /** half-beat sampler chops (gaps) in the keys */
  chops: number
  /** bars of tape-speed wobble */
  wobbles: number
}

interface BarCtx {
  bi: number // absolute bar index
  k: number // bar index within section
  sec: Section
  t0: number
  root: number // pitch class
  q: string
  key: number
  voicing: number[]
  nextRoot: number
  last: boolean // last bar of the section
  final: boolean // last bar of the song
}

const BOSSA_CLAVE = [0, 6, 12, 20, 26] // 16th steps over two bars

/** chance that a song borrows its lead hook from the playlist's motif library */
const HOOK_REUSE = 0.45

/**
 * The song's lead hook: sometimes one of the playlist's motifs (rhythm-varied;
 * transposed and re-harmonized when it is realized), otherwise a fresh one.
 * `lib` is the library index, or -1.
 */
export function songHook(plan: SongPlan, rl: Rng, density: number): { hook: Motif; lib: number } {
  const { lib, i, rng } = borrowMotif(plan, 'hook', HOOK_REUSE)
  if (i >= 0) return { hook: varyRhythm(lib[i], rng, density), lib: i }
  return { hook: makeMotif(rl, density), lib: -1 }
}

/** the playlist's motif library and, with chance `p`, one index from it (-1 otherwise); `rng` continues the draw */
function borrowMotif(plan: SongPlan, label: string, p: number): { lib: Motif[]; i: number; rng: Rng } {
  const rng = new Rng(hashSeed(plan.seed, label))
  const lib = plan.playlistSeed === undefined ? [] : playlistMotifs(plan.playlistSeed, plan.theme)
  if (!lib.length || !rng.chance(p)) return { lib, i: -1, rng }
  // the first motif is the playlist's signature: it comes back most often
  return { lib, i: rng.weighted(lib.map((_, j) => [j, j === 0 ? 3 : j === 1 ? 1.6 : 1] as const)), rng }
}

/** chance that a song whose lead plays its own hook quotes a playlist motif on the extras layer */
const QUOTE_OWN = 0.4
/** chance that a song without a lead carries a playlist motif on another layer */
const QUOTE_NO_LEAD = 0.6

/**
 * A playlist motif quoted outside the lead: by songs whose lead plays its own
 * hook (a counter-line in a gap of the lead) and by songs with no lead at all
 * (the extras, or the top voice of the keys, carry it). Null when the lead
 * already plays a playlist motif, or the song doesn't quote one.
 */
export function songQuote(plan: SongPlan): { motif: Motif; lib: number; rng: Rng } | null {
  if (plan.lead !== 'none' && borrowMotif(plan, 'hook', HOOK_REUSE).i >= 0) return null
  const { lib, i, rng } = borrowMotif(plan, 'quote', plan.lead === 'none' ? QUOTE_NO_LEAD : QUOTE_OWN)
  return i < 0 ? null : { motif: varyRhythm(lib[i], rng, 0.5), lib: i, rng }
}

export function compose(plan: SongPlan): Score {
  const rng = new Rng(plan.seed)
  const r = {
    keys: rng.fork('keys'),
    bass: rng.fork('bass'),
    drums: rng.fork('drums'),
    lead: rng.fork('lead'),
    extra: rng.fork('extra'),
    misc: rng.fork('misc'),
  }
  const { beat, bar, swing, layers } = plan
  const swingUnit = plan.drums === 'jazz' || plan.drums === 'onedrop' ? 1 : 0.5 // beats per swing pair
  const sc: Score = {
    keys: [], keys2: [], lead: [], bass: [], pad: [], extra: [], extraInst: 'none', drums: [], kicks: [], filter: [], gain: [], tapeStopAt: null, motif: null,
  }

  /** position in beats (straight) -> seconds offset with swing */
  const sw = (p: number) => {
    const u = swingUnit
    const base = Math.floor(p / u) * u
    const f = p - base
    const h = u / 2
    const mapped = f <= h ? (f / h) * (u * swing) : u * swing + ((f - h) / h) * (u - u * swing)
    return (base + mapped) * beat
  }

  // ------------------------------------------------------------ bar contexts
  const bars: BarCtx[] = []
  const lastB = [...plan.sections].reverse().find((s) => s.type === 'B')
  let prevVoicing: number[] | null = null
  const voiceRange = plan.keys === 'guitar' || plan.keys === 'clav' ? [52, 72, 62] : plan.keys === 'musicbox' || plan.keys === 'chip' ? [64, 86, 74] : plan.keys === 'stab' ? [55, 72, 62] : [55, 77, 64]
  const harm: HarmBar[] = []
  plan.sections.forEach((sec, si) => {
    const prog: Chord[] = sec.type === 'B' ? plan.progB : sec.type === 'bridge' ? plan.progBridge : plan.progA
    const key = (plan.key + (sec === lastB ? plan.liftLast : 0)) % 12
    for (let k = 0; k < sec.bars; k++) {
      const final = sec.startBar + k === plan.totalBars - 1
      let [deg, q] = prog[Math.floor(k / plan.chordBars) % prog.length]
      const lock = final && sec.type === 'outro' && (plan.ending === 'ring' || plan.ending === 'fade')
      if (lock) {
        deg = 0
        q =
          plan.mode === 'hirajoshi' ? 'kmadd9' // stay inside the pentatonic scales
          : plan.mode === 'yo' ? 'sus2'
          : plan.mode === 'major' || plan.mode === 'lydian' || plan.mode === 'mixolydian' ? (plan.complexity > 0.4 ? 'maj9' : 'maj7')
          : 'm9'
      }
      harm.push({ root: (key + deg) % 12, q, key, sec: sec.type, k, si, lock })
    }
  })
  // borrowed chords, secondary dominants, ii–V turnarounds, tritone subs
  const color = harmonyColor(STYLE_MAP[plan.style]?.flavors ?? [], plan.complexity, plan.form === 'club')
  reharmonize(harm, plan.mode, color, plan.seed, plan.progA.length * plan.chordBars)
  plan.sections.forEach((sec) => {
    for (let k = 0; k < sec.bars; k++) {
      const bi = sec.startBar + k
      const { root, q, key } = harm[bi]
      const voicing = voiceChord(root, q, prevVoicing, voiceRange[2], voiceRange[0], voiceRange[1])
      prevVoicing = voicing
      bars.push({ bi, k, sec, t0: bi * bar, root, q, key, voicing, nextRoot: root, last: k === sec.bars - 1, final: bi === plan.totalBars - 1 })
    }
  })
  for (let i = 0; i < bars.length; i++) bars[i].nextRoot = bars[i + 1]?.root ?? bars[i].root

  const club = plan.form === 'club'
  const chordChangesAt = (b: BarCtx) => !bars[b.bi - 1] || bars[b.bi - 1].root !== b.root || bars[b.bi - 1].q !== b.q
  const modeScale = MODE_SCALES[plan.mode]
  /** move a scale note onto an altered chord tone a semitone away (C over A7 -> C#), so borrowed/secondary chords don't rub */
  const fitToChord = (m: number, b: BarCtx) => {
    for (const pc of chordPcs(b.root, b.q)) {
      if (modeScale.includes((pc - b.key + 12) % 12)) continue
      if ((m + 1) % 12 === pc) return m + 1
      if ((m + 11) % 12 === pc) return m - 1
    }
    return m
  }

  // ------------------------------------------------------------ keys
  if (layers.keys) {
    const rk = r.keys
    const stabSets: [number, number][][] = [
      [[0, 1.4], [2.5, 1.3]],
      [[0, 0.9], [1.5, 0.8], [3.5, 0.45]],
      [[0, 3.6]],
      [[0, 1.8], [2, 1.8]],
      [[0, 0.6], [0.75, 0.5], [2.5, 1.2]],
    ]
    const stabA = rk.pick(stabSets)
    const stabB = rk.pick(stabSets)
    const arpPattern = rk.pick([
      [0, 1, 2, 3, 2, 1, 2, 3],
      [0, 2, 1, 3, 0, 2, 1, 3],
      [0, 1, 2, 3, 4, 3, 2, 1],
      [3, 2, 1, 0, 1, 2, 3, 2],
    ])
    const lowRoot = (b: BarCtx) => 36 + ((b.root - 0 + 12) % 12) + (b.root < 5 ? 12 : 0)
    const addChord = (b: BarCtx, t: number, d: number, v: number, strum = 0.011, notes = b.voicing) => {
      const up = rk.chance(0.3) && strum > 0.015
      notes.forEach((m, j) => {
        const jj = up ? notes.length - 1 - j : j
        sc.keys.push({
          t: Math.max(0, t + jj * rk.range(strum * 0.6, strum * 1.4) + rk.normal(0, 0.004)),
          m,
          d,
          v: v * rk.range(0.85, 1),
          pan: -0.6 + (1.2 * j) / Math.max(1, notes.length - 1),
        })
      })
    }
    const pushed = new Set<number>()
    const chug = Array.from({ length: 8 }, (_, i) => i === 0 || rk.chance(0.8))
    const openHits: [number, number][] = rk.pick([
      [[0, 1.5], [1.5, 1], [2.5, 1.5]],
      [[0, 2], [2, 0.5], [2.5, 1.5]],
      [[0, 0.75], [0.75, 0.75], [1.5, 2.5]],
      [[0, 4]],
    ])
    const mkStab = (n: number) => {
      const cand = [0, 3, 6, 7, 10, 11, 14, 2, 8, 12]
      const set = new Set<number>([rk.pick([0, 3, 6])])
      while (set.size < n) set.add(rk.pick(cand))
      return [...set].sort((a, b) => a - b)
    }
    const stab16A = mkStab(rk.int(2, 5))
    const stab16B = rk.chance(0.5) ? [...new Set([...stab16A, ...mkStab(2)])].sort((a, b) => a - b) : stab16A
    const scratch = Array.from({ length: 16 }, (_, i) => (i % 4 === 0 && rk.chance(0.4)) || rk.chance(0.18))
    const arp16 = rk.pick([
      [0, 1, 2, 3, 4, 3, 2, 1],
      [0, 2, 4, 2, 1, 3, 5, 3],
      [0, 1, 2, 3, 4, 5, 4, 3, 2, 1, 2, 3, 4, 5, 4, 3],
      [0, 0, 4, 2, 0, 0, 3, 1],
    ])
    for (const b of bars) {
      const type = b.sec.type
      const fade = type === 'intro' ? 0.65 + (0.35 * b.k) / b.sec.bars : type === 'outro' ? 1 - (0.5 * b.k) / b.sec.bars : 1
      const vel = 0.42 * fade
      if (b.final && (plan.ending === 'ring' || plan.ending === 'fade')) {
        // final ring-out chord: a slow rolled voicing, a low root, held into the tail
        addChord(b, b.t0, bar + plan.tail * 0.8, vel * 0.95, 0.045, [...b.voicing, b.voicing[0] + 12])
        sc.keys.push({ t: b.t0, m: lowRoot(b), d: bar + plan.tail * 0.8, v: vel * 0.6, pan: 0 })
        continue
      }
      if (club && type === 'intro' && b.k < b.sec.bars - Math.min(2, b.sec.bars / 2)) continue
      if (club && type === 'outro' && b.k >= b.sec.bars / 2 && !b.final) continue
      let comp = plan.comp
      if (type === 'intro' || type === 'break' || type === 'outro' || type === 'build')
        comp = comp === 'arp' || comp === 'bossa' || comp === 'arp16' || comp === 'afrobeat' || (comp === 'offbeat' && !club) ? comp : 'sustain'
      if (comp === 'arp16' && type === 'break') comp = 'sustain'
      const strumSpread = plan.keys === 'guitar' ? 0.022 : 0.011
      switch (comp) {
        case 'stabs':
        case 'push': {
          const pat = type === 'B' ? stabB : stabA
          const nb = bars[b.bi + 1]
          const anticip = comp === 'push' && !b.last && !!nb && nb.root !== b.root && rk.chance(0.6)
          for (const [off, d] of pat) {
            if (off === 0 && pushed.has(b.bi)) continue
            if (anticip && off >= 3) continue
            addChord(b, b.t0 + sw(off), (anticip ? Math.min(d, 3.3 - off) : d) * beat, vel, strumSpread)
          }
          if (anticip) {
            addChord(nb, b.t0 + sw(3.5), 1.6 * beat, vel * 0.95, strumSpread)
            pushed.add(nb.bi)
          }
          break
        }
        case 'sustain': {
          if (chordChangesAt(b) || b.k % 2 === 0 || rk.chance(0.25)) {
            const d = plan.chordBars * bar * 0.98
            addChord(b, b.t0, Math.min(d, (plan.totalBars - b.bi) * bar), vel * 0.9, plan.keys === 'guitar' ? 0.03 : 0.018)
            if (['piano', 'guitar', 'musicbox'].includes(plan.keys)) sc.keys.push({ t: b.t0, m: lowRoot(b), d: bar * 0.95, v: vel * 0.55, pan: -0.1 })
          }
          if (rk.chance(0.3 * plan.complexity)) {
            // little top-note answer
            const top = b.voicing[b.voicing.length - 1]
            sc.keys.push({ t: b.t0 + sw(2.5), m: top + rk.pick([2, 0, 5]), d: beat, v: vel * 0.6, pan: 0.4 })
          }
          break
        }
        case 'arp': {
          const notes = [...b.voicing, b.voicing[0] + 12, b.voicing[1] + 12]
          const step = plan.bpm < 75 ? 0.5 : 0.5
          for (let i = 0; i < 4 / step; i++) {
            const idx = arpPattern[i % arpPattern.length] % notes.length
            sc.keys.push({ t: b.t0 + sw(i * step), m: notes[idx], d: step * beat * 2.2, v: vel * (i % 2 ? 0.7 : 0.85) * rk.range(0.85, 1), pan: -0.5 + idx * 0.2 })
          }
          if (chordChangesAt(b) || b.k % 2 === 0) sc.keys.push({ t: b.t0, m: lowRoot(b), d: bar * 0.95, v: vel * 0.6, pan: -0.2 })
          break
        }
        case 'strum': {
          for (const [off, d, v, up] of [[0, 1.5, 1, 0], [1.5, 0.9, 0.6, 1], [2.5, 1.4, 0.8, 0], [3.5, 0.5, 0.5, 1]] as const) {
            const ns = up ? [...b.voicing].reverse() : b.voicing
            addChord(b, b.t0 + sw(off), d * beat, vel * v, 0.025, ns)
          }
          break
        }
        case 'bossa': {
          const two = b.bi % 2
          for (const s of BOSSA_CLAVE) {
            const st = s - two * 16
            if (st < 0 || st >= 16) continue
            addChord(b, b.t0 + sw(st / 4), 0.6 * beat, vel * (st === 0 ? 0.9 : 0.75), 0.012)
          }
          break
        }
        case 'power': {
          // double-tracked power chords: chugs in verses, open hits in hooks
          const r0 = 40 + ((b.root - 4 + 12) % 12)
          const pc = [r0, r0 + 7, r0 + 12]
          const hit = (off: number, d: number, v: number) => {
            for (const [pan, dt] of [[-1, 0], [1, 0.009]] as const)
              pc.forEach((m) => sc.keys.push({ t: b.t0 + sw(off) + dt + rk.normal(0, 0.003), m, d: d * beat, v: v * rk.range(0.9, 1), pan }))
          }
          if (type === 'B' || type === 'bridge') {
            for (const [off, d] of openHits) hit(off, d, vel * 1.1)
          } else {
            for (let i = 0; i < 8; i++) if (chug[i]) hit(i * 0.5, i % 2 ? 0.35 : 0.42, vel * (i % 2 ? 0.75 : 1))
          }
          break
        }
        case 'offbeat':
          for (const off of [0.5, 1.5, 2.5, 3.5]) addChord(b, b.t0 + sw(off), 0.32 * beat, vel * (off === 3.5 && rk.chance(0.3) ? 0.6 : 0.95), 0.006)
          if (plan.keys === 'organ' && rk.chance(0.5)) for (const off of [0.75, 2.75]) addChord(b, b.t0 + sw(off), 0.2 * beat, vel * 0.45, 0.004)
          break
        case 'stab16': {
          const pat = type === 'B' ? stab16B : stab16A
          for (const st of pat) addChord(b, b.t0 + sw(st / 4), 0.28 * beat, vel * (st % 4 === 0 ? 1 : 0.85), 0.003)
          break
        }
        case 'scratch': {
          const top = b.voicing.slice(-3)
          for (let st = 0; st < 16; st++) {
            const accent = scratch[st]
            if (!accent && rk.chance(0.25)) continue
            addChord(b, b.t0 + sw(st / 4), (accent ? 0.22 : 0.08) * beat, vel * (accent ? 0.95 : 0.4), 0.004, accent ? b.voicing : top)
          }
          break
        }
        case 'arp16': {
          const notes = [...b.voicing, b.voicing[0] + 12, b.voicing[1] + 12]
          for (let i = 0; i < 16; i++) {
            const idx = arp16[i % arp16.length] % notes.length
            sc.keys.push({ t: b.t0 + sw(i / 4), m: notes[idx], d: 0.3 * beat, v: vel * (i % 4 === 0 ? 0.95 : 0.7) * rk.range(0.9, 1), pan: i % 2 ? 0.35 : -0.35 })
          }
          break
        }
        default:
          grooveKeys(comp, { plan, b, bars, sw, rng: rk, vel, chord: addChord, note: (e) => sc.keys.push(e), double: (e) => sc.keys2.push(e) })
      }
    }
  }

  // ------------------------------------------------------------ doubling instrument
  // (afrobeat writes its own organ / horn riff for the second instrument)
  if (layers.keys && plan.keys2 && plan.comp !== 'afrobeat') {
    const bright = ['vibes', 'musicbox', 'pluck', 'marimba', 'harp', 'chip'].includes(plan.keys2)
    if (bright) {
      const tops = new Map<number, NoteEv>()
      for (const e of sc.keys) {
        const k = Math.round(e.t * 20)
        const cur = tops.get(k)
        if (!cur || e.m > cur.m) tops.set(k, e)
      }
      for (const e of tops.values()) sc.keys2.push({ ...e, m: e.m + (e.m < 74 ? 12 : 0), v: e.v * 0.6, pan: 0.3 })
    } else for (const e of sc.keys) if (e.m >= 48) sc.keys2.push({ ...e, v: e.v * 0.55, pan: -(e.pan ?? 0) })
  }

  // ------------------------------------------------------------ pad
  if (layers.pad && plan.pad !== 'none') {
    for (const b of bars) {
      const t = b.sec.type
      const on = t === 'B' || t === 'break' || t === 'bridge' || t === 'build' || t === 'outro' || (t === 'intro' && plan.style === 'sleepy') || (plan.style === 'sleepy' && t === 'A')
      if (!on) continue
      if (plan.mixOut && t === 'outro' && b.k >= b.sec.bars / 2) continue
      if (!(chordChangesAt(b) || b.k === 0)) continue
      let len = 1
      while (len < plan.chordBars && bars[b.bi + len] && bars[b.bi + len].sec === b.sec) len++
      const d = b.final ? bar + plan.tail * 0.6 : len * bar
      for (const m of b.voicing) sc.pad.push({ t: b.t0, m: m > 66 ? m - 12 : m, d, v: 0.5 })
    }
  }

  // ------------------------------------------------------------ bass
  if (layers.bass) {
    const rb = r.bass
    const bassMidi = (pc: number) => pc < 8 ? 36 + pc : 24 + pc
    const rootPats: [number, number, number][][] = [
      [[0, 1.5, 1], [2.5, 1.0, 0.8]],
      [[0, 2.5, 1], [3.0, 0.6, 0.7]],
      [[0, 3.5, 1]],
    ]
    const syncPats: [number, number, number, number][][] = [
      // off, dur, vel, interval
      [[0, 0.75, 1, 0], [0.75, 0.5, 0.7, 0], [2.5, 0.75, 0.85, 7], [3.5, 0.4, 0.6, 12]],
      [[0, 1.25, 1, 0], [1.5, 0.4, 0.6, 0], [2.75, 1, 0.85, 0]],
      [[0, 0.5, 1, 0], [1.75, 0.5, 0.75, 0], [2.5, 1.25, 0.9, 7]],
    ]
    const funkPat: [number, number, number, number][] = rb.pick([
      [[0, 0.4, 1, 0], [0.75, 0.2, 0.6, 12], [1.5, 0.25, 0.8, 0], [2, 0.15, 0.35, 0], [2.5, 0.4, 0.9, 10], [3.25, 0.2, 0.7, 12], [3.5, 0.4, 0.8, 7]],
      [[0, 0.3, 1, 0], [0.5, 0.2, 0.5, 0], [0.75, 0.25, 0.8, 12], [1.75, 0.25, 0.7, 0], [2.5, 0.25, 0.9, 7], [3, 0.2, 0.6, 10], [3.75, 0.2, 0.8, 12]],
      [[0, 0.6, 1, 0], [1, 0.2, 0.7, 12], [1.25, 0.2, 0.4, 0], [2.25, 0.4, 0.9, 0], [3, 0.25, 0.7, 7], [3.5, 0.25, 0.8, 10]],
    ])
    const dubPat: [number, number, number][] = rb.pick([
      [[0.5, 1, 0], [1.5, 0.5, 0], [2, 1, 7], [3, 0.5, 3], [3.5, 0.5, 0]],
      [[0, 1.25, 0], [1.5, 0.5, 7], [2, 0.75, 12], [3, 0.5, 10], [3.5, 0.5, 7]],
      [[0.5, 0.5, 0], [1, 1, 0], [2.5, 0.5, 3], [3, 1, 7]],
    ])
    const acid = Array.from({ length: 16 }, (_, i) => ({
      on: i === 0 || rb.chance(0.62),
      iv: i === 0 ? 0 : rb.weighted([[0, 6], [12, 3], [7, 1.5], [3, 1], [10, 1], [5, 0.5]] as const),
      acc: rb.chance(0.28),
      slide: rb.chance(0.2),
    }))
    const rp = rb.pick(rootPats)
    const sp = rb.pick(syncPats)
    const scale = MODE_SCALES[plan.mode]
    for (const b of bars) {
      const t = b.sec.type
      if (t === 'intro' && !(b.last && b.sec.bars > 1 && rb.chance(club ? 0 : 0.5))) continue
      const bm = bassMidi(b.root)
      const fade = t === 'outro' ? 1 - (0.4 * b.k) / b.sec.bars : 1
      if (b.final && plan.ending !== 'mix') {
        if (plan.ending !== 'tapestop') sc.bass.push({ t: b.t0, m: bm, d: bar + plan.tail * 0.5, v: 0.9 * fade })
        continue
      }
      let line = plan.bassline
      const keepGroove = club && t === 'outro' && b.k < b.sec.bars / 2
      if ((t === 'break' || t === 'outro' || t === 'intro') && !keepGroove) line = line === 'acid' && t !== 'break' ? 'acid' : line === 'reese' ? 'reese' : 'long'
      if (t === 'build') line = plan.bassline === 'acid' ? 'acid' : 'eighths'
      switch (line) {
        case 'eighths':
          for (let i = 0; i < 8; i++) {
            const last = i === 7 && rb.chance(0.4)
            const m = last ? bm + rb.pick([7, 12, -2, 5]) : bm
            const v = (t === 'build' ? 0.5 + (0.5 * (b.k * 8 + i)) / (b.sec.bars * 8) : i % 2 ? 0.75 : 0.95) * fade
            sc.bass.push({ t: b.t0 + sw(i * 0.5), m, d: 0.42 * beat, v })
          }
          break
        case 'octave':
          for (let i = 0; i < 8; i++) sc.bass.push({ t: b.t0 + sw(i * 0.5), m: bm + (i % 2 ? 12 : 0), d: 0.4 * beat, v: (i % 2 ? 0.75 : 0.95) * fade })
          break
        case 'offbeat':
          for (const o of [0.5, 1.5, 2.5, 3.5]) sc.bass.push({ t: b.t0 + sw(o), m: bm + (o === 3.5 && rb.chance(0.3) ? 12 : 0), d: 0.42 * beat, v: 0.9 * fade })
          if (rb.chance(0.3)) sc.bass.push({ t: b.t0 + sw(3.75), m: bm + 7, d: 0.2 * beat, v: 0.6 * fade })
          break
        case 'acid': {
          const base = { intro: 0.12, A: 0.3, B: 0.55, break: 0.1, bridge: 0.4, build: 0.2 + (0.7 * b.k) / b.sec.bars, outro: 0.25 }[t]
          const cut = Math.max(0.03, Math.min(1, base + 0.22 * Math.sin((2 * Math.PI * b.bi) / 16) + rb.normal(0, 0.03)))
          for (let st = 0; st < 16; st++) {
            const a = acid[st]
            if (!a.on) continue
            sc.bass.push({ t: b.t0 + sw(st / 4), m: bm + a.iv, d: (a.slide ? 0.3 : 0.14) * beat, v: (a.acc ? 1 : 0.7) * fade, acc: a.acc, glide: acid[(st + 15) % 16].slide && acid[(st + 15) % 16].on, cut })
          }
          break
        }
        case 'reese': {
          if (chordChangesAt(b) || b.k % 2 === 0) sc.bass.push({ t: b.t0, m: bm, d: (rb.chance(0.5) ? 2.5 : 3.9) * beat, v: 0.9 * fade })
          if (rb.chance(0.5)) sc.bass.push({ t: b.t0 + sw(2.75), m: bm + rb.pick([0, 0, 12, 7]), d: 1.2 * beat, v: 0.75 * fade })
          break
        }
        case 'funk':
          for (const [o, d, v, iv] of funkPat) {
            const ivv = iv === 10 && !chordPcs(b.root, b.q).includes((b.root + 10) % 12) ? 7 : iv
            sc.bass.push({ t: b.t0 + sw(o), m: bm + ivv, d: d * beat, v: v * fade * rb.range(0.9, 1) })
          }
          break
        case 'dub': {
          const third = chordPcs(b.root, b.q).includes((b.root + 3) % 12) ? 3 : 4
          for (const [o, d, iv] of dubPat) sc.bass.push({ t: b.t0 + sw(o), m: bm + (iv === 3 ? third : iv), d: d * beat, v: 0.95 * fade })
          break
        }
        case 'root':
          for (const [o, d, v] of rp) sc.bass.push({ t: b.t0 + sw(o), m: bm, d: d * beat, v: v * fade })
          break
        case 'syncop':
          for (const [o, d, v, iv] of sp) sc.bass.push({ t: b.t0 + sw(o), m: bm + iv, d: d * beat, v: v * fade })
          break
        case 'long': {
          const slide = plan.bass === '808' && b.nextRoot !== b.root && rb.chance(0.5) ? bassMidi(b.nextRoot) : undefined
          if (chordChangesAt(b) || b.k % 2 === 0) sc.bass.push({ t: b.t0, m: bm, d: 3.8 * beat, v: 0.9 * fade, slide })
          else if (rb.chance(0.5)) sc.bass.push({ t: b.t0 + sw(2.5), m: bm + rb.pick([0, 7, 12]), d: 1.3 * beat, v: 0.7 * fade })
          break
        }
        case 'bossa':
          for (const [o, d, iv] of [[0, 1.4, 0], [1.5, 0.45, 7], [2, 1.4, 7], [3.5, 0.45, 0]] as const)
            sc.bass.push({ t: b.t0 + sw(o), m: bm + iv - (iv === 7 && bm + 7 > 47 ? 12 : 0), d: d * beat, v: (o % 2 === 0 ? 0.95 : 0.7) * fade })
          break
        case 'walk': {
          const pcs = chordPcs(b.root, b.q)
          const tones = [bm]
          let cur = bm
          for (let i = 1; i < 3; i++) {
            const cands: number[] = []
            for (let m = cur - 7; m <= cur + 7; m++) {
              const pc = ((m % 12) + 12) % 12
              if (m >= 28 && m <= 50 && m !== cur && (pcs.includes(pc) || scale.includes((pc - b.key + 12) % 12))) cands.push(m)
            }
            const w = cands.map((m) => [m, (pcs.includes(((m % 12) + 12) % 12) ? 3 : 1) / (1 + Math.abs(m - cur))] as const)
            cur = cands.length ? rb.weighted(w) : cur
            tones.push(cur)
          }
          const target = bassMidi(b.nextRoot)
          const nearest = [target - 12, target, target + 12].reduce((a, c) => (Math.abs(c - cur) < Math.abs(a - cur) ? c : a))
          tones.push(nearest + rb.pick([-1, 1, 7 - 12, -2]))
          tones.forEach((m, i) => sc.bass.push({ t: b.t0 + i * beat + rb.normal(0, 0.004), m, d: 0.92 * beat, v: (i === 0 ? 1 : 0.8) * rb.range(0.9, 1) * fade }))
          if (rb.chance(0.15 * plan.complexity)) sc.bass.push({ t: b.t0 + sw(3.5), m: tones[3] + 12, d: 0.3 * beat, v: 0.45 })
          break
        }
        default:
          grooveBass(line, { plan, b, bars, sw, rng: rb, fade, bassMidi, note: (e) => sc.bass.push(e) })
      }
    }
  }

  // ------------------------------------------------------------ drums
  if (layers.drums && plan.drums !== 'none') {
    const rd = r.drums
    const en = plan.energy
    const kickSets: Record<string, number[][]> = {
      chillhop: [[0, 5, 10], [0, 7, 10], [0, 6, 11], [0, 3, 10, 14], [0, 10], [0, 8, 10]],
      boombap: [[0, 7, 10], [0, 3, 10], [0, 6, 8, 10], [0, 7, 9, 10], [0, 10, 11]],
      halftime: [[0, 10], [0, 3, 11], [0, 6, 14], [0, 11]],
      bossa: [[0, 6, 8, 14]],
      jazz: [[0], [0, 10]],
      ambient: [[0], [0, 10], [0, 8]],
      rock: [[0, 8, 10], [0, 6, 8], [0, 7, 8, 14], [0, 8, 11], [0, 3, 8, 10]],
      outrun: [[0, 8], [0, 8, 10], [0, 6, 8]],
      funk: [[0, 7, 10], [0, 3, 10], [0, 6, 10, 13], [0, 7, 9, 14]],
    }
    const kicksA = rd.pick(kickSets[plan.drums] ?? kickSets.chillhop)
    const kicksB = rd.chance(0.5) ? kicksA : rd.pick(kickSets[plan.drums] ?? kickSets.chillhop)
    const hatSixteenths = en > 0.65
    const ghostP = 0.08 + 0.35 * en * plan.complexity
    const put = (t: number, kind: DrumKind, v: number) => {
      sc.drums.push({ t: Math.max(0, t + rd.normal(0, 0.003)), kind, v: Math.min(1, v) })
      if (kind === 'kick') sc.kicks.push(t)
    }
    // some boom-bap drummers keep the foot on the hi-hat pedal: a dark chick on 2 and 4 in the verses
    // (own stream, so the rest of the kit plays the same)
    const rph = new Rng(hashSeed(plan.seed, 'phat'))
    const footHat = plan.drums === 'boombap' && rph.chance(0.35)
    const rimPat = [rd.pick([3, 6, 7]), rd.pick([10, 11, 13]), ...(rd.chance(0.5) ? [rd.pick([14, 15])] : [])]
    const CRASHY = ['rock', 'fourfloor', 'house', 'breakbeat', 'outrun', 'disco', 'funk']
    const four = ['fourfloor', 'house', 'disco']
    for (const b of bars) {
      const t = b.sec.type
      const prev = bars[b.bi - 1]
      // crash on section downbeats (after builds always)
      if (prev && prev.sec !== b.sec && t !== 'break' && t !== 'outro' && (CRASHY.includes(plan.drums) || prev.sec.type === 'build') && (t === 'B' || prev.sec.type === 'build' || prev.sec.type === 'intro' || rd.chance(0.4)))
        put(b.t0, 'crash', 0.9)
      if (t === 'build') {
        if (b.k === 0) sc.drums.push({ t: b.t0, kind: 'riser', v: 0.8, d: b.sec.bars * bar })
        const n = b.sec.bars
        const prog = b.k / n
        const step = prog < 0.5 ? 2 : b.k === n - 1 ? 0.5 : 1
        for (let s = 0; s < 16; s += step) {
          const g = (b.k * 16 + s) / (n * 16)
          put(b.t0 + sw(s / 4), plan.drums === 'fourfloor' || plan.drums === 'house' ? 'clap' : 'snare', 0.25 + 0.7 * g)
        }
        if (four.includes(plan.drums) && prog < 0.5) for (const s of [0, 4, 8, 12]) put(b.t0 + sw(s / 4), 'kick', 0.9)
        continue
      }
      let playing = t === 'A' || t === 'B' || t === 'bridge'
      if (t === 'outro') playing = plan.mixOut || (club ? b.k < b.sec.bars - 1 : b.k < Math.floor(b.sec.bars / 2))
      if (club && t === 'intro') playing = true
      if (!club && t === 'intro' && b.last && b.sec.bars > 1 && en > 0.4 && rd.chance(0.6)) {
        // pickup: hats only on the last intro bar
        for (let s = 8; s < 16; s += 2) put(b.t0 + sw(s / 4), 'hat', 0.35 + 0.1 * (s / 16))
        continue
      }
      if (t === 'break') {
        if (plan.drums !== 'ambient' && rd.chance(club ? 0.15 : 0.35)) for (let s = 0; s < 16; s += 4) put(b.t0 + sw(s / 4), 'hat', 0.35)
        continue
      }
      if (!playing || (b.final && !plan.mixOut)) continue
      const dense = t === 'B'
      // club intros/outros: stripped back (no snare/clap in the first half of the intro)
      const sparse = club && (t === 'intro' || t === 'outro')
      const bare = club && ((t === 'intro' && b.k < b.sec.bars / 2) || (t === 'outro' && b.k >= b.sec.bars / 2))
      // half-time bridge, except for feels that keep (or bring their own) bridge groove
      const half = t === 'bridge' && !['jazz', 'bossa', 'onedrop', 'zen', 'afrobeat'].includes(plan.drums)
      const fillBar = b.last && !bars[b.bi + 1]?.final && bars[b.bi + 1]?.sec.type !== 'build' && rd.chance(0.35 + 0.4 * plan.complexity)
      const dropout = b.last && !fillBar && rd.chance(0.25)
      const kicks = dense ? kicksB : kicksA
      const feel = half ? 'halftime' : plan.drums
      switch (feel) {
        case 'chillhop':
        case 'boombap':
        case 'halftime': {
          const ks = half ? [0, 11] : kicks
          for (const s of ks) if (!(dropout && s >= 8)) put(b.t0 + sw(s / 4), 'kick', rd.range(0.8, 1))
          const snares = feel === 'halftime' ? [8] : [4, 12]
          for (const s of snares) if (!(dropout && s >= 8) && !(fillBar && s === 12)) put(b.t0 + sw(s / 4) + 0.01, 'snare', rd.range(0.82, 1) * (feel === 'boombap' ? 1 : 0.9))
          for (const s of [7, 9, 15]) if (rd.chance(ghostP)) put(b.t0 + sw(s / 4), 'snare', 0.22)
          if (feel === 'halftime' && rd.chance(0.4)) put(b.t0 + sw(14 / 4), 'rim', 0.5)
          const stepH = dense || hatSixteenths ? 1 : 2
          for (let s = 0; s < 16; s += stepH) {
            if (stepH === 1 && s % 2 === 1 && rd.chance(0.35)) continue
            if (dropout && s >= 8) continue
            const acc = s % 4 === 0 ? 1 : s % 2 === 0 ? 0.62 : 0.4
            const open = s === 14 && rd.chance(dense ? 0.35 : 0.15)
            put(b.t0 + sw(s / 4), open ? 'ohat' : 'hat', acc * rd.range(0.7, 1) * (feel === 'boombap' ? 1 : 0.85))
          }
          if (dense && en > 0.3) for (let s = 1; s < 16; s += 2) put(b.t0 + sw(s / 4), 'shaker', rd.range(0.4, 0.8))
          if (footHat && feel === 'boombap' && !dense)
            for (const s of [4, 12]) if (!(dropout && s >= 8)) sc.drums.push({ t: b.t0 + sw(s / 4) + rph.normal(0.004, 0.003), kind: 'phat', v: rph.range(0.35, 0.5) })
          break
        }
        case 'jazz': {
          for (const s of [0, 4, 6, 8, 12, 14]) put(b.t0 + sw(s / 4), 'ride', (s % 8 === 4 || s % 8 === 0 ? 0.8 : 0.55) * rd.range(0.85, 1))
          // the foot closes the hi-hat on 2 and 4 under the ride
          for (const s of [4, 12]) put(b.t0 + sw(s / 4), 'phat', 0.5)
          put(b.t0, 'kick', 0.45)
          if (rd.chance(0.4)) put(b.t0 + sw(10 / 4), 'kick', 0.35)
          for (let s = 0; s < 16; s += 4) put(b.t0 + sw(s / 4), 'brush', s % 8 === 4 ? 0.8 : 0.5)
          for (const s of [2, 6, 10, 14]) if (rd.chance(ghostP * 1.5)) put(b.t0 + sw(s / 4), 'snare', rd.range(0.2, 0.45))
          break
        }
        case 'bossa': {
          const two = b.bi % 2
          for (const c of BOSSA_CLAVE) {
            const s = c - two * 16
            if (s >= 0 && s < 16) put(b.t0 + sw(s / 4), 'rim', 0.7)
          }
          for (const s of kicks) put(b.t0 + sw(s / 4), 'kick', s % 8 === 0 ? 0.8 : 0.55)
          for (let s = 0; s < 16; s++) put(b.t0 + sw(s / 4), 'shaker', (s % 2 ? 0.35 : 0.6) * rd.range(0.8, 1))
          if (dense) for (const s of [6, 14]) put(b.t0 + sw(s / 4), 'perc', 0.5)
          break
        }
        case 'ambient': {
          if (b.k % 2 === 0 || dense) put(b.t0, 'kick', 0.6)
          if (dense) put(b.t0 + sw(2.5), 'kick', 0.45)
          for (let s = 2; s < 16; s += 4) put(b.t0 + sw(s / 4), 'shaker', 0.45)
          if (rd.chance(0.5)) put(b.t0 + sw(3), 'rim', 0.4)
          break
        }
        case 'rock':
        case 'outrun': {
          const ks = feel === 'outrun' && dense ? [0, 4, 8, 12] : kicks
          for (const s of ks) if (!(dropout && s >= 8)) put(b.t0 + sw(s / 4), 'kick', rd.range(0.85, 1))
          if (!bare) for (const s of [4, 12]) if (!(dropout && s >= 8) && !(fillBar && s === 12)) put(b.t0 + sw(s / 4), 'snare', rd.range(0.9, 1))
          if (feel === 'rock') for (const s of [7, 15]) if (rd.chance(ghostP * 0.6)) put(b.t0 + sw(s / 4), 'snare', 0.25)
          const step = feel === 'outrun' && (dense || en > 0.6) ? 1 : 2
          for (let s = 0; s < 16; s += step) {
            if (dropout && s >= 8) continue
            const washy = feel === 'rock' && dense
            put(b.t0 + sw(s / 4), washy ? 'ohat' : 'hat', (washy ? 0.45 : 0.75) * (s % 4 === 0 ? 1 : 0.65) * rd.range(0.85, 1))
          }
          break
        }
        case 'fourfloor':
        case 'house':
        case 'disco': {
          for (const s of [0, 4, 8, 12]) if (!(dropout && s >= 8)) put(b.t0 + sw(s / 4), 'kick', s === 0 ? 1 : 0.92)
          if (!bare) for (const s of [4, 12]) if (!(dropout && s >= 8)) put(b.t0 + sw(s / 4), feel === 'disco' ? 'snare' : 'clap', 0.85)
          for (const s of [2, 6, 10, 14]) put(b.t0 + sw(s / 4), 'ohat', (feel === 'fourfloor' ? 0.55 : 0.7) * rd.range(0.85, 1))
          if (!sparse && (dense || feel !== 'fourfloor')) for (let s = 0; s < 16; s++) if (s % 2 === 1 || feel === 'disco') put(b.t0 + sw(s / 4), feel === 'house' ? 'shaker' : 'hat', (s % 4 === 2 ? 0.2 : 0.45) * rd.range(0.7, 1))
          if (feel !== 'disco' && !bare) for (const s of rimPat) put(b.t0 + sw(s / 4), feel === 'house' ? 'rim' : 'perc', 0.5)
          if (feel === 'fourfloor' && dense && en > 0.45) for (let s = 0; s < 16; s += 2) put(b.t0 + sw(s / 4), 'ride', 0.35)
          break
        }
        case 'breakbeat': {
          const odd = b.bi % 2 === 1
          const ks = bare ? [0] : odd ? [0, 2, 10, 11] : [0, 10]
          for (const s of ks) if (!(dropout && s >= 8)) put(b.t0 + sw(s / 4), 'kick', rd.range(0.85, 1))
          if (!sparse) {
            for (const s of [4, 12]) if (!(dropout && s >= 8) && !(fillBar && s === 12)) put(b.t0 + sw(s / 4), 'snare', rd.range(0.9, 1))
            for (const s of odd ? [6, 9, 15] : [7, 9, 14]) if (rd.chance(0.5 + 0.3 * en)) put(b.t0 + sw(s / 4), 'snare', rd.range(0.22, 0.4))
          }
          for (let s = 0; s < 16; s += 2) put(b.t0 + sw(s / 4), dense ? 'ride' : 'hat', (s % 4 === 0 ? 0.7 : 0.5) * rd.range(0.85, 1))
          if (dense) for (let s = 1; s < 16; s += 2) put(b.t0 + sw(s / 4), 'shaker', 0.4)
          break
        }
        case 'funk': {
          for (const s of kicks) if (!(dropout && s >= 8)) put(b.t0 + sw(s / 4), 'kick', rd.range(0.85, 1))
          for (const s of [4, 12]) if (!(dropout && s >= 8) && !(fillBar && s === 12)) put(b.t0 + sw(s / 4), 'snare', rd.range(0.9, 1))
          for (const s of [2, 6, 7, 9, 11, 14, 15]) if (rd.chance(0.25 + 0.3 * en)) put(b.t0 + sw(s / 4), 'snare', rd.range(0.15, 0.3))
          for (let s = 0; s < 16; s++) {
            const open = s === 14 && rd.chance(0.4)
            put(b.t0 + sw(s / 4), open ? 'ohat' : 'hat', (s % 4 === 0 ? 0.8 : s % 2 === 0 ? 0.55 : 0.35) * rd.range(0.85, 1))
          }
          break
        }
        case 'onedrop': {
          const steppers = dense && rd.chance(0.5)
          for (const s of steppers ? [0, 4, 8, 12] : [8]) put(b.t0 + sw(s / 4), 'kick', 0.9)
          put(b.t0 + sw(2), rd.chance(0.5) ? 'rim' : 'snare', 0.85)
          for (let s = 0; s < 16; s += 2) put(b.t0 + sw(s / 4), 'hat', (s % 4 === 2 ? 0.7 : 0.45) * rd.range(0.85, 1))
          if (rd.chance(0.3)) put(b.t0 + sw(3.5), 'rim', 0.5)
          break
        }
        default:
          grooveDrums(feel, { plan, b, bars, sw, rng: rd, put, events: sc.drums, dense, sparse, bare, dropout, fillBar })
      }
      if (fillBar && ['rock', 'outrun', 'funk', 'breakbeat'].includes(feel)) {
        const n = rd.pick([4, 6, 8])
        for (let i = 0; i < n; i++) {
          const s = 16 - n + i
          put(b.t0 + sw(s / 4), 'tom', 0.6 + (0.3 * i) / n)
          sc.drums[sc.drums.length - 1].rate = 1.45 - (0.75 * i) / n
        }
      } else if (fillBar && (feel === 'chillhop' || feel === 'boombap' || feel === 'halftime' || feel === 'jazz' || feel === 'onedrop')) {
        const fillPat = rd.pick([[12, 13, 14, 15], [12, 14, 15], [13, 14, 15], [10, 12, 14, 15]])
        fillPat.forEach((s, i) => put(b.t0 + sw(s / 4), rd.chance(0.25) ? 'perc' : 'snare', 0.35 + (0.5 * i) / fillPat.length))
      }
    }
  }

  // ------------------------------------------------------------ lead melody
  const leadInst = plan.lead
  if (layers.lead && leadInst !== 'none') {
    const rl = r.lead
    const scaleIv = plan.complexity > 0.55 && rl.chance(0.6) ? MODE_SCALES[plan.mode] : PENTATONIC[plan.mode]
    const lo = leadInst === 'musicbox' || leadInst === 'bell' ? 72 : 67
    const hi = lo + 17
    // the hook: a 2-bar motif, sometimes one of the playlist's own (see songHook)
    const density = 0.3 + 0.45 * plan.complexity
    const { hook, lib: hookLib } = songHook(plan, rl, density)
    // at fast tempos (dnb) phrase over 4 bars instead of 2
    const G = plan.bpm > 140 ? 2 : 1
    // development: how this song varies its hook (sequence, inversion, displacement, fragment)
    // sequence toward the side of the hook with more room (the hook is centred in the lead range)
    const hs = hook.map((n) => n.s)
    const seqStep = (Math.max(...hs) + Math.min(...hs) > 0 ? -1 : 1) * rl.pick([1, 1, 2])
    const head = hook.filter((n) => n.p < 4)
    const tail = hook.filter((n) => n.p >= 4)
    // answer phrase: same opening bar, new second bar that comes home
    let s = head.length ? head[head.length - 1].s : 0
    const answer: Motif = [
      ...(head.length ? head : hook.slice(0, 1)),
      ...(tail.length ? tail : [{ p: 4, d: 2, s: 0 }]).map((n, i, a) => {
        s += rl.weighted([[-2, 1], [-1, 3], [1, 2], [2, 1]] as const)
        return { ...n, s: i === a.length - 1 ? (Math.abs(s) <= 1 ? 0 : Math.sign(s) * 2) : s }
      }),
    ]
    const variants: Record<string, Motif> = {
      hook,
      answer,
      seq: seqMotif(hook, seqStep),
      inv: invertMotif(hook),
      disp: displaceMotif(hook, 0.5),
      frag: fragmentMotif(hook, seqStep),
      head: head.length >= 2 ? head : hook,
    }
    const devs = rl.shuffle(['seq', 'inv', 'disp', 'frag'])
    const [devA, devB] = devs

    const scaleNotes = (key: number) => {
      const out: number[] = []
      for (let m = lo - 7; m <= hi + 7; m++) if (scaleIv.includes((m - key + 120) % 12)) out.push(m)
      return out
    }
    /** scale index for the hook's first note: a chord tone of the section's first chord, hook centred in range */
    const anchorFor = (b0: BarCtx) => {
      const notes = scaleNotes(b0.key)
      const ss = hook.map((n) => n.s)
      const [minS, maxS] = [Math.min(...ss), Math.max(...ss)]
      const pcs = chordPcs(b0.root, b0.q)
      let best = notes.findIndex((m) => m >= lo + 4)
      let bc = Infinity
      for (let a = -minS; a + maxS < notes.length; a++) {
        const [l, h] = [notes[a + minS], notes[a + maxS]]
        const c = Math.abs((l + h) / 2 - (lo + hi) / 2) * 0.5 + Math.max(0, lo - l) * 2 + Math.max(0, h - hi) * 2 + (pcs.includes(notes[a] % 12) ? 0 : 4)
        if (c < bc) [bc, best] = [c, a]
      }
      return best
    }
    const realize = (mot: Motif, startBar: number, sec: Section, anchor: number, kind: 'full' | 'slow', cadence: boolean) => {
      const b0 = bars[startBar]
      if (!b0) return
      const notes = scaleNotes(b0.key)
      const top = notes.findLastIndex((n) => n <= hi + 2)
      const bot = notes.findIndex((n) => n >= lo - 2)
      // a cell far out of range moves by an octave as a whole so its shape survives; small overshoots are clamped
      const span = mot.map((n) => anchor + n.s)
      const oct = scaleIv.length
      const shift = Math.max(...span) > top + 2 ? -oct : Math.min(...span) < bot - 2 ? oct : 0
      let prev = -1
      mot.forEach((n, i) => {
        if (kind === 'slow' && i % 2 === 1) return
        const P = n.p * G
        const barOff = Math.floor(P / 4)
        const b = bars[startBar + barOff]
        if (!b || b.sec !== sec || b.final) return
        const inBar = P - barOff * 4
        let d = n.d * G * (kind === 'slow' ? 1.6 : 1)
        let ix = anchor + n.s + shift
        if (ix > top) ix = top - (ix - top)
        if (ix < bot) ix = bot + (bot - ix)
        let m = notes[Math.max(0, Math.min(notes.length - 1, ix))]
        const pcs = chordPcs(b.root, b.q)
        const isLast = cadence && i === mot.length - 1
        if (isLast) {
          // cadence: settle on the chord root (or the tonic if it's in the chord), held
          const goal = pcs.includes(b.key) ? b.key : b.root
          const c = [m - 6, m - 5, m - 4, m - 3, m - 2, m - 1, m, m + 1, m + 2, m + 3, m + 4, m + 5].filter((x) => x % 12 === goal && x >= lo - 2 && x <= hi + 2)
          if (c.length) m = c[0]
          d *= 1.5
        } else if (inBar === 0 || inBar === 2 || (inBar % 1 === 0 && d >= 1.5)) {
          // strong beats and long notes sit on a chord tone (nearest; ties go toward the previous note)
          if (!pcs.includes(m % 12)) {
            let bestM = m
            let bd = Infinity
            for (let x = m - 4; x <= m + 4; x++) {
              if (!pcs.includes(x % 12) || x < lo - 2 || x > hi + 2) continue
              const dist = Math.abs(x - m) + (prev >= 0 ? Math.abs(x - prev) * 0.01 : 0)
              if (dist < bd) [bd, bestM] = [dist, x]
            }
            m = bestM
          }
        } else m = fitToChord(m, b)
        prev = m
        sc.lead.push({ t: b.t0 + sw(inBar) + rl.normal(0, 0.006), m, d: d * beat * 0.95, v: rl.range(0.55, 0.8) * (inBar % 1 ? 0.85 : 1) * (i === 0 ? 1.08 : 1) })
      })
    }
    /** chorus plan: state, vary, restate, answer (the first and last chorus share a plan) */
    const chorus = (nU: number, dev: string) =>
      nU === 1 ? ['hook'] : nU === 2 ? ['hook', 'answer'] : nU === 3 ? ['hook', dev, 'answer'] : Array.from({ length: nU }, (_, u) => (u % 4 === 3 || u === nU - 1 ? 'answer' : u % 2 === 0 ? 'hook' : u % 8 === 5 ? devB : dev))
    const playSection = (sec: Section, pick: (u: number, nU: number) => string | null, kind: 'full' | 'slow' = 'full') => {
      const U = 2 * G
      const nU = Math.ceil(sec.bars / U)
      const anchor = anchorFor(bars[sec.startBar])
      for (let u = 0; u < nU; u++) {
        const v = pick(u, nU)
        if (v) realize(variants[v], sec.startBar + u * U, sec, anchor, kind, kind === 'full' && u === nU - 1)
      }
    }
    const firstB = plan.sections.find((s) => s.type === 'B')
    let aCount = 0
    for (const sec of plan.sections) {
      if (sec.type === 'B') {
        // the first and final choruses state the hook the same way; the ones between develop it
        const dev = sec === firstB || sec === lastB ? devA : devB
        playSection(sec, (u, nU) => chorus(nU, dev)[u])
      } else if (sec.type === 'A') {
        aCount++
        // verses foreshadow the hook with its first bar
        if ((aCount > 1 && rl.chance(0.6)) || plan.complexity > 0.7) playSection(sec, (u) => (u % 2 === 1 ? 'head' : null))
      } else if (sec.type === 'break' && rl.chance(0.5)) playSection(sec, () => 'hook', 'slow')
      else if (sec.type === 'bridge' && rl.chance(0.6)) playSection(sec, (u) => (u % 2 === 1 ? (devA === 'inv' ? 'seq' : 'inv') : null))
    }
    if (hookLib >= 0 && sc.lead.length) sc.motif = { lib: hookLib, layers: ['lead'], quoted: [] }
  }

  // ------------------------------------------------------------ extras (arp sparkles / counter line)
  /** a unison, a second (within `near` semitones) or a minor-ninth rub with any note of `others` sounding at the same time */
  const clashesWith = (n: NoteEv, others: NoteEv[], near = 1) =>
    others.some((o) => o.t < n.t + n.d && n.t < o.t + o.d && (Math.abs(o.m - n.m) <= near || Math.abs(o.m - n.m) % 12 === 1))
  const quote = songQuote(plan)
  const extrasOn = layers.extras && r.extra.chance(0.65)
  if (extrasOn) {
    const re = r.extra
    const opts: LeadInst[] = plan.extras.filter((x) => x !== plan.lead && x !== plan.keys)
    sc.extraInst = opts.length ? re.pick(opts) : plan.extras[0]
    const kind = sc.extraInst === 'vox' ? 'chops' : re.weighted([['arp', 2], ['sparkle', 2], ['counter', 1]] as const)
    // vocal chops: one syncopated 2-bar motif per song (16th steps + chord-tone
    // degrees), replayed like a sampler riff and re-pitched onto each chord
    const chopSteps = [2, 3, 6, 7, 10, 11, 14, 18, 19, 22, 24, 26, 27, 30, 0, 8, 16]
    let motif = re
      .shuffle(chopSteps.slice())
      .slice(0, re.int(4, 8))
      .sort((x, y) => x - y)
      .map((st) => ({ st, deg: re.int(0, 4), len: re.pick([0.5, 0.5, 0.75, 1, 1.5]) }))
    // ...or, when the song quotes a playlist motif, the riff is cut from that motif's rhythm and contour
    const motifChops = !!quote && kind === 'chops'
    if (quote && motifChops) {
      const s0 = Math.min(...quote.motif.map((n) => n.s))
      motif = quote.motif.map((n) => ({ st: Math.round(n.p * 4), deg: Math.round((n.s - s0) * 0.7), len: Math.min(1.5, Math.max(0.5, n.d * 0.75)) }))
    }
    for (const b of bars) {
      if (kind === 'chops') {
        const t = b.sec.type
        const on = t === 'B' || (t === 'break' && b.k % 2 === 0) || (t === 'A' && plan.complexity > 0.6 && b.k >= b.sec.bars / 2)
        if (!on || b.final) continue
        const ladder = b.voicing.map((m) => m + 12).sort((x, y) => x - y)
        while (ladder[0] < 64) ladder.push(ladder.shift()! + 12)
        const half = b.bi % 2
        for (const h of motif) {
          if ((h.st >= 16) !== (half === 1)) continue
          const p = (h.st % 16) * 0.25
          // a quoted contour climbs into the next octave instead of wrapping around
          const m = motifChops ? ladder[h.deg % ladder.length] + 12 * Math.floor(h.deg / ladder.length) : ladder[h.deg % ladder.length]
          const n: NoteEv = { t: b.t0 + sw(p), m: m > 81 ? m - 12 : m, d: h.len * 0.25 * beat * 1.6, v: re.range(0.45, 0.6) }
          if (motifChops && clashesWith(n, sc.lead, 2)) continue
          sc.extra.push(n)
        }
        continue
      }
      const t = b.sec.type
      if (!(t === 'B' || (t === 'break' && kind !== 'arp') || (t === 'bridge' && kind === 'counter'))) continue
      if (b.final) continue
      const tones = b.voicing.map((m) => m + 12)
      if (kind === 'arp') {
        for (let i = 0; i < 8; i++) {
          if (re.chance(0.2)) continue
          sc.extra.push({ t: b.t0 + sw(i * 0.5), m: tones[(i * 2 + (i >> 2)) % tones.length], d: 0.6 * beat, v: 0.35 * (i % 2 ? 0.7 : 1) })
        }
      } else if (kind === 'sparkle') {
        const pent = PENTATONIC[plan.mode]
        const n = re.int(1, 4)
        for (let i = 0; i < n; i++) {
          const p = re.int(0, 8) * 0.5
          const m = fitToChord(79 + pent[re.int(0, pent.length)] + b.key - 12 * (b.key > 6 ? 1 : 0), b)
          sc.extra.push({ t: b.t0 + sw(p), m, d: 0.8 * beat, v: re.range(0.25, 0.4) })
        }
      } else if (b.k % 2 === 0) {
        const pcs = QUALITIES[b.q] ? chordPcs(b.root, b.q) : [b.root]
        const pc = re.pick(pcs.slice(1))
        sc.extra.push({ t: b.t0, m: 72 + ((pc - 0 + 12) % 12), d: 2 * bar * 0.95, v: 0.3 })
      }
    }
  }

  // ------------------------------------------------------------ playlist motif quotes outside the lead
  if (quote) {
    const rq = quote.rng
    const noLead = plan.lead === 'none'
    const carrier: 'extra' | 'keys' | null =
      sc.extraInst === 'vox' ? null : extrasOn ? 'extra' : noLead && layers.keys ? 'keys' : null
    if (sc.extraInst === 'vox' && sc.extra.length) {
      // the vocal-chop riff above is cut from the motif
      sc.motif = { lib: quote.lib, layers: ['extra'], quoted: sc.extra }
    } else if (carrier) {
      const G = plan.bpm > 140 ? 2 : 1
      const U = 2 * G
      const units = (sec: Section) =>
        Array.from({ length: Math.floor(sec.bars / U) }, (_, u) => sec.startBar + u * U).filter((s) => s + U <= plan.totalBars - 1)
      const span = (s: number): [number, number] => [bars[s].t0, bars[s].t0 + U * bar]
      const leadRests = (s: number) => {
        const [a, z] = span(s)
        return !sc.lead.some((n) => n.t < z && n.t + n.d > a - 0.05)
      }
      let starts: number[] = []
      const firstA = plan.sections.find((x) => x.type === 'A')
      if (!noLead) {
        // a counter-line in one or two of the lead's rests: the last chorus, the bridge, a break, a later verse, the outro
        const w: Record<string, number> = { B: 0, bridge: 3, break: 2, outro: 2, A: 1.5, intro: 0, build: 0 }
        const cand: [number, number][] = []
        for (const sec of plan.sections) {
          const wt = sec === lastB ? 3 : sec === firstA ? 0 : w[sec.type]
          units(sec).forEach((s, u) => {
            if (wt > 0 && leadRests(s) && (sec.type !== 'outro' || u === 0)) cand.push([s, wt])
          })
        }
        for (let n = rq.chance(0.4) ? 2 : 1; n > 0 && cand.length; n--) {
          const s = rq.weighted(cand)
          starts.push(s)
          cand.splice(cand.findIndex(([x]) => x === s), 1)
        }
      } else {
        // no lead: the motif comes in where a lead would sing it (keys: only in the quieter break / bridge)
        for (const sec of plan.sections) {
          const us = units(sec)
          if (sec.type === 'break' || sec.type === 'bridge') starts.push(...us.slice(0, 1))
          else if (sec === lastB && carrier === 'extra') starts.push(...us.filter((_, u) => u % 2 === 0))
        }
        if (!starts.length) {
          const sec = lastB ?? [...plan.sections].reverse().find((x) => x.type === 'A')
          if (sec) starts = units(sec).filter((_, u) => u % 2 === 0).slice(0, 2)
        }
      }
      starts.sort((a, b) => a - b)

      const scaleIv = PENTATONIC[plan.mode]
      const high = ['bell', 'musicbox', 'kalimba', 'chiplead'].includes(sc.extraInst)
      const quoted: NoteEv[] = []
      for (const s0 of starts) {
        const b0 = bars[s0]
        const sec = b0.sec
        const unitBars = bars.slice(s0, s0 + U)
        // register: extras in their own range; keys sing just above the top of their voicings
        const lo = carrier === 'keys' ? Math.max(...unitBars.map((b) => Math.max(...b.voicing))) + 3 : high ? 72 : 62
        const hi = lo + 14
        if (hi > 98) continue
        const notes: number[] = []
        for (let m = lo - 7; m <= hi + 7; m++) if (scaleIv.includes((m - b0.key + 120) % 12)) notes.push(m)
        const ss = quote.motif.map((n) => n.s)
        const [minS, maxS] = [Math.min(...ss), Math.max(...ss)]
        const pcs0 = chordPcs(b0.root, b0.q)
        let anchor = -1
        let bc = Infinity
        for (let a = -minS; a + maxS < notes.length; a++) {
          const [l, h] = [notes[a + minS], notes[a + maxS]]
          const c = Math.abs((l + h) / 2 - (lo + hi) / 2) * 0.5 + Math.max(0, lo - l) * 3 + Math.max(0, h - hi) * 2 + (pcs0.includes(notes[a] % 12) ? 0 : 4)
          if (c < bc) [bc, anchor] = [c, a]
        }
        if (anchor < 0) continue
        const [a, z] = span(s0)
        if (carrier === 'extra') sc.extra = sc.extra.filter((n) => n.t + n.d <= a || n.t >= z)
        const against = carrier === 'keys' ? [...sc.lead, ...sc.keys] : sc.lead
        quote.motif.forEach((mn, i) => {
          const P = mn.p * G
          const barOff = Math.floor(P / 4)
          const b = bars[s0 + barOff]
          if (!b || b.sec !== sec || b.final) return
          const inBar = P - barOff * 4
          const pcs = chordPcs(b.root, b.q)
          let m = notes[Math.max(0, Math.min(notes.length - 1, anchor + mn.s))]
          if (inBar === 0 || inBar === 2 || mn.d * G >= 1.5) {
            // strong beats and long notes on the nearest chord tone
            const near = [0, -1, 1, -2, 2, -3, 3].map((k) => m + k).find((x) => pcs.includes(((x % 12) + 12) % 12))
            if (near !== undefined) m = near
          } else m = fitToChord(m, b)
          const last = i === quote.motif.length - 1
          const t = b.t0 + sw(inBar) + rq.normal(0, 0.005)
          const n: NoteEv = {
            t,
            m,
            d: Math.min(mn.d * G * beat * (last ? 1.4 : 0.92), z - t),
            v: (carrier === 'keys' ? 0.5 : 0.55) * rq.range(0.88, 1) * (inBar % 1 ? 0.88 : 1),
            pan: carrier === 'keys' ? 0.25 : undefined,
          }
          if (!clashesWith(n, against)) quoted.push(n)
        })
      }
      if (quoted.length) {
        ;(carrier === 'keys' ? sc.keys : sc.extra).push(...quoted)
        if (carrier === 'extra') sc.extra.sort((x, y) => x.t - y.t)
        sc.motif = { lib: quote.lib, layers: [carrier], quoted }
      }
    }
  }

  // ------------------------------------------------------------ automation
  const rm = r.misc
  sc.filter.push({ t: 0, v: 20000, ramp: false })
  sc.gain.push({ t: 0, v: 1, ramp: false })
  for (const sec of plan.sections) {
    const t0 = sec.startBar * bar
    const t1 = (sec.startBar + sec.bars) * bar
    if (sec.type === 'intro' && plan.introFilter && sec.bars >= 2) {
      sc.filter.push({ t: t0, v: rm.range(350, 700), ramp: false })
      sc.filter.push({ t: t1 - beat * 0.5, v: 20000, ramp: true })
    }
    if (sec.type === 'build') {
      sc.filter.push({ t: t0, v: rm.range(900, 1600), ramp: false })
      sc.filter.push({ t: t1 - beat * 0.25, v: 20000, ramp: true })
    }
    if (sec.type === 'break' && plan.breakFilter && sec.bars >= 2) {
      sc.filter.push({ t: t0, v: 20000, ramp: false })
      sc.filter.push({ t: t0 + bar, v: rm.range(700, 1200), ramp: true })
      sc.filter.push({ t: t1 - bar, v: 1000, ramp: true })
      sc.filter.push({ t: t1, v: 20000, ramp: true })
    }
  }
  const end = plan.musicLen
  if (plan.mixIn) {
    sc.gain.push({ t: 0, v: 0.08, ramp: false })
    sc.gain.push({ t: 4 * bar, v: 1, ramp: true, lin: true })
  }
  if (plan.mixOut) {
    sc.gain.push({ t: end - 4 * bar, v: 1, ramp: false })
    sc.gain.push({ t: end, v: 0.04, ramp: true, lin: true })
    sc.gain.push({ t: end + 1.5, v: 0.0001, ramp: true })
  } else if (plan.ending === 'fade') {
    const fs = Math.max(0, end - Math.min(4 * bar, end * 0.4))
    sc.gain.push({ t: fs, v: 1, ramp: false })
    sc.gain.push({ t: end + plan.tail * 0.5, v: 0.0001, ramp: true })
  } else if (plan.ending === 'tapestop') {
    sc.tapeStopAt = Math.max(0, end - beat * 1.5)
  }
  sc.filter.sort((a, b) => a.t - b.t)
  humanize(sc, plan, bars, sw)
  return sc
}

/** lead voices that slur from a note ending right before (a grace note becomes a bend into pitch) */
const SLUR_LEADS = new Set<LeadInst>(['flute', 'whistle', 'softsaw', 'distlead', 'brass', 'melodica', 'sax', 'vox', 'shakuhachi'])

/**
 * The imperfection layer: a small, deterministic rate of tasteful human
 * mistakes, scaled by `plan.imperfection`. Runs after everything is written,
 * from its own rng streams, so at 0 the song is exactly what it was without it.
 */
function humanize(sc: Score, plan: SongPlan, bars: BarCtx[], sw: (p: number) => number) {
  const imp = Math.max(0, Math.min(1, plan.imperfection ?? 0))
  if (!(imp > 0)) return
  const { beat, bar } = plan
  const seed = hashSeed(plan.seed, 'imperfect')
  const fork = (k: string) => new Rng(hashSeed(seed, k))
  const fl: Flaws = { stabs: 0, fluffs: 0, fills: 0, ghosts: 0, hats: 0, chops: 0, wobbles: 0 }
  const endT = (bars[bars.length - 1]?.t0 ?? plan.musicLen) - 0.01 // the final bar stays clean

  // 1. chord stabs a little early or (more often) late; the doubling instrument follows
  {
    const r = fork('stabs')
    const ks = [...sc.keys].sort((a, b) => a.t - b.t)
    for (let i = 0; i < ks.length; ) {
      let j = i
      while (j + 1 < ks.length && ks[j + 1].t - ks[i].t < 0.06) j++
      const [a, z] = [ks[i].t, ks[j].t]
      if (j - i >= 2 && a < endT && r.chance(0.1 * imp)) {
        const dt = (r.chance(0.65) ? 1 : -1) * r.range(0.012, 0.03) * (0.7 + 0.6 * imp)
        for (const e of [...sc.keys, ...sc.keys2]) if (e.t >= a - 0.002 && e.t <= z + 0.002) e.t = Math.max(0, e.t + dt)
        fl.stabs++
      }
      i = j + 1
    }
  }

  // 2. a fluffed lead note: starts a semitone or two off and bends into pitch
  if (sc.lead.length) {
    const r = fork('fluff')
    const slur = SLUR_LEADS.has(plan.lead)
    const quoted = sc.motif?.quoted ?? []
    const add: NoteEv[] = []
    for (const n of sc.lead) {
      if (n.d < 0.45 * beat || n.t >= endT || !r.chance(0.06 * imp)) continue
      const off = r.weighted([[-1, 3], [1, 2], [-2, 1]] as const)
      const g = slur ? Math.min(0.35 * n.d, Math.max(0.05, 0.22 * beat)) : 0.035
      const grace: NoteEv = { t: n.t, m: n.m + off, d: slur ? g + 0.005 : g, v: n.v * (slur ? 0.85 : 0.55), pan: n.pan }
      if (quoted.some((q) => q.t < grace.t + grace.d && grace.t < q.t + q.d)) continue
      add.push(grace)
      if (slur) {
        n.t += g
        n.d -= g
        n.glide = true
      }
      fl.fluffs++
    }
    if (add.length) sc.lead = [...sc.lead, ...add].sort((a, b) => a.t - b.t)
  }

  // drums: fills, ghosts, dropped hats
  if (sc.drums.length) {
    const rf = fork('fills')
    const rg = fork('ghosts')
    const rh = fork('hats')
    const hasFill = ['snare', 'tom', 'perc', 'clap'] as const
    const dropped = new Set<DrumEv>()
    for (const b of bars) {
      if (b.final) continue
      const t1 = b.t0 + bar
      const evs = sc.drums.filter((e) => e.t >= b.t0 - 0.01 && e.t < t1 - 0.01 && e.kind !== 'riser' && e.kind !== 'crash')
      if (!evs.length) continue
      // 3. a rushed or dragged fill (the last beat and a half of a section)
      if (b.last && b.sec.type !== 'build') {
        const w0 = b.t0 + 2.5 * beat
        const fill = evs.filter((e) => e.t >= w0 && (hasFill as readonly string[]).includes(e.kind))
        if (fill.length >= 3 && rf.chance(0.55 * imp)) {
          const k = (rf.chance(0.6) ? -1 : 1) * rf.range(0.04, 0.09) * beat * (0.6 + 0.8 * imp)
          for (const e of evs) if (e.t >= w0) e.t = Math.max(0, e.t + (k * (e.t - w0)) / (t1 - w0))
          fl.fills++
        }
      }
      // 4. ghost snares around a backbeat
      if (plan.form !== 'club' && evs.some((e) => e.kind === 'snare' && e.v > 0.7) && rg.chance(0.25 * imp)) {
        for (let n = rg.chance(0.3) ? 2 : 1; n > 0; n--) {
          const s = rg.pick([3, 6, 7, 9, 10, 11, 14, 15])
          const t = b.t0 + sw(s / 4) + rg.normal(0.006, 0.004)
          if (evs.some((e) => (e.kind === 'snare' || e.kind === 'clap') && Math.abs(e.t - t) < 0.06)) continue
          sc.drums.push({ t: Math.max(0, t), kind: 'snare', v: rg.range(0.1, 0.2) })
          fl.ghosts++
        }
      }
      // 5. a dropped hat (never the downbeat)
      const hats = evs.filter((e) => e.kind === 'hat' && e.t > b.t0 + 0.1 * beat)
      if (hats.length >= 4 && rh.chance(0.12 * imp)) {
        dropped.add(rh.pick(hats))
        fl.hats++
      }
    }
    if (dropped.size) sc.drums = sc.drums.filter((e) => !dropped.has(e))
  }

  // 6. a sampler-style chop: a half-beat gap in the keys, like a bad loop edit
  if (sc.keys.length) {
    const r = fork('chops')
    for (const b of bars) {
      const ty = b.sec.type
      if (b.final || !(ty === 'A' || ty === 'B' || ty === 'bridge') || !r.chance(0.035 * imp)) continue
      const a = b.t0 + sw(r.pick([1, 1.5, 2, 2.5, 3]))
      const z = a + 0.5 * beat
      if (!sc.keys.some((e) => e.t < z && e.t + e.d > a)) continue
      for (const part of ['keys', 'keys2'] as const) {
        const out: NoteEv[] = []
        for (const e of sc[part]) {
          if (e.t >= z || e.t + e.d <= a) out.push(e)
          else {
            // cut at the gap, and pick the held note back up after it (the loop restarts mid-sustain)
            if (e.t < a - 0.03) out.push({ ...e, d: a - e.t })
            if (e.t + e.d > z + 0.25 * beat) out.push({ ...e, t: z, d: e.t + e.d - z, v: e.v * 0.8 })
          }
        }
        sc[part] = out
      }
      fl.chops++
    }
  }

  // 7. tape-speed wobble on a single bar
  {
    const r = fork('wobble')
    const cand = bars.filter((b) => !b.final && b.bi > 0 && (b.sec.type === 'A' || b.sec.type === 'B' || b.sec.type === 'break'))
    if (cand.length && r.chance(Math.min(0.9, 0.8 * imp))) {
      const b = r.pick(cand)
      sc.wobble = [{ t: b.t0, d: bar, depth: r.range(0.5, 1) * (0.004 + 0.012 * imp) }]
      fl.wobbles++
    }
  }
  sc.flaws = fl
}
