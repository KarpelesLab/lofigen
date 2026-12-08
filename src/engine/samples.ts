// Procedurally generated sample buffers (drums, plucks, ambience, reverb IRs).
// Everything here is plain Float32Array DSP so it is deterministic and cached
// per sample rate.
import { Rng } from './rng'
import type { KitId } from './types'

type Buf = Float32Array

// ---------------------------------------------------------------- tiny DSP kit
class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0
  constructor(type: 'lp' | 'hp' | 'bp', f: number, q: number, sr: number) {
    this.set(type, f, q, sr)
  }
  set(type: 'lp' | 'hp' | 'bp', f: number, q: number, sr: number) {
    const w = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr
    const cw = Math.cos(w)
    const al = Math.sin(w) / (2 * q)
    let b0: number, b1: number, b2: number
    if (type === 'lp') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0 }
    else if (type === 'hp') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0 }
    else { b0 = al; b1 = 0; b2 = -al }
    const a0 = 1 + al
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0
    this.a1 = (-2 * cw) / a0; this.a2 = (1 - al) / a0
  }
  run(x: number) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y
    return y
  }
  apply(b: Buf) {
    for (let i = 0; i < b.length; i++) b[i] = this.run(b[i])
    return b
  }
}

const filt = (b: Buf, type: 'lp' | 'hp' | 'bp', f: number, q: number, sr: number) => new Biquad(type, f, q, sr).apply(b)

function noise(rng: Rng, n: number): Buf {
  const b = new Float32Array(n)
  for (let i = 0; i < n; i++) b[i] = rng.next() * 2 - 1
  return b
}

function normalize(b: Buf, peak = 0.9): Buf {
  let m = 0
  for (let i = 0; i < b.length; i++) m = Math.max(m, Math.abs(b[i]))
  if (m > 0) for (let i = 0; i < b.length; i++) b[i] *= peak / m
  return b
}

/** short fade at both ends so one-shots never click */
function edges(b: Buf, sr: number, tailFrac = 0.25): Buf {
  const a = Math.min(b.length, Math.floor(0.0015 * sr))
  for (let i = 0; i < a; i++) b[i] *= i / a
  const k = Math.floor(b.length * tailFrac)
  for (let i = 0; i < k; i++) b[b.length - k + i] *= Math.cos((i / k) * (Math.PI / 2)) ** 2
  return b
}

// ---------------------------------------------------------------- drums
export interface Kit {
  kick: Buf[]
  snare: Buf[]
  rim: Buf[]
  hat: Buf[]
  ohat: Buf[]
  shaker: Buf[]
  ride: Buf[]
  brush: Buf[]
  perc: Buf[]
  crash: Buf[]
  clap: Buf[]
  tom: Buf[]
  /** cowbell / agogo; play it at a lower rate for the low bell */
  bell: Buf[]
}

interface KitParams {
  kick: { f0: number; sweep: number; tau: number; decay: number; drive: number; click: number; len: number }
  snare: 'acoustic' | 'soft' | 'brush' | 'clap' | 'crisp' | 'chip' | 'gated'
  hatDecay: number
  hatTone: number
  /** woodblock instead of a rim click */
  rim?: 'wood'
  /** what the 'perc' slot holds: soft conga (default), slapped conga, or a taiko */
  perc?: 'conga' | 'slap' | 'taiko'
  shakerLen?: number
  /** tom pitch (Hz) */
  tomF?: number
  /** what the 'bell' slot holds: an 808-ish cowbell (default) or a ringing agogo */
  bell?: 'cow' | 'agogo'
}

