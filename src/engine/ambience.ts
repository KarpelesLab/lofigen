// Procedurally generated ambience beds (vinyl, rain, fireplace, ocean), rendered
// once per sample rate into seamless stereo loops that the master chain plays.
import { Rng } from './rng'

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

