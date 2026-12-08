// Synth voices built from native Web Audio nodes. Works on any BaseAudioContext
// (we use OfflineAudioContext for rendering songs).
import type { NoteEv } from './composer'
import { ksPluck } from './samples'
import { mtof } from './theory'
import type { BassInst, KeysInst, LeadInst, PadInst } from './types'

export type InstId = KeysInst | LeadInst | BassInst | `pad:${PadInst}`

const HARM: Record<string, number[]> = {
  piano: [1, 0.55, 0.32, 0.22, 0.14, 0.1, 0.07, 0.05, 0.035, 0.02, 0.015],
  flute: [1, 0.18, 0.06, 0.02],
  round: [1, 0.25, 0.08],
  upright: [1, 0.6, 0.35, 0.22, 0.12, 0.07, 0.04],
  pad: [1, 1 / 2 ** 1.6, 1 / 3 ** 1.6, 1 / 4 ** 1.6, 1 / 5 ** 1.6, 1 / 6 ** 1.6],
}

export class Instruments {
  private waves = new Map<string, PeriodicWave>()
  private bufs = new Map<string, AudioBuffer>()
  private glide = new Map<string, number>()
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
      const h = HARM[name]
      const real = new Float32Array(h.length + 1)
      const imag = new Float32Array(h.length + 1)
      h.forEach((a, i) => (imag[i + 1] = a))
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
    if (type in HARM) o.setPeriodicWave(this.wave(type))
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
  reap(now: number) {
    const keep: typeof this.live = []
    for (const l of this.live) {
      if (l.end < now) l.node.disconnect()
      else keep.push(l)
    }
    this.live = keep
  }