const KITS: Record<KitId, KitParams> = {
  dusty: { kick: { f0: 48, sweep: 90, tau: 0.035, decay: 0.22, drive: 1.6, click: 0.15, len: 0.45 }, snare: 'acoustic', hatDecay: 0.02, hatTone: 7000 },
  soft: { kick: { f0: 52, sweep: 60, tau: 0.03, decay: 0.18, drive: 1.1, click: 0.06, len: 0.4 }, snare: 'soft', hatDecay: 0.016, hatTone: 8000 },
  jazz: { kick: { f0: 58, sweep: 45, tau: 0.025, decay: 0.16, drive: 1.0, click: 0.05, len: 0.35 }, snare: 'brush', hatDecay: 0.025, hatTone: 6000 },
  '808': { kick: { f0: 44, sweep: 70, tau: 0.04, decay: 0.55, drive: 1.3, click: 0.08, len: 0.9 }, snare: 'clap', hatDecay: 0.014, hatTone: 8500 },
  tight: { kick: { f0: 54, sweep: 110, tau: 0.03, decay: 0.15, drive: 1.8, click: 0.22, len: 0.35 }, snare: 'crisp', hatDecay: 0.015, hatTone: 9000 },
  rock: { kick: { f0: 56, sweep: 130, tau: 0.025, decay: 0.2, drive: 2.2, click: 0.3, len: 0.45 }, snare: 'acoustic', hatDecay: 0.03, hatTone: 6500 },
  '909': { kick: { f0: 50, sweep: 160, tau: 0.035, decay: 0.32, drive: 2.6, click: 0.2, len: 0.55 }, snare: 'crisp', hatDecay: 0.022, hatTone: 8000 },
  break: { kick: { f0: 52, sweep: 100, tau: 0.03, decay: 0.18, drive: 2.0, click: 0.25, len: 0.4 }, snare: 'crisp', hatDecay: 0.025, hatTone: 7000 },
  chip: { kick: { f0: 50, sweep: 140, tau: 0.04, decay: 0.15, drive: 1, click: 0, len: 0.3 }, snare: 'chip', hatDecay: 0.02, hatTone: 6000 },
  // LinnDrum-ish 80s pop: punchy short kick, gated-reverb snare, bright hats
  linn: { kick: { f0: 56, sweep: 120, tau: 0.02, decay: 0.16, drive: 1.7, click: 0.22, len: 0.35 }, snare: 'gated', hatDecay: 0.017, hatTone: 9500, perc: 'slap', tomF: 140 },
  // taiko & woodblocks: deep skin kick, soft snare, hollow wood, low toms
  wood: { kick: { f0: 64, sweep: 40, tau: 0.03, decay: 0.38, drive: 1.15, click: 0.12, len: 0.9 }, snare: 'soft', hatDecay: 0.014, hatTone: 8500, rim: 'wood', perc: 'taiko', shakerLen: 0.12, tomF: 80 },
  // amapiano: deep round kick, wide clap, long swishy shakers, slapped congas
  deep: { kick: { f0: 47, sweep: 75, tau: 0.03, decay: 0.32, drive: 1.35, click: 0.08, len: 0.6 }, snare: 'clap', hatDecay: 0.016, hatTone: 9000, perc: 'slap', shakerLen: 0.13, tomF: 120 },
  // afrobeat: dry, small kick, open acoustic snare, crisp hats, gritty shekere,
  // slapped congas and an agogo bell
  afro: { kick: { f0: 60, sweep: 85, tau: 0.022, decay: 0.13, drive: 1.5, click: 0.18, len: 0.32 }, snare: 'acoustic', hatDecay: 0.018, hatTone: 7800, perc: 'slap', shakerLen: 0.1, tomF: 105, bell: 'agogo' },
}

function makeKick(rng: Rng, sr: number, p: KitParams['kick']): Buf {
  const n = Math.floor(p.len * sr)
  const y = new Float32Array(n)
  let ph = 0
  const nz = filt(filt(noise(rng, n), 'hp', 1500, 0.7, sr), 'lp', 5000, 0.7, sr)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    ph += (2 * Math.PI * (p.f0 + p.sweep * Math.exp(-t / p.tau))) / sr
    let v = Math.sin(ph) * Math.exp(-t / p.decay) * Math.min(1, t / 0.001)
    v += p.click * nz[i] * Math.exp(-t / 0.004)
    y[i] = Math.tanh(p.drive * v)
  }
  return edges(normalize(y, 0.95), sr, 0.3)
}

