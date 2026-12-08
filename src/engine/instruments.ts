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
        this.lbBell(ev, out)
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
      case 'flute':
        this.lbFlute(ev, out)
        break
      case 'whistle':
        this.lbWhistle(ev, out)
        break
      case 'softsaw':
        this.lbSoftsaw(ev, out)
        break
      // ---- bass
      case 'round':
        this.lbRound(ev, out)
        break
      case 'upright':
        this.lbUpright(ev, out)
        break
      case '808':
        this.lb808(ev, out)
        break
      case 'synth':
        this.lbSynthBass(ev, out)
        break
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
      case 'kalimba':
        this.lbKalimba(ev, out)
        break
      // ---- new leads
      case 'distlead':
        this.lbDistlead(ev, out)
        break
      case 'supersaw':
        this.lbSupersaw(ev, out)
        break
      case 'brass':
        this.lbBrass(ev, out)
        break
      case 'melodica':
        this.lbMelodica(ev, out)
        break
      case 'vox':
        this.lbVox(ev, out)
        break
      case 'chiplead':
        this.lbChiplead(ev, out)
        break
      case 'sax':
        this.lbSax(ev, out)
        break
      // ---- new basses
      case 'acid':
        this.lbAcid(ev, out)
        break
      case 'reese':
        this.lbReese(ev, out)
        break
      case 'pick':
        this.lbPickBass(ev, out)
        break
      case 'slap':
        this.lbSlap(ev, out)
        break
      case 'chipbass':
        this.lbChipbass(ev, out)
        break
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
      case 'shakuhachi':
        this.lbShakuhachi(ev, out)
        break
      case 'dxbass':
        this.lbDxbass(ev, out)
        break
      case 'logdrum':
        this.lbLogdrum(ev, out)
        break
      // ---- afrobeat voices
      case 'mutegtr': {
        // single-coil played with the palm resting on the bridge: a dry, nasal
        // plucked string that is choked within a tenth of a second (longer notes ring a bit)
        const buf = this.buf(`ksm${m}`, ksPluck(m, this.sr, 'muted'))
        const src = ctx.createBufferSource()
        src.buffer = buf
        const amp = this.gain(0)
        const off = Math.max(t + d, t + 0.03)
        const choke = (d > 0.25 ? 0.16 : 0.05) * dk + 0.02
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(v * 1.2, t + 0.006)
        amp.gain.setTargetAtTime(0, t + 0.006, choke)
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

  // ====================================================================
  // Lead and bass voices: articulation (slurs, scoops, falls, bends,
  // breath, pick/finger transients), dynamics that change the tone, and
  // per-song flavors picked by Timbre.variant. Helpers here are `lb*`;
  // per-note humanization is hashed from absolute time + pitch.
  // ====================================================================

  /** deterministic 0..1 hash of a note (absolute time, pitch, salt) */
  private lbHash(t: number, m: number, k = 0): number {
    const x = Math.sin((t + this.toff) * 91.7311 + m * 12.9898 + k * 78.233) * 43758.5453
    return x - Math.floor(x)
  }

  /** which of `n` flavors of the instrument this song uses (middle one by default) */
  private lbPick(n: number): number {
    return Math.min(n - 1, Math.max(0, Math.floor((this.tn.variant ?? 0.5) * n)))
  }

  /**
   * Monophonic line tracking: returns the previous note's pitch when this note
   * follows it with (almost) no gap and a modest interval, i.e. a slur, else 0.
   */
  private lbSlur(key: string, t: number, d: number, f: number, gap = 0.07, maxRatio = 1.7): number {
    const at = t + this.toff
    const pf = this.glide.get(key)
    const pe = this.glide.get(key + '@end')
    this.glide.set(key, f)
    this.glide.set(key + '@end', at + d)
    if (!pf || pe === undefined || pf === f) return 0
    const g = at - pe
    return g < gap && g > -0.25 && Math.max(pf / f, f / pf) < maxRatio ? pf : 0
  }

  private lbOsc(name: string, f: number, t: number, stop: number, detune = 0): OscillatorNode {
    const mine = name in LB_WAVES
    const o = this.osc(mine ? 'sine' : name, f, t, stop, detune)
    if (mine) {
      let w = this.waves.get('lb:' + name)
      if (!w) {
        const [re, im] = LB_WAVES[name]()
        w = this.ctx.createPeriodicWave(re, im)
        this.waves.set('lb:' + name, w)
      }
      o.setPeriodicWave(w)
    }
    return o
  }

  /** looping noise source (deterministic offset into the shared buffer) */
  private lbNoise(t: number, stop: number, salt: number): AudioBufferSourceNode {
    const nz = this.ctx.createBufferSource()
    nz.buffer = this.noiseBuf
    nz.loop = true
    nz.start(t, (salt * 0.137) % 1.5)
    nz.stop(stop)
    if (stop > this.curEnd) this.curEnd = stop
    return nz
  }

  /** burst to `peak` at the onset, settle to `sus` (time constant `tau`), release at `off` */
  private lbBurst(p: AudioParam, t: number, off: number, peak: number, sus: number, tau: number, rel: number) {
    p.setValueAtTime(0, t)
    p.linearRampToValueAtTime(peak, t + 0.004)
    p.setTargetAtTime(sus, t + 0.004, tau)
    p.setTargetAtTime(0, Math.max(off, t + 0.005), rel)
  }

  /** a delayed vibrato LFO (Hz depth) that can drive several params */
  private lbVib(t: number, stop: number, rate: number, depth: number, delay: number): GainNode {
    const l = this.osc('sine', rate, t, stop)
    const g = this.gain(0)
    g.gain.setValueAtTime(0, t + delay * 0.3)
    g.gain.linearRampToValueAtTime(depth, t + delay)
    l.connect(g)
    return g
  }

  private lbClamp(f: number) {
    return Math.min(f, this.sr * 0.45)
  }

  // ---------------------------------------------------------------- leads

  /** variants: 0 alto flute (dark, airy), 1 concert flute, 2 pan flute (chiffy, stopped pipe) */
  private lbFlute({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const vr = this.lbPick(3)
    const from = this.lbSlur('lb:flute', t, d, f)
    const h = this.lbHash(t, m)
    // blown harder, the flute overblows: more upper harmonics on loud notes
    const dyn = v * (0.75 + 0.5 * T.bright)
    const wave = vr === 2 ? 'panflute' : vr === 0 ? (dyn > 0.8 ? 'flute' : 'flute-') : dyn > 0.72 ? 'flute+' : dyn < 0.5 ? 'flute-' : 'flute'
    const amp = this.gain(0)
    const a = from ? 0.025 : vr === 2 ? 0.03 : 0.06
    const stop = this.env(amp.gain, t, d, { a, peak: v * 0.5, tau: 0.5, sus: 0.85, rel: vr === 2 ? 0.1 : 0.14 })
    const o = this.lbOsc(wave, f, t, stop, (h - 0.5) * 6)
    o.frequency.setValueAtTime(from || f * 0.993, t)
    o.frequency.setTargetAtTime(f, t, from ? 0.012 : 0.03)
    if (d > 0.3) this.vibrato(o.frequency, t, stop, vr === 0 ? 4.6 : 5 + 0.5 * h, f * (0.002 + 0.006 * T.detune) * (vr === 2 ? 0.4 : 1), Math.min(0.4, d * 0.5))
    o.connect(amp).connect(out)
    // breath: a chiff on tongued notes, then steady air (soft notes are airier)
    const nz = this.lbNoise(t, stop, m + 3 * vr)
    const bp = this.filter('bandpass', this.lbClamp(f * (from ? 2 : 4)), vr === 2 ? 0.9 : 1.2)
    bp.frequency.setTargetAtTime(this.lbClamp(f * 2), t, 0.03)
    const ng = this.gain(0)
    const air = v * (0.015 + 0.05 * T.character) * [2, 1, 1.4][vr] * (1.25 - 0.5 * v)
    this.lbBurst(ng.gain, t, t + d, from ? air : v * (vr === 2 ? 0.55 : 0.35), air, 0.025, 0.04)
    nz.connect(bp).connect(ng).connect(out)
  }

  /** variants: 0 breathy whistler, 1 clean whistler, 2 tin whistle (chiff, cuts) */
  private lbWhistle({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const vr = this.lbPick(3)
    const tin = vr === 2
    const from = this.lbSlur('lb:whistle', t, d, f, 0.09, 2.2)
    const h = this.lbHash(t, m)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: from ? 0.02 : tin ? 0.02 : 0.045, peak: v * 0.42, tau: 0.6, sus: 0.8, rel: tin ? 0.07 : 0.1 })
    const base = (h - 0.5) * 8
    const o = this.lbOsc(tin ? 'tinwhistle' : 'sine', f, t, stop, base)
    // whistlers slide between slurred notes and lip up into detached ones
    o.frequency.setValueAtTime(from || f * (tin ? 1 : 0.965), t)
    o.frequency.setTargetAtTime(f, t, from ? (tin ? 0.008 : 0.035) : 0.025)
    if (tin && !from && d > 0.2 && h < 0.3) {
      // a "cut": grace note a tone above
      o.detune.setValueAtTime(base + 200, t)
      o.detune.setValueAtTime(base, t + 0.035)
    }
    if (d > 0.25) this.vibrato(o.frequency, t, stop, vr === 0 ? 5 : 5.6, f * (vr === 0 ? 0.009 : tin ? 0.004 : 0.007), 0.25)
    o.connect(amp).connect(out)
    if (vr !== 1 || T.character > 0.5) {
      // air past the lips / the fipple: narrow noise near the pitch, more at the onset
      const nz = this.lbNoise(t, stop, m + 7)
      const bp = this.filter('bandpass', this.lbClamp(f * (tin ? 3 : 1)), tin ? 1.4 : 5)
      const ng = this.gain(0)
      const air = v * (vr === 0 ? 0.2 : tin ? 0.05 : 0.1)
      this.lbBurst(ng.gain, t, t + d, from ? air : air * (tin ? 6 : 2), air, 0.03, 0.04)
      nz.connect(bp).connect(ng).connect(out)
    }
  }

  /** variants: 0 hollow square, 1 soft saw, 2 two detuned saws */
  private lbSoftsaw({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const vr = this.lbPick(3)
    const dt = 2 + 14 * T.detune
    const from = this.lbSlur('softsaw', t, d, f, 0.2, 2.5)
    const amp = this.gain(0)
    const lvl = [0.62, 1, 0.75][vr]
    const stop = this.env(amp.gain, t, d, { a: from ? 0.015 : 0.03, peak: v * 0.5 * lvl, tau: 0.4, sus: 0.75, rel: 0.18 })
    const cut = Math.min(f * 3 * (0.55 + 0.9 * T.bright), 5000) * (0.75 + 0.5 * v)
    const lp = this.filter('lowpass', this.lbClamp(cut * (from ? 1.1 : 1.8)), 1 + 3 * T.character)
    lp.frequency.setTargetAtTime(cut, t + 0.01, 0.07 + 0.12 * T.decay)
    const oscs = vr === 2 ? [-dt * 0.6, dt * 0.6] : [0]
    const vib = d > 0.3 ? this.lbVib(t, stop, 5, f * 0.003, 0.35) : null
    for (const c of oscs) {
      const o = this.osc(vr === 0 ? 'square' : 'sawtooth', from || f, t, stop, c)
      if (from) o.frequency.setTargetAtTime(f, t, 0.025)
      vib?.connect(o.frequency)
      o.connect(lp)
    }
    lp.connect(amp).connect(out)
  }

  /** variants: 0 glockenspiel, 1 bell, 2 FM bell */
  private lbBell({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright
    const dk = 0.55 + 0.9 * T.decay
    const vr = this.lbPick(3)
    const vel = 0.6 + 0.8 * v // harder strikes ring brighter
    if (vr === 0) {
      this.sineStack(out, t, Math.max(d, 0.6), f, v * 0.5, [[1, 1, 0.9 * dk], [2.76, 0.4 * br * vel, 0.12], [5.4, 0.2 * br * vel, 0.05], [8.93, 0.1 * br * vel, 0.02]], 0.4)
      return
    }
    if (vr === 1) {
      this.sineStack(out, t, Math.max(d, 0.8), f, v * 0.45, [[1, 1, 1.2 * dk], [2.76, 0.3 * br * vel, 0.25], [5.4, 0.1 * br * vel, 0.08]], 0.5)
      return
    }
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, Math.max(d, 0.8), { a: 0.002, peak: v * 0.42, tau: 1.4 * dk, sus: 0, rel: 0.5 })
    const c = this.osc('sine', f, t, stop)
    const mo = this.osc('sine', f * 3.5, t, stop)
    const mg = this.gain(0)
    const I = (0.8 + 1.4 * v) * br
    mg.gain.setValueAtTime(I * f * 3.5, t)
    mg.gain.setTargetAtTime(I * f * 0.4, t, 0.35 * dk)
    mo.connect(mg).connect(c.frequency)
    c.connect(amp).connect(out)
  }

  /** variants: 0 soft box kalimba, 1 kalimba, 2 mbira (beating tines, buzzier) */
  private lbKalimba({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright
    const dk = 0.55 + 0.9 * T.decay
    const vr = this.lbPick(3)
    const vel = 0.6 + 0.8 * v
    const parts: [number, number, number][][] = [
      [[1, 1, 1.1 * dk], [3.0, 0.07 * br * vel, 0.12], [5.6, 0.08 * br * vel, 0.04]],
      [[1, 1, 0.9 * dk], [3.0, 0.12 * br * vel, 0.15], [5.6, 0.18 * br * vel, 0.05], [11.3, 0.05 * v, 0.006]],
      [[1, 0.9, 0.9 * dk], [1.004, 0.45, 0.6 * dk], [3.0, 0.14 * br * vel, 0.2], [6.3, 0.15 * br * vel, 0.06]],
    ]
    const end = this.sineStack(out, t, Math.max(d, 0.8), f, v * 0.55, parts[vr], 0.4)
    this.curEnd = Math.max(this.curEnd, end)
  }

  /** variants: 0 crunch, 1 lead (saw + square), 2 fuzz with octave feedback on long notes */
  private lbDistlead({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright
    const dt = 2 + 14 * T.detune
    const vr = this.lbPick(3)
    const from = this.lbSlur('distlead', t, d, f, 0.08, 1.35)
    const h = this.lbHash(t, m)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: from ? 0.003 : 0.006, peak: v * 0.3, tau: 1.5, sus: 0.85, rel: 0.08 })
    const lp = this.filter('lowpass', [2600, 3500, 2300][vr] * br, [0.9, 1.2, 2][vr])
    const vib = d > 0.3 ? this.lbVib(t, stop, 5.5, f * (0.006 + 0.01 * T.detune), Math.min(0.3, d * 0.5)) : null
    const base = (h - 0.5) * 6
    const voices: [OscillatorType, number, number][] = vr === 0 ? [['sawtooth', base, 1]] : [['sawtooth', base - dt * 0.4, 1], ['square', base + dt * 0.4, 0.5]]
    for (const [type, c, g] of voices) {
      const o = this.osc(type, from || f, t, stop, c)
      if (from) o.frequency.setTargetAtTime(f, t, Math.max(from / f, f / from) < 1.13 ? 0.005 : 0.025) // hammer-on vs slide
      else if (d > 0.45 && h < 0.3) {
        // bend up into the note from a half or whole step below
        o.detune.setValueAtTime(c - (h < 0.12 ? 200 : 100), t)
        o.detune.setTargetAtTime(c, t + 0.03, 0.06)
      } else {
        // the pick pushes the string sharp for a moment
        o.detune.setValueAtTime(c + 12, t)
        o.detune.setTargetAtTime(c, t, 0.01)
      }
      vib?.connect(o.frequency)
      if (g === 1) o.connect(lp)
      else o.connect(this.gain(g)).connect(lp)
    }
    if (vr === 2 && d > 0.7) {
      // sustained notes bloom into octave feedback
      const fb = this.osc('sine', f * 2, t + 0.3, stop)
      const fg = this.gain(0)
      fg.gain.setValueAtTime(0, t + 0.3)
      fg.gain.linearRampToValueAtTime(0.5 * v, t + d)
      vib?.connect(fb.frequency)
      fb.connect(fg).connect(lp)
    }
    lp.connect(amp).connect(out)
  }

  /** variants: 0 fat (3 saws + sub), 1 classic 5 saws, 2 plucky (4 saws, filter envelope) */
  private lbSupersaw({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const vr = this.lbPick(3)
    const amp = this.gain(0)
    const det = [[-1, 0, 1], [-1, -0.45, 0, 0.5, 1], [-1, -0.35, 0.3, 1]][vr]
    const peak = v * 0.16 * Math.sqrt(5 / det.length) * (vr === 0 ? 0.85 : 1)
    const stop = this.env(amp.gain, t, d, vr === 2 ? { a: 0.004, peak, tau: 0.3, sus: 0.6, rel: 0.25 } : { a: 0.02, peak, tau: 0.6, sus: 0.85, rel: 0.3 })
    const cut = (2500 + 4000 * T.bright) * (0.75 + 0.4 * v)
    const lp = this.filter('lowpass', this.lbClamp(cut * (vr === 2 ? 2.2 : 1.3)), vr === 2 ? 2 : 0.8)
    lp.frequency.setTargetAtTime(this.lbClamp(cut * (vr === 2 ? 0.8 : 1)), t + 0.005, vr === 2 ? 0.1 : 0.08)
    const spread = 10 + 25 * T.detune
    for (const k of det) this.osc('sawtooth', f, t, stop, k * spread).connect(lp)
    if (vr === 0) this.osc('square', f / 2, t, stop).connect(this.gain(0.4)).connect(lp)
    lp.connect(amp).connect(out)
  }

  /** variants: 0 harmon-muted trumpet, 1 trumpet, 2 flugelhorn (dark, soft attack) */
  private lbBrass({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const dt = 2 + 14 * T.detune
    const vr = this.lbPick(3)
    const from = this.lbSlur('lb:brass', t, d, f)
    const h = this.lbHash(t, m)
    const fall = d >= 0.55 && this.lbHash(t, m, 1) > 0.78
    const a = from ? 0.02 : vr === 2 ? 0.06 : 0.035
    const off = Math.max(t + d, t + a + 0.002)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a, peak: v * 0.32 * [2, 1, 0.95][vr], tau: 0.5, sus: 0.85, rel: fall ? 0.22 : 0.12 })
    const flt = this.filter(vr === 0 ? 'bandpass' : 'lowpass', f * 1.2, vr === 0 ? 1.6 : 1.2)
    if (vr === 0) {
      // harmon mute: a nasal band that "wah"s open on the attack
      flt.frequency.setValueAtTime(900, t)
      flt.frequency.setTargetAtTime(1300 + 700 * T.bright * (0.6 + 0.6 * v), t, 0.05)
    } else {
      // lip buzz: brightness overshoots on the attack, more the harder it's blown
      const k = vr === 2 ? 0.6 : 1
      flt.frequency.setValueAtTime(f * (from ? 2 : 1.2), t)
      flt.frequency.linearRampToValueAtTime(this.lbClamp(f * (3 + 4 * T.bright) * (0.5 + 0.8 * v) * k), t + (vr === 2 ? 0.09 : 0.05))
      flt.frequency.setTargetAtTime(this.lbClamp(f * (2 + 2.5 * T.bright) * (0.55 + 0.6 * v) * k), t + 0.07, 0.3)
    }
    const vib = d > 0.4 ? this.lbVib(t, stop, 5.3, f * 0.004, 0.35) : null
    const base = (h - 0.5) * 6
    for (const c of [-dt * 0.3 + base, dt * 0.3 + base]) {
      const o = this.osc('sawtooth', from || f, t, stop, c)
      if (from) o.frequency.setTargetAtTime(f, t, 0.012)
      else {
        // the lips find the note from below
        o.detune.setValueAtTime(c - (25 + 40 * (1 - v)) * (vr === 2 ? 1.4 : 1), t)
        o.detune.setTargetAtTime(c, t, 0.02)
      }
      if (fall) o.detune.setTargetAtTime(c - 450, off - 0.04, 0.09)
      vib?.connect(o.frequency)
      o.connect(flt)
    }
    flt.connect(amp).connect(out)
  }

  /** variants: 0 accordion (two beating reeds), 1 melodica, 2 harmonica (bends, hand wah) */
  private lbMelodica({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright
    const dt = 2 + 14 * T.detune
    const vr = this.lbPick(3)
    const from = this.lbSlur('lb:melodica', t, d, f)
    const h = this.lbHash(t, m)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: from ? 0.012 : vr === 2 ? 0.03 : 0.025, peak: v * 0.55 * (vr === 0 ? 0.75 : vr === 2 ? 1.05 : 1), tau: 0.6, sus: 0.9, rel: 0.08 })
    const lp = this.filter('lowpass', this.lbClamp(2600 * br * (0.7 + 0.5 * v)), 1)
    const base = (h - 0.5) * 6
    const reeds = vr === 0 ? [base - dt * 0.8, base + dt * 0.8 + 4] : [base]
    const vib = vr === 1 && d > 0.3 ? this.lbVib(t, stop, 4.8, f * (0.002 + 0.004 * T.detune), 0.3) : null
    for (const c of reeds) {
      const o = this.lbOsc(vr === 2 ? 'harmonica' : 'melodica', f, t, stop, c)
      if (vr === 2 && !from && d > 0.3 && h < 0.35) {
        // a blues bend up into the note
        o.detune.setValueAtTime(c - 150, t)
        o.detune.setTargetAtTime(c, t + 0.02, 0.05)
      } else if (!from) {
        // the reed speaks a touch flat
        o.detune.setValueAtTime(c - 12, t)
        o.detune.setTargetAtTime(c, t, 0.02)
      }
      vib?.connect(o.frequency)
      o.connect(lp)
    }
    if (vr === 2 && d > 0.35) this.lbVib(t, stop, 5.5, 900 * br, 0.3).connect(lp.frequency)
    lp.connect(amp).connect(out)
  }

  /** variants: 0 duty sweep (50% blip into thin pulse), 1 pulse, 2 square with portamento */
  private lbChiplead({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const vr = this.lbPick(3)
    const from = vr === 2 ? this.lbSlur('lb:chiplead', t, d, f, 0.12, 2.2) : 0
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.38 * (vr === 2 ? 0.42 : 1), tau: 0.6, sus: 0.8, rel: 0.02 })
    const duty = T.character > 0.5 ? 'pulse25' : 'pulse12'
    if (vr === 0) this.osc('pulse50', f, t, Math.min(t + 0.035, stop)).connect(amp)
    const o = this.osc(vr === 2 ? 'pulse50' : duty, from || f, vr === 0 ? t + 0.035 : t, stop)
    if (from) o.frequency.setTargetAtTime(f, t, 0.03)
    if (d > 0.2) this.vibrato(o.frequency, t, stop, 6, f * 0.012, vr === 2 ? 0.3 : 0.18)
    o.connect(amp).connect(out)
  }

  /** variants: 0 breathy subtone, 1 alto, 2 tenor with growl */
  private lbSax({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright
    const vr = this.lbPick(3)
    const from = this.lbSlur('lb:sax', t, d, f)
    const h = this.lbHash(t, m)
    const h2 = this.lbHash(t, m, 1)
    const fall = d >= 0.5 && h2 > 0.8
    const a = from ? 0.02 : vr === 0 ? 0.06 : 0.035
    const off = Math.max(t + d, t + a + 0.002)
    const amp = this.gain(0)
    const peak = v * 0.34 * [1, 1, 0.88][vr]
    const stop = this.env(amp.gain, t, d, { a, peak, tau: 0.5, sus: 0.85, rel: fall ? 0.2 : 0.1 })
    const base = (h - 0.5) * 8
    const o = this.osc('sawtooth', from || f, t, stop, base)
    if (from) o.frequency.setTargetAtTime(f, t, 0.015)
    else {
      // scoop up into detached notes
      o.detune.setValueAtTime(base - (vr === 2 ? 70 : 40) - 60 * h2, t)
      o.detune.setTargetAtTime(base, t, 0.04)
    }
    if (fall) o.detune.setTargetAtTime(base - 350, off - 0.03, 0.08)
    if (d > 0.35) this.vibrato(o.frequency, t, stop, vr === 2 ? 4.6 : 5, f * 0.006, Math.min(0.3, d * 0.5))
    // blown harder, the reed opens up
    const cut = this.lbClamp(f * (1.2 + 5.5 * v) * br * [0.6, 1, 0.85][vr])
    const lp = this.filter('lowpass', cut * 0.6, vr === 0 ? 0.9 : 2)
    lp.frequency.setValueAtTime(cut * 0.6, t)
    lp.frequency.linearRampToValueAtTime(cut, t + 0.05)
    const pk = this.filter('peaking', [1100, 1500, 950][vr], 1.5)
    pk.gain.value = vr === 0 ? 4 : 6
    o.connect(lp).connect(pk).connect(amp).connect(out)
    if (vr === 2 && v > 0.7 && d > 0.2) {
      // growl: the player hums into the horn, a rough flutter on loud notes
      const lfo = this.osc('sine', 26 + 8 * h, t, stop)
      const lg = this.gain(0)
      this.env(lg.gain, t, d, { a: 0.08, peak: peak * 0.4 * (v - 0.6) * 2.5, tau: 0.5, sus: 0.85, rel: 0.05 })
      lfo.connect(lg).connect(amp.gain)
    }
    // breath: soft notes are airy, every tongued note a little rasp
    const nz = this.lbNoise(t, stop, m + 11)
    const bp = this.filter('bandpass', vr === 2 ? 1800 : 2600, 1)
    const ng = this.gain(0)
    const air = v * 0.035 * [3, 1, 1.2][vr] * (1.3 - 0.6 * v)
    this.lbBurst(ng.gain, t, off, from ? air : air + v * 0.06, air, 0.06, 0.04)
    nz.connect(bp).connect(ng).connect(out)
  }

  /** wordless vocal; variants: 0 lower, darker voice, 1 voice, 2 airy, breathy voice */
  private lbVox({ t, d, v, m }: NoteEv, out: AudioNode) {
    // glottal source through three formant band-passes, gliding between two
    // vowels ("oo-ah"); slurred notes glide, detached ones scoop up a little
    const f = mtof(m)
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright
    const vr = this.lbPick(3)
    const from = this.lbSlur('lb:vox', t, d, f, 0.07, 1.6)
    const fs = [0.86, 1, 1.1][vr]
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: Math.min(0.035, 0.1 * d + 0.006), peak: v * 1.1 * (vr === 2 ? 1.15 : 1), tau: 0.6, sus: 0.8, rel: d < 0.3 ? 0.06 : 0.14 })
    const o = this.osc('glottal', from || f * 0.95, t, stop)
    o.frequency.setTargetAtTime(f, t, from ? 0.03 : 0.035)
    this.vibrato(o.frequency, t, stop, 5.3, f * (0.006 + 0.006 * T.detune), 0.28)
    const h = Math.abs(Math.sin(m * 12.9898 + (t + this.toff) * 78.233) * 43758.5453) % 1
    // character picks the "word": low = oo/o (soft), high = ah/eh (open)
    const pool = T.character < 0.5 ? [2, 1, 4, 1] : [0, 4, 3, 1]
    const v1 = VOWELS[pool[Math.floor(h * 4)]]
    const v2 = VOWELS[pool[Math.floor(h * 17) % 4]]
    const glide = Math.min(d * 0.8, 0.5)
    const sum = this.gain(1)
    for (let k = 0; k < 3; k++) {
      const bp = this.filter('bandpass', v1.f[k] * fs, [7, 9, 11][k])
      bp.frequency.setValueAtTime(v1.f[k] * fs, t + 0.03)
      bp.frequency.linearRampToValueAtTime(v2.f[k] * fs, t + 0.03 + glide)
      const g = this.gain(v1.a[k] * (k === 2 ? br : 1))
      g.gain.setValueAtTime(v1.a[k] * (k === 2 ? br : 1), t + 0.03)
      g.gain.linearRampToValueAtTime(v2.a[k] * (k === 2 ? br : 1), t + 0.03 + glide)
      o.connect(bp).connect(g).connect(sum)
    }
    sum.connect(amp).connect(out)
    // breath
    const nz = this.lbNoise(t, stop, m * 1.26)
    const nb = this.filter('bandpass', 3200 * fs, 0.8)
    const ng = this.gain(0)
    this.env(ng.gain, t, d, { a: 0.02, peak: v * 0.025 * [1, 1, 3][vr], tau: 0.08, sus: [0.2, 0.2, 0.5][vr], rel: 0.1 })
    nz.connect(nb).connect(ng).connect(out)
  }

  /** variants: 0 breathy (strong muraiki), 1 shakuhachi, 2 cleaner, brighter bamboo */
  private lbShakuhachi({ t, d, v, m }: NoteEv, out: AudioNode) {
    // a "meri" scoop up into detached notes (slurred ones glide), breath noise that
    // is as much the sound as the tone, a chiff on attack and a late, deepening vibrato
    const f = mtof(m)
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright
    const vr = this.lbPick(3)
    const from = this.lbSlur('lb:shaku', t, d, f, 0.08, 1.6)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: from ? 0.04 : 0.09, peak: v * 0.42, tau: 0.8, sus: 0.9, rel: 0.18 })
    const o = this.osc('shaku', from || f * 0.96, t, stop)
    o.frequency.setTargetAtTime(f, t + (from ? 0 : 0.02), from ? 0.03 : 0.06)
    if (d > 0.4) this.vibrato(o.frequency, t, stop, 4.6, f * (0.006 + 0.008 * T.character), Math.min(0.9, d * 0.6))
    const lp = this.filter('lowpass', f * (3 + 3 * T.bright) * (vr === 2 ? 1.4 : 1), 0.7)
    o.connect(lp).connect(amp).connect(out)
    const nz = this.lbNoise(t, stop, m * 1.39)
    const bp = this.filter('bandpass', Math.min(f * 2, 4000), 1.3)
    const nlp = this.filter('lowpass', Math.min(f * 4, 6000), 0.7)
    const ng = this.gain(0)
    // muraiki: loud detached notes start with an explosive gust of air
    const gust = !from && v > 0.75 ? 1.8 : 1
    const k = [1.6, 1, 0.6][vr]
    this.env(ng.gain, t, d, { a: 0.015, peak: v * 0.3 * br * k * gust, tau: 0.09, sus: (0.3 + 0.2 * T.character) / gust, rel: 0.15 })
    nz.connect(bp).connect(nlp).connect(ng).connect(out)
  }

  // ----------------------------------------------------------------- basses

  /** variants: 0 finger electric (plucky), 1 round, 2 deep sub */
  private lbRound({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright
    const dk = 0.55 + 0.9 * T.decay
    const vr = this.lbPick(3)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: vr === 0 ? 0.004 : 0.008, peak: v * 0.8 * (vr === 0 ? 1.05 : 1), tau: 1.2 * dk, sus: 0, rel: 0.1 })
    const o = this.lbOsc(vr === 0 ? 'fingerbass' : vr === 2 ? 'subbass' : v > 0.85 ? 'round+' : 'round', f * (1 + 0.004 + 0.006 * v), t, stop)
    o.frequency.setTargetAtTime(f, t, 0.02)
    if (vr === 0) {
      const lp = this.filter('lowpass', this.lbClamp(f * (4 + 5 * v) * br), 0.9)
      lp.frequency.setTargetAtTime(f * 2.2, t, 0.1 * dk)
      o.connect(lp).connect(amp)
    } else o.connect(amp)
    amp.connect(out)
  }

  /** variants: 0 gut strings (thumpy, short), 1 upright, 2 steel strings (long, growly) */
  private lbUpright({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright
    const vr = this.lbPick(3)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.004, peak: v * 1.1 * [1.05, 1, 0.92][vr], tau: [0.5, 0.75, 1.05][vr] * (0.8 + 0.4 * T.decay), sus: 0, rel: 0.07 })
    // a harder pluck stretches the string further: the pitch drops a little more
    const o = this.osc('upright', f * (1.006 + 0.014 * v), t, stop)
    o.frequency.setTargetAtTime(f, t, 0.025)
    const lp = this.filter('lowpass', this.lbClamp(f * (4.5 + 4 * v) * br * [0.8, 1, 1.25][vr]), [1.2, 0.8, 1][vr])
    lp.frequency.setTargetAtTime(f * [1.8, 2.2, 2.8][vr], t, [0.08, 0.12, 0.2][vr])
    o.connect(lp).connect(amp).connect(out)
    // finger thump: a short knock of low noise from the fingertip and the body
    const nz = this.lbNoise(t, t + 0.09, m * 2.1)
    const tl = this.filter('lowpass', vr === 0 ? 260 : 360, 1)
    const tg = this.gain(0)
    tg.gain.setValueAtTime(0, t)
    tg.gain.linearRampToValueAtTime(v * 0.9 * [1.4, 1, 0.7][vr], t + 0.003)
    tg.gain.setTargetAtTime(0, t + 0.003, 0.014)
    nz.connect(tl).connect(tg).connect(out)
  }

  /** variants: 0 clean long sub, 1 punchy (click + pitch drop), 2 saturated with long glides */
  private lb808(ev: NoteEv, out: AudioNode) {
    const { t, d, v, m } = ev
    const f = mtof(m)
    const T = this.tn
    const dk = 0.55 + 0.9 * T.decay
    const vr = this.lbPick(3)
    const from = vr === 2 ? this.lbSlur('lb:808', t, d, f, 0.05, 2.2) : 0
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.9 * (vr === 2 ? 0.85 : 1), tau: [2.6, 2.0, 2.2][vr] * dk, sus: 0.35, rel: 0.08 })
    const o = this.lbOsc(vr === 2 ? 'sat808' : 'sine', from || f * [1.3, 1.9, 1.6][vr], t, stop)
    o.frequency.setTargetAtTime(f, t, from ? 0.05 : [0.025, 0.016, 0.02][vr])
    if (ev.slide !== undefined) {
      const s0 = vr === 2 ? Math.max(t + 0.1, t + d * 0.45) : Math.max(t + 0.1, t + d - 0.18)
      o.frequency.setTargetAtTime(mtof(ev.slide), s0, vr === 2 ? 0.12 : 0.05)
    }
    if (vr === 2) {
      // the dirt fades with the note
      const lp = this.filter('lowpass', this.lbClamp(f * 10), 0.7)
      lp.frequency.setTargetAtTime(f * 3, t, 0.25 * dk)
      o.connect(lp).connect(amp)
    } else o.connect(amp)
    amp.connect(out)
    if (vr === 1) {
      const ck = this.osc('triangle', 1400, t, t + 0.03)
      const cg = this.gain(0)
      cg.gain.setValueAtTime(v * 0.5, t)
      cg.gain.setTargetAtTime(0, t, 0.003)
      ck.connect(cg).connect(out)
    }
  }

  /** variants: 0 square + sub, 1 saw + sub, 2 two detuned saws */
  private lbSynthBass({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright
    const dt = 2 + 14 * T.detune
    const vr = this.lbPick(3)
    const from = this.lbSlur('lb:synth', t, d, f, 0.03, 2.1)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.005, peak: v * 0.5 * [0.7, 1, 1.12][vr], tau: 0.5, sus: 0.55, rel: 0.07 })
    // the filter envelope digs in harder on accented notes; slurred notes don't retrigger it
    const lp = this.filter('lowpass', this.lbClamp(f * (from ? 2.4 : 3.5 + 3 * v) * br), 1 + 4 * T.character)
    lp.frequency.setTargetAtTime(f * 1.8, t, 0.1 + 0.1 * T.decay)
    const oscs: [string, number, number][] = vr === 0 ? [['square', 0, 1], ['sine', 0, 0.6]] : vr === 1 ? [['sawtooth', 0, 1], ['sine', 0, 0.6]] : [['sawtooth', -dt * 0.8, 0.7], ['sawtooth', dt * 0.8, 0.7], ['sine', 0, 0.4]]
    for (const [type, c, g] of oscs) {
      const o = this.osc(type, from || f, t, stop, c)
      if (from) o.frequency.setTargetAtTime(f, t, 0.03)
      if (type === 'sine') o.connect(this.gain(g)).connect(amp)
      else if (g === 1) o.connect(lp)
      else o.connect(this.gain(g)).connect(lp)
    }
    lp.connect(amp).connect(out)
  }

  /** variants: 0 squelchy (high resonance, deep envelope), 1 classic 303, 2 rubbery (darker, softer) */
  private lbAcid(ev: NoteEv, out: AudioNode) {
    const { t, d, v, m } = ev
    const f = mtof(m)
    const T = this.tn
    const vr = this.lbPick(3)
    const acc = !!ev.acc
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.003, peak: v * (acc ? 0.5 : 0.36) * [0.9, 1, 0.65][vr], tau: 0.5, sus: 0.8, rel: 0.02 })
    const prev = this.glide.get('acid')
    const slid = !!(ev.glide && prev)
    const o = this.osc(T.character > (vr === 2 ? 0.4 : 0.65) ? 'square' : 'sawtooth', slid ? prev! : f, t, stop)
    if (slid) o.frequency.setTargetAtTime(f, t, 0.035)
    this.glide.set('acid', f)
    const cut = ev.cut ?? 0.4
    const base = 120 + cut * cut * 3200
    // slides don't retrigger the envelope; accents snap harder
    const env = slid ? 1.3 : (acc ? 5 : 3) * [1.4, 1, 0.7][vr]
    const lp = this.filter('lowpass', this.lbClamp(base * env), [14 + 8 * T.bright, 9 + 10 * T.bright, 5 + 5 * T.bright][vr])
    lp.frequency.setTargetAtTime(base, t, (0.06 + 0.2 * T.decay) * [1.5, 1, 0.8][vr] * (acc ? 0.75 : 1))
    o.connect(lp).connect(amp).connect(out)
  }

  /** variants: 0 static, 1 slowly moving filter, 2 three saws, wider, moving */
  private lbReese({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const vr = this.lbPick(3)
    const from = this.lbSlur('lb:reese', t, d, f, 0.06, 1.6)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.012, peak: v * 0.4 * (vr === 2 ? 0.9 : 1), tau: 2, sus: 0.9, rel: 0.1 })
    const fc = 350 + 900 * T.bright
    const lp = this.filter('lowpass', fc, vr === 2 ? 2 : 1.4)
    const spread = 12 + 22 * T.detune
    const oscs: [string, number, number, AudioNode][] = [['sawtooth', -spread, 1, lp], ['sawtooth', spread, 1, lp], ['sine', 0, 0.8, amp]]
    if (vr === 2) oscs.push(['sawtooth', spread * 0.15, 0.7, lp])
    for (const [type, c, g, to] of oscs) {
      const o = this.osc(type, from || f, t, stop, c)
      if (from) o.frequency.setTargetAtTime(f, t, 0.05)
      if (g === 1) o.connect(to)
      else o.connect(this.gain(g)).connect(to)
    }
    if (vr > 0 && d > 0.5) this.lbVib(t, stop, 0.25 + 0.5 * this.lbHash(t, m), fc * 0.45, 0.2).connect(lp.frequency)
    lp.connect(amp)
    amp.connect(out)
  }

  /** variants: 0 flatwounds (dark, round), 1 roundwounds with pick click, 2 palm-muted */
  private lbPickBass({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright
    const dk = 0.55 + 0.9 * T.decay
    const vr = this.lbPick(3)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, vr === 2 ? Math.min(d, 0.3) : d, { a: 0.003, peak: v * 0.55 * [0.8, 1, 1.4][vr], tau: [0.6, 0.5, 0.16][vr] * dk, sus: [0.4, 0.35, 0.1][vr], rel: 0.05 })
    // the pick: a bright edge that closes within a few ms, then the string's own decay
    const tone = [0.5, 1, 0.7][vr]
    const lp = this.filter('lowpass', this.lbClamp(f * 45 * tone * (0.5 + 0.6 * v)), 0.9)
    lp.frequency.setTargetAtTime(this.lbClamp(f * 12 * br * (0.6 + 0.6 * v) * tone), t, 0.006)
    lp.frequency.setTargetAtTime(f * 3 * [0.8, 1, 0.9][vr], t + 0.02, 0.15)
    const saw = this.osc('sawtooth', f, t, stop, 8)
    saw.detune.setTargetAtTime(0, t, 0.012)
    saw.connect(lp)
    this.osc('sine', f, t, stop).connect(this.gain(vr === 0 ? 1 : 0.7)).connect(lp)
    lp.connect(amp).connect(out)
  }

  /** thumb vs pop; variants: 0 warm, 1 classic, 2 bright 80s */
  private lbSlap({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright
    const dk = 0.55 + 0.9 * T.decay
    const vr = this.lbPick(3)
    const pop = v > 0.85
    const ghost = v < 0.5
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.8 * (vr === 2 ? 1.1 : 1), tau: ghost ? 0.06 : 0.35 * dk * (pop ? 0.8 : 1), sus: ghost ? 0 : 0.2, rel: 0.04 })
    const o = this.osc(vr === 2 ? 'sawtooth' : 'upright', f, t, stop)
    if (pop) {
      // popped string snaps back against the frets, briefly sharp
      o.detune.setValueAtTime(35, t)
      o.detune.setTargetAtTime(0, t, 0.01)
    } else {
      o.frequency.setValueAtTime(f * 1.008, t)
      o.frequency.setTargetAtTime(f, t, 0.015)
    }
    const k = [0.8, 1, 1.2][vr]
    const lp = this.filter('lowpass', this.lbClamp(f * (pop ? 30 : 16) * br * k), [1.2, 1.5, 3][vr])
    lp.frequency.setTargetAtTime(f * (pop ? 4 : 3) * k, t, pop ? 0.07 : 0.05)
    o.connect(lp).connect(amp).connect(out)
    // fret click: the string hitting the frets (sharper on pops)
    const nz = this.lbNoise(t, t + 0.05, m * 1.7)
    const hp = this.filter('highpass', pop ? 2500 : 1800, 0.8)
    const cg = this.gain(0)
    cg.gain.setValueAtTime(v * (pop ? 0.35 : 0.18), t)
    cg.gain.setTargetAtTime(0, t, pop ? 0.008 : 0.005)
    nz.connect(hp).connect(cg).connect(out)
  }

  /** variants: 0 smooth triangle, 1 NES 4-bit triangle, 2 pulse bass */
  private lbChipbass({ t, d, v, m }: NoteEv, out: AudioNode) {
    const f = mtof(m)
    const vr = this.lbPick(3)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.001, peak: v * 0.7 * [1, 1, 0.6][vr], tau: 3, sus: 0.9, rel: 0.02 })
    if (vr === 2) {
      const lp = this.filter('lowpass', this.lbClamp(f * 6), 0.7)
      this.osc('pulse50', f, t, stop).connect(lp).connect(amp)
    } else this.lbOsc(vr === 0 ? 'triangle' : 'tri4', f, t, stop).connect(amp)
    amp.connect(out)
  }

  /** variants: 0 hollow (1:2 FM), 1 classic (1:1), 2 metallic pluck (1:3) */
  private lbDxbass({ t, d, v, m }: NoteEv, out: AudioNode) {
    // 80s FM bass: a modulator whose index snaps shut (bright pluck, round tail) over a sine sub
    const f = mtof(m)
    const T = this.tn
    const br = 0.55 + 0.9 * T.bright
    const dk = 0.55 + 0.9 * T.decay
    const vr = this.lbPick(3)
    const ratio = [2, 1, 3][vr]
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.6, tau: 0.45 * dk, sus: 0.45, rel: 0.05 })
    const c = this.osc('sine', f, t, stop)
    const mo = this.osc('sine', f * ratio, t, stop)
    const mg = this.gain(0)
    const I = (1.2 + 2.4 * v) * br * [1.1, 1, 0.8][vr]
    mg.gain.setValueAtTime(I * f * ratio, t)
    mg.gain.setTargetAtTime(I * f * ratio * 0.18, t, (0.06 + 0.06 * T.decay) * (vr === 2 ? 0.6 : 1))
    mo.connect(mg).connect(c.frequency)
    c.connect(amp)
    this.osc('sine', f, t, stop).connect(this.gain(0.5)).connect(amp)
    amp.connect(out)
  }

  /** amapiano log drum; variants: 0 woody, 1 classic, 2 nasal */
  private lbLogdrum(ev: NoteEv, out: AudioNode) {
    // a pitched, knocking hit: fast downward pitch blip, a nasal square layer
    // whose filter snaps shut, gliding into the next note
    const { t, d, v, m } = ev
    const f = mtof(m)
    const T = this.tn
    const dk = 0.55 + 0.9 * T.decay
    const vr = this.lbPick(3)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.75 * [1.05, 1, 0.92][vr], tau: 0.32 * dk, sus: 0.18, rel: 0.07 })
    const target = ev.slide !== undefined ? mtof(ev.slide) : 0
    const sl = Math.max(t + 0.06, t + d - 0.14)
    const o = this.osc('sine', f * 1.9, t, stop)
    o.frequency.setTargetAtTime(f, t, 0.012)
    const sq = this.osc('square', f * 1.9, t, stop)
    sq.frequency.setTargetAtTime(f, t, 0.012)
    if (target) for (const x of [o, sq]) x.frequency.setTargetAtTime(target, sl, 0.04)
    const lp = this.filter('lowpass', f * (6 + 6 * T.bright), (2 + 3 * T.character) * [0.7, 1, 1.5][vr])
    lp.frequency.setTargetAtTime(f * 1.6, t, 0.05)
    const sg = this.gain([0.18, 0.35, 0.5][vr])
    sq.connect(lp).connect(sg).connect(amp)
    o.connect(amp)
    amp.connect(out)
  }
}

