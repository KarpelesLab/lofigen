// Procedurally generated sample buffers (drums, plucks, ambience, reverb IRs).
// Everything here is plain Float32Array DSP so it is deterministic and cached
// per sample rate.
import { hashSeed, Rng } from './rng'
import type { KitId, Timbre } from './types'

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
  /** accented snare (rimshot: stick crack and rim ring); cross-faded in by velocity */
  snareHard: Buf[]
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

interface KickP {
  f0: number
  sweep: number
  tau: number
  decay: number
  drive: number
  click: number
  len: number
  /** inharmonic head mode of an acoustic bass drum (0..1) */
  skin?: number
  /** extra level over the first ~25 ms (club punch) */
  punch?: number
}

type SnareKind = 'acoustic' | 'soft' | 'brush' | 'clap' | 'crisp' | 'chip' | 'gated'

interface KitParams {
  kick: KickP
  snare: SnareKind
  hatDecay: number
  hatTone: number
  /** share of the square-wave metal in the hats (808-style), the rest is noise */
  hatMetal?: number
  /** open hat decay (s) */
  ohatDecay?: number
  /** woodblock instead of a rim click */
  rim?: 'wood'
  /** what the 'perc' slot holds: soft conga (default), slapped conga, or a taiko */
  perc?: 'conga' | 'slap' | 'taiko'
  shakerLen?: number
  /** tom pitch (Hz) */
  tomF?: number
  /** what the 'bell' slot holds: an 808-ish cowbell (default) or a ringing agogo */
  bell?: 'cow' | 'agogo'
  /** sampled-off-vinyl treatment, 0..1: band limit, soft saturation, a little grit */
  lofi?: number
  /** snare shell pitch (Hz) */
  snareF?: number
}

const KITS: Record<KitId, KitParams> = {
  dusty: { kick: { f0: 48, sweep: 90, tau: 0.035, decay: 0.22, drive: 1.6, click: 0.15, len: 0.45, skin: 0.25 }, snare: 'acoustic', hatDecay: 0.02, hatTone: 7000, lofi: 0.7, snareF: 180 },
  soft: { kick: { f0: 52, sweep: 60, tau: 0.03, decay: 0.18, drive: 1.1, click: 0.06, len: 0.4, skin: 0.2 }, snare: 'soft', hatDecay: 0.016, hatTone: 8000, lofi: 0.6, snareF: 175 },
  jazz: { kick: { f0: 58, sweep: 45, tau: 0.025, decay: 0.16, drive: 1.0, click: 0.05, len: 0.35, skin: 0.45 }, snare: 'brush', hatDecay: 0.025, hatTone: 6000, hatMetal: 0.25, ohatDecay: 0.3, lofi: 0.45, snareF: 200 },
  '808': { kick: { f0: 44, sweep: 70, tau: 0.04, decay: 0.55, drive: 1.3, click: 0.08, len: 0.9, punch: 0.3 }, snare: 'clap', hatDecay: 0.014, hatTone: 8500, hatMetal: 0.55, ohatDecay: 0.22 },
  tight: { kick: { f0: 54, sweep: 110, tau: 0.03, decay: 0.15, drive: 1.8, click: 0.22, len: 0.35, punch: 0.4 }, snare: 'crisp', hatDecay: 0.015, hatTone: 9000, hatMetal: 0.4 },
  rock: { kick: { f0: 56, sweep: 130, tau: 0.025, decay: 0.2, drive: 2.2, click: 0.3, len: 0.45, skin: 0.35 }, snare: 'acoustic', hatDecay: 0.03, hatTone: 6500, hatMetal: 0.25, ohatDecay: 0.3, snareF: 190 },
  '909': { kick: { f0: 50, sweep: 160, tau: 0.035, decay: 0.32, drive: 2.6, click: 0.2, len: 0.55, punch: 0.5 }, snare: 'crisp', hatDecay: 0.022, hatTone: 8000, hatMetal: 0.5, ohatDecay: 0.2 },
  break: { kick: { f0: 52, sweep: 100, tau: 0.03, decay: 0.18, drive: 2.0, click: 0.25, len: 0.4, skin: 0.3 }, snare: 'crisp', hatDecay: 0.025, hatTone: 7000, hatMetal: 0.3, lofi: 0.4 },
  chip: { kick: { f0: 50, sweep: 140, tau: 0.04, decay: 0.15, drive: 1, click: 0, len: 0.3 }, snare: 'chip', hatDecay: 0.02, hatTone: 6000, hatMetal: 0.2 },
  // LinnDrum-ish 80s pop: punchy short kick, gated-reverb snare, bright hats
  linn: { kick: { f0: 56, sweep: 120, tau: 0.02, decay: 0.16, drive: 1.7, click: 0.22, len: 0.35, punch: 0.35 }, snare: 'gated', hatDecay: 0.017, hatTone: 9500, hatMetal: 0.3, perc: 'slap', tomF: 140 },
  // taiko & woodblocks: deep skin kick, soft snare, hollow wood, low toms
  wood: { kick: { f0: 64, sweep: 40, tau: 0.03, decay: 0.38, drive: 1.15, click: 0.12, len: 0.9, skin: 0.5 }, snare: 'soft', hatDecay: 0.014, hatTone: 8500, rim: 'wood', perc: 'taiko', shakerLen: 0.12, tomF: 80 },
  // amapiano: deep round kick, wide clap, long swishy shakers, slapped congas
  deep: { kick: { f0: 47, sweep: 75, tau: 0.03, decay: 0.32, drive: 1.35, click: 0.08, len: 0.6, punch: 0.25 }, snare: 'clap', hatDecay: 0.016, hatTone: 9000, hatMetal: 0.4, perc: 'slap', shakerLen: 0.13, tomF: 120 },
  // afrobeat: dry, small kick, open acoustic snare, crisp hats, gritty shekere,
  // slapped congas and an agogo bell
  afro: { kick: { f0: 60, sweep: 85, tau: 0.022, decay: 0.13, drive: 1.5, click: 0.18, len: 0.32, skin: 0.4 }, snare: 'acoustic', hatDecay: 0.018, hatTone: 7800, hatMetal: 0.3, perc: 'slap', shakerLen: 0.1, tomF: 105, bell: 'agogo', snareF: 210 },
}