function makeSnare(rng: Rng, sr: number, kind: KitParams['snare']): Buf {
  const len = kind === 'brush' ? 0.35 : kind === 'gated' ? 0.34 : 0.5
  const n = Math.floor(len * sr)
  const y = new Float32Array(n)
  const nz = filt(filt(noise(rng, n), 'hp', kind === 'crisp' ? 1500 : 900, 0.7, sr), 'lp', kind === 'soft' ? 4500 : 7000, 0.7, sr)
  const tone = kind === 'crisp' ? 225 : 190
  for (let i = 0; i < n; i++) {
    const t = i / sr
    let v = 0
    switch (kind) {
      case 'acoustic':
        v = 0.6 * nz[i] * Math.exp(-t / 0.12) + 0.5 * Math.sin(2 * Math.PI * tone * t) * Math.exp(-t / 0.05)
        break
      case 'soft':
        v = 0.5 * nz[i] * Math.exp(-t / 0.09) * Math.min(1, t / 0.004) + 0.35 * Math.sin(2 * Math.PI * tone * t) * Math.exp(-t / 0.04)
        break
      case 'brush':
        v = 0.6 * nz[i] * Math.exp(-t / 0.09) * Math.min(1, t / 0.012)
        break
      case 'crisp':
        v = 0.7 * nz[i] * Math.exp(-t / 0.08) + 0.45 * Math.sin(2 * Math.PI * tone * t) * Math.exp(-t / 0.035)
        break
      case 'chip':
        v = (Math.floor(nz[i] * 6) / 6) * Math.exp(-t / 0.07)
        break
      case 'gated': {
        // crack + body, then a dense reverb plateau chopped off by a noise gate
        const gate = t < 0.24 ? 1 : Math.max(0, 1 - (t - 0.24) / 0.025)
        v = 0.75 * nz[i] * Math.exp(-t / 0.05) + 0.5 * Math.sin(2 * Math.PI * 205 * t) * Math.exp(-t / 0.04)
        v += 0.32 * nz[i] * (1 - Math.exp(-t / 0.012)) * gate * Math.exp(-t / 0.5)
        break
      }
      case 'clap': {
        let e = 0
        for (const o of [0, 0.011, 0.022]) if (t >= o) e += Math.exp(-(t - o) / (o === 0.022 ? 0.13 : 0.008))
        v = 0.6 * nz[i] * e
        break
      }
    }
    y[i] = v
  }
  return edges(normalize(y, 0.9), sr, 0.3)
}

function metallic(rng: Rng, sr: number, n: number, base: number): Buf {
  // 808-style: six detuned square waves summed, band passed, mixed with noise
  const ratios = [2, 3, 4.16, 5.43, 6.79, 8.21]
  const y = new Float32Array(n)
  const phs = ratios.map(() => rng.next())
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let k = 0; k < 6; k++) {
      const ph = (phs[k] + (base * ratios[k] * i) / sr) % 1
      s += ph < 0.5 ? 1 : -1
    }
    y[i] = s / 6
  }
  return y
}

function makeHat(rng: Rng, sr: number, decay: number, tone: number, len: number): Buf {
  const n = Math.floor(len * sr)
  const nz = noise(rng, n)
  const mt = metallic(rng, sr, n, 330 + rng.range(-10, 10))
  const y = new Float32Array(n)
  for (let i = 0; i < n; i++) y[i] = (0.65 * nz[i] + 0.35 * mt[i]) * Math.exp(-i / sr / decay)
  filt(y, 'hp', tone, 0.8, sr)
  filt(y, 'lp', 14000, 0.7, sr)
  return edges(normalize(y, 0.8), sr, 0.3)
}

function makeRide(rng: Rng, sr: number): Buf {
  const n = Math.floor(1.2 * sr)
  const mt = metallic(rng, sr, n, 410)
  const nz = noise(rng, n)
  const y = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    y[i] = (0.5 * mt[i] + 0.3 * nz[i]) * Math.exp(-t / 0.45) + 0.3 * nz[i] * Math.exp(-t / 0.01)
    y[i] += 0.12 * Math.sin(2 * Math.PI * 5200 * t) * Math.exp(-t / 0.3)
  }
  filt(y, 'hp', 3000, 0.7, sr)
  filt(y, 'lp', 11000, 0.7, sr)
  return edges(normalize(y, 0.7), sr, 0.4)
}

function makeShaker(rng: Rng, sr: number, len = 0.09): Buf {
  const n = Math.floor(len * sr)
  const y = filt(filt(noise(rng, n), 'hp', 4000, 0.7, sr), 'lp', 11000, 0.7, sr)
  for (let i = 0; i < n; i++) y[i] *= Math.sin(Math.PI * Math.min(1, i / n)) ** 2
  return normalize(y, 0.8)
}

