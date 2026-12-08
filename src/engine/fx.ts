// The master effects chain. Shared between the live player (realtime
// AudioContext, tweakable while playing) and the WAV exporter (rendered offline
// in chunks). All modulation sources are phase-addressable buffers so chunked
// offline renders line up seamlessly.
import { AMB_LEN, crushCurve, getAmbience, getIR, tanhCurve, type AmbienceId } from './samples'
import type { FxSettings } from './types'

const AMBIENCES: AmbienceId[] = ['vinyl', 'rain', 'fire', 'waves']

const lfoCache = new WeakMap<BaseAudioContext, Map<number, AudioBuffer>>()

function lfo(ctx: BaseAudioContext, freq: number, offset: number): AudioBufferSourceNode {
  let m = lfoCache.get(ctx)
  if (!m) lfoCache.set(ctx, (m = new Map()))
  let b = m.get(freq)
  const n = Math.round(ctx.sampleRate / freq)
  if (!b) {
    b = ctx.createBuffer(1, n, ctx.sampleRate)
    const d = b.getChannelData(0)
    for (let i = 0; i < n; i++) d[i] = Math.sin((2 * Math.PI * i) / n)
    m.set(freq, b)
  }
  const s = ctx.createBufferSource()
  s.buffer = b
  s.loop = true
  s.start(0, offset % b.duration)
  return s
}

export const muffleHz = (m: number) => 18000 * Math.pow(550 / 18000, m)

export class Master {
  readonly input: GainNode
  readonly output: GainNode
  private ctx: BaseAudioContext
  private wowG: GainNode
  private flutG: GainNode
  private satPre: GainNode
  private shaper: WaveShaperNode
  private satPost: GainNode
  private crushDry: GainNode
  private crushWet: GainNode
  private crusher: WaveShaperNode
  private lp: BiquadFilterNode
  private auto: BiquadFilterNode
  private autoDepth: GainNode
  private chorusG: GainNode
  private chorusDepth: GainNode[]
  private spaceG: GainNode
  private echo: DelayNode
  private echoFb: GainNode
  private echoG: GainNode
  private wSame: GainNode[]
  private wCross: GainNode[]
  private amb: Record<AmbienceId, GainNode>
  private vol: GainNode
  private fx: FxSettings
  private lastBits = -1
  private lastDrive = -1

  private realtime: boolean

  constructor(ctx: BaseAudioContext, fx: FxSettings, offset = 0) {
    this.ctx = ctx
    this.realtime = typeof AudioContext !== 'undefined' && ctx instanceof AudioContext
    this.fx = { ...fx }
    const g = (v = 1) => {
      const n = ctx.createGain()
      n.gain.value = v
      return n
    }
    this.input = g()

    // tape wow & flutter: modulated short delay
    const wob = ctx.createDelay(0.1)
    wob.delayTime.value = 0.012
    this.wowG = g(0)
    this.flutG = g(0)
    lfo(ctx, 0.5, offset).connect(this.wowG).connect(wob.delayTime)
    lfo(ctx, 6.25, offset).connect(this.flutG).connect(wob.delayTime)
    this.input.connect(wob)

    // tape saturation
    this.satPre = g()
    this.shaper = ctx.createWaveShaper()
    this.shaper.oversample = '2x'
    this.satPost = g()
    wob.connect(this.satPre).connect(this.shaper).connect(this.satPost)

    // bit crusher (dry/wet)
    this.crushDry = g(1)
    this.crushWet = g(0)
    this.crusher = ctx.createWaveShaper()
    const crushSum = g()
    this.satPost.connect(this.crushDry).connect(crushSum)
    this.satPost.connect(this.crusher).connect(this.crushWet).connect(crushSum)

    // tone
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 32
    this.lp = ctx.createBiquadFilter()
    this.lp.type = 'lowpass'
    this.lp.Q.value = 0.6
    crushSum.connect(hp).connect(this.lp)

    // auto-filter: slow resonant low-pass sweep (16 s cycle)
    this.auto = ctx.createBiquadFilter()
    this.auto.type = 'lowpass'
    this.auto.frequency.automationRate = 'k-rate'
    this.autoDepth = g(0)
    lfo(ctx, 1 / 16, offset).connect(this.autoDepth).connect(this.auto.frequency)
    const pre = g()
    this.lp.connect(this.auto).connect(pre)
    const wIn = g()
    pre.connect(wIn)

    // space (hall reverb send)
    const conv = ctx.createConvolver()
    conv.normalize = false
    const [irL, irR] = getIR('hall', ctx.sampleRate)
    const irb = ctx.createBuffer(2, irL.length, ctx.sampleRate)
    irb.getChannelData(0).set(irL)
    irb.getChannelData(1).set(irR)
    conv.buffer = irb
    this.spaceG = g(0)
    pre.connect(conv).connect(this.spaceG).connect(wIn)

    // echo (tempo-synced feedback delay, filtered)
    this.echo = ctx.createDelay(3)
    this.echo.delayTime.value = 0.5
    this.echoFb = g(0.35)
    const eLp = ctx.createBiquadFilter()
    eLp.type = 'lowpass'
    eLp.frequency.value = 2800
    const eHp = ctx.createBiquadFilter()
    eHp.type = 'highpass'
    eHp.frequency.value = 280
    this.echoG = g(0)
    pre.connect(eHp).connect(this.echo).connect(eLp).connect(this.echoFb).connect(this.echo)
    eLp.connect(this.echoG).connect(wIn)

    // chorus: two modulated short delays panned apart
    this.chorusG = g(0)
    this.chorusDepth = []
    for (const [pan, phase] of [[-0.8, 0], [0.8, 0.45]] as const) {
      const d = ctx.createDelay(0.05)
      d.delayTime.value = 0.014
      const dg = g(0)
      lfo(ctx, 0.8, offset + phase).connect(dg).connect(d.delayTime)
      this.chorusDepth.push(dg)
      const p = ctx.createStereoPanner()
      p.pan.value = pan
      pre.connect(d).connect(p).connect(this.chorusG)
    }
    this.chorusG.connect(wIn)

    // stereo width (M/S via L/R matrix)
    const split = ctx.createChannelSplitter(2)
    const merge = ctx.createChannelMerger(2)
    wIn.connect(split)
    this.wSame = [g(), g()]
    this.wCross = [g(0), g(0)]
    split.connect(this.wSame[0], 0).connect(merge, 0, 0)
    split.connect(this.wSame[1], 1).connect(merge, 0, 1)
    split.connect(this.wCross[0], 0).connect(merge, 0, 1)
    split.connect(this.wCross[1], 1).connect(merge, 0, 0)

    const sum = g()
    merge.connect(sum)

    // ambience beds
    this.amb = {} as Record<AmbienceId, GainNode>
    for (const id of AMBIENCES) {
      const [L, R] = getAmbience(id, ctx.sampleRate)
      const b = ctx.createBuffer(2, L.length, ctx.sampleRate)
      b.getChannelData(0).set(L)
      b.getChannelData(1).set(R)
      const s = ctx.createBufferSource()
      s.buffer = b
      s.loop = true
      s.start(0, (offset + AMBIENCES.indexOf(id) * 5.3) % AMB_LEN)
      this.amb[id] = g(0)
      s.connect(this.amb[id]).connect(sum)
    }

    // glue + safety
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -16
    comp.knee.value = 10
    comp.ratio.value = 3
    comp.attack.value = 0.012
    comp.release.value = 0.25
    this.vol = g()
    const lim = ctx.createDynamicsCompressor()
    lim.threshold.value = -3
    lim.knee.value = 1
    lim.ratio.value = 20
    lim.attack.value = 0.002
    lim.release.value = 0.1
    this.output = g()
    sum.connect(comp).connect(this.vol).connect(lim).connect(this.output)

    this.apply(true)
  }

