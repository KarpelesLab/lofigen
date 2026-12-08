// Synth voices built from native Web Audio nodes. Works on any BaseAudioContext
// (we use OfflineAudioContext for rendering songs).
import type { NoteEv } from './composer'
import { ksPluck } from './samples'
import { mtof } from './theory'
import type { BassInst, KeysInst, LeadInst, PadInst, Timbre } from './types'

export type InstId = KeysInst | LeadInst | BassInst | `pad:${PadInst}`

const HARM: Record<string, number[]> = {
  piano: [1, 0.55, 0.32, 0.22, 0.14, 0.1, 0.07, 0.05, 0.035, 0.02, 0.015],
  flute: [1, 0.18, 0.06, 0.02],
  round: [1, 0.25, 0.08],
  upright: [1, 0.6, 0.35, 0.22, 0.12, 0.07, 0.04],
  pad: [1, 1 / 2 ** 1.6, 1 / 3 ** 1.6, 1 / 4 ** 1.6, 1 / 5 ** 1.6, 1 / 6 ** 1.6],
  // drawbar registrations (8' 4' 2⅔' 2' – 1⅓' – 1')
  organ1: [1, 1, 0.6, 0.6, 0, 0.3, 0, 0.3],
  organ2: [1, 0, 0.8, 0, 0, 0, 0, 0],
  organ3: [1, 0.7, 0, 0.5, 0, 0, 0, 0.6],
  melodica: [1, 0.5, 0.55, 0.3, 0.3, 0.18, 0.15, 0.1, 0.08],
  // glottal pulse: ~-12 dB/oct source spectrum, rich enough for formants to bite
  glottal: Array.from({ length: 48 }, (_, i) => 1 / (i + 1) ** 1.25),
  // bamboo bore: strong octave, weak upper partials (hollow, breathy)
  shaku: [1, 0.42, 0.14, 0.08, 0.03],
}

// soprano-ish vowel formants [F1, F2, F3] and relative levels
const VOWELS: { f: [number, number, number]; a: [number, number, number] }[] = [
  { f: [800, 1150, 2900], a: [1, 0.6, 0.12] }, // a
  { f: [450, 800, 2830], a: [1, 0.35, 0.1] }, // o
  { f: [350, 600, 2700], a: [1, 0.15, 0.06] }, // u
  { f: [400, 1700, 2700], a: [1, 0.3, 0.15] }, // e
  { f: [600, 1000, 2800], a: [1, 0.5, 0.1] }, // ah/uh
]

const PULSE: Record<string, number> = { pulse50: 0.5, pulse25: 0.25, pulse12: 0.125 }
const NEUTRAL: Timbre = { bright: 0.5, decay: 0.5, detune: 0.5, character: 0.5 }

