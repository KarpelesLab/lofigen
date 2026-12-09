// Procedurally generated ambience beds (vinyl, rain, fireplace, ocean, crickets, café), rendered
// once per sample rate into seamless stereo loops that the master chain plays.
//
// Each bed is built from discrete events (drops, crackles, wave breaks, dust
// ticks) on top of a few noise bands whose level and colour follow control-rate
// envelopes. Everything is circular so the loop point is seamless by
// construction: events that run past the end wrap to the start, band noise is
// addressed by sample index (a hash, not a stream), and every filter is
// pre-warmed on the buffer's tail before the real pass.
import { integratedLoudness } from './loudness'
import { hashSeed, Rng } from './rng'
import { TUNE, tuneSig } from './tuning'

type Buf = Float32Array

export type AmbienceId = 'vinyl' | 'rain' | 'fire' | 'waves' | 'night' | 'cafe'

const TWO_PI = 2 * Math.PI
/** control-rate block length in samples */
const CR = 64

// ---------------------------------------------------------------- tiny DSP kit

/** deterministic white noise in [-1, 1) addressed by sample index */
function hn(i: number, seed: number): number {
  let h = Math.imul(i ^ seed, 0x9e3779b1)
  h ^= h >>> 15
  h = Math.imul(h, 0x85ebca77)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae3d)
  h ^= h >>> 16
  return (h | 0) / 2147483648
}

/** topology-preserving state variable filter: stable under fast cutoff changes */
class Svf {
  private ic1 = 0
  private ic2 = 0
  private a1 = 0
  private a2 = 0
  private a3 = 0
  private k: number
  private sr: number
  constructor(sr: number, q = 0.707, fc = 1000) {
    this.sr = sr
    this.k = 1 / q
    this.tune(fc)
  }
  tune(fc: number) {
    const g = Math.tan((Math.PI * Math.min(fc, this.sr * 0.45)) / this.sr)
    this.a1 = 1 / (1 + g * (g + this.k))
    this.a2 = g * this.a1
    this.a3 = g * this.a2
  }
  /** returns the low-pass output; band-pass is in `bp`, high-pass in `hp` */
  run(x: number): number {
    const v3 = x - this.ic2
    const v1 = this.a1 * this.ic1 + this.a2 * v3
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3
    this.ic1 = 2 * v1 - this.ic1
    this.ic2 = 2 * v2 - this.ic2
    this.bp = v1
    this.hp = x - this.k * v1 - v2
    return v2
  }
  bp = 0
  hp = 0
}

type Mode = 'lp' | 'bp' | 'hp'

/** in-place circular filter (state pre-warmed on the tail, so the loop stays seamless) */
function circ(b: Buf, mode: Mode, fc: number, q: number, sr: number): Buf {
  const f = new Svf(sr, q, fc)
  const n = b.length
  for (let i = Math.max(0, n - sr); i < n; i++) f.run(b[i])
  for (let i = 0; i < n; i++) {
    const lp = f.run(b[i])
    b[i] = mode === 'lp' ? lp : mode === 'bp' ? f.bp : f.hp
  }
  return b
}

interface BandOpts {
  seed: number
  mode: Mode
  /** cutoff/centre in Hz, constant or one value per control block */
  fc: number | Float32Array
  q?: number
  /** extra 12 dB/oct high-pass (two one-pole stages) */
  hp?: number
}

/** Adds noise -> filter -> gain envelope (one value per control block) into `out`. */
function band(out: Buf, env: Float32Array, sr: number, o: BandOpts) {
  const n = out.length
  const nc = env.length
  const f = new Svf(sr, o.q ?? 0.707, typeof o.fc === 'number' ? o.fc : o.fc[0])
  const fcs = typeof o.fc === 'number' ? null : o.fc
  const ha = o.hp ? 1 - Math.exp((-TWO_PI * o.hp) / sr) : 0
  const mode = o.mode === 'lp' ? 0 : o.mode === 'bp' ? 1 : 2
  const seed = o.seed
  let h1 = 0
  let h2 = 0
  const warm = Math.min(nc, Math.ceil(sr / CR))
  for (let pass = 0; pass < 2; pass++) {
    for (let k = pass ? 0 : nc - warm; k < nc; k++) {
      if (fcs) f.tune(fcs[k])
      let g = env[k]
      const dg = (env[k + 1 < nc ? k + 1 : 0] - g) / CR
      const i1 = Math.min(n, (k + 1) * CR)
      for (let i = k * CR; i < i1; i++) {
        let y = f.run(hn(i, seed))
        if (mode === 1) y = f.bp
        else if (mode === 2) y = f.hp
        if (ha) {
          h1 += ha * (y - h1)
          y -= h1
          h2 += ha * (y - h2)
          y -= h2
        }
        if (pass) out[i] += y * g
        g += dg
      }
    }
  }
}

/** smooth zero-mean, unit-sd random curve at control rate (circular) */
function wobble(rng: Rng, nc: number, crs: number, fc: number): Float32Array {
  const x = new Float32Array(nc)
  for (let i = 0; i < nc; i++) x[i] = rng.next() * 2 - 1
  const a = 1 - Math.exp((-TWO_PI * fc) / crs)
  const y = new Float32Array(nc)
  let s1 = 0
  let s2 = 0
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < nc; i++) {
      s1 += a * (x[i] - s1)
      s2 += a * (s1 - s2)
      if (pass) y[i] = s2
    }
  let m = 0
  for (let i = 0; i < nc; i++) m += y[i]
  m /= nc
  let v = 0
  for (let i = 0; i < nc; i++) v += (y[i] - m) ** 2
  const sd = Math.sqrt(v / nc) || 1
  for (let i = 0; i < nc; i++) y[i] = (y[i] - m) / sd
  return y
}

/** add a raised-sine attack / hold / exponential decay to a circular control curve */
function hump(c: Float32Array, crs: number, t0: number, att: number, tau: number, amp: number, hold = 0, w?: Float32Array, val?: (t: number) => number) {
  const nc = c.length
  const len = Math.ceil((att + hold + tau * 7) * crs)
  let k = Math.round(t0 * crs) % nc
  if (k < 0) k += nc
  for (let j = 0; j < len; j++, k = k + 1 < nc ? k + 1 : 0) {
    const t = j / crs
    const v = amp * (t < att ? Math.sin(((t / att) * Math.PI) / 2) ** 2 : t < att + hold ? 1 : Math.exp(-(t - att - hold) / tau))
    c[k] += v
    if (w && val) w[k] += v * val(t)
  }
}

const sgn = (rng: Rng) => (rng.next() < 0.5 ? -1 : 1)

/** constant-power pan gains, normalised so centre is 1/1 */
function pan(p: number): [number, number] {
  const a = ((Math.max(-1, Math.min(1, p)) + 1) * Math.PI) / 4
  return [Math.cos(a) * Math.SQRT2, Math.sin(a) * Math.SQRT2]
}