/**
 * Variation of one rendering: tuning, decay and brightness multipliers, drive.
 * The product of the per-song draw (from the plan's drum timbre) and a small
 * per-round-robin jitter, so every hit of a song sounds like the same drum.
 */
interface Var {
  tune: number
  decay: number
  bright: number
  drive: number
}

const TAU = 2 * Math.PI

/** one-pole low pass, in place */
function lp1(b: Buf, fc: number, sr: number): Buf {
  const a = 1 - Math.exp((-TAU * Math.min(fc, sr * 0.45)) / sr)
  let z = 0
  for (let i = 0; i < b.length; i++) b[i] = z += a * (b[i] - z)
  return b
}

/** add a damped sine A·e^(-t/tau)·sin(2πft+φ) from `from` on (two-pole recursion, no per-sample trig) */
function mode(y: Buf, sr: number, f: number, amp: number, tau: number, phase = 0, from = 0) {
  const w = (TAU * Math.min(f, sr * 0.49)) / sr
  const r = Math.exp(-1 / (tau * sr))
  const c = 2 * r * Math.cos(w)
  const r2 = r * r
  let s2 = amp * Math.sin(phase - w) / r
  let s1 = amp * Math.sin(phase)
  const end = Math.min(y.length, from + Math.ceil(tau * sr * 9))
  for (let i = from; i < end; i++) {
    y[i] += s1
    const s0 = c * s1 - r2 * s2
    s2 = s1
    s1 = s0
  }
}

/** e^(-i/(tau·sr)) for i in [0,n) without calling exp per sample */
function expEnv(n: number, tau: number, sr: number): Buf {
  const e = new Float32Array(n)
  const k = Math.exp(-1 / (tau * sr))
  let x = 1
  for (let i = 0; i < n; i++) {
    e[i] = x
    x *= k
  }
  return e
}

function makeKick(rng: Rng, sr: number, p: KickP, v: Var): Buf {
  const f0 = p.f0 * v.tune
  const sweep = p.sweep * v.tune
  const decay = p.decay * v.decay
  const n = Math.floor(Math.min(1.2, p.len * Math.max(1, v.decay)) * sr)
  const y = new Float32Array(n)
  // beater: a short band of noise plus a tiny pitched tick; the darker the kit, the softer
  const beat = filt(filt(noise(rng, n), 'hp', 900, 0.7, sr), 'lp', 4200 * v.bright, 0.8, sr)
  const tickF = 1500 * v.bright * rng.range(0.95, 1.05)
  const skin = p.skin ?? 0
  const punch = p.punch ?? 0
  const thump = skin ? lp1(lp1(noise(rng, n), 180, sr), 180, sr) : null
  const drive = p.drive * v.drive
  const eTau = expEnv(n, p.tau, sr)
  const eBody = expEnv(n, decay, sr)
  const ePunch = expEnv(n, 0.025, sr)
  const eSkin = expEnv(n, 0.035, sr)
  const eThump = expEnv(n, 0.05, sr)
  const eBeat = expEnv(n, 0.003, sr)
  const eTick = expEnv(n, 0.0015, sr)
  let ph = 0
  let ph2 = 0
  for (let i = 0; i < n; i++) {
    const f = f0 + sweep * eTau[i]
    ph += (TAU * f) / sr
    ph2 += (TAU * f * 1.58) / sr
    // body with sub: the swept sine settles on f0 and rings out
    let x = Math.sin(ph) * eBody[i] * (1 + punch * ePunch[i])
    if (i < 0.0006 * sr) x *= i / (0.0006 * sr)
    // drum head's first inharmonic mode, gone in ~40 ms
    if (skin) x += skin * 0.35 * Math.sin(ph2) * eSkin[i] + skin * 6 * thump![i] * eThump[i]
    // beater click
    x += p.click * (beat[i] * eBeat[i] + 0.6 * Math.sin((TAU * tickF * i) / sr) * eTick[i])
    y[i] = Math.tanh(drive * x)
  }
  return edges(normalize(y, 0.95), sr, 0.3)
}