  play(inst: InstId, ev: NoteEv, out: AudioNode) {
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
    switch (inst) {
      case 'rhodes':
      case 'wurli': {
        const wurli = inst === 'wurli'
        const amp = this.gain(0)
        const dec = wurli ? 0.9 : m < 60 ? 1.6 : m < 72 ? 1.1 : 0.7
        const stop = this.env(amp.gain, t, d, { a: 0.004, peak: v * 0.5, tau: dec, sus: 0, rel: 0.25 }) + 0.3
        const car = this.osc('sine', f, t, stop)
        const mod = this.osc('sine', f * (wurli ? 1 : 1), t, stop)
        const mg = this.gain(0)
        const I = (wurli ? 1.2 + 2.2 * v : 0.6 + 1.6 * v) * (m < 72 ? 1 : 0.6)
        mg.gain.setValueAtTime(I * f, t)
        mg.gain.setTargetAtTime(I * f * (wurli ? 0.25 : 0.12), t, wurli ? 0.2 : 0.35)
        mod.connect(mg).connect(car.frequency)
        car.connect(amp).connect(out)
        if (f * 7 < this.sr * 0.4) {
          const tg = this.gain(0)
          tg.gain.setValueAtTime(v * 0.05, t)
          tg.gain.setTargetAtTime(0, t, 0.04)
          this.osc('sine', f * (wurli ? 5 : 7), t, t + 0.3).connect(tg).connect(out)
        }
        break
      }
      case 'piano': {
        const amp = this.gain(0)
        const off = Math.max(t + d, t + 0.01)
        const dec = m < 48 ? 3.2 : m < 60 ? 2.4 : m < 72 ? 1.6 : 0.9
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(v * 0.45, t + 0.003)
        amp.gain.setTargetAtTime(v * 0.45 * 0.5, t + 0.003, 0.09)
        amp.gain.setTargetAtTime(0, t + 0.2, dec)
        amp.gain.setTargetAtTime(0, off, 0.08)
        const stop = off + 0.5
        const lp = this.filter('lowpass', f * (3 + 6 * v) + 400, 0.5)
        lp.frequency.setTargetAtTime(f * 1.6 + 300, t, 0.35)
        this.osc('piano', f, t, stop, -1.5).connect(lp)
        this.osc('piano', f, t, stop, 1.8).connect(lp)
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
        this.sineStack(out, t, d, f, v * 0.5, [[1, 1, 2.2], [4, 0.25, 0.25], [10, 0.06, 0.05]], 0.6)
        break
      case 'musicbox':
        this.sineStack(out, t, Math.max(d, 1.2), f, v * 0.45, [[1, 1, 1.0], [3, 0.3, 0.3], [5.9, 0.12, 0.08]], 0.4)
        break
      case 'bell':
        this.sineStack(out, t, Math.max(d, 0.8), f, v * 0.45, [[1, 1, 1.2], [2.76, 0.3, 0.25], [5.4, 0.1, 0.08]], 0.5)
        break
      case 'synthkeys': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.012, peak: v * 0.3, tau: 0.35, sus: 0.5, rel: 0.3 })
        const lp = this.filter('lowpass', 2500 + 3000 * v, 1)
        lp.frequency.setTargetAtTime(700 + f, t, 0.4)
        this.osc('sawtooth', f, t, stop, -8).connect(lp)
        this.osc('sawtooth', f, t, stop, 8).connect(lp)
        lp.connect(amp).connect(out)
        break
      }
      case 'flute': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.07, peak: v * 0.5, tau: 0.5, sus: 0.85, rel: 0.14 })
        const o = this.osc('flute', f, t, stop)
        this.vibrato(o.frequency, t, stop, 5.2, f * 0.005, 0.4)
        o.connect(amp).connect(out)
        const nz = ctx.createBufferSource()
        nz.buffer = this.noiseBuf
        nz.loop = true
        const bp = this.filter('bandpass', f * 2, 1.2)
        const ng = this.gain(0)
        this.env(ng.gain, t, d, { a: 0.03, peak: v * 0.06, tau: 0.15, sus: 0.4, rel: 0.1 })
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
        const lp = this.filter('lowpass', Math.min(f * 3, 4000), 2)
        o.connect(lp).connect(amp).connect(out)
        break
      }
      // ---- bass
      case 'round': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.008, peak: v * 0.8, tau: 1.2, sus: 0, rel: 0.1 })
        this.osc('round', f, t, stop).connect(amp).connect(out)
        break
      }
      case 'upright': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.004, peak: v * 1.1, tau: 0.75, sus: 0, rel: 0.07 })
        const o = this.osc('upright', f * 1.012, t, stop)
        o.frequency.setTargetAtTime(f, t, 0.02)
        const lp = this.filter('lowpass', f * 7, 0.8)
        lp.frequency.setTargetAtTime(f * 2.2, t, 0.12)
        o.connect(lp).connect(amp).connect(out)
        break
      }
      case '808': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.9, tau: 2.0, sus: 0.35, rel: 0.08 })
        const o = this.osc('sine', f * 1.6, t, stop)
        o.frequency.setTargetAtTime(f, t, 0.02)
        if (ev.slide !== undefined) o.frequency.setTargetAtTime(mtof(ev.slide), Math.max(t + 0.1, t + d - 0.18), 0.05)
        o.connect(amp).connect(out)
        break
      }
      case 'synth': {
        const amp = this.gain(0)
        const stop = this.env(amp.gain, t, d, { a: 0.005, peak: v * 0.5, tau: 0.5, sus: 0.55, rel: 0.07 })
        const lp = this.filter('lowpass', f * 5, 3)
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
        const a = kind === 'strings' ? 0.5 : kind === 'choir' ? 1.2 : 0.9
        const off = Math.max(t + d, t + a)
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(v * 0.12, t + a)
        amp.gain.setTargetAtTime(0, off, 0.45)
        const stop = off + 2.2
        const lp = this.filter('lowpass', kind === 'choir' ? 1000 : kind === 'strings' ? 1600 : 1900, kind === 'choir' ? 2 : 0.6)
        const type = kind === 'warm' ? 'pad' : kind === 'strings' ? 'sawtooth' : 'triangle'
        for (const det of [-8, 0, 9]) this.osc(type, f, t, stop, det).connect(lp)
        lp.connect(amp).connect(out)
        break
      }
      case 'pad:none':
      case 'none':
        break
    }
  }
}