/** damped resonator excited by an impulse: a decaying sine "ping" (wraps);
 *  `d` delays the right channel by that many samples (negative: the left) */
function ping(L: Buf, R: Buf, i0: number, amp: number, f: number, tau: number, sr: number, p: number, d = 0) {
  const n = L.length
  const [gl, gr] = pan(p)
  const w = (TWO_PI * Math.min(f, sr * 0.45)) / sr
  const r = Math.exp(-1 / (tau * sr))
  const c = 2 * r * Math.cos(w)
  const r2 = r * r
  // impulse response: amp r^j sin(w (j + 1))
  let y1 = amp * Math.sin(w)
  let y2 = 0
  const len = Math.min(n, Math.ceil(tau * 6 * sr))
  let k = ((i0 % n) + n) % n
  let kr = (((i0 + Math.round(d)) % n) + n) % n
  for (let j = 0; j < len; j++, k = k + 1 < n ? k + 1 : 0, kr = kr + 1 < n ? kr + 1 : 0) {
    L[k] += y1 * gl
    R[kr] += y1 * gr
    const y = c * y1 - r2 * y2
    y2 = y1
    y1 = y
  }
}

/** decaying sine whose pitch glides (bubble resonance); wraps */
function chirp(L: Buf, R: Buf, i0: number, amp: number, f0: number, f1: number, tau: number, sr: number, p: number) {
  const n = L.length
  const [gl, gr] = pan(p)
  const len = Math.min(n, Math.ceil(tau * 5 * sr))
  const d = Math.exp(-1 / (tau * sr))
  const att = Math.max(1, Math.round(0.0006 * sr))
  let e = amp
  let ph = 0
  let k = ((i0 % n) + n) % n
  for (let j = 0; j < len; j++, k = k + 1 < n ? k + 1 : 0) {
    const f = f0 + (f1 - f0) * (1 - Math.exp(-j / (tau * sr)))
    ph += (TWO_PI * f) / sr
    const v = Math.sin(ph) * e * (j < att ? j / att : 1)
    L[k] += v * gl
    R[k] += v * gr
    e *= d
  }
}

/** short filtered noise burst with exponential decay; wraps */
function burst(L: Buf, R: Buf, i0: number, amp: number, len: number, tau: number, sr: number, p: number, mode: Mode, fc: number, q: number, seed: number) {
  const n = L.length
  const [gl, gr] = pan(p)
  const f = new Svf(sr, q, fc)
  const N = Math.min(n, Math.ceil(len * sr))
  const d = Math.exp(-1 / (tau * sr))
  const att = Math.max(1, Math.round(0.0005 * sr))
  let e = amp
  let k = ((i0 % n) + n) % n
  for (let j = 0; j < N; j++, k = k + 1 < n ? k + 1 : 0) {
    const lp = f.run(hn(j, seed))
    const v = (mode === 'lp' ? lp : mode === 'bp' ? f.bp : f.hp) * e * (j < att ? j / att : 1) * (j > N - 64 ? (N - j) / 64 : 1)
    L[k] += v * gl
    R[k] += v * gr
    e *= d
  }
}

/** Poisson event times over [0, dur) with a time-varying rate (thinning) */
function poisson(rng: Rng, dur: number, rmax: number, rate: (t: number) => number, fn: (t: number) => void) {
  if (rmax <= 0) return
  for (let t = -Math.log(1 - rng.next()) / rmax; t < dur; t += -Math.log(1 - rng.next()) / rmax) if (rng.next() * rmax < rate(t)) fn(t)
}

/** linear-interpolated read of a control curve at time t */
function at(c: Float32Array, crs: number, t: number): number {
  const x = t * crs
  const k = Math.floor(x)
  const a = x - k
  const nc = c.length
  return c[((k % nc) + nc) % nc] * (1 - a) + c[(((k + 1) % nc) + nc) % nc] * a
}

// ---------------------------------------------------------------- vinyl

function genVinyl(rng: Rng, sr: number, n: number): [Buf, Buf] {
  const nc = n / CR
  const crs = sr / CR
  const dur = n / sr
  const rev = 1.8 // 33⅓ rpm
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  const mono = new Float32Array(n)

  // surface hiss with a once-per-revolution swish (a slightly warped/dirty arc of the groove)
  const ph0 = rng.next()
  const swish = new Float32Array(nc)
  const hiss = new Float32Array(nc)
  for (let k = 0; k < nc; k++) {
    const ph = (k / crs / rev + ph0) % 1
    const s = (0.5 + 0.5 * Math.cos(TWO_PI * ph)) ** 6
    swish[k] = 0.01 * s
    hiss[k] = 0.016 * (1 + 0.25 * s)
  }
  band(mono, hiss, sr, { seed: 11, mode: 'lp', fc: 7500, q: 0.6, hp: 1200 })
  band(mono, swish, sr, { seed: 12, mode: 'bp', fc: 900, q: 0.8 })
  // a little decorrelated hiss so it isn't dead centre
  const side = new Float32Array(nc).fill(0.004)
  band(L, side, sr, { seed: 13, mode: 'lp', fc: 9000, hp: 2000 })
  band(R, side, sr, { seed: 14, mode: 'lp', fc: 9000, hp: 2000 })
  // low surface rumble
  const rum = new Float32Array(nc).fill(0.1)
  band(mono, rum, sr, { seed: 15, mode: 'lp', fc: 30, q: 0.8, hp: 6 })

  // ticks: unipolar decays (high-passed below) of varying sharpness
  const ticks = new Float32Array(n)
  const tick = (t: number, amp: number, tau: number) => {
    const i0 = Math.floor(t * sr)
    const d = Math.exp(-1 / (tau * sr))
    const len = Math.ceil(tau * 7 * sr)
    let e = amp
    for (let j = 0; j < len; j++, e *= d) ticks[(i0 + j) % n] += e
  }
  // dust: many small ticks, sharpness and size vary
  poisson(rng, dur, 9, () => 9, (t) => tick(t, (rng.chance(0.5) ? 1 : -1) * 0.35 * rng.next() ** 3, rng.range(0.00002, 0.00025)))
  // short crackle clusters
  poisson(rng, dur, 0.5, () => 0.5, (t) => {
    const a = rng.range(0.05, 0.2)
    for (let j = rng.int(3, 9); j > 0; j--) tick(t + rng.range(0, 0.05), (rng.chance(0.5) ? 1 : -1) * a * rng.range(0.3, 1), rng.range(0.00002, 0.0001))
  })
  // bigger pops: a sharp spike plus a softer thump (the stylus jolting)
  poisson(rng, dur, 0.4, () => 0.4, (t) => {
    const a = rng.range(0.4, 1) * (rng.chance(0.5) ? 1 : -1)
    tick(t, a, rng.range(0.00004, 0.00012))
    tick(t + 0.0002, -0.25 * a, rng.range(0.0008, 0.002))
  })
  // a scratch that comes round every revolution
  const sp = rng.next() * rev
  for (let t = sp; t < dur; t += rev) tick(t + rng.normal(0, 0.0008), 0.45 * rng.range(0.85, 1), 0.00006)
  circ(ticks, 'hp', 300, 0.6, sr)
  for (let i = 0; i < n; i++) mono[i] += ticks[i] * TUNE.crackle
  for (let i = 0; i < n; i++) {
    L[i] += mono[i]
    R[i] += mono[i]
  }
  return [L, R]
}