const SNARE: Record<Exclude<SnareKind, 'clap' | 'brush' | 'chip'>, { f: number; shell: number; wires: number; wd: number; stick: number; hp: number; lp: number; att: number; len: number }> = {
  acoustic: { f: 190, shell: 0.55, wires: 0.6, wd: 0.13, stick: 0.45, hp: 900, lp: 7500, att: 0.0005, len: 0.5 },
  soft: { f: 175, shell: 0.38, wires: 0.5, wd: 0.095, stick: 0.12, hp: 900, lp: 4500, att: 0.003, len: 0.45 },
  crisp: { f: 225, shell: 0.45, wires: 0.72, wd: 0.085, stick: 0.55, hp: 1500, lp: 8500, att: 0.0004, len: 0.4 },
  gated: { f: 205, shell: 0.5, wires: 0.75, wd: 0.05, stick: 0.5, hp: 1000, lp: 8000, att: 0.0004, len: 0.34 },
}

/** shell modes of a struck membrane (Bessel zeros ratios) */
const MODES = [1, 1.59, 2.14, 2.3]

function makeSnare(rng: Rng, sr: number, kind: SnareKind, v: Var, hard = false, f0?: number): Buf {
  if (kind === 'clap') return makeClap(rng, sr, v)
  if (kind === 'brush') return makeBrushSnare(rng, sr, v, hard)
  if (kind === 'chip') {
    const n = Math.floor(0.35 * sr)
    const nz = filt(noise(rng, n), 'hp', 900 * v.bright, 0.7, sr)
    for (let i = 0; i < n; i++) nz[i] = (Math.floor(nz[i] * 6) / 6) * Math.exp(-i / sr / (0.07 * v.decay))
    return edges(normalize(nz, 0.9), sr, 0.3)
  }
  const s = SNARE[kind]
  const n = Math.floor(s.len * Math.max(1, v.decay) * sr)
  const y = new Float32Array(n)
  const f = (f0 ?? s.f) * v.tune
  // wires: bright noise with a little comb from the wire spacing
  const nz = noise(rng, n)
  const d = Math.floor(sr / rng.range(2600, 3400))
  for (let i = n - 1; i >= d; i--) nz[i] += 0.35 * nz[i - d]
  filt(filt(nz, 'hp', s.hp, 0.7, sr), 'lp', s.lp * v.bright * (hard ? 1.35 : 1), 0.7, sr)
  const stick = filt(noise(rng, n), 'bp', 3500 * v.bright, 0.8, sr)
  const wd = s.wd * v.decay
  const amps = [1, 0.55, 0.3, 0.2]
  const dec = [0.055, 0.03, 0.022, 0.018].map((x) => x * Math.sqrt(v.decay))
  const stk = s.stick * (hard ? 2.4 : 1)
  // the head is pushed sharp by the hit and settles back (fundamental only)
  let ph = rng.next()
  const e0 = expEnv(n, dec[0], sr)
  const eb = expEnv(n, 0.01, sr)
  const ew1 = expEnv(n, wd, sr)
  const ew2 = expEnv(n, wd * 2.2, sr)
  const es = expEnv(n, 0.0018, sr)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    ph += (f * (1 + 0.05 * eb[i])) / sr
    // wires answer a hair after the head and ring a little longer than they hit
    const wEnv = Math.min(1, t / (s.att + 0.0012)) * (0.7 * ew1[i] + 0.3 * ew2[i])
    y[i] = s.shell * amps[0] * Math.sin(TAU * ph) * e0[i] + s.wires * nz[i] * wEnv + stk * stick[i] * es[i]
  }
  for (let k = 1; k < 4; k++) mode(y, sr, f * MODES[k], s.shell * amps[k], dec[k], rng.next() * TAU)
  if (hard) {
    mode(y, sr, f * 4.7, 0.3, 0.03)
    mode(y, sr, f * 1.9, 0.2, 0.08)
  }
  if (kind === 'gated') {
    // dense room plateau chopped off by a noise gate
    const er = expEnv(n, 0.5, sr)
    const eo = expEnv(n, 0.012, sr)
    for (let i = 0; i < n; i++) {
      const t = i / sr
      const gate = t < 0.24 ? 1 : Math.max(0, 1 - (t - 0.24) / 0.025)
      y[i] += 0.32 * nz[(i * 7) % n] * (1 - eo[i]) * gate * er[i]
    }
  }
  const na = Math.floor(s.att * sr)
  for (let i = 0; i < na; i++) y[i] *= i / na
  return edges(normalize(y, 0.9), sr, 0.3)
}