function makeBrush(rng: Rng, sr: number): Buf {
  const n = Math.floor(0.28 * sr)
  const y = filt(filt(noise(rng, n), 'bp', 3500, 0.6, sr), 'lp', 7000, 0.7, sr)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    y[i] *= Math.min(1, t / 0.05) * Math.exp(-Math.max(0, t - 0.05) / 0.08)
  }
  return edges(normalize(y, 0.6), sr, 0.3)
}

function makeRim(rng: Rng, sr: number): Buf {
  const n = Math.floor(0.08 * sr)
  const nz = filt(noise(rng, n), 'bp', 2500, 1.5, sr)
  const y = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    y[i] = (Math.sin(2 * Math.PI * 1750 * t) * 0.6 + Math.sin(2 * Math.PI * 480 * t) * 0.4 + nz[i] * 0.5) * Math.exp(-t / 0.012)
  }
  return edges(normalize(y, 0.85), sr, 0.3)
}

function makePerc(rng: Rng, sr: number, kind: KitParams['perc'] = 'conga'): Buf {
  // soft conga / tom; 'slap': open conga with a slap transient; 'taiko': big low drum
  const taiko = kind === 'taiko'
  const n = Math.floor((taiko ? 0.8 : 0.35) * sr)
  const y = new Float32Array(n)
  const f = taiko ? rng.range(88, 104) : kind === 'slap' ? rng.range(280, 360) : rng.range(180, 260)
  const nz = kind === 'conga' ? null : filt(noise(rng, n), 'bp', taiko ? 900 : 2200, 0.9, sr)
  let ph = 0
  for (let i = 0; i < n; i++) {
    const t = i / sr
    ph += (2 * Math.PI * f * (1 + (taiko ? 0.45 : 0.25) * Math.exp(-t / (taiko ? 0.035 : 0.02)))) / sr
    y[i] = Math.sin(ph) * Math.exp(-t / (taiko ? 0.3 : kind === 'slap' ? 0.09 : 0.12))
    if (taiko) y[i] += 0.3 * Math.sin(ph * 1.5) * Math.exp(-t / 0.12)
    if (nz) y[i] += (taiko ? 0.5 : 0.9) * nz[i] * Math.exp(-t / (taiko ? 0.012 : 0.006))
  }
  return edges(normalize(y, 0.85), sr, 0.3)
}

function makeWoodblock(rng: Rng, sr: number): Buf {
  // hollow wooden tock: two inharmonic modes and a tiny knock of noise
  const n = Math.floor(0.12 * sr)
  const f = rng.range(780, 900)
  const nz = filt(noise(rng, n), 'bp', 2500, 1.2, sr)
  const y = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    y[i] = (Math.sin(2 * Math.PI * f * t) + 0.45 * Math.sin(2 * Math.PI * f * 2.62 * t) * Math.exp(-t / 0.01)) * Math.exp(-t / 0.035) + 0.3 * nz[i] * Math.exp(-t / 0.003)
  }
  return edges(normalize(y, 0.85), sr, 0.3)
}

function makeBell(rng: Rng, sr: number, kind: KitParams['bell'] = 'cow'): Buf {
  // cowbell: two detuned square tones through a band pass; agogo: a brighter,
  // longer-ringing pair of inharmonic modes with a stick tick
  const agogo = kind === 'agogo'
  const n = Math.floor((agogo ? 0.3 : 0.22) * sr)
  const f = agogo ? rng.range(900, 960) : rng.range(540, 560)
  const r2 = agogo ? 2.76 : 1.48
  const nz = filt(noise(rng, n), 'bp', 4000, 1.2, sr)
  const y = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    if (agogo) {
      y[i] = (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * f * r2 * t) * Math.exp(-t / 0.03)) * Math.exp(-t / 0.09)
    } else {
      const sq = (fr: number) => ((fr * t) % 1 < 0.5 ? 1 : -1)
      y[i] = (sq(f) + 0.8 * sq(f * r2)) * (0.6 * Math.exp(-t / 0.012) + 0.4 * Math.exp(-t / 0.07))
    }
    y[i] += 0.25 * nz[i] * Math.exp(-t / 0.002)
  }
  if (!agogo) {
    filt(y, 'bp', 900, 0.9, sr)
    filt(y, 'hp', 350, 0.7, sr)
  }
  return edges(normalize(y, 0.8), sr, 0.3)
}