// ---------------------------------------------------------------- rain

function genRain(rng: Rng, sr: number, n: number): [Buf, Buf] {
  const nc = n / CR
  const crs = sr / CR
  const dur = n / sr
  const L = new Float32Array(n)
  const R = new Float32Array(n)

  // intensity: slow drift plus a few heavier gusts
  const I = wobble(rng, nc, crs, 0.06)
  for (let k = 0; k < nc; k++) I[k] = 0.85 + 0.1 * I[k]
  for (let t = rng.range(0, 8); t < dur - 2; t += rng.range(10, 18)) hump(I, crs, t, rng.range(1.5, 3), rng.range(1.5, 3), rng.range(0.35, 0.7), rng.range(0.5, 2))

  // distant rain: a soft, slightly uneven wash
  const rough = [wobble(rng, nc, crs, 9), wobble(rng, nc, crs, 9)]
  ;[L, R].forEach((ch, c) => {
    const e = new Float32Array(nc)
    for (let k = 0; k < nc; k++) e[k] = 0.05 * I[k] * Math.exp(0.15 * rough[c][k])
    band(ch, e, sr, { seed: 21 + c, mode: 'lp', fc: 5000, q: 0.5, hp: 400 })
  })

  // patter: thousands of tiny drops per second on hard ground, near and far
  const rate = (r: number) => (t: number) => r * at(I, crs, t) ** 1.5
  poisson(rng, dur, 2600 * 2.8, rate(2600), (t) => {
    const f = 900 * 9 ** rng.next()
    ping(L, R, Math.floor(t * sr), 0.012 * sgn(rng) * rng.next() ** 2, f, rng.range(0.0002, 0.0009), sr, rng.range(-1, 1), rng.range(-0.0006, 0.0006) * sr)
  })
  poisson(rng, dur, 220 * 2.8, rate(220), (t) => {
    const f = 1200 * 6 ** rng.next()
    ping(L, R, Math.floor(t * sr), 0.09 * sgn(rng) * rng.next() ** 3, f, rng.range(0.0003, 0.0015), sr, rng.range(-0.9, 0.9), rng.range(-0.0004, 0.0004) * sr)
  })

  // individual drops on nearby surfaces
  poisson(rng, dur, 14 * 2.8, rate(14), (t) => {
    const i0 = Math.floor(t * sr)
    const p = rng.range(-0.9, 0.9)
    const a = 1.5 * rng.range(0.15, 1) ** 2
    const kind = rng.next()
    if (kind < 0.45) {
      // window tick: a glassy click
      ping(L, R, i0, 0.08 * a, rng.range(6000, 9000), 0.00012, sr, p)
      ping(L, R, i0, 0.05 * a, rng.range(2400, 5200), rng.range(0.0015, 0.004), sr, p)
    } else if (kind < 0.75) {
      // leaf: a dull little slap
      burst(L, R, i0, 0.25 * a, 0.014, rng.range(0.002, 0.004), sr, p, 'bp', rng.range(500, 1400), 1.3, rng.int(0, 1 << 30))
    } else {
      // puddle plink: a click and a rising bubble resonance
      const f0 = rng.range(1100, 3200)
      ping(L, R, i0, 0.03 * a, 7000, 0.0002, sr, p)
      chirp(L, R, i0 + Math.floor(rng.range(0.0005, 0.002) * sr), 0.07 * a, f0, f0 * rng.range(1.15, 1.45), rng.range(0.005, 0.014), sr, p)
    }
  })

  // a gutter dripping into a puddle: same spot, similar pitch, comes and goes
  const gp = rng.range(0.35, 0.7) * (rng.chance(0.5) ? 1 : -1)
  const gf = rng.range(750, 1250)
  let on = rng.chance(0.6)
  let next = rng.range(4, 10)
  for (let t = rng.range(0, 1); t < dur; ) {
    if (t > next) {
      on = !on
      next = t + (on ? rng.range(6, 12) : rng.range(3, 7))
    }
    const per = rng.range(0.45, 0.85) / Math.sqrt(at(I, crs, t))
    if (on) {
      const i0 = Math.floor(t * sr)
      const a = rng.range(0.6, 1)
      const f = gf * (1 + rng.normal(0, 0.05))
      burst(L, R, i0, 0.04 * a, 0.03, 0.006, sr, gp, 'hp', 2500, 0.7, rng.int(0, 1 << 30))
      chirp(L, R, i0 + Math.floor(0.002 * sr), 0.06 * a, f, f * rng.range(1.2, 1.5), rng.range(0.012, 0.025), sr, gp)
      if (rng.chance(0.15)) chirp(L, R, i0 + Math.floor(rng.range(0.06, 0.12) * sr), 0.05 * a, f * 1.3, f * 1.7, 0.008, sr, gp)
    }
    t += per * (on ? 1 : 3)
  }
  return [L, R]
}

// ---------------------------------------------------------------- fireplace