/** brush snare: a slap of bristles on the head plus a short swish */
function makeBrushSnare(rng: Rng, sr: number, v: Var, hard: boolean): Buf {
  const n = Math.floor(0.35 * Math.max(1, v.decay) * sr)
  const nz = filt(filt(noise(rng, n), 'hp', 1200, 0.7, sr), 'lp', 6500 * v.bright * (hard ? 1.3 : 1), 0.7, sr)
  const f = 200 * v.tune
  const y = new Float32Array(n)
  const att = hard ? 0.006 : 0.012
  for (let i = 0; i < n; i++) {
    const t = i / sr
    y[i] = 0.6 * nz[i] * Math.exp(-t / (0.09 * v.decay)) * Math.min(1, t / att) + (hard ? 0.22 : 0.12) * Math.sin(TAU * f * t) * Math.exp(-t / 0.04)
  }
  return edges(normalize(y, 0.9), sr, 0.3)
}

/** hand clap: 3–4 staggered bursts of band-passed noise, then the room */
function makeClap(rng: Rng, sr: number, v: Var): Buf {
  const n = Math.floor(0.45 * Math.max(1, v.decay) * sr)
  const fc = 1250 * v.bright * rng.range(0.92, 1.08)
  const nz = filt(filt(noise(rng, n), 'bp', fc, 0.9, sr), 'lp', 6000 * v.bright, 0.7, sr)
  const room = filt(noise(rng, n), 'bp', fc * 0.85, 0.6, sr)
  const bursts: number[] = [0]
  const k = rng.chance(0.5) ? 3 : 4
  for (let j = 1; j < k; j++) bursts.push(bursts[j - 1] + rng.range(0.004, 0.01))
  const last = bursts[k - 1]
  const y = new Float32Array(n)
  const rd = 0.12 * v.decay
  for (let i = 0; i < n; i++) {
    const t = i / sr
    let e = 0
    for (let j = 0; j < k; j++) {
      const dt = t - bursts[j]
      if (dt >= 0) e += (j === k - 1 ? 1 : 0.85) * Math.min(1, dt / 0.0004) * Math.exp(-dt / 0.0045)
    }
    const tail = t >= last ? Math.exp(-(t - last) / rd) * Math.min(1, (t - last) / 0.004) : 0
    y[i] = 0.6 * nz[i] * e + 0.32 * room[i] * tail + 0.25 * nz[i] * tail
  }
  return edges(normalize(y, 0.9), sr, 0.3)
}

/** six square oscillators at the 808's inharmonic frequencies (phase accumulators) */
function metallic(rng: Rng, sr: number, n: number, scale: number): Buf {
  const fr = [205.3, 304.4, 369.6, 522.7, 540, 800]
  const y = new Float32Array(n)
  const ph = fr.map(() => rng.next())
  const inc = fr.map((f) => (f * scale * rng.range(0.995, 1.005)) / sr)
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let k = 0; k < 6; k++) {
      let q = ph[k] + inc[k]
      if (q >= 1) q -= 1
      ph[k] = q
      s += q < 0.5 ? 1 : -1
    }
    y[i] = s / 6
  }
  return y
}

function makeHat(rng: Rng, sr: number, p: KitParams, v: Var, open: boolean): Buf {
  const decay = (open ? (p.ohatDecay ?? 0.18) : p.hatDecay) * v.decay
  const n = Math.floor(Math.min(open ? 0.9 : 0.12, Math.max(open ? 0.35 : 0.09, decay * 6)) * sr)
  const metal = p.hatMetal ?? 0.35
  const nz = noise(rng, n)
  // two metal banks a fifth-ish apart give the clang its inharmonic shimmer
  const mt = metallic(rng, sr, n, 1.8 * v.tune)
  const mt2 = metallic(rng, sr, n, 2.7 * v.tune)
  const y = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    const env = open ? 0.75 * Math.exp(-t / decay) + 0.25 * Math.exp(-t / (decay * 0.15)) : Math.exp(-t / decay)
    // closed hats get a little 'chick' of the two plates meeting
    const chick = (open ? 0.3 : 0.5) * nz[i] * Math.exp(-t / 0.0025)
    y[i] = ((1 - metal) * nz[i] + metal * (0.6 * mt[i] + 0.4 * mt2[i])) * env + chick
  }
  filt(y, 'bp', 9500 * Math.sqrt(v.bright), 0.5, sr)
  filt(y, 'hp', p.hatTone * v.bright, 0.8, sr)
  filt(y, 'lp', 15000 * v.bright, 0.7, sr)
  return edges(normalize(y, 0.8), sr, 0.3)
}

