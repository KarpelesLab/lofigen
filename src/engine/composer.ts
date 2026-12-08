// Turns a SongPlan into concrete timed note/drum events.
import { Rng } from './rng'
import { MODE_SCALES, PENTATONIC, QUALITIES, chordPcs, voiceChord, type Chord } from './theory'
import type { LeadInst, Section, SongPlan } from './types'

export interface NoteEv {
  t: number
  m: number
  d: number
  v: number
  /** stereo slot -1..1 */
  pan?: number
  /** 808 glide target */
  slide?: number
}

export type DrumKind = 'kick' | 'snare' | 'rim' | 'hat' | 'ohat' | 'shaker' | 'ride' | 'brush' | 'perc'

export interface DrumEv {
  t: number
  kind: DrumKind
  v: number
}

export interface AutoPoint {
  t: number
  v: number
  ramp: boolean
}

export interface Score {
  keys: NoteEv[]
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
  const swingUnit = plan.drums === 'jazz' ? 1 : 0.5 // beats per swing pair
  const sc: Score = {
    keys: [], lead: [], bass: [], pad: [], extra: [], extraInst: 'none', drums: [], kicks: [], filter: [], gain: [], tapeStopAt: null,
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
  const voiceRange = plan.keys === 'guitar' ? [52, 72, 62] : plan.keys === 'musicbox' ? [64, 86, 74] : [55, 77, 64]
  for (const sec of plan.sections) {
    const prog: Chord[] = sec.type === 'B' ? plan.progB : sec.type === 'bridge' ? plan.progBridge : plan.progA
    const key = (plan.key + (sec === lastB ? plan.liftLast : 0)) % 12
    for (let k = 0; k < sec.bars; k++) {
      const bi = sec.startBar + k
      const final = bi === plan.totalBars - 1
      let [deg, q] = prog[Math.floor(k / plan.chordBars) % prog.length]
      if (final && sec.type === 'outro' && plan.ending !== 'tapestop') {
        deg = 0
        q = plan.mode === 'major' || plan.mode === 'lydian' || plan.mode === 'mixolydian' ? (plan.complexity > 0.4 ? 'maj9' : 'maj7') : 'm9'
      }
      const root = (key + deg) % 12
      const voicing = voiceChord(root, q, prevVoicing, voiceRange[2], voiceRange[0], voiceRange[1])
      prevVoicing = voicing
      bars.push({ bi, k, sec, t0: bi * bar, root, q, key, voicing, nextRoot: root, last: k === sec.bars - 1, final })
    }
  }
  for (let i = 0; i < bars.length; i++) bars[i].nextRoot = bars[i + 1]?.root ?? bars[i].root

  const chordChangesAt = (b: BarCtx) => !bars[b.bi - 1] || bars[b.bi - 1].root !== b.root || bars[b.bi - 1].q !== b.q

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
    for (const b of bars) {
      const type = b.sec.type
      const fade = type === 'intro' ? 0.65 + (0.35 * b.k) / b.sec.bars : type === 'outro' ? 1 - (0.5 * b.k) / b.sec.bars : 1
      const vel = 0.42 * fade
      if (b.final && plan.ending !== 'tapestop') {
        // final ring-out chord: a slow rolled voicing, a low root, held into the tail
        addChord(b, b.t0, bar + plan.tail * 0.8, vel * 0.95, 0.045, [...b.voicing, b.voicing[0] + 12])
        sc.keys.push({ t: b.t0, m: lowRoot(b), d: bar + plan.tail * 0.8, v: vel * 0.6, pan: 0 })
        continue
      }
      let comp = plan.comp
      if (type === 'intro' || type === 'break' || type === 'outro') comp = comp === 'arp' || comp === 'bossa' ? comp : 'sustain'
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
      }
    }
  }

  // ------------------------------------------------------------ pad
  if (layers.pad && plan.pad !== 'none') {
    for (const b of bars) {
      const t = b.sec.type
      const on = t === 'B' || t === 'break' || t === 'bridge' || t === 'outro' || (t === 'intro' && plan.style === 'sleepy') || (plan.style === 'sleepy' && t === 'A')
      if (!on) continue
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
    const rp = rb.pick(rootPats)
    const sp = rb.pick(syncPats)
    const scale = MODE_SCALES[plan.mode]
    for (const b of bars) {
      const t = b.sec.type
      if (t === 'intro' && !(b.last && b.sec.bars > 1 && rb.chance(0.5))) continue
      const bm = bassMidi(b.root)
      const fade = t === 'outro' ? 1 - (0.4 * b.k) / b.sec.bars : 1
      if (b.final) {
        if (plan.ending !== 'tapestop') sc.bass.push({ t: b.t0, m: bm, d: bar + plan.tail * 0.5, v: 0.9 * fade })
        continue
      }
      let line = plan.bassline
      if (t === 'break' || t === 'outro' || (t === 'intro')) line = 'long'
      switch (line) {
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
    }
    const kicksA = rd.pick(kickSets[plan.drums] ?? kickSets.chillhop)
    const kicksB = rd.chance(0.5) ? kicksA : rd.pick(kickSets[plan.drums] ?? kickSets.chillhop)
    const hatSixteenths = en > 0.65
    const ghostP = 0.08 + 0.35 * en * plan.complexity
    const put = (t: number, kind: DrumKind, v: number) => {
      sc.drums.push({ t: Math.max(0, t + rd.normal(0, 0.003)), kind, v: Math.min(1, v) })
      if (kind === 'kick') sc.kicks.push(t)
    }
    for (const b of bars) {
      const t = b.sec.type
      let playing = t === 'A' || t === 'B' || t === 'bridge'
      if (t === 'outro') playing = b.k < Math.floor(b.sec.bars / 2)
      if (t === 'intro' && b.last && b.sec.bars > 1 && en > 0.4 && rd.chance(0.6)) {
        // pickup: hats only on the last intro bar
        for (let s = 8; s < 16; s += 2) put(b.t0 + sw(s / 4), 'hat', 0.35 + 0.1 * (s / 16))
        continue
      }
      if (t === 'break') {
        if (plan.drums !== 'ambient' && rd.chance(0.35)) for (let s = 0; s < 16; s += 4) put(b.t0 + sw(s / 4), 'hat', 0.35)
        continue
      }
      if (!playing || b.final) continue
      const dense = t === 'B'
      const half = t === 'bridge' && plan.drums !== 'jazz' && plan.drums !== 'bossa'
      const fillBar = b.last && !bars[b.bi + 1]?.final && rd.chance(0.35 + 0.4 * plan.complexity)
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
          break
        }
        case 'jazz': {
          for (const s of [0, 4, 6, 8, 12, 14]) put(b.t0 + sw(s / 4), 'ride', (s % 8 === 4 || s % 8 === 0 ? 0.8 : 0.55) * rd.range(0.85, 1))
          for (const s of [4, 12]) put(b.t0 + sw(s / 4), 'hat', 0.45)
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
      }
      if (fillBar && (feel === 'chillhop' || feel === 'boombap' || feel === 'halftime' || feel === 'jazz')) {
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
    // motif: rhythm over 2 bars on an 8th grid + contour steps
    const density = 0.3 + 0.45 * plan.complexity
    const rhythm: { p: number; d: number }[] = []
    for (let p = 0; p < 8; ) {
      if (rl.chance(1 - density) || (p === 0 && rl.chance(0.3))) {
        p += rl.pick([0.5, 1])
        continue
      }
      const d = rl.weighted([[0.5, 4], [1, 4], [1.5, 2], [2, 1.5], [3, 0.7]] as const)
      rhythm.push({ p, d: Math.min(d, 8 - p) })
      p += d
    }
    if (rhythm.length < 2) rhythm.push({ p: 0, d: 1.5 }, { p: 2, d: 2 })
    rhythm.sort((a, b) => a.p - b.p)
    const contour = rhythm.map(() => rl.weighted([[-2, 1], [-1, 3], [0, 1.2], [1, 3], [2, 1], [3, 0.4], [-3, 0.4]] as const))
    const answer = contour.map((s, i) => (i >= contour.length / 2 ? rl.weighted([[-2, 1], [-1, 3], [1, 2], [2, 1]] as const) : s))

    const scaleNotes = (key: number) => {
      const out: number[] = []
      for (let m = lo - 5; m <= hi + 5; m++) if (scaleIv.includes((m - key + 120) % 12)) out.push(m)
      return out
    }
    let idx = -1
    const playPhrase = (startBar: number, nBars: number, sec: Section, kind: 'full' | 'sparse' | 'slow', lift: number) => {
      for (let u = 0; u < nBars; u += 2) {
        const variant = (u / 2) % 2 === 1 ? answer : contour
        if (kind === 'sparse' && (u / 2) % 2 === 0) continue
        const b0 = bars[startBar + u]
        if (!b0) break
        const notes = scaleNotes(b0.key)
        if (idx < 0) idx = notes.findIndex((m) => m >= lo + 4)
        rhythm.forEach((rh, i) => {
          if (kind === 'slow' && i % 2 === 1) return
          const barOff = Math.floor(rh.p / 4)
          const b = bars[startBar + u + barOff]
          if (!b || b.sec !== sec || b.final) return
          idx += variant[i] + (i === 0 ? lift : 0)
          // keep inside range by reflecting
          const top = notes.findLastIndex((n: number) => n <= hi)
          const bot = notes.findIndex((n) => n >= lo)
          if (idx > top) idx = Math.max(bot, top - (idx - top))
          if (idx < bot) idx = Math.min(top, bot + (bot - idx))
          let m = notes[idx]
          const inBar = rh.p - barOff * 4
          if (inBar === 0 || inBar === 2) {
            // snap to a chord tone on strong beats
            const pcs = chordPcs(b.root, b.q)
            const cand = notes.map((n, j) => [n, j] as const).filter(([n]) => pcs.includes(n % 12))
            if (cand.length) {
              const [nm, j] = cand.reduce((a, c) => (Math.abs(c[0] - m) < Math.abs(a[0] - m) ? c : a))
              m = nm
              idx = j
            }
          }
          const isLast = u + 2 >= nBars && i === rhythm.length - 1
          const d = (kind === 'slow' ? rh.d * 1.6 : rh.d) * (isLast ? 1.5 : 1)
          sc.lead.push({ t: b.t0 + sw(inBar) + rl.normal(0, 0.006), m, d: d * beat * 0.95, v: rl.range(0.55, 0.8) * (inBar % 1 ? 0.85 : 1) })
        })
      }
    }
    let aCount = 0
    for (const sec of plan.sections) {
      if (sec.type === 'B') playPhrase(sec.startBar, sec.bars, sec, 'full', sec === lastB && plan.complexity > 0.5 ? 1 : 0)
      else if (sec.type === 'A') {
        aCount++
        if ((aCount > 1 && rl.chance(0.6)) || plan.complexity > 0.7) playPhrase(sec.startBar, sec.bars, sec, 'sparse', 0)
      } else if (sec.type === 'break' && rl.chance(0.5)) playPhrase(sec.startBar, sec.bars, sec, 'slow', 0)
      else if (sec.type === 'bridge' && rl.chance(0.6)) playPhrase(sec.startBar, sec.bars, sec, 'sparse', -1)
    }
  }

  // ------------------------------------------------------------ extras (arp sparkles / counter line)
  if (layers.extras && r.extra.chance(0.65)) {
    const re = r.extra
    const opts: LeadInst[] = (['bell', 'musicbox', 'vibes', 'guitar'] as LeadInst[]).filter((x) => x !== plan.lead && x !== plan.keys)
    sc.extraInst = re.pick(opts)
    const kind = re.weighted([['arp', 2], ['sparkle', 2], ['counter', 1]] as const)
    for (const b of bars) {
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
          const m = 79 + pent[re.int(0, pent.length)] + b.key - 12 * (b.key > 6 ? 1 : 0)
          sc.extra.push({ t: b.t0 + sw(p), m, d: 0.8 * beat, v: re.range(0.25, 0.4) })
        }
      } else if (b.k % 2 === 0) {
        const pcs = QUALITIES[b.q] ? chordPcs(b.root, b.q) : [b.root]
        const pc = re.pick(pcs.slice(1))
        sc.extra.push({ t: b.t0, m: 72 + ((pc - 0 + 12) % 12), d: 2 * bar * 0.95, v: 0.3 })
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
    if (sec.type === 'break' && plan.breakFilter && sec.bars >= 2) {
      sc.filter.push({ t: t0, v: 20000, ramp: false })
      sc.filter.push({ t: t0 + bar, v: rm.range(700, 1200), ramp: true })
      sc.filter.push({ t: t1 - bar, v: 1000, ramp: true })
      sc.filter.push({ t: t1, v: 20000, ramp: true })
    }
  }
  const end = plan.musicLen
  if (plan.ending === 'fade') {
    const fs = Math.max(0, end - Math.min(4 * bar, end * 0.4))
    sc.gain.push({ t: fs, v: 1, ramp: false })
    sc.gain.push({ t: end + plan.tail * 0.5, v: 0.0001, ramp: true })
  } else if (plan.ending === 'tapestop') {
    sc.tapeStopAt = Math.max(0, end - beat * 1.5)
  }
  sc.filter.sort((a, b) => a.t - b.t)
  return sc
}