function genFire(rng: Rng, sr: number, n: number): [Buf, Buf] {
  const nc = n / CR
  const crs = sr / CR
  const dur = n / sr
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  const mono = new Float32Array(n)

  // the flames breathe slowly and flicker faster
  const breath = wobble(rng, nc, crs, 0.9)
  const flick = wobble(rng, nc, crs, 6)
  const roar = new Float32Array(nc)
  const roarFc = new Float32Array(nc)
  const whoosh = new Float32Array(nc)
  for (let k = 0; k < nc; k++) {
    roar[k] = 0.3 * Math.exp(0.35 * breath[k] + 0.12 * flick[k])
    roarFc[k] = 170 * Math.exp(0.25 * breath[k])
    whoosh[k] = 0.04 * Math.exp(0.5 * breath[k] + 0.4 * flick[k])
  }
  band(mono, roar, sr, { seed: 31, mode: 'lp', fc: roarFc, q: 0.8, hp: 35 })
  band(mono, whoosh, sr, { seed: 32, mode: 'bp', fc: 520, q: 0.7 })
  for (let i = 0; i < n; i++) {
    L[i] += mono[i]
    R[i] += mono[i]
  }
  // gas hiss, with occasional sizzling spells (sap and moisture escaping)
  const hiss = new Float32Array(nc).fill(0.006)
  for (let t = rng.range(0, 6); t < dur; t += rng.range(5, 14)) hump(hiss, crs, t, rng.range(0.4, 1.5), rng.range(0.5, 1.5), rng.range(0.006, 0.016), rng.range(0, 1.5))
  band(L, hiss, sr, { seed: 33, mode: 'lp', fc: 9000, q: 0.6, hp: 2800 })
  band(R, hiss, sr, { seed: 34, mode: 'lp', fc: 9000, q: 0.6, hp: 2800 })
  // a faint steam whistle now and then
  for (let w = rng.int(0, 3); w > 0; w--) {
    const t0 = rng.range(0, dur)
    const len = rng.range(0.8, 2.5)
    const f0 = rng.range(2600, 5200)
    const glide = rng.range(-0.12, 0.12)
    const p = rng.range(-0.3, 0.3)
    const [gl, gr] = pan(p)
    let ph = 0
    const N = Math.floor(len * sr)
    const i0 = Math.floor(t0 * sr)
    for (let j = 0; j < N; j++) {
      const x = j / N
      const f = f0 * (1 + glide * x) * (1 + 0.004 * Math.sin(TWO_PI * 5.5 * (j / sr)))
      ph += (TWO_PI * f) / sr
      const v = 0.006 * Math.sin(Math.PI * x) ** 2 * Math.sin(ph) * (1 + 0.4 * hn(j >> 6, 35))
      const k = (i0 + j) % n
      L[k] += v * gl
      R[k] += v * gr
    }
  }

  // crackles: woody clicks that come in bursts
  const click = (t: number, a: number, p: number) => {
    const i0 = Math.floor(t * sr)
    a *= sgn(rng) * TUNE.crackle
    ping(L, R, i0, a, rng.range(1500, 7500), rng.range(0.00012, 0.0005), sr, p)
    if (rng.chance(0.4)) ping(L, R, i0, a * 0.5, rng.range(700, 2000), rng.range(0.0005, 0.0015), sr, p)
  }
  poisson(rng, dur, 2.5, (t) => 1.1 * Math.exp(0.5 * at(flick, crs, t)), (t) => {
    const a0 = 1.2 * rng.range(0.2, 1) ** 1.5
    const p = rng.range(-0.5, 0.5)
    const gap = rng.range(0.006, 0.04)
    let tt = t
    for (let j = rng.int(3, 22); j > 0; j--) {
      click(tt, a0 * rng.range(0.25, 1), p + rng.range(-0.15, 0.15))
      tt += -Math.log(1 - rng.next()) * gap
    }
  })
  poisson(rng, dur, 5, () => 5, (t) => click(t, 0.5 * rng.next() ** 2, rng.range(-0.6, 0.6)))
  // pops and snaps: a sharp crack, a woody knock, then a little sizzle
  poisson(rng, dur, 0.14, () => 0.14, (t) => {
    const i0 = Math.floor(t * sr)
    const a = rng.range(0.6, 1)
    const p = rng.range(-0.35, 0.35)
    burst(L, R, i0, 0.7 * a, 0.004, 0.0007, sr, p, 'bp', 3500, 0.6, rng.int(0, 1 << 30))
    const f = rng.range(250, 650)
    ping(L, R, i0, 0.5 * a, f, rng.range(0.012, 0.03), sr, p)
    ping(L, R, i0, 0.25 * a, f * rng.range(2.4, 2.9), rng.range(0.005, 0.01), sr, p)
    const st = rng.range(0.15, 0.4)
    for (let j = rng.int(8, 30); j > 0; j--) {
      const x = rng.next()
      click(t + 0.01 + x * st, 0.15 * a * (1 - x) * rng.next(), p + rng.range(-0.2, 0.2))
    }
  })
  return [L, R]
}

// ---------------------------------------------------------------- ocean

function genWaves(rng: Rng, sr: number, n: number): [Buf, Buf] {
  const nc = n / CR
  const crs = sr / CR
  const dur = n / sr
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  const two = () => [new Float32Array(nc), new Float32Array(nc)]
  const swell = two()
  const crash = two()
  const wash = two()
  const crashF = new Float32Array(nc)
  const crashW = new Float32Array(nc)
  const washF = new Float32Array(nc)
  const washW = new Float32Array(nc)
  const fizz = new Float32Array(nc)
  const fizzPan = new Float32Array(nc)

  // wave schedule: sets of bigger waves, lulls of smaller ones, the odd small lap
  type Wave = { t: number; s: number; p: number }
  const waves: Wave[] = []
  const t0 = rng.range(0, 4)
  let inSet = rng.chance(0.5)
  let left = rng.int(2, 4)
  for (let t = t0; t < dur + t0 - 6; ) {
    waves.push({ t, s: inSet ? rng.range(0.7, 1) : rng.range(0.35, 0.65), p: rng.range(-0.45, 0.45) })
    const gap = inSet ? rng.range(7, 11) : rng.range(6, 13)
    if (rng.chance(0.4)) waves.push({ t: t + gap * rng.range(0.4, 0.6), s: rng.range(0.12, 0.28), p: rng.range(-0.8, 0.8) })
    t += gap
    if (--left <= 0) {
      inSet = !inSet
      left = inSet ? rng.int(2, 5) : rng.int(1, 4)
    }
  }

  for (const w of waves) {
    const s = w.s
    const A = s ** 1.5
    const g = pan(w.p)
    const gw = pan(w.p * 0.5)
    // the swell: a low rumble rising into the break
    const rise = 1.2 + 2 * s
    for (let c = 0; c < 2; c++) hump(swell[c], crs, w.t - rise, rise, 0.8 + 1.2 * s, 0.6 * A * g[c], 0.15)
    // the break: a broadband crash, bright at first and darkening fast
    const cf = (t: number) => 1400 + (4000 + 9000 * s) * Math.exp(-t / 0.5)
    // plunging breakers slam, spilling ones roll in over a few hundred ms
    const att = rng.chance(0.6) ? rng.range(0.04, 0.12) : rng.range(0.2, 0.45)
    const ct = 0.3 + 0.6 * s
    for (let c = 0; c < 2; c++) hump(crash[c], crs, w.t, att, ct, A * g[c], 0.05 * s, c ? undefined : crashW, c ? undefined : cf)
    hump(crashF, crs, w.t, att, ct, A, 0.05 * s)
    // the lip collapsing at several points along the wave
    for (let j = 1 + rng.int(0, 2 + Math.round(3 * s)); j > 0; j--) {
      const dt = rng.range(0.03, 0.9 * s + 0.1)
      const a = A * rng.range(0.35, 0.8)
      const gs = pan(w.p + rng.range(-0.4, 0.4))
      const sa = rng.range(0.008, 0.03)
      const st = rng.range(0.07, 0.2)
      for (let c = 0; c < 2; c++) hump(crash[c], crs, w.t + dt, sa, st, a * gs[c], 0, c ? undefined : crashW, c ? undefined : (t) => cf(t + dt))
      hump(crashF, crs, w.t + dt, sa, st, a)
    }
    // the wash: foam rushing up the sand ("shhhh"), slowly darkening as it recedes
    const tw = w.t + rng.range(0.08, 0.25)
    const wa = 0.3 + 0.5 * s
    const wt = 1 + 2.6 * s
    const wf = (t: number) => 2600 + 9000 * Math.exp(-t / (wt * 0.9))
    const wl = 1.3 * s ** 1.2 * TUNE.waveWash
    for (let c = 0; c < 2; c++) hump(wash[c], crs, tw, wa, wt, wl * gw[c], 0.3 * s, c ? undefined : washW, c ? undefined : wf)
    hump(washF, crs, tw, wa, wt, wl, 0.3 * s)
    // fizz: bubbles popping in the foam, lasting into the backwash
    hump(fizz, crs, tw + 0.15, wa + 0.5, wt * 1.9, 3000 * s, 0.3 * s, fizzPan, () => w.p)
  }
  // cutoff trajectories = level-weighted average of the waves sounding at that moment
  for (let k = 0; k < nc; k++) {
    crashW[k] = crashF[k] > 1e-4 ? crashW[k] / crashF[k] : 1400
    washW[k] = washF[k] > 1e-4 ? washW[k] / washF[k] : 2600
    fizzPan[k] = fizz[k] > 1e-3 ? fizzPan[k] / fizz[k] : 0
  }

  // turbulence: the foam's level churns quickly, which smooth wind noise never does
  const bedMod = wobble(rng, nc, crs, 0.12)
  ;[L, R].forEach((ch, c) => {
    const rough = wobble(rng, nc, crs, 14)
    const rough2 = wobble(rng, nc, crs, 4)
    const ce = new Float32Array(nc)
    const we = new Float32Array(nc)
    const be = new Float32Array(nc)
    const he = new Float32Array(nc)
    for (let k = 0; k < nc; k++) {
      ce[k] = crash[c][k] * Math.exp(0.3 * rough[k])
      we[k] = wash[c][k] * Math.exp(0.45 * rough[k] + 0.25 * rough2[k])
      be[k] = 0.1 * Math.exp(0.25 * bedMod[k])
      he[k] = 0.02 * Math.exp(0.3 * bedMod[k] + 0.2 * rough2[k])
    }
    // distant surf all along the beach: a low, steady roar and a faint hiss
    band(ch, be, sr, { seed: 41 + c, mode: 'lp', fc: 320, q: 0.6, hp: 30 })
    band(ch, he, sr, { seed: 43 + c, mode: 'lp', fc: 3000, q: 0.6, hp: 600 })
    band(ch, swell[c], sr, { seed: 45 + c, mode: 'lp', fc: 220, q: 0.7, hp: 30 })
    band(ch, ce, sr, { seed: 47 + c, mode: 'lp', fc: crashW, q: 0.6, hp: 120 })
    band(ch, we, sr, { seed: 49 + c, mode: 'lp', fc: washW, q: 0.6, hp: 1300 })
  })

  // the fizz grains themselves: tiny high pings scattered across the stereo field
  let fmax = 0
  for (let k = 0; k < nc; k++) fmax = Math.max(fmax, fizz[k])
  poisson(rng, dur, fmax, (t) => at(fizz, crs, t), (t) => {
    const f = 2500 * 5 ** rng.next()
    ping(L, R, Math.floor(t * sr), 0.045 * sgn(rng) * rng.next() ** 2.5, f, rng.range(0.0001, 0.0006), sr, at(fizzPan, crs, t) + rng.range(-0.8, 0.8), rng.range(-0.0005, 0.0005) * sr)
  })
  return [L, R]
}