function makeRide(rng: Rng, sr: number, v: Var): Buf {
  const n = Math.floor(1.6 * Math.max(1, v.decay) * sr)
  const mt = metallic(rng, sr, n, 2.0 * v.tune)
  const nz = noise(rng, n)
  const fb = 1150 * v.tune * rng.range(0.98, 1.02)
  const y = new Float32Array(n)
  const wd = 0.55 * v.decay
  const ew = expEnv(n, wd, sr)
  const ea = expEnv(n, 0.012, sr)
  const es = expEnv(n, 0.003, sr)
  for (let i = 0; i < n; i++) {
    // wash swells a little after the ping, the stick ticks on top
    y[i] = (0.5 * mt[i] + 0.35 * nz[i]) * (ew[i] - 0.25 * ea[i]) + 0.9 * nz[i] * es[i]
  }
  filt(y, 'hp', 2800 * v.bright, 0.7, sr)
  filt(y, 'lp', 12000 * v.bright, 0.7, sr)
  // the ping: inharmonic partials of the cup, above the wash filter
  const bell = [1, 2.32, 3.7, 4.95]
  const bAmp = [0.6, 1, 0.6, 0.35]
  const bDec = [0.5, 0.35, 0.25, 0.18]
  for (let k = 0; k < 4; k++) mode(y, sr, fb * bell[k], 0.07 * bAmp[k] * Math.sqrt(v.bright), bDec[k] * v.decay, rng.next() * TAU)
  return edges(normalize(y, 0.7), sr, 0.4)
}

function makeCrash(rng: Rng, sr: number, v: Var): Buf {
  const n = Math.floor(2.8 * Math.max(1, v.decay) * sr)
  const mt = metallic(rng, sr, n, 2.3 * v.tune)
  const mt2 = metallic(rng, sr, n, 3.1 * v.tune)
  const nz = noise(rng, n)
  const y = new Float32Array(n)
  const d = 0.85 * v.decay
  const sh = rng.range(3.5, 5.5)
  const shp = rng.next() * TAU
  const ed = expEnv(n, d, sr)
  const ef = expEnv(n, 0.5, sr)
  const es = expEnv(n, 0.02, sr)
  // a low pass that closes as the cymbal settles: bright splash, dark tail
  let z = 0
  let a = 0
  let shimmer = 1
  for (let i = 0; i < n; i++) {
    if ((i & 31) === 0) {
      const t = i / sr
      shimmer = 1 + 0.25 * Math.sin(TAU * sh * t + shp)
      a = 1 - Math.exp((-TAU * Math.min((5000 + 11000 * ef[i]) * v.bright, sr * 0.45)) / sr)
    }
    const x = (0.3 * mt[i] * shimmer + 0.2 * mt2[i] + 0.5 * nz[i]) * ed[i] * Math.min(1, i / (0.0015 * sr))
    z += a * (x - z)
    y[i] = z + 0.25 * x * es[i]
  }
  filt(y, 'hp', 2000, 0.7, sr)
  return edges(normalize(y, 0.75), sr, 0.4)
}

function makeShaker(rng: Rng, sr: number, v: Var, len = 0.09): Buf {
  const n = Math.floor(len * sr)
  const y = filt(filt(noise(rng, n), 'hp', 4000 * v.bright, 0.7, sr), 'lp', 11000 * v.bright, 0.7, sr)
  // the beads land a bit after the swing starts: skew the envelope per rendering
  const peak = rng.range(0.45, 0.65)
  for (let i = 0; i < n; i++) {
    const x = i / n
    const e = x < peak ? x / peak : 1 - (x - peak) / (1 - peak)
    y[i] *= e * e * (0.8 + 0.4 * rng.next())
  }
  return normalize(y, 0.8)
}

/** brush swish: bristles dragged across the head, band sweeping up */
function makeBrush(rng: Rng, sr: number, v: Var): Buf {
  const n = Math.floor(0.3 * sr)
  const nz = noise(rng, n)
  const y = new Float32Array(n)
  const bq = new Biquad('bp', 2200, 0.7, sr)
  const up = rng.range(1.6, 2.3)
  const rise = 0.05 * rng.range(0.8, 1.2)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    if ((i & 31) === 0) bq.set('bp', 2200 * v.bright * (1 + (up - 1) * Math.min(1, t / 0.2)), 0.7, sr)
    y[i] = bq.run(nz[i]) * Math.min(1, t / rise) ** 1.5 * Math.exp(-Math.max(0, t - rise) / (0.08 * v.decay))
  }
  filt(y, 'lp', 7000 * v.bright, 0.7, sr)
  return edges(normalize(y, 0.6), sr, 0.3)
}