// ---------------------------------------------------------------------------
// Wave tables for the lead and bass voices ([real, imag] Fourier series, built
// lazily, cached per context by Instruments.lbOsc).
type LbSeries = () => [Float32Array, Float32Array]
const lbSines =
  (h: number[]): LbSeries =>
  () => {
    const im = new Float32Array(h.length + 1)
    h.forEach((a, i) => (im[i + 1] = a))
    return [new Float32Array(h.length + 1), im]
  }
/** Fourier series of one period of `fn` (phase 0..1), first `n` harmonics */
const lbShape =
  (fn: (x: number) => number, n: number): LbSeries =>
  () => {
    const S = 2048
    const re = new Float32Array(n + 1)
    const im = new Float32Array(n + 1)
    for (let k = 1; k <= n; k++) {
      let a = 0
      let b = 0
      for (let i = 0; i < S; i++) {
        const y = fn(i / S)
        a += y * Math.cos((2 * Math.PI * k * i) / S)
        b += y * Math.sin((2 * Math.PI * k * i) / S)
      }
      re[k] = (2 * a) / S
      im[k] = (2 * b) / S
    }
    return [re, im]
  }
const LB_WAVES: Record<string, LbSeries> = {
  // flute by dynamics: soft = nearly pure, loud = overblown, more upper partials
  'flute-': lbSines([1, 0.1, 0.025, 0.008]),
  'flute+': lbSines([1, 0.42, 0.22, 0.11, 0.06, 0.035]),
  // stopped pipe: odd partials dominate
  panflute: lbSines([1, 0.03, 0.14, 0.01, 0.05, 0.005, 0.02]),
  tinwhistle: lbSines([1, 0.32, 0.12, 0.06, 0.03]),
  // free reed with the odd/even balance of a harmonica
  harmonica: lbSines([1, 0.75, 0.62, 0.38, 0.42, 0.22, 0.2, 0.12, 0.1, 0.06, 0.05]),
  'round+': lbSines([1, 0.36, 0.13, 0.05]),
  fingerbass: lbSines([1, 0.55, 0.3, 0.16, 0.09, 0.05, 0.03]),
  subbass: lbSines([1, 0.1, 0.03]),
  // a sine driven into tanh: odd harmonics, rounder than a square
  sat808: lbShape((x) => Math.tanh(2.5 * Math.sin(2 * Math.PI * x)) / Math.tanh(2.5), 15),
  // the NES triangle channel: 32 steps of a 4-bit staircase
  tri4: lbShape((x) => {
    const s = Math.floor(x * 32)
    return ((s < 16 ? 15 - s : s - 16) - 7.5) / 7.5
  }, 48),
}