// ---------------------------------------------------------------- summer night

function genNight(rng: Rng, sr: number, n: number): [Buf, Buf] {
  const nc = n / CR
  const crs = sr / CR
  const dur = n / sr
  const L = new Float32Array(n)
  const R = new Float32Array(n)

  // still night air: a faint, dark hush
  const am = wobble(rng, nc, crs, 0.05)
  const air = new Float32Array(nc)
  for (let k = 0; k < nc; k++) air[k] = 0.03 * Math.exp(0.3 * am[k])
  band(L, air, sr, { seed: 61, mode: 'lp', fc: 500, q: 0.6, hp: 50 })
  band(R, air, sr, { seed: 62, mode: 'lp', fc: 500, q: 0.6, hp: 50 })

  // tree crickets far off: a soft continuous trill that swells and fades.
  // Whole numbers of cycles per loop keep the loop point seamless.
  for (let c = rng.int(1, 3); c > 0; c--) {
    const f = Math.round(rng.range(2300, 3100) * dur) / dur
    const rate = Math.round(rng.range(35, 55) * dur) / dur
    const [gl, gr] = pan(rng.range(-0.8, 0.8))
    const sw = wobble(rng, nc, crs, 0.07)
    const amp = 0.012 * rng.range(0.6, 1)
    // phasors rotated per sample, re-synced exactly at every block
    const wc = Math.cos((TWO_PI * f) / sr)
    const ws = Math.sin((TWO_PI * f) / sr)
    const rc = Math.cos((TWO_PI * rate) / sr)
    const rs = Math.sin((TWO_PI * rate) / sr)
    for (let k = 0; k < nc; k++) {
      const e = amp * Math.exp(0.7 * sw[k])
      const t0 = (k * CR) / sr
      let c1 = Math.cos(TWO_PI * f * t0)
      let s1 = Math.sin(TWO_PI * f * t0)
      let c2 = Math.cos(TWO_PI * rate * t0)
      let s2 = Math.sin(TWO_PI * rate * t0)
      for (let i = k * CR; i < (k + 1) * CR; i++) {
        const pulse = s2 > 0 ? s2 * s2 : 0
        const v = e * pulse * s1 * (1 + 0.12 * c1) // + a touch of 2nd harmonic
        L[i] += v * gl
        R[i] += v * gr
        const c = c1 * wc - s1 * ws
        s1 = s1 * wc + c1 * ws
        c1 = c
        const d = c2 * rc - s2 * rs
        s2 = s2 * rc + c2 * rs
        c2 = d
      }
    }
  }

  // field crickets: chirps of a few pulses, each with its own pitch, tempo and spot
  for (let c = rng.int(3, 6); c > 0; c--) {
    const f = rng.range(3900, 5200)
    const [gl, gr] = pan(rng.range(-0.9, 0.9))
    const amp = 0.06 * rng.range(0.25, 1) ** 1.5
    const pulses = rng.int(3, 6)
    const pl = rng.range(0.012, 0.02)
    const pg = rng.range(0.01, 0.018)
    const period = rng.range(0.35, 0.9)
    let active = rng.chance(0.8)
    let until = rng.range(4, 20)
    for (let t = rng.range(0, period); t < dur; t += period * rng.range(0.94, 1.06)) {
      if (t > until) {
        active = !active
        until = t + (active ? rng.range(6, 25) : rng.range(1.5, 6))
      }
      if (!active) continue
      const a = amp * rng.range(0.8, 1)
      for (let j = 0; j < pulses; j++) {
        const i0 = Math.floor((t + j * (pl + pg)) * sr)
        const N = Math.floor(pl * sr)
        let ph = 0
        for (let m = 0; m < N; m++) {
          const x = m / N
          ph += (TWO_PI * f * (1 - 0.03 * x)) / sr
          const v = a * Math.sin(Math.PI * x) ** 1.5 * (Math.sin(ph) + 0.08 * Math.sin(2 * ph))
          const k = (i0 + m) % n
          L[k] += v * gl
          R[k] += v * gr
        }
      }
    }
  }
  return [L, R]
}