/** cross-stick: stick laid on the head clicking the rim; shell rings under it */
function makeRim(rng: Rng, sr: number, v: Var): Buf {
  const n = Math.floor(0.09 * sr)
  const nz = filt(noise(rng, n), 'bp', 2500 * v.bright, 1.5, sr)
  const y = new Float32Array(n)
  const f1 = 1750 * v.tune * rng.range(0.98, 1.02)
  const f2 = 480 * v.tune
  for (let i = 0; i < n; i++) {
    const t = i / sr
    y[i] = (Math.sin(TAU * f1 * t) * 0.6 * Math.exp(-t / 0.009) + Math.sin(TAU * f2 * t) * 0.45 * Math.exp(-t / 0.016) + nz[i] * 0.5 * Math.exp(-t / 0.006))
  }
  return edges(normalize(y, 0.85), sr, 0.3)
}

function makePerc(rng: Rng, sr: number, v: Var, kind: KitParams['perc'] = 'conga'): Buf {
  // soft conga / tom; 'slap': open conga with a slap transient; 'taiko': big low drum
  const taiko = kind === 'taiko'
  const n = Math.floor((taiko ? 0.8 : 0.35) * Math.max(1, v.decay) * sr)
  const y = new Float32Array(n)
  const f = v.tune * (taiko ? rng.range(88, 104) : kind === 'slap' ? rng.range(280, 360) : rng.range(180, 260))
  const nz = kind === 'conga' ? null : filt(noise(rng, n), 'bp', (taiko ? 900 : 2200) * v.bright, 0.9, sr)
  const dec = (taiko ? 0.3 : kind === 'slap' ? 0.09 : 0.12) * v.decay
  let ph = 0
  for (let i = 0; i < n; i++) {
    const t = i / sr
    ph += (TAU * f * (1 + (taiko ? 0.45 : 0.25) * Math.exp(-t / (taiko ? 0.035 : 0.02)))) / sr
    y[i] = Math.sin(ph) * Math.exp(-t / dec) + 0.18 * Math.sin(ph * 1.59) * Math.exp(-t / (dec * 0.35))
    if (taiko) y[i] += 0.3 * Math.sin(ph * 1.5) * Math.exp(-t / 0.12)
    if (nz) y[i] += (taiko ? 0.5 : 0.9) * nz[i] * Math.exp(-t / (taiko ? 0.012 : 0.006))
    else y[i] += 0.04 * Math.sin(TAU * 3200 * t) * Math.exp(-t / 0.002)
  }
  return edges(normalize(y, 0.85), sr, 0.3)
}

function makeWoodblock(rng: Rng, sr: number, v: Var): Buf {
  // hollow wooden tock: two inharmonic modes and a tiny knock of noise
  const n = Math.floor(0.12 * sr)
  const f = rng.range(780, 900) * v.tune
  const nz = filt(noise(rng, n), 'bp', 2500, 1.2, sr)
  const y = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    y[i] = (Math.sin(TAU * f * t) + 0.45 * Math.sin(TAU * f * 2.62 * t) * Math.exp(-t / 0.01)) * Math.exp(-t / 0.035) + 0.3 * nz[i] * Math.exp(-t / 0.003)
  }
  return edges(normalize(y, 0.85), sr, 0.3)
}

function makeBell(rng: Rng, sr: number, v: Var, kind: KitParams['bell'] = 'cow'): Buf {
  // cowbell: two detuned square tones through a band pass; agogo: a brighter,
  // longer-ringing pair of inharmonic modes with a stick tick
  const agogo = kind === 'agogo'
  const n = Math.floor((agogo ? 0.3 : 0.22) * sr)
  const f = (agogo ? rng.range(900, 960) : rng.range(540, 560)) * v.tune
  const r2 = agogo ? 2.76 : 1.48
  const nz = filt(noise(rng, n), 'bp', 4000, 1.2, sr)
  const y = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    if (agogo) {
      y[i] = (Math.sin(TAU * f * t) + 0.35 * Math.sin(TAU * f * r2 * t) * Math.exp(-t / 0.03)) * Math.exp(-t / (0.09 * v.decay))
    } else {
      const sq = (fr: number) => ((fr * t) % 1 < 0.5 ? 1 : -1)
      y[i] = (sq(f) + 0.8 * sq(f * r2)) * (0.6 * Math.exp(-t / 0.012) + 0.4 * Math.exp(-t / (0.07 * v.decay)))
    }
    y[i] += 0.25 * nz[i] * Math.exp(-t / 0.002)
  }
  if (!agogo) {
    filt(y, 'bp', 900, 0.9, sr)
    filt(y, 'hp', 350, 0.7, sr)
  }
  return edges(normalize(y, 0.8), sr, 0.3)
}