function makeCrash(rng: Rng, sr: number): Buf {
  const n = Math.floor(2.4 * sr)
  const mt = metallic(rng, sr, n, 470)
  const nz = noise(rng, n)
  const y = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    y[i] = (0.45 * mt[i] + 0.55 * nz[i]) * Math.exp(-t / 0.75) * Math.min(1, t / 0.002)
  }
  filt(y, 'hp', 2500, 0.7, sr)
  filt(y, 'lp', 12000, 0.7, sr)
  return edges(normalize(y, 0.75), sr, 0.4)
}

function makeClap(rng: Rng, sr: number): Buf {
  return makeSnare(rng, sr, 'clap')
}

function makeTom(rng: Rng, sr: number, chip: boolean, f0?: number): Buf {
  const n = Math.floor(0.5 * sr)
  const y = new Float32Array(n)
  const f = f0 === undefined ? rng.range(105, 125) : f0 * rng.range(0.92, 1.08)
  let ph = 0
  const nz = filt(noise(rng, n), 'lp', 3000, 0.7, sr)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    ph += (2 * Math.PI * f * (1 + 0.6 * Math.exp(-t / 0.03))) / sr
    const osc = chip ? (Math.sin(ph) > 0 ? 0.7 : -0.7) : Math.sin(ph)
    y[i] = osc * Math.exp(-t / 0.2) + 0.15 * nz[i] * Math.exp(-t / 0.01)
  }
  return edges(normalize(y, 0.85), sr, 0.3)
}

/** NES-style: quantise a buffer to a few levels */
function bitify(b: Buf, levels = 8): Buf {
  for (let i = 0; i < b.length; i++) b[i] = Math.round(b[i] * levels) / levels
  return b
}

const kitCache = new Map<string, Kit>()

export function getKit(id: KitId, sr: number): Kit {
  const ck = `${id}@${sr}`
  const hit = kitCache.get(ck)
  if (hit) return hit
  const rng = new Rng(0xbeef + id.length * 7 + id.charCodeAt(0))
  const p = KITS[id]
  const rr = <T>(f: () => T, n = 3) => Array.from({ length: n }, f)
  const kit: Kit = {
    kick: rr(() => makeKick(rng, sr, p.kick), 2),
    snare: rr(() => makeSnare(rng, sr, p.snare)),
    rim: rr(() => (p.rim === 'wood' ? makeWoodblock(rng, sr) : makeRim(rng, sr)), 2),
    hat: rr(() => makeHat(rng, sr, p.hatDecay, p.hatTone, 0.09), 4),
    ohat: rr(() => makeHat(rng, sr, 0.11, p.hatTone, 0.35), 2),
    shaker: rr(() => makeShaker(rng, sr, p.shakerLen), 4),
    ride: rr(() => makeRide(rng, sr), 2),
    brush: rr(() => makeBrush(rng, sr), 3),
    perc: rr(() => makePerc(rng, sr, p.perc), 3),
    crash: rr(() => makeCrash(rng, sr), 2),
    clap: rr(() => makeClap(rng, sr), 3),
    tom: rr(() => makeTom(rng, sr, id === 'chip', p.tomF), 1),
    // drawn last so adding it did not change the other samples of older kits
    bell: rr(() => makeBell(rng, sr, p.bell), 2),
  }
  if (id === 'chip') for (const k of Object.keys(kit) as (keyof Kit)[]) kit[k] = kit[k].map((b) => bitify(b, k === 'kick' ? 6 : 4))
  kitCache.set(ck, kit)
  return kit
}

// ---------------------------------------------------------------- Karplus-Strong nylon guitar
const ksCache = new Map<string, Buf>()

/**
 * nylon: soft fingered pluck with a guitar body; electric: picked near the bridge,
 * bright and long, no body; koto: silk string plucked with a pick (tsume), bright
 * attack that dulls quickly, resonant paulownia box.
 */