// ---------------------------------------------------------------- café

/** vowel formants (F1, F2, F3) of an adult male voice; other voices scale them */
const VOWELS: readonly (readonly [number, number, number])[] = [
  [730, 1090, 2440], [530, 1840, 2480], [270, 2290, 3010], [570, 840, 2410],
  [300, 870, 2240], [500, 1500, 2500], [660, 1720, 2410], [440, 1020, 2240],
]

interface Talker {
  /** speaking pitch (Hz) */
  f0: number
  /** formant scale (vocal tract length) */
  fs: number
  /** breathiness */
  br: number
  /** syllables per second */
  rate: number
}

/**
 * One phrase of unintelligible speech (or a laugh) from a little source-filter
 * voice: a buzzy glottal source and aspiration through three formant
 * resonators that glide between random vowels, fricative hiss and stop gaps
 * between syllables, a falling pitch line with stressed bumps. Added to L/R at
 * t0 (wrapping), returns its duration in seconds.
 */
function talk(L: Buf, R: Buf, rng: Rng, sr: number, t0: number, sp: Talker, syl: number, g: number, p: number, lpf: number, laugh: boolean): number {
  const n = L.length
  // syllable plan, in control blocks
  type Syl = { k0: number; kv: number; k1: number; amp: number; v: number; on: number; acc: number; fc: number }
  const plan: Syl[] = []
  const bs = sr / CR
  let k = 0
  for (let s = 0; s < syl; s++) {
    const len = laugh ? rng.range(0.16, 0.22) : rng.range(0.65, 1.35) / sp.rate
    // onset: 0 none, 1 fricative, 2 stop, 3 h (aspiration through the formants)
    const on = laugh ? 3 : s && rng.chance(0.75) ? rng.weighted([[1, 0.35], [2, 0.4], [3, 0.1], [0, 0.15]] as const) : 0
    const cons = on === 1 ? rng.range(0.05, 0.1) : on === 2 ? rng.range(0.025, 0.05) : on === 3 ? (laugh ? 0.07 : 0.05) : 0
    const k0 = k
    const kv = k0 + Math.round(cons * bs)
    const k1 = kv + Math.round(len * bs)
    const stress = rng.chance(0.3)
    plan.push({
      k0, kv, k1,
      amp: (laugh ? 1 - (0.5 * s) / syl : rng.range(0.55, 0.85)) * (stress ? 1.25 : 1),
      v: laugh ? rng.pick([0, 5, 6]) : rng.int(0, VOWELS.length),
      on,
      acc: (stress ? 1.12 : 1) * (1 + rng.normal(0, 0.03)),
      fc: rng.range(2600, 6500),
    })
    k = k1
  }
  const nb = k + Math.round(0.08 * bs)
  const av = new Float32Array(nb + 1)
  const asp = new Float32Array(nb + 1)
  const an = new Float32Array(nb + 1)
  const fcn = new Float32Array(nb + 1).fill(4000)
  const f0 = new Float32Array(nb + 1)
  const F = [new Float32Array(nb + 1), new Float32Array(nb + 1), new Float32Array(nb + 1)]
  const rise = !laugh && rng.chance(0.2) // a question
  const lift = laugh ? 1.35 : 1
  for (const s of plan) {
    for (let j = s.k0; j < s.k1; j++) {
      const x = (j - s.kv) / (s.k1 - s.kv)
      if (j >= s.kv) av[j] = s.amp * Math.sin(Math.PI * Math.min(1, x * 1.15)) ** 0.6
      else if (s.on === 1) an[j] = 0.5 * s.amp * Math.sin((Math.PI * (j - s.k0)) / (s.kv - s.k0))
      else if (s.on === 3) asp[j] = 0.9 * s.amp * Math.sin((Math.PI * (j - s.k0)) / (s.kv - s.k0)) ** 0.5
      if (s.on === 2 && j >= s.kv && j < s.kv + 0.012 * bs) an[j] = 0.6 * s.amp
      fcn[j] = s.fc
      const v = VOWELS[s.v]
      for (let f = 0; f < 3; f++) F[f][j] = v[f] * sp.fs
      const pos = j / nb
      f0[j] = sp.f0 * lift * s.acc * (1.1 - 0.22 * pos) * (rise && pos > 0.75 ? 1 + 1.2 * (pos - 0.75) : 1)
    }
  }
  for (let j = k; j <= nb; j++) {
    f0[j] = f0[k - 1]
    for (let f = 0; f < 3; f++) F[f][j] = F[f][k - 1]
  }
  // glide pitch and formants (articulation)
  const ga = 1 - Math.exp(-1 / (0.03 * bs))
  for (const c of [f0, ...F]) for (let j = 1; j <= nb; j++) c[j] = c[j - 1] + ga * (c[j] - c[j - 1])

  const Q = [5, 9, 12]
  const G = [1 / 5, 0.6 / 9, 0.3 / 12]
  const fl = Q.map((q) => new Svf(sr, q, 1000))
  const fr = new Svf(sr, 1.5, 4000)
  const la = 1 - Math.exp((-TWO_PI * lpf) / sr)
  const ta = 1 - Math.exp((-TWO_PI * 1800) / sr)
  const [gl, gr] = pan(p)
  const seed = rng.int(0, 1 << 30)
  const jit = rng.int(0, 1 << 20)
  let ph = rng.next()
  let tl = 0
  let lp = 0
  let o = ((Math.floor(t0 * sr) % n) + n) % n
  for (let b = 0; b < nb; b++) {
    for (let f = 0; f < 3; f++) fl[f].tune(Math.min(F[f][b], 0.45 * sr))
    fr.tune(fcn[b])
    let a = av[b] * g
    const da = (av[b + 1] * g - a) / CR
    let h = asp[b] * g
    const dh = (asp[b + 1] * g - h) / CR
    let z = an[b] * g
    const dz = (an[b + 1] * g - z) / CR
    // a little pitch jitter per block
    const inc = (f0[b] * (1 + 0.004 * hn(b, jit))) / sr
    const br = sp.br
    const fric = z !== 0 || dz !== 0
    for (let i = 0; i < CR; i++, o = o + 1 < n ? o + 1 : 0) {
      ph += inc
      if (ph >= 1) ph -= 1
      tl += ta * (2 * ph - 1 - tl)
      const nz = hn(b * CR + i, seed)
      const src = (tl + br * nz) * a + nz * h
      fl[0].run(src)
      fl[1].run(src)
      fl[2].run(src)
      let y = fl[0].bp * G[0] + fl[1].bp * G[1] + fl[2].bp * G[2]
      if (fric) {
        fr.run(nz)
        y += fr.bp * (z / 1.5)
      }
      lp += la * (y - lp)
      L[o] += lp * gl
      R[o] += lp * gr
      a += da
      h += dh
      z += dz
    }
  }
  return nb / bs
}