export class Instruments {
  private waves = new Map<string, PeriodicWave>()
  private bufs = new Map<string, AudioBuffer>()
  private glide = new Map<string, number>()
  /** absolute time of this context's t=0 (windowed rendering) */
  toff = 0
  private live: { end: number; node: AudioNode }[] = []
  private curEnd = 0
  private noiseBuf: AudioBuffer
  readonly ctx: BaseAudioContext
  private readonly sr: number

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx
    this.sr = ctx.sampleRate
    const n = this.sr * 2
    this.noiseBuf = ctx.createBuffer(1, n, this.sr)
    const d = this.noiseBuf.getChannelData(0)
    let s = 12345
    for (let i = 0; i < n; i++) {
      s = (Math.imul(s, 1103515245) + 12345) >>> 0
      d[i] = (s / 4294967296) * 2 - 1
    }
  }

  // ------------------------------------------------------------ helpers
  private wave(name: string): PeriodicWave {
    let w = this.waves.get(name)
    if (!w) {
      let real: Float32Array
      let imag: Float32Array
      if (name in PULSE) {
        const D = PULSE[name]
        const N = 32
        real = new Float32Array(N + 1)
        imag = new Float32Array(N + 1)
        for (let n = 1; n <= N; n++) {
          real[n] = (2 / (n * Math.PI)) * Math.sin(2 * Math.PI * n * D)
          imag[n] = (2 / (n * Math.PI)) * (1 - Math.cos(2 * Math.PI * n * D))
        }
      } else {
        const h = HARM[name]
        real = new Float32Array(h.length + 1)
        imag = new Float32Array(h.length + 1)
        h.forEach((a, i) => (imag[i + 1] = a))
      }
      w = this.ctx.createPeriodicWave(real, imag)
      this.waves.set(name, w)
    }
    return w
  }

  private buf(key: string, data: Float32Array): AudioBuffer {
    let b = this.bufs.get(key)
    if (!b) {
      b = this.ctx.createBuffer(1, data.length, this.sr)
      b.getChannelData(0).set(data)
      this.bufs.set(key, b)
    }
    return b
  }

  private osc(type: OscillatorType | string, f: number, t: number, stop: number, detune = 0): OscillatorNode {
    const o = this.ctx.createOscillator()
    if (type in HARM || type in PULSE) o.setPeriodicWave(this.wave(type))
    else o.type = type as OscillatorType
    o.frequency.value = f
    if (detune) o.detune.value = detune
    o.start(t)
    o.stop(stop)
    if (stop > this.curEnd) this.curEnd = stop
    return o
  }

  private gain(v = 1): GainNode {
    const g = this.ctx.createGain()
    g.gain.value = v
    return g
  }

  /** attack -> exponential decay towards sustain -> release at note off. returns stop time */
  private env(p: AudioParam, t: number, dur: number, o: { a: number; peak: number; tau: number; sus: number; rel: number }): number {
    const off = Math.max(t + dur, t + o.a + 0.002)
    p.setValueAtTime(0, t)
    p.linearRampToValueAtTime(o.peak, t + o.a)
    p.setTargetAtTime(o.peak * o.sus, t + o.a, o.tau)
    p.setTargetAtTime(0, off, o.rel / 3)
    return off + o.rel * 1.6 + 0.02
  }

  private filter(type: BiquadFilterType, f: number, q = 0.707): BiquadFilterNode {
    const b = this.ctx.createBiquadFilter()
    b.type = type
    b.frequency.value = Math.min(f, this.sr * 0.45)
    b.Q.value = q
    // per-quantum coefficient updates: per-sample biquad automation is very expensive
    b.frequency.automationRate = 'k-rate'
    b.Q.automationRate = 'k-rate'
    return b
  }

  private vibrato(target: AudioParam, t: number, stop: number, rate: number, depthHz: number, delay = 0.3) {
    const l = this.osc('sine', rate, t, stop)
    const g = this.gain(0)
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(depthHz, t + delay)
    l.connect(g).connect(target)
  }

  private sineStack(out: AudioNode, t: number, dur: number, f: number, v: number, partials: [ratio: number, amp: number, tau: number][], rel: number) {
    let end = t
    for (const [ratio, amp, tau] of partials) {
      if (f * ratio > this.sr * 0.45) continue
      const g = this.gain(0)
      const stop = this.env(g.gain, t, dur, { a: 0.002, peak: v * amp, tau, sus: 0, rel })
      end = Math.max(end, stop)
      this.osc('sine', f * ratio, t, stop).connect(g).connect(out)
    }
    return end
  }

  /** Disconnect voices that have finished so the renderer stops pulling them. */
  /** continue portamento state from another instance (windowed rendering) */
  inherit(o: Instruments) {
    this.glide = o.glide
  }

  reap(now: number) {
    const keep: typeof this.live = []
    for (const l of this.live) {
      if (l.end < now) l.node.disconnect()
      else keep.push(l)
    }
    this.live = keep
  }

  private tn: Timbre = NEUTRAL

  play(inst: InstId, ev: NoteEv, out: AudioNode, tone: Timbre = NEUTRAL) {
    this.tn = tone
    const no = this.gain(1)
    no.connect(out)
    this.curEnd = ev.t + ev.d + 0.5
    this.voice(inst, ev, no)
    this.live.push({ end: this.curEnd + 0.05, node: no })
  }

  // ------------------------------------------------------------ voices
  private voice(inst: InstId, ev: NoteEv, out: AudioNode) {
    const { t, d, v } = ev
    const m = ev.m
    const f = mtof(m)
    const ctx = this.ctx
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright // brightness multiplier
    const dk = 0.55 + 0.9 * T.decay // decay multiplier
    const dt = 2 + 14 * T.detune // detune spread in cents
    switch (inst) {
      case 'rhodes':
      case 'wurli': {
        const wurli = inst === 'wurli'
        const amp = this.gain(0)
        const dec = (wurli ? 0.9 : m < 60 ? 1.6 : m < 72 ? 1.1 : 0.7) * dk
        const stop = this.env(amp.gain, t, d, { a: 0.004, peak: v * 0.5, tau: dec, sus: 0, rel: 0.25 }) + 0.3
        const car = this.osc('sine', f, t, stop)
        const mod = this.osc('sine', f * (wurli ? 1 : 1), t, stop)
        const mg = this.gain(0)
        const I = (wurli ? 1.2 + 2.2 * v : 0.6 + 1.6 * v) * (m < 72 ? 1 : 0.6) * br
        mg.gain.setValueAtTime(I * f, t)
        mg.gain.setTargetAtTime(I * f * (wurli ? 0.25 : 0.12), t, wurli ? 0.2 : 0.35)
        mod.connect(mg).connect(car.frequency)
        car.connect(amp).connect(out)
        if (f * 7 < this.sr * 0.4) {
          const tg = this.gain(0)
          tg.gain.setValueAtTime(v * 0.1 * T.character, t)
          tg.gain.setTargetAtTime(0, t, 0.04)
          this.osc('sine', f * (wurli ? 5 : 7), t, t + 0.3).connect(tg).connect(out)
        }
        break
      }
      case 'piano': {
        const amp = this.gain(0)
        const off = Math.max(t + d, t + 0.01)
        const dec = (m < 48 ? 3.2 : m < 60 ? 2.4 : m < 72 ? 1.6 : 0.9) * dk
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(v * 0.45, t + 0.003)
        amp.gain.setTargetAtTime(v * 0.45 * 0.5, t + 0.003, 0.09)
        amp.gain.setTargetAtTime(0, t + 0.2, dec)
        amp.gain.setTargetAtTime(0, off, 0.08)
        const stop = off + 0.5
        const lp = this.filter('lowpass', (f * (3 + 6 * v) + 400) * br, 0.5)
        lp.frequency.setTargetAtTime(f * 1.6 + 300, t, 0.35)
        this.osc('piano', f, t, stop, -dt * 0.2).connect(lp)
        this.osc('piano', f, t, stop, dt * 0.25).connect(lp)
        lp.connect(amp).connect(out)
        break
      }
      case 'guitar': {
        const src = ctx.createBufferSource()
        src.buffer = this.buf(`ks${m}`, ksPluck(m, this.sr))
        const amp = this.gain(0)
        const off = Math.max(t + d, t + 0.05)
        amp.gain.setValueAtTime(v * 0.9, t)
        amp.gain.setTargetAtTime(0, off, 0.07)
        src.connect(amp).connect(out)
        src.start(t)
        src.stop(Math.min(off + 0.5, t + src.buffer.duration))
        this.curEnd = Math.max(this.curEnd, off + 0.5)
        break
      }
      case 'vibes':
        this.sineStack(out, t, d, f, v * 0.5, [[1, 1, 2.2 * dk], [4, 0.25 * br, 0.25], [10, 0.06 * br, 0.05]], 0.6)
        break
      case 'musicbox':
        this.sineStack(out, t, Math.max(d, 1.2), f, v * 0.45, [[1, 1, 1.0 * dk], [3, 0.3 * br, 0.3], [5.9, 0.12 * br, 0.08]], 0.4)
        break
      case 'bell':
        this.sineStack(out, t, Math.max(d, 0.8), f, v * 0.45, [[1, 1, 1.2 * dk], [2.76, 0.3 * br, 0.25], [5.4, 0.1 * br, 0.08]], 0.5)
        break
      case 'synthkeys': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.012, peak: v * 0.3, tau: 0.35, sus: 0.5, rel: 0.3 })
        const lp = this.filter('lowpass', (2500 + 3000 * v) * br, 1)
        lp.frequency.setTargetAtTime((700 + f) * br, t, 0.4 * dk)
        const wt = T.character < 0.4 ? 'sawtooth' : T.character < 0.75 ? 'pulse25' : 'triangle'
        this.osc(wt, f, t, stop, -dt).connect(lp)
        this.osc(wt, f, t, stop, dt).connect(lp)
        lp.connect(amp).connect(out)
        break
      }
      case 'flute': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.07, peak: v * 0.5, tau: 0.5, sus: 0.85, rel: 0.14 })
        const o = this.osc('flute', f, t, stop)
        this.vibrato(o.frequency, t, stop, 5.2, f * (0.002 + 0.006 * T.detune), 0.4)
        o.connect(amp).connect(out)
        const nz = ctx.createBufferSource()
        nz.buffer = this.noiseBuf
        nz.loop = true
        const bp = this.filter('bandpass', f * 2, 1.2)
        const ng = this.gain(0)
        this.env(ng.gain, t, d, { a: 0.03, peak: v * 0.12 * T.character, tau: 0.15, sus: 0.4, rel: 0.1 })
        nz.connect(bp).connect(ng).connect(out)
        nz.start(t, (m * 0.137) % 1.5)
        nz.stop(stop)
        break
      }
      case 'whistle': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.045, peak: v * 0.42, tau: 0.6, sus: 0.8, rel: 0.1 })
        const o = this.osc('sine', f * 0.97, t, stop)
        o.frequency.setTargetAtTime(f, t, 0.025)
        this.vibrato(o.frequency, t, stop, 5.6, f * 0.007, 0.25)
        o.connect(amp).connect(out)
        break
      }
      case 'softsaw': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.03, peak: v * 0.5, tau: 0.4, sus: 0.75, rel: 0.18 })
        const prev = this.glide.get('softsaw')
        const o = this.osc('sawtooth', prev ?? f, t, stop)
        if (prev) o.frequency.setTargetAtTime(f, t, 0.025)
        this.glide.set('softsaw', f)
        this.vibrato(o.frequency, t, stop, 5, f * 0.003, 0.35)
        const lp = this.filter('lowpass', Math.min(f * 3 * br, 5000), 1 + 3 * T.character)
        o.connect(lp).connect(amp).connect(out)
        break
      }
      // ---- bass
      case 'round': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.008, peak: v * 0.8, tau: 1.2 * dk, sus: 0, rel: 0.1 })
        this.osc('round', f, t, stop).connect(amp).connect(out)
        break
      }
      case 'upright': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.004, peak: v * 1.1, tau: 0.75, sus: 0, rel: 0.07 })
        const o = this.osc('upright', f * 1.012, t, stop)
        o.frequency.setTargetAtTime(f, t, 0.02)
        const lp = this.filter('lowpass', f * 7 * br, 0.8)
        lp.frequency.setTargetAtTime(f * 2.2, t, 0.12)
        o.connect(lp).connect(amp).connect(out)
        break
      }
      case '808': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.9, tau: 2.0 * dk, sus: 0.35, rel: 0.08 })
        const o = this.osc('sine', f * 1.6, t, stop)
        o.frequency.setTargetAtTime(f, t, 0.02)
        if (ev.slide !== undefined) o.frequency.setTargetAtTime(mtof(ev.slide), Math.max(t + 0.1, t + d - 0.18), 0.05)
        o.connect(amp).connect(out)
        break
      }
      case 'synth': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.005, peak: v * 0.5, tau: 0.5, sus: 0.55, rel: 0.07 })
        const lp = this.filter('lowpass', f * 5 * br, 1 + 4 * T.character)
        lp.frequency.setTargetAtTime(f * 1.8, t, 0.15)
        this.osc('sawtooth', f, t, stop).connect(lp)
        const sub = this.gain(0.6)
        this.osc('sine', f, t, stop).connect(sub).connect(amp)
        lp.connect(amp).connect(out)
        break
      }
      // ---- pads
      case 'pad:warm':
      case 'pad:strings':
      case 'pad:choir': {
        const kind = inst.slice(4)
        const amp = this.gain(0)
        const a = (kind === 'strings' ? 0.5 : kind === 'choir' ? 1.2 : 0.9) * dk
        const off = Math.max(t + d, t + a)
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(v * 0.12, t + a)
        amp.gain.setTargetAtTime(0, off, 0.45)
        const stop = off + 2.2
        const lp = this.filter('lowpass', (kind === 'choir' ? 1000 : kind === 'strings' ? 1600 : 1900) * br, kind === 'choir' ? 2 : 0.6)
        const type = kind === 'warm' ? 'pad' : kind === 'strings' ? 'sawtooth' : 'triangle'
        for (const det of [-dt * 0.7, 0, dt * 0.8]) this.osc(type, f, t, stop, det).connect(lp)
        lp.connect(amp).connect(out)
        break
      }
      // ---- new keys
      case 'distguitar': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.004, peak: v * 0.35, tau: 1.2 * dk, sus: 0.6, rel: 0.06 })
        const lp = this.filter('lowpass', Math.min(f * 8 * br, 4500), 0.7)
        this.osc('sawtooth', f, t, stop, -dt * 0.4).connect(lp)
        this.osc(T.character > 0.5 ? 'square' : 'sawtooth', f, t, stop, dt * 0.4).connect(lp)
        lp.connect(amp).connect(out)
        break
      }
      case 'organ': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.006, peak: v * 0.32, tau: 3, sus: 0.95, rel: 0.05 })
        const reg = T.character < 0.33 ? 'organ1' : T.character < 0.66 ? 'organ2' : 'organ3'
        this.osc(reg, f, t, stop, -dt * 0.15).connect(amp)
        const click = this.gain(0)
        click.gain.setValueAtTime(v * 0.08 * br, t)
        click.gain.setTargetAtTime(0, t, 0.004)
        this.osc('sine', f * 4, t, t + 0.04).connect(click).connect(out)
        amp.connect(out)
        break
      }
      case 'clav': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.4, tau: 0.3 * dk, sus: 0.25, rel: 0.025 })
        const hp = this.filter('highpass', 220, 0.7)
        const lp = this.filter('lowpass', f * 10 * br, 2)
        lp.frequency.setTargetAtTime(f * 3 * br, t, 0.07)
        this.osc(T.character > 0.5 ? 'pulse25' : 'pulse12', f, t, stop).connect(hp).connect(lp).connect(amp).connect(out)
        break
      }
      case 'stab': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.32, tau: 0.18 * dk, sus: 0.15, rel: 0.06 })
        const lp = this.filter('lowpass', (900 + 5000 * v) * br, 2 + 4 * T.character)
        lp.frequency.setTargetAtTime(450 * br, t, 0.1 * dk)
        this.osc('sawtooth', f, t, stop, -dt).connect(lp)
        this.osc('sawtooth', f, t, stop, dt).connect(lp)
        this.osc('square', f / 2, t, stop).connect(this.gain(0.4)).connect(lp)
        lp.connect(amp).connect(out)
        break
      }
      case 'pluck': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, Math.min(d, 0.4), { a: 0.002, peak: v * 0.42, tau: 0.12 + 0.4 * T.decay, sus: 0, rel: 0.15 })
        const lp = this.filter('lowpass', f * (4 + 8 * T.bright), 1 + 3 * T.character)
        lp.frequency.setTargetAtTime(f * 1.2, t, 0.05 + 0.12 * T.decay)
        this.osc('sawtooth', f, t, stop, -dt * 0.5).connect(lp)
        this.osc('sawtooth', f, t, stop, dt * 0.5).connect(lp)
        lp.connect(amp).connect(out)
        break
      }
      case 'chip': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.001, peak: v * 0.22, tau: 0.25 + 1.5 * T.decay, sus: 0.5, rel: 0.02 })
        this.osc(T.character > 0.5 ? 'pulse50' : 'pulse25', f, t, stop).connect(amp).connect(out)
        break
      }
      case 'harp':
        this.sineStack(out, t, Math.max(d, 1.5), f, v * 0.5, [[1, 1, 1.5 * dk], [2, 0.35 * br, 0.5], [3, 0.15 * br, 0.2], [4.02, 0.06 * br, 0.1]], 0.8)
        break
      case 'marimba':
        this.sineStack(out, t, Math.max(d, 0.4), f, v * 0.6, [[1, 1, 0.35 * dk], [3.93, 0.3 * br, 0.06], [9.2, 0.08 * br, 0.02]], 0.2)
        break
      case 'kalimba': {
        const end = this.sineStack(out, t, Math.max(d, 0.8), f, v * 0.55, [[1, 1, 0.9 * dk], [3.0, 0.12 * br, 0.15], [5.6, 0.18 * br, 0.05]], 0.4)
        this.curEnd = Math.max(this.curEnd, end)
        break
      }
      // ---- new leads
      case 'distlead': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.006, peak: v * 0.3, tau: 1.5, sus: 0.85, rel: 0.08 })
        const prev = this.glide.get('distlead')
        const o = this.osc('sawtooth', prev && Math.abs(prev / f - 1) < 0.3 ? prev : f, t, stop)
        o.frequency.setTargetAtTime(f, t, 0.02)
        this.glide.set('distlead', f)
        this.vibrato(o.frequency, t, stop, 5.5, f * (0.006 + 0.01 * T.detune), 0.25)
        const lp = this.filter('lowpass', 3500 * br, 1)
        o.connect(lp).connect(amp).connect(out)
        break
      }
      case 'supersaw': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.02, peak: v * 0.16, tau: 0.6, sus: 0.85, rel: 0.3 })
        const lp = this.filter('lowpass', (2500 + 4000 * T.bright), 0.8)
        const spread = 10 + 25 * T.detune
        for (const k of [-1, -0.45, 0, 0.5, 1]) this.osc('sawtooth', f, t, stop, k * spread).connect(lp)
        lp.connect(amp).connect(out)
        break
      }
      case 'brass': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.035, peak: v * 0.32, tau: 0.5, sus: 0.85, rel: 0.12 })
        const lp = this.filter('lowpass', f * 1.2, 1.2)
        lp.frequency.setValueAtTime(f * 1.2, t)
        lp.frequency.linearRampToValueAtTime(f * (3 + 4 * T.bright) * (0.7 + 0.5 * v), t + 0.07)
        lp.frequency.setTargetAtTime(f * (2.5 + 2 * T.bright), t + 0.07, 0.3)
        const o1 = this.osc('sawtooth', f, t, stop, -dt * 0.3)
        const o2 = this.osc('sawtooth', f, t, stop, dt * 0.3)
        this.vibrato(o1.frequency, t, stop, 5.3, f * 0.004, 0.35)
        o1.connect(lp)
        o2.connect(lp)
        lp.connect(amp).connect(out)
        break
      }
      case 'melodica': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.025, peak: v * 0.55, tau: 0.6, sus: 0.9, rel: 0.08 })
        const o = this.osc('melodica', f, t, stop)
        this.vibrato(o.frequency, t, stop, 4.8, f * (0.002 + 0.004 * T.detune), 0.3)
        const lp = this.filter('lowpass', 2600 * br, 1)
        o.connect(lp).connect(amp).connect(out)
        break
      }
      case 'vox': {
        // wordless vocal: glottal source through three formant band-passes,
        // gliding between two vowels ("oo-ah") with a little pitch scoop
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: Math.min(0.035, 0.1 * d + 0.006), peak: v * 1.1, tau: 0.6, sus: 0.8, rel: d < 0.3 ? 0.06 : 0.14 })
        const o = this.osc('glottal', f * 0.95, t, stop)
        o.frequency.setTargetAtTime(f, t, 0.035)
        this.vibrato(o.frequency, t, stop, 5.3, f * (0.006 + 0.006 * T.detune), 0.28)
        const h = Math.abs(Math.sin(m * 12.9898 + (t + this.toff) * 78.233) * 43758.5453) % 1
        // character picks the "word": low = oo/o (soft), high = ah/eh (open)
        const pool = T.character < 0.5 ? [2, 1, 4, 1] : [0, 4, 3, 1]
        const v1 = VOWELS[pool[Math.floor(h * 4)]]
        const v2 = VOWELS[pool[Math.floor(h * 17) % 4]]
        const glide = Math.min(d * 0.8, 0.5)
        const sum = this.gain(1)
        for (let k = 0; k < 3; k++) {
          const bp = this.filter('bandpass', v1.f[k], [7, 9, 11][k])
          bp.frequency.setValueAtTime(v1.f[k], t + 0.03)
          bp.frequency.linearRampToValueAtTime(v2.f[k], t + 0.03 + glide)
          const g = this.gain(v1.a[k] * (k === 2 ? br : 1))
          g.gain.setValueAtTime(v1.a[k] * (k === 2 ? br : 1), t + 0.03)
          g.gain.linearRampToValueAtTime(v2.a[k] * (k === 2 ? br : 1), t + 0.03 + glide)
          o.connect(bp).connect(g).connect(sum)
        }
        sum.connect(amp).connect(out)
        // breath
        const nz = ctx.createBufferSource()
        nz.buffer = this.noiseBuf
        nz.loop = true
        const nb = this.filter('bandpass', 3200, 0.8)
        const ng = this.gain(0)
        this.env(ng.gain, t, d, { a: 0.02, peak: v * 0.025, tau: 0.08, sus: 0.2, rel: 0.1 })
        nz.connect(nb).connect(ng).connect(out)
        nz.start(t, (m * 0.173) % 1.5)
        nz.stop(stop)
        break
      }
      case 'chiplead': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.38, tau: 0.6, sus: 0.8, rel: 0.02 })
        const o = this.osc(T.character > 0.5 ? 'pulse25' : 'pulse12', f, t, stop)
        this.vibrato(o.frequency, t, stop, 6, f * 0.012, 0.18)
        o.connect(amp).connect(out)
        break
      }
      case 'sax': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.04, peak: v * 0.34, tau: 0.5, sus: 0.85, rel: 0.1 })
        const o = this.osc('sawtooth', f * 0.985, t, stop)
        o.frequency.setTargetAtTime(f, t, 0.03)
        this.vibrato(o.frequency, t, stop, 5, f * 0.006, 0.3)
        const lp = this.filter('lowpass', f * (2.5 + 3 * v) * br, 2)
        const pk = this.filter('peaking', 1500, 1.5)
        pk.gain.value = 6
        o.connect(lp).connect(pk).connect(amp).connect(out)
        const nz = ctx.createBufferSource()
        nz.buffer = this.noiseBuf
        nz.loop = true
        const bp = this.filter('bandpass', 2500, 1)
        const ng = this.gain(0)
        this.env(ng.gain, t, d, { a: 0.02, peak: v * 0.05, tau: 0.1, sus: 0.3, rel: 0.08 })
        nz.connect(bp).connect(ng).connect(out)
        nz.start(t, (m * 0.211) % 1.5)
        nz.stop(stop)
        break
      }
      // ---- new basses
      case 'acid': {
        const amp = this.gain(0)
        const acc = !!ev.acc
        const stop = this.env(amp.gain, t, d, { a: 0.003, peak: v * (acc ? 0.5 : 0.36), tau: 0.5, sus: 0.8, rel: 0.02 })
        const prev = this.glide.get('acid')
        const o = this.osc(T.character > 0.65 ? 'square' : 'sawtooth', ev.glide && prev ? prev : f, t, stop)
        if (ev.glide && prev) o.frequency.setTargetAtTime(f, t, 0.035)
        this.glide.set('acid', f)
        const cut = ev.cut ?? 0.4
        const base = 120 + cut * cut * 3200
        const lp = this.filter('lowpass', base * (acc ? 5 : 3), 9 + 10 * T.bright)
        lp.frequency.setTargetAtTime(base, t, 0.06 + 0.2 * T.decay)
        o.connect(lp).connect(amp).connect(out)
        break
      }
      case 'reese': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.012, peak: v * 0.4, tau: 2, sus: 0.9, rel: 0.1 })
        const lp = this.filter('lowpass', 350 + 900 * T.bright, 1.4)
        const spread = 12 + 22 * T.detune
        this.osc('sawtooth', f, t, stop, -spread).connect(lp)
        this.osc('sawtooth', f, t, stop, spread).connect(lp)
        lp.connect(amp)
        this.osc('sine', f, t, stop).connect(this.gain(0.8)).connect(amp)
        amp.connect(out)
        break
      }
      case 'pick': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.003, peak: v * 0.55, tau: 0.5 * dk, sus: 0.35, rel: 0.05 })
        const lp = this.filter('lowpass', f * 12 * br, 0.9)
        lp.frequency.setTargetAtTime(f * 3, t, 0.15)
        this.osc('sawtooth', f, t, stop).connect(lp)
        this.osc('sine', f, t, stop).connect(this.gain(0.7)).connect(lp)
        lp.connect(amp).connect(out)
        break
      }
      case 'slap': {
        const amp = this.gain(0)
        const pop = v > 0.85
        const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.8, tau: 0.35 * dk, sus: 0.2, rel: 0.04 })
        const lp = this.filter('lowpass', f * (pop ? 30 : 16) * br, 1.5)
        lp.frequency.setTargetAtTime(f * 3, t, 0.05)
        this.osc('upright', f, t, stop).connect(lp).connect(amp).connect(out)
        break
      }
      case 'chipbass': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.001, peak: v * 0.7, tau: 3, sus: 0.9, rel: 0.02 })
        this.osc('triangle', f, t, stop).connect(amp).connect(out)
        break
      }
      // ---- city pop / koto / amapiano voices
      case 'epiano': {
        // DX-style FM electric piano: a soft 1:1 body plus a 14:1 "tine" ding,
        // on two slightly detuned carriers (built-in chorus shimmer)
        const amp = this.gain(0)
        const dec = (m < 60 ? 1.5 : m < 72 ? 1.0 : 0.65) * dk
        const stop = this.env(amp.gain, t, d, { a: 0.003, peak: v * 0.36, tau: dec, sus: 0, rel: 0.3 }) + 0.2
        const c1 = this.osc('sine', f, t, stop, -dt * 0.35)
        const c2 = this.osc('sine', f, t, stop, dt * 0.35)
        const mb = this.osc('sine', f, t, stop)
        const mbg = this.gain(0)
        const I = (0.5 + 1.1 * v) * br
        mbg.gain.setValueAtTime(I * f, t)
        mbg.gain.setTargetAtTime(I * f * 0.15, t, 0.3)
        mb.connect(mbg).connect(c1.frequency)
        if (f * 14 < this.sr * 0.45) {
          const mt = this.osc('sine', f * 14, t, t + 0.5)
          const mtg = this.gain(0)
          // index ~1-2.5 at the strike: strong 13f/15f sidebands that die in ~50 ms
          mtg.gain.setValueAtTime(f * 14 * (0.5 + 1.1 * v) * br * (m < 72 ? 1 : 0.5) * (0.6 + 0.8 * T.character), t)
          mtg.gain.setTargetAtTime(0, t, 0.05)
          mt.connect(mtg).connect(c2.frequency)
        }
        c1.connect(amp)
        c2.connect(this.gain(0.8)).connect(amp)
        amp.connect(out)
        break
      }
      case 'cleangtr': {
        // clean single-coil through a chorus: two copies of a bright picked
        // string, detuned a few cents apart, thinned out below 200 Hz
        const buf = this.buf(`kse${m}`, ksPluck(m, this.sr, 'electric'))
        const amp = this.gain(0)
        const off = Math.max(t + d, t + 0.04)
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(v * 1.1, t + 0.002)
        amp.gain.setTargetAtTime(0, off, 0.03)
        const hp = this.filter('highpass', 200, 0.7)
        const lp = this.filter('lowpass', 3500 + 3500 * T.bright, 0.8)
        const cents = 4 + 8 * T.detune
        const end = Math.min(off + 0.3, t + buf.duration)
        for (const c of [-cents, cents]) {
          const src = ctx.createBufferSource()
          src.buffer = buf
          src.playbackRate.value = 2 ** (c / 1200)
          src.connect(hp)
          src.start(t + (c > 0 ? 0.007 : 0))
          src.stop(end + 0.01)
        }
        hp.connect(lp).connect(amp).connect(out)
        this.curEnd = Math.max(this.curEnd, end + 0.02)
        break
      }
      case 'koto': {
        // silk string plucked with a tsume: the pitch settles a few cents after the
        // attack, long notes get a slow yuri vibrato from the left-hand press
        const buf = this.buf(`ksk${m}`, ksPluck(m, this.sr, 'koto'))
        const src = ctx.createBufferSource()
        src.buffer = buf
        const amp = this.gain(0)
        const off = Math.max(t + d, t + 0.25)
        // a few ms of nail-on-silk attack instead of an instantaneous edge
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(v * 2, t + 0.004)
        amp.gain.setTargetAtTime(0, off, 0.12)
        const end = Math.min(off + 0.6, t + buf.duration)
        src.playbackRate.setValueAtTime(1.008, t)
        src.playbackRate.setTargetAtTime(1, t, 0.035)
        if (d > 0.7) {
          const l = this.osc('sine', 4.5, t, end)
          const lg = this.gain(0)
          lg.gain.setValueAtTime(0, t + 0.3)
          lg.gain.linearRampToValueAtTime(0.0025 + 0.004 * T.character, t + 0.9)
          l.connect(lg).connect(src.playbackRate)
        }
        src.connect(amp).connect(out)
        src.start(t)
        src.stop(end)
        this.curEnd = Math.max(this.curEnd, end)
        break
      }
      case 'shakuhachi': {
        // bamboo flute: a "meri" scoop up into the note, breath noise that is as
        // much the sound as the tone, a chiff on attack and a late, deepening vibrato
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.09, peak: v * 0.42, tau: 0.8, sus: 0.9, rel: 0.18 })
        const o = this.osc('shaku', f * 0.96, t, stop)
        o.frequency.setTargetAtTime(f, t + 0.02, 0.06)
        if (d > 0.4) this.vibrato(o.frequency, t, stop, 4.6, f * (0.006 + 0.008 * T.character), Math.min(0.9, d * 0.6))
        const lp = this.filter('lowpass', f * (3 + 3 * T.bright), 0.7)
        o.connect(lp).connect(amp).connect(out)
        const nz = ctx.createBufferSource()
        nz.buffer = this.noiseBuf
        nz.loop = true
        const bp = this.filter('bandpass', Math.min(f * 2, 4000), 1.3)
        const nlp = this.filter('lowpass', Math.min(f * 4, 6000), 0.7)
        const ng = this.gain(0)
        this.env(ng.gain, t, d, { a: 0.015, peak: v * 0.3 * br, tau: 0.09, sus: 0.3 + 0.2 * T.character, rel: 0.15 })
        nz.connect(bp).connect(nlp).connect(ng).connect(out)
        nz.start(t, (m * 0.191) % 1.5)
        nz.stop(stop)
        break
      }
      case 'dxbass': {
        // 80s FM bass: a 1:1 modulator whose index snaps shut (bright pluck,
        // round tail) over a sine sub
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.6, tau: 0.45 * dk, sus: 0.45, rel: 0.05 })
        const c = this.osc('sine', f, t, stop)
        const mo = this.osc('sine', f, t, stop)
        const mg = this.gain(0)
        const I = (1.2 + 2.4 * v) * br
        mg.gain.setValueAtTime(I * f, t)
        mg.gain.setTargetAtTime(I * f * 0.18, t, 0.06 + 0.06 * T.decay)
        mo.connect(mg).connect(c.frequency)
        c.connect(amp)
        this.osc('sine', f, t, stop).connect(this.gain(0.5)).connect(amp)
        amp.connect(out)
        break
      }
      case 'logdrum': {
        // amapiano log drum: a pitched, knocking hit - fast downward pitch blip,
        // a nasal square layer whose filter snaps shut, gliding into the next note
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.75, tau: 0.32 * dk, sus: 0.18, rel: 0.07 })
        const target = ev.slide !== undefined ? mtof(ev.slide) : 0
        const sl = Math.max(t + 0.06, t + d - 0.14)
        const o = this.osc('sine', f * 1.9, t, stop)
        o.frequency.setTargetAtTime(f, t, 0.012)
        const sq = this.osc('square', f * 1.9, t, stop)
        sq.frequency.setTargetAtTime(f, t, 0.012)
        if (target) for (const x of [o, sq]) x.frequency.setTargetAtTime(target, sl, 0.04)
        const lp = this.filter('lowpass', f * (6 + 6 * T.bright), 2 + 3 * T.character)
        lp.frequency.setTargetAtTime(f * 1.6, t, 0.05)
        const sg = this.gain(0.35)
        sq.connect(lp).connect(sg).connect(amp)
        o.connect(amp)
        amp.connect(out)
        break
      }
      // ---- afrobeat voices
      case 'mutegtr': {
        // single-coil played with the palm resting on the bridge: a dry, nasal
        // plucked string that is choked within a tenth of a second (longer notes ring a bit)
        const buf = this.buf(`kse${m}`, ksPluck(m, this.sr, 'electric'))
        const src = ctx.createBufferSource()
        src.buffer = buf
        const amp = this.gain(0)
        const off = Math.max(t + d, t + 0.03)
        const choke = (d > 0.25 ? 0.16 : 0.05) * dk + 0.02
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(v * 1.2, t + 0.002)
        amp.gain.setTargetAtTime(0, t + 0.004, choke)
        amp.gain.setTargetAtTime(0, off, 0.02)
        const hp = this.filter('highpass', 220, 0.7)
        const mid = this.filter('peaking', 1100 + 500 * T.character, 1.4)
        mid.gain.value = 5
        const lp = this.filter('lowpass', (2600 + 1800 * T.bright) * Math.min(1, 0.6 + v), 0.9)
        const end = Math.min(off + 0.12, t + choke * 6 + 0.05, t + buf.duration)
        src.connect(hp).connect(mid).connect(lp).connect(amp).connect(out)
        src.start(t)
        src.stop(end)
        this.curEnd = Math.max(this.curEnd, end + 0.02)
        break
      }
      case 'horns': {
        // small horn section (trumpet + tenor): each player scoops up into the
        // note, the filter opens with the breath and settles; short notes are stabs
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.014, peak: v * 0.3, tau: 0.25, sus: 0.7, rel: 0.07 })
        const lp = this.filter('lowpass', f * 1.5, 1.1)
        lp.frequency.setValueAtTime(f * 1.5, t)
        lp.frequency.linearRampToValueAtTime(Math.min(f * (4 + 3 * T.bright) * (0.75 + 0.4 * v), 9000), t + 0.03)
        lp.frequency.setTargetAtTime(f * (2.2 + 1.6 * T.bright), t + 0.03, 0.15)
        const tpt = this.osc('sawtooth', f, t, stop, -dt * 0.4)
        const ten = this.osc('sawtooth', f, t, stop, dt * 0.4)
        for (const [o, c] of [[tpt, -dt * 0.4], [ten, dt * 0.4]] as const) {
          o.detune.setValueAtTime(c - 35, t)
          o.detune.setTargetAtTime(c, t, 0.018)
        }
        tpt.connect(lp)
        ten.connect(this.gain(0.8)).connect(lp)
        this.osc('square', f / 2, t, stop).connect(this.gain(0.18)).connect(lp)
        lp.connect(amp).connect(out)
        break
      }
      case 'pad:none':
      case 'none':
        break
    }
  }
}