export type PluckKind = 'nylon' | 'electric' | 'koto' | 'muted'

export function ksPluck(midi: number, sr: number, kind: PluckKind = 'nylon'): Buf {
  const ck = kind === 'nylon' ? `${midi}@${sr}` : `${kind}${midi}@${sr}`
  const hit = ksCache.get(ck)
  if (hit) return hit
  const f = 440 * Math.pow(2, (midi - 69) / 12)
  const rng = new Rng(midi * 977 + (kind === 'nylon' ? 0 : kind === 'electric' ? 1 : kind === 'koto' ? 2 : 3))
  const n = Math.floor((kind === 'muted' ? 0.6 : kind === 'koto' ? 2.2 : 2.6) * sr)
  const period = sr / f
  const N = Math.floor(period)
  const frac = period - N
  const line = new Float32Array(N + 2)
  // excitation: soft-plucked (low passed) noise, plucked ~1/5 along the string
  // (muted: a dark pick attack on a string damped by the palm)
  const exF = { nylon: Math.min(5000, f * 10), koto: Math.min(7000, f * 16), electric: Math.min(7000, f * 18), muted: Math.min(3000, f * 6) }[kind]
  const ex = filt(noise(rng, N + 2), 'lp', exF, 0.6, sr)
  const pick = Math.max(1, Math.floor(N / (kind === 'nylon' ? 5 : kind === 'koto' ? 7 : 9)))
  for (let i = 0; i < N + 2; i++) line[i] = ex[i] - (i >= pick ? ex[i - pick] : 0)
  const y = new Float32Array(n)
  const damp = (midi < 55 ? 0.9985 : midi < 67 ? 0.997 : 0.995) + (kind === 'electric' ? 0.0012 : kind === 'koto' ? -0.0008 : kind === 'muted' ? -0.014 : 0)
  let idx = 0
  let prev = 0
  for (let i = 0; i < n; i++) {
    const a = line[idx]
    const nidx = (idx + 1) % (N + 1)
    const b = line[nidx]
    // fractional delay via linear interpolation + averaging low-pass
    const out = a * (1 - frac) + b * frac
    const nv = damp * 0.5 * (out + prev)
    prev = out
    line[idx] = nv
    idx = nidx
    y[i] = out
  }
  // body resonance
  if (kind === 'nylon') {
    const body = new Biquad('bp', 220, 1.2, sr)
    for (let i = 0; i < n; i++) y[i] = y[i] * 0.8 + body.run(y[i]) * 0.6
  } else if (kind === 'koto') {
    // long hollow box: a low and a mid resonance, plus a little buzz of the bridge
    const b1 = new Biquad('bp', 330, 2.2, sr)
    const b2 = new Biquad('bp', 1250, 1.6, sr)
    for (let i = 0; i < n; i++) y[i] = y[i] * 0.75 + b1.run(y[i]) * 0.7 + b2.run(y[i]) * 0.35
  } else filt(y, 'hp', 120, 0.7, sr)
  edges(normalize(y, 0.8), sr, 0.2)
  ksCache.set(ck, y)
  return y
}

// ---------------------------------------------------------------- ambience loops
export type AmbienceId = 'vinyl' | 'rain' | 'fire' | 'waves'

const ambCache = new Map<string, [Buf, Buf]>()
/** 12 revolutions at 33⅓ rpm */
export const AMB_LEN = 21.6

function loopify(ch: Buf, sr: number, xf = 1.0) {
  // the generator writes AMB_LEN + xf seconds; blend the overflow into the start
  const n = Math.floor(AMB_LEN * sr)
  const k = Math.floor(xf * sr)
  const out = new Float32Array(n)
  out.set(ch.subarray(0, n))
  for (let i = 0; i < k; i++) {
    const a = i / k
    out[i] = ch[n + i] * Math.cos((a * Math.PI) / 2) + out[i] * Math.sin((a * Math.PI) / 2)
  }
  return out
}