/** a struck ceramic or metal object: a contact tick and a few inharmonic modes */
function clink(L: Buf, R: Buf, rng: Rng, sr: number, t: number, amp: number, f: number, ratios: readonly number[], tau: number, p: number) {
  const i0 = Math.floor(t * sr)
  burst(L, R, i0, 0.35 * amp, 0.004, 0.0005, sr, p, 'hp', 3500, 0.7, rng.int(0, 1 << 30))
  ratios.forEach((r, m) => ping(L, R, i0, (amp * rng.range(0.5, 1)) / (1 + 0.6 * m), f * r * rng.range(0.98, 1.02), (tau / (1 + 0.8 * m)) * rng.range(0.8, 1.2), sr, p))
}

/** diffuse room: four damped combs into two allpasses (Schroeder), pre-warmed on the tail so it loops */
function room(x: Buf, sr: number, rt: number, damp: number, spread: number): Buf {
  const n = x.length
  const y = new Float32Array(n)
  const s = sr / 44100
  const cl = [1116, 1188, 1277, 1356].map((d) => Math.round((d + spread) * s))
  const al = [556, 341].map((d) => Math.round((d + spread) * s))
  const cb = cl.map((d) => new Float32Array(d))
  const fb = cl.map((d) => 10 ** ((-3 * d) / (rt * sr)))
  const cf = new Float64Array(4)
  const ab = al.map((d) => new Float32Array(d))
  const ci = [0, 0, 0, 0]
  const ai = [0, 0]
  const warm = Math.min(n, Math.ceil(rt * 1.2 * sr))
  for (let pass = 0; pass < 2; pass++)
    for (let i = pass ? 0 : n - warm; i < n; i++) {
      const v = x[i] * 0.25
      let o = 0
      for (let c = 0; c < 4; c++) {
        const b = cb[c]
        const d = b[ci[c]]
        cf[c] = d + damp * (cf[c] - d)
        b[ci[c]] = v + cf[c] * fb[c]
        if (++ci[c] >= b.length) ci[c] = 0
        o += d
      }
      for (let a = 0; a < 2; a++) {
        const b = ab[a]
        const d = b[ai[a]]
        b[ai[a]] = o + 0.5 * d
        o = d - 0.5 * o
        if (++ai[a] >= b.length) ai[a] = 0
      }
      if (pass) y[i] = o
    }
  return y
}

function genCafe(rng: Rng, sr: number, n: number): [Buf, Buf] {
  const dur = n / sr
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  // Everything but the near clinks and the steam hiss is dull or distant, so it is
  // made at half rate (half the cost) and brought up at the end. w*: what the room's
  // reverb gets (the babble, the clatter; a little of it also stays dry), d*: dry.
  const hs = sr / 2
  const m = n / 2
  const wL = new Float32Array(m)
  const wR = new Float32Array(m)
  const dL = new Float32Array(m)
  const dR = new Float32Array(m)

  // room tone: a soft low rumble (fridges, traffic through the window) and a little air
  const nh = Math.ceil(m / CR)
  const am = wobble(rng, nh, hs / CR, 0.05)
  const tone = new Float32Array(nh)
  const air = new Float32Array(nh)
  for (let k = 0; k < nh; k++) {
    tone[k] = 0.18 * Math.exp(0.25 * am[k])
    air[k] = 0.012 * Math.exp(0.2 * am[k])
  }
  band(dL, tone, hs, { seed: 71, mode: 'lp', fc: 220, q: 0.6, hp: 35 })
  dR.set(dL)
  band(dL, air, hs, { seed: 73, mode: 'lp', fc: 7000, q: 0.6, hp: 1500 })
  band(dR, air, hs, { seed: 74, mode: 'lp', fc: 7000, q: 0.6, hp: 1500 })

  // tables of people talking: turns, pauses, now and then a laugh
  for (let tb = rng.int(5, 8); tb > 0; tb--) {
    const far = rng.range(0, 1)
    const g = 0.5 * (1.2 - 0.8 * far)
    const lpf = 4200 - 2400 * far
    const p0 = rng.range(-0.85, 0.85)
    const people: Talker[] = []
    for (let s = rng.int(2, 4); s > 0; s--) {
      const fem = rng.chance(0.5)
      people.push({
        f0: fem ? rng.range(175, 235) : rng.range(95, 135),
        fs: fem ? rng.range(1.12, 1.22) : rng.range(0.95, 1.05),
        br: fem ? rng.range(0.15, 0.4) : rng.range(0.05, 0.25),
        rate: rng.range(3.8, 5.8),
      })
    }
    let who = rng.int(0, people.length)
    for (let t = rng.range(0, 4); t < dur; ) {
      if (rng.chance(0.1)) {
        // the table laughs: one or two people
        for (let m = rng.int(1, 3); m > 0; m--) {
          const sp = people[rng.int(0, people.length)]
          talk(wL, wR, rng, hs, t + rng.range(0, 0.15), sp, rng.int(3, 8), g * 0.8, p0 + rng.range(-0.1, 0.1), lpf, true)
        }
        t += rng.range(1, 2)
        continue
      }
      const sp = people[who]
      t += talk(wL, wR, rng, hs, t, sp, rng.int(3, 15), g, p0 + rng.range(-0.08, 0.08), lpf, false)
      // the next turn: often someone else, sometimes a breath and more of the same
      if (rng.chance(0.65)) who = (who + rng.int(1, people.length)) % people.length
      t += rng.chance(0.12) ? rng.range(2, 6) : rng.range(0.1, 0.9)
    }
  }

  // cups set down on saucers, spoons, glasses: across the room, a few near
  const CUP = [1, 2.31, 4.15, 6.4]
  const GLASS = [1, 2.72, 5.1]
  const SPOON = [1, 2.76, 5.4]
  poisson(rng, dur, 0.45, () => 0.45, (t) => {
    const near = rng.chance(0.25)
    const a = (near ? 0.3 : 0.15) * rng.range(0.4, 1)
    const p = rng.range(-0.9, 0.9)
    const [l, r, s] = near ? [L, R, sr] : [wL, wR, hs]
    const kind = rng.next()
    if (kind < 0.5) {
      // cup onto saucer: two or three quick contacts
      const f = rng.range(1500, 2900)
      const fs = rng.range(900, 1500)
      let tt = t
      for (let j = rng.int(2, 4); j > 0; j--) {
        clink(l, r, rng, s, tt, a * rng.range(0.5, 1), f, CUP, rng.range(0.03, 0.07), p)
        clink(l, r, rng, s, tt, a * 0.6 * rng.range(0.5, 1), fs, CUP, rng.range(0.05, 0.12), p)
        tt += rng.range(0.012, 0.06)
      }
    } else if (kind < 0.8) clink(l, r, rng, s, t, a * 0.7, rng.range(2500, 4200), GLASS, rng.range(0.15, 0.4), p)
    else clink(l, r, rng, s, t, a * 0.6, rng.range(3500, 6000), SPOON, rng.range(0.05, 0.12), p)
  })
  // someone stirring: a spoon ticking round the inside of a cup
  poisson(rng, dur, 1 / 9, () => 1 / 9, (t) => {
    const near = rng.chance(0.4)
    const [l, r, s] = near ? [L, R, sr] : [wL, wR, hs]
    const a = (near ? 0.15 : 0.09) * rng.range(0.5, 1)
    const f = rng.range(1700, 3000)
    const p = rng.range(-0.8, 0.8)
    const per = rng.range(0.22, 0.32)
    for (let j = rng.int(5, 12), tt = t; j > 0; j--, tt += per * rng.range(0.85, 1.15)) {
      clink(l, r, rng, s, tt, a * rng.range(0.3, 1), f, CUP, rng.range(0.04, 0.09), p)
      if (rng.chance(0.5)) clink(l, r, rng, s, tt + per * 0.5, a * rng.range(0.15, 0.4), f * 1.03, CUP, 0.04, p)
    }
  })

  // the espresso machine: the knock box, then the steam wand stretching milk (a ragged
  // "tsch-tsch-tsch") and rolling it smooth, a lower steadier hiss
  const mp = rng.range(-0.6, 0.6)
  const [ml, mr] = pan(mp)
  for (let t = rng.range(2, 12); t < dur - 4; t += rng.range(18, 30)) {
    for (let j = rng.int(2, 4), tt = t - rng.range(1.5, 3); j > 0; j--, tt += rng.range(0.12, 0.25)) {
      const i0 = Math.floor(tt * hs)
      ping(wL, wR, i0, 0.25, rng.range(90, 130), 0.03, hs, mp)
      burst(wL, wR, i0, 0.12, 0.03, 0.006, hs, mp, 'bp', rng.range(500, 900), 1.2, rng.int(0, 1 << 30))
    }
    const len = rng.range(5, 9)
    const str = rng.range(0.25, 0.45) // the stretching part
    const N = Math.floor(len * sr)
    const i0 = Math.floor(t * sr)
    const hi = new Svf(sr, 0.9, 5000)
    const lo = new Svf(sr, 1.2, 1800)
    const seed = rng.int(0, 1 << 30)
    const rate = rng.range(7, 11)
    const ws = rng.int(0, 1 << 20)
    let ph = 0
    for (let j = 0; j < N; j++) {
      const x = j / N
      const e = 0.1 * Math.min(1, j / (0.08 * sr)) * Math.min(1, (N - j) / (0.25 * sr))
      const s = x < str ? 1 : Math.exp(-(x - str) * 12)
      ph += (rate * (1 + 0.3 * hn(j >> 9, ws))) / sr
      const chop = 0.35 + 0.65 * Math.max(0, Math.sin(TWO_PI * ph)) ** 2
      const nz = hn(j, seed)
      hi.run(nz)
      lo.run(nz)
      const v = e * (s * chop * hi.bp + (1 - s) * 0.8 * lo.bp + 0.25 * hi.hp)
      const k = (i0 + j) % n
      L[k] += 0.6 * v * ml
      R[k] += 0.6 * v * mr
      wL[k >> 1] += 0.5 * v * ml
      wR[k >> 1] += 0.5 * v * mr
    }
  }

  // the room: everything distant is mostly reverb, a little of it direct
  const rl = room(wL, hs, 0.9, 0.35, 0)
  const rr = room(wR, hs, 0.9, 0.35, 23)
  for (const [o, w, r, dr] of [[L, wL, rl, dL], [R, wR, rr, dR]]) {
    for (let i = 0; i < m; i++) w[i] = 0.45 * w[i] + 1.4 * r[i] + dr[i]
    // back to full rate: 4-point midpoint interpolation, wrapping
    for (let i = 0; i < m; i++) {
      const a = w[i ? i - 1 : m - 1]
      const b = w[i]
      const c = w[i + 1 < m ? i + 1 : i + 1 - m]
      const d = w[i + 2 < m ? i + 2 : i + 2 - m]
      o[2 * i] += b
      o[2 * i + 1] += (9 * (b + c) - a - d) / 16
    }
  }
  return [L, R]
}