/** tuned tom: swept fundamental, a faster second mode, stick attack */
function makeTom(rng: Rng, sr: number, v: Var, chip: boolean, f0?: number): Buf {
  const n = Math.floor(0.6 * Math.max(1, v.decay) * sr)
  const y = new Float32Array(n)
  const f = (f0 ?? 115) * v.tune * rng.range(0.97, 1.03)
  const nz = filt(noise(rng, n), 'lp', 3500 * v.bright, 0.7, sr)
  const dec = 0.24 * v.decay
  let ph = 0
  for (let i = 0; i < n; i++) {
    const t = i / sr
    ph += (TAU * f * (1 + 0.3 * Math.exp(-t / 0.04) + 0.3 * Math.exp(-t / 0.006))) / sr
    const osc = chip ? (Math.sin(ph) > 0 ? 0.7 : -0.7) : Math.sin(ph) + 0.3 * Math.sin(ph * 1.59) * Math.exp(-t / 0.05) + 0.12 * Math.sin(ph * 2.14) * Math.exp(-t / 0.03)
    y[i] = osc * Math.exp(-t / dec) * Math.min(1, t / 0.0008) + 0.2 * nz[i] * Math.exp(-t / 0.006)
  }
  return edges(normalize(y, 0.85), sr, 0.3)
}

/** NES-style: quantise a buffer to a few levels */
function bitify(b: Buf, levels = 8): Buf {
  for (let i = 0; i < b.length; i++) b[i] = Math.round(b[i] * levels) / levels
  return b
}

/**
 * "sampled off a record": rumble cut, soft tape-ish saturation, a band limit
 * around 9–13 kHz and a hint of 12-bit grit. `amt` 0..1.
 */
function vinyl(b: Buf, sr: number, amt: number, v: Var): Buf {
  const drive = 1 + 1.6 * amt * v.drive
  const k = 1 / Math.tanh(drive)
  filt(b, 'hp', 35, 0.7, sr)
  const fc = (13500 - 4500 * amt) * Math.min(1.15, v.bright)
  const l1 = new Biquad('lp', fc, 0.6, sr)
  const l2 = new Biquad('lp', fc * 1.2, 0.6, sr)
  const q = 2048 / amt
  for (let i = 0; i < b.length; i++) {
    // rational tanh (exact enough below |x| = 3, saturates beyond)
    let x = drive * b[i]
    x = x > 3 ? 1 : x < -3 ? -1 : (x * (27 + x * x)) / (27 + 9 * x * x)
    b[i] = Math.round(l2.run(l1.run(x * k)) * q) / q
  }
  return b
}

type Piece = keyof Kit
const PIECES: Record<Piece, { n: number; make: (rng: Rng, sr: number, p: KitParams, v: Var, id: KitId) => Buf }> = {
  kick: { n: 3, make: (r, sr, p, v) => makeKick(r, sr, p.kick, v) },
  snare: { n: 4, make: (r, sr, p, v) => makeSnare(r, sr, p.snare, v, false, p.snareF) },
  snareHard: { n: 3, make: (r, sr, p, v) => makeSnare(r, sr, p.snare, v, true, p.snareF) },
  rim: { n: 3, make: (r, sr, p, v) => (p.rim === 'wood' ? makeWoodblock(r, sr, v) : makeRim(r, sr, v)) },
  hat: { n: 4, make: (r, sr, p, v) => makeHat(r, sr, p, v, false) },
  ohat: { n: 3, make: (r, sr, p, v) => makeHat(r, sr, p, v, true) },
  shaker: { n: 4, make: (r, sr, p, v) => makeShaker(r, sr, v, p.shakerLen) },
  ride: { n: 3, make: (r, sr, _p, v) => makeRide(r, sr, v) },
  brush: { n: 3, make: (r, sr, _p, v) => makeBrush(r, sr, v) },
  perc: { n: 3, make: (r, sr, p, v) => makePerc(r, sr, v, p.perc) },
  crash: { n: 2, make: (r, sr, _p, v) => makeCrash(r, sr, v) },
  clap: { n: 3, make: (r, sr, _p, v) => makeClap(r, sr, v) },
  tom: { n: 2, make: (r, sr, p, v, id) => makeTom(r, sr, v, id === 'chip', p.tomF) },
  bell: { n: 2, make: (r, sr, p, v) => makeBell(r, sr, v, p.bell) },
}