function genVinyl(rng: Rng, sr: number, n: number): Buf {
  const y = new Float32Array(n)
  // hiss
  const hiss = filt(filt(noise(rng, n), 'lp', 5000, 0.7, sr), 'hp', 500, 0.7, sr)
  for (let i = 0; i < n; i++) y[i] = hiss[i] * 0.025
  // rumble
  const rum = filt(noise(rng, n), 'lp', 40, 0.7, sr)
  for (let i = 0; i < n; i++) y[i] += rum[i] * 0.4
  // crackles
  const pop = (pos: number, amp: number, tau: number) => {
    const i0 = Math.floor(pos * sr)
    const len = Math.floor(tau * 8 * sr)
    const sgn = rng.chance(0.5) ? 1 : -1
    for (let j = 0; j < len && i0 + j < n; j++) y[i0 + j] += sgn * amp * Math.exp(-j / sr / tau) * (rng.next() * 0.6 + 0.4)
  }
  const dur = n / sr
  for (let t = 0; t < dur; t += rng.range(0.01, 0.15)) pop(t, 0.15 * rng.next() ** 3, rng.range(0.00008, 0.0003))
  for (let t = 0; t < dur; t += rng.range(0.4, 2.5)) pop(t, rng.range(0.15, 0.45), rng.range(0.0002, 0.0007))
  // once-per-revolution tick
  for (let t = 0.3; t < dur; t += 1.8) pop(t + rng.normal(0, 0.002), 0.2, 0.0004)
  filt(y, 'hp', 20, 0.7, sr)
  return filt(y, 'lp', 9000, 0.7, sr)
}

function genRain(rng: Rng, sr: number, n: number): Buf {
  const bed = filt(filt(noise(rng, n), 'lp', 3500, 0.5, sr), 'hp', 250, 0.6, sr)
  const y = new Float32Array(n)
  // slow intensity drift
  let e = 0.7
  for (let i = 0; i < n; i++) {
    if (i % 2048 === 0) e = Math.max(0.4, Math.min(1, e + rng.normal(0, 0.03)))
    y[i] = bed[i] * 0.22 * e
  }
  const dur = n / sr
  // droplets on surfaces
  for (let t = 0; t < dur; t += rng.range(0.005, 0.06)) {
    const i0 = Math.floor(t * sr)
    const f = rng.range(1800, 6000)
    const tau = rng.range(0.002, 0.012)
    const amp = 0.08 * rng.next() ** 2
    const len = Math.floor(tau * 6 * sr)
    for (let j = 0; j < len && i0 + j < n; j++) y[i0 + j] += amp * Math.sin((2 * Math.PI * f * j) / sr) * Math.exp(-j / sr / tau)
  }
  return y
}

function genFire(rng: Rng, sr: number, n: number): Buf {
  const roar = filt(filt(noise(rng, n), 'lp', 260, 0.7, sr), 'hp', 40, 0.7, sr)
  const y = new Float32Array(n)
  let e = 0.6
  for (let i = 0; i < n; i++) {
    if (i % 1024 === 0) e = Math.max(0.3, Math.min(1, e + rng.normal(0, 0.05)))
    y[i] = roar[i] * 1.2 * e
  }
  const dur = n / sr
  const crack = (t: number, amp: number) => {
    const i0 = Math.floor(t * sr)
    const len = Math.floor(rng.range(0.002, 0.02) * sr)
    const bp = new Biquad('bp', rng.range(1200, 5000), 1.2, sr)
    for (let j = 0; j < len && i0 + j < n; j++) y[i0 + j] += amp * bp.run(rng.next() * 2 - 1) * Math.exp((-j / len) * 4)
  }
  for (let t = 0; t < dur; t += rng.range(0.02, 0.4)) {
    crack(t, 0.6 * rng.next() ** 2)
    if (rng.chance(0.2)) for (let k = 0; k < rng.int(2, 6); k++) crack(t + k * rng.range(0.005, 0.03), 0.4 * rng.next())
  }
  return y
}