  /** echo follows the song tempo (dotted eighth) */
  setTempo(bpm: number, when?: number) {
    const v = (60 / bpm) * 0.75
    if (!this.realtime) this.echo.delayTime.value = v
    else this.echo.delayTime.setTargetAtTime(v, Math.max(this.ctx.currentTime, when ?? 0), 0.3)
  }

  set(fx: FxSettings) {
    this.fx = { ...fx }
    this.apply(false)
  }

  private param(p: AudioParam, v: number, now: boolean, tau = 0.05) {
    if (now || !this.realtime) p.value = v
    else p.setTargetAtTime(v, this.ctx.currentTime, tau)
  }

  private apply(now: boolean) {
    const f = this.fx
    this.param(this.wowG.gain, 0.0024 * f.wobble, now)
    this.param(this.flutG.gain, 0.00011 * f.wobble, now)

    const drive = Math.round((0.2 + 3.8 * f.saturation) * 20) / 20
    if (drive !== this.lastDrive) {
      this.shaper.curve = tanhCurve(drive)
      this.lastDrive = drive
    }
    this.param(this.satPost.gain, Math.pow(Math.tanh(drive) / drive, 0.6), now)

    const bits = Math.round(11 - 7 * f.crush)
    if (bits !== this.lastBits) {
      this.crusher.curve = crushCurve(bits)
      this.lastBits = bits
    }
    const c = f.crush > 0.001 ? 0.35 + 0.65 * f.crush : 0
    this.param(this.crushWet.gain, c, now)
    this.param(this.crushDry.gain, 1 - c, now)
    this.param(this.lp.frequency, Math.min(muffleHz(f.muffle), 20000 - 13500 * f.crush), now, 0.08)

    const sw = Math.min(1, f.sweep * 3)
    this.param(this.auto.frequency, 20000 * (1 - sw) + 2600 * sw, now, 0.2)
    this.param(this.autoDepth.gain, 2200 * sw, now, 0.2)
    this.param(this.auto.Q, 0.7 + 5 * f.sweep, now)
    this.param(this.chorusG.gain, 0.7 * f.chorus, now)
    for (const d of this.chorusDepth) this.param(d.gain, 0.004 * f.chorus, now)
    this.param(this.spaceG.gain, 0.9 * f.space, now)
    this.param(this.echoG.gain, 0.5 * f.echo, now)
    this.param(this.echoFb.gain, 0.25 + 0.35 * f.echo, now)

    const w = f.width * 2 // 0 mono, 1 normal, 2 extra wide
    this.param(this.wSame[0].gain, (1 + w) / 2, now)
    this.param(this.wSame[1].gain, (1 + w) / 2, now)
    this.param(this.wCross[0].gain, (1 - w) / 2, now)
    this.param(this.wCross[1].gain, (1 - w) / 2, now)

    for (const id of AMBIENCES) this.param(this.amb[id].gain, id === 'vinyl' ? 1.6 * f.vinyl : 1.4 * f[id] * f[id], now, 0.2)
    this.param(this.vol.gain, 1.15 * f.volume, now)
  }
}