// ---------------------------------------------------------------- cache + levels

/** len: loop seconds; lufs: level; ceil: transient ceiling (soft knee at half of it) */
const AMB: Record<AmbienceId, { len: number; lufs: number; ceil: number; gen: (rng: Rng, sr: number, n: number) => [Buf, Buf] }> = {
  // 16 revolutions at 33⅓ rpm, so the per-revolution scratch and swish stay in phase
  vinyl: { len: 28.8, lufs: -28, ceil: 0.5, gen: genVinyl },
  rain: { len: 32, lufs: -20, ceil: 0.4, gen: genRain },
  fire: { len: 30, lufs: -20, ceil: 0.3, gen: genFire },
  waves: { len: 45, lufs: -20, ceil: 0.5, gen: genWaves },
  night: { len: 36, lufs: -23, ceil: 0.4, gen: genNight },
  cafe: { len: 40, lufs: -22, ceil: 0.5, gen: genCafe },
}

const ambCache = new Map<string, [Buf, Buf]>()

/** gently squash anything above `t` (never past `ceil`) so a stray pop can't spike the mix */
function soft(b: Buf, t: number, ceil: number) {
  const r = ceil - t
  for (let i = 0; i < b.length; i++) {
    const x = b[i]
    const a = Math.abs(x)
    if (a > t) b[i] = Math.sign(x) * (t + r * Math.tanh((a - t) / r))
  }
}

/** Seamless stereo loop for an ambience bed, levelled to a fixed loudness. */
export function getAmbience(id: AmbienceId, sr: number): [Buf, Buf] {
  const ck = `${id}@${sr}`
  // auditioned knob values (#tune page) are never cached: the beds are large
  const tuned = tuneSig(['crackle', 'waveWash']) !== ''
  const hit = tuned ? undefined : ambCache.get(ck)
  if (hit) return hit
  const spec = AMB[id]
  const n = Math.round((spec.len * sr) / CR) * CR
  const [L, R] = spec.gen(new Rng(hashSeed('ambience', id)), sr, n)
  circ(L, 'hp', 20, 0.7, sr)
  circ(R, 'hp', 20, 0.7, sr)
  // level, tame the loudest transients, then correct for what the limiter took
  for (let pass = 0; pass < 2; pass++) {
    const g = 10 ** ((spec.lufs - integratedLoudness([L, R], sr)) / 20)
    for (let i = 0; i < n; i++) {
      L[i] *= g
      R[i] *= g
    }
    if (!pass) {
      soft(L, spec.ceil / 2, spec.ceil)
      soft(R, spec.ceil / 2, spec.ceil)
    }
  }
  const out: [Buf, Buf] = [L, R]
  if (!tuned) ambCache.set(ck, out)
  return out
}