function genWaves(rng: Rng, sr: number, n: number): Buf {
  const y = new Float32Array(n)
  const nz = noise(rng, n)
  const dur = n / sr
  // envelope: sum of swells
  const env = new Float32Array(n)
  for (let t = rng.range(-2, 0); t < dur; t += rng.range(6, 9)) {
    const rise = rng.range(2, 3.5)
    const fall = rng.range(3.5, 5.5)
    const amp = rng.range(0.6, 1)
    const i0 = Math.floor(t * sr)
    for (let j = Math.max(0, -i0); j < (rise + fall) * sr && i0 + j < n; j++) {
      const tt = j / sr
      env[i0 + j] += amp * (tt < rise ? Math.sin(((tt / rise) * Math.PI) / 2) ** 2 : Math.exp(-(tt - rise) / (fall / 3)))
    }
  }
  // time-varying one pole low pass that opens with the swell
  let lp1 = 0
  let lp2 = 0
  for (let i = 0; i < n; i++) {
    const e = Math.min(1.4, env[i])
    const fc = 250 + 2200 * e * e
    const a = 1 - Math.exp((-2 * Math.PI * fc) / sr)
    lp1 += a * (nz[i] - lp1)
    lp2 += a * (lp1 - lp2)
    y[i] = lp2 * (0.15 + 0.9 * e)
  }
  return filt(y, 'hp', 60, 0.7, sr)
}

export function getAmbience(id: AmbienceId, sr: number): [Buf, Buf] {
  const ck = `${id}@${sr}`
  const hit = ambCache.get(ck)
  if (hit) return hit
  const n = Math.floor((AMB_LEN + 1) * sr)
  const gen = { vinyl: genVinyl, rain: genRain, fire: genFire, waves: genWaves }[id]
  const L = loopify(gen(new Rng(0xa11 + id.length * 31), sr, n), sr)
  const R = loopify(gen(new Rng(0xb22 + id.length * 53), sr, n), sr)
  // vinyl crackle is mostly mono-ish on a real record
  if (id === 'vinyl') for (let i = 0; i < L.length; i++) { const m = (L[i] + R[i]) * 0.5; L[i] = m * 0.8 + L[i] * 0.2; R[i] = m * 0.8 + R[i] * 0.2 }
  const target = { vinyl: 0.03, rain: 0.06, fire: 0.06, waves: 0.07 }[id]
  let s = 0
  for (let i = 0; i < L.length; i++) s += L[i] * L[i] + R[i] * R[i]
  const rms = Math.sqrt(s / (2 * L.length))
  const g = target / Math.max(1e-9, rms)
  for (let i = 0; i < L.length; i++) { L[i] *= g; R[i] *= g }
  const out: [Buf, Buf] = [L, R]
  ambCache.set(ck, out)
  return out
}

// ---------------------------------------------------------------- reverb impulse responses
const irCache = new Map<string, [Buf, Buf]>()

export function getIR(kind: 'room' | 'hall', sr: number): [Buf, Buf] {
  const ck = `${kind}@${sr}`
  const hit = irCache.get(ck)
  if (hit) return hit
  const rng = new Rng(kind === 'room' ? 101 : 202)
  const sec = kind === 'room' ? 0.9 : 2.2
  const decay = kind === 'room' ? 0.3 : 0.6
  const n = Math.floor(sec * sr)
  const pre = Math.floor((kind === 'room' ? 0.012 : 0.025) * sr)
  const mk = () => {
    const y = noise(rng, n)
    // darken over time: one pole LP whose cutoff falls along the tail
    let lp = 0
    for (let i = 0; i < n; i++) {
      const t = i / sr
      const fc = 7000 * Math.exp(-t / (decay * 1.5)) + 600
      const a = 1 - Math.exp((-2 * Math.PI * fc) / sr)
      lp += a * (y[i] - lp)
      y[i] = i < pre ? 0 : lp * Math.exp(-t / decay)
    }
    filt(y, 'hp', 180, 0.7, sr)
    let e = 0
    for (let i = 0; i < n; i++) e += y[i] * y[i]
    const g = 1 / Math.sqrt(e)
    for (let i = 0; i < n; i++) y[i] *= g
    return edges(y, sr, 0.1)
  }
  const out: [Buf, Buf] = [mk(), mk()]
  irCache.set(ck, out)
  return out
}

// ---------------------------------------------------------------- shaper curves
export function tanhCurve(drive: number, n = 2048): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n)
  const d = Math.max(0.01, drive)
  const norm = Math.tanh(d)
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    c[i] = Math.tanh(d * x) / norm
  }
  return c
}

export function crushCurve(bits: number, n = 16384): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n)
  const steps = Math.pow(2, bits) / 2
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    c[i] = Math.round(x * steps) / steps
  }
  return c
}