/** how far the per-song draw may move each piece: [semitones of tuning, decay spread] */
const SPREAD: Partial<Record<Piece, [number, number]>> = {
  kick: [1.5, 0.3], snare: [1.5, 0.3], snareHard: [1.5, 0.3], tom: [2, 0.3], perc: [1, 0.2], bell: [0.5, 0.15],
  hat: [1, 0.35], ohat: [1, 0.35], ride: [1, 0.25], crash: [1, 0.25], clap: [0.8, 0.3], rim: [1, 0.15], shaker: [0, 0.15], brush: [0.5, 0.2],
}

/** level trims (dB) so each piece sits where the previous generation of kits did */
const TRIM: Partial<Record<Piece, number>> = { hat: 2.5, ohat: 1.8, ride: 2.2, shaker: 2, tom: 1.3, clap: 1, perc: 1.1, snare: -0.4, snareHard: -0.4 }

const energy = (b: Buf) => {
  let e = 0
  for (let i = 0; i < b.length; i++) e += b[i] * b[i]
  return e
}
const scale = (b: Buf, g: number) => {
  for (let i = 0; i < b.length; i++) b[i] *= g
  return b
}

/** the per-song timbre; 0.5 everywhere is the reference kit */
export type KitTone = Timbre

const NEUTRAL: KitTone = { bright: 0.5, decay: 0.5, detune: 0.5, character: 0.5 }
const kitCache = new Map<string, Kit>()

/**
 * The drum kit for a song. `tone` (the plan's drum timbre) moves the tuning,
 * decay, brightness and drive of every piece a little, so two songs on the same
 * kit don't use the identical drums. Pieces are rendered lazily on first use
 * (a song touches only a few of them), each from its own seed, so the result
 * doesn't depend on which pieces were asked for first.
 */
export function getKit(id: KitId, sr: number, tone: KitTone = NEUTRAL): Kit {
  const q = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 1000)
  const tk = [tone.bright, tone.decay, tone.detune, tone.character].map(q).join('.')
  const ck = `${id}@${sr}#${tk}`
  const hit = kitCache.get(ck)
  if (hit) {
    kitCache.delete(ck)
    kitCache.set(ck, hit)
    return hit
  }
  const p = KITS[id]
  const neutral = tk === '500.500.500.500'
  const kit = {} as Kit
  for (const name of Object.keys(PIECES) as Piece[]) {
    let bufs: Buf[] | null = null
    Object.defineProperty(kit, name, {
      enumerable: true,
      get() {
        if (bufs) return bufs
        const { n, make } = PIECES[name]
        const [semi, dspread] = SPREAD[name] ?? [1, 0.2]
        // the song's draw for this piece (the hard snare shares the snare's)
        const sv = new Rng(hashSeed('kitvar', id, name === 'snareHard' ? 'snare' : name, tk))
        const u = (x: number) => 2 * x - 1
        const song: Var = neutral
          ? { tune: 1, decay: 1, bright: 1, drive: 1 }
          : {
              tune: 2 ** ((semi * (0.6 * u(tone.detune) * sv.range(-1, 1) + 0.6 * sv.range(-1, 1))) / 12),
              decay: Math.exp(dspread * (0.7 * u(tone.decay) + 0.5 * sv.range(-1, 1))),
              bright: Math.exp(0.22 * u(tone.bright) + 0.08 * sv.range(-1, 1)),
              drive: Math.exp(0.3 * u(tone.character)),
            }
        bufs = []
        for (let j = 0; j < n; j++) {
          // round robin: the same drum hit again, a hair different every time
          const rng = new Rng(hashSeed('kit', id, name, j, tk))
          const v: Var = {
            tune: song.tune * (1 + rng.range(-0.012, 0.012)),
            decay: song.decay * (1 + rng.range(-0.05, 0.05)),
            bright: song.bright * (1 + rng.range(-0.06, 0.06)),
            drive: song.drive * (1 + rng.range(-0.05, 0.05)),
          }
          let b = make(rng, sr, p, v, id)
          if (id === 'chip') b = bitify(b, name === 'kick' ? 6 : 4)
          else if (p.lofi) {
            // keep the energy: the saturation lowers the crest factor, not the level
            const e0 = energy(b)
            vinyl(b, sr, p.lofi, v)
            scale(b, Math.sqrt(e0 / (energy(b) || 1)))
          }
          if (TRIM[name]) scale(b, 10 ** (TRIM[name]! / 20))
          bufs.push(b)
        }
        return bufs
      },
    })
  }
  kitCache.set(ck, kit)
  // a handful of songs in flight at most (live player renders ahead)
  while (kitCache.size > 6) kitCache.delete(kitCache.keys().next().value!)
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
