// The master effects chain. Shared between the live player (realtime
// AudioContext, tweakable while playing) and the WAV exporter (rendered offline
// in chunks). All modulation sources are phase-addressable buffers so chunked
// offline renders line up seamlessly.
import { crushCurve, getIR, tanhCurve } from './samples'
import { getAmbience, type AmbienceId } from './ambience'
import type { FxSettings } from './types'

const AMBIENCES: AmbienceId[] = ['vinyl', 'rain', 'fire', 'waves', 'night', 'cafe']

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
  private ambOn = new Set<AmbienceId>()
  private ambOffset = 0
  private vol: GainNode
  private fx: FxSettings
  private lastBits = -1
  private lastDrive = -1

  private realtime: boolean

  /** live jam effects (realtime contexts only unless forced; null in offline exports) */
  readonly jam: Jam | null = null

  constructor(ctx: BaseAudioContext, fx: FxSettings, offset = 0, opts: { jam?: boolean } = {}) {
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
    this.lp.connect(this.auto)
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

    // jam inserts sit between the tone filters and the reverb / echo / chorus
    // sends, so tails keep ringing through kills and tape stops. Offline
    // exports skip them entirely: the graph is exactly the plain chain.
    if (opts.jam ?? this.realtime) this.jam = new Jam(ctx, this.auto, pre, conv, wIn)
    else this.auto.connect(pre)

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

    // ambience beds (the loops are generated and started on first use)
    this.ambOffset = offset
    this.amb = {} as Record<AmbienceId, GainNode>
    for (const id of AMBIENCES) {
      this.amb[id] = g(0)
      this.amb[id].connect(sum)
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

  /** start an ambience loop, phase-locked to the master offset so chunked renders line up */
  private startAmbience(id: AmbienceId) {
    if (this.ambOn.has(id)) return
    this.ambOn.add(id)
    const ctx = this.ctx
    const [L, R] = getAmbience(id, ctx.sampleRate)
    const b = ctx.createBuffer(2, L.length, ctx.sampleRate)
    b.getChannelData(0).set(L)
    b.getChannelData(1).set(R)
    const s = ctx.createBufferSource()
    s.buffer = b
    s.loop = true
    const t = ctx.currentTime
    s.start(t, (this.ambOffset + t + AMBIENCES.indexOf(id) * 5.3) % b.duration)
    s.connect(this.amb[id])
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

    for (const id of AMBIENCES) {
      const v = id === 'vinyl' ? 1.6 * f.vinyl : 1.4 * f[id] * f[id]
      if (v > 0) this.startAmbience(id)
      this.param(this.amb[id].gain, v, now, 0.2)
    }
    this.param(this.vol.gain, 1.15 * f.volume, now)
  }
}

// ---------------------------------------------------------------------------
// Live jam effects. Three insert stages in series (filter, beat repeat, tape
// stop), each a dry/wet pair. Idle means dry = 1, wet = 0 and the wet branch's
// input disconnected, so only a few unity gains run until a pad is hit.
// Times are absolute context times; the player does the musical quantizing.

/** crossfade for engaging / releasing a stage: click-free but still a slam */
const XF = 0.006

export type JamFilter = 'kill' | 'riser' | 'fall' | 'breakdown'
export type JamStage = 'filter' | 'repeat' | 'tape'

// ---- cancelAndHoldAtTime fallback (Firefox) ----
// Without the native method, cancelScheduledValues(t) also drops a ramp that
// is still running at t, so a replaced sweep would step. We record what we
// schedule on the jam params and work out the value at t ourselves.

const nativeHold = () => typeof AudioParam !== 'undefined' && typeof AudioParam.prototype.cancelAndHoldAtTime === 'function'

/** one automation event, as scheduled (ramps carry their end time) */
export type AutoEvent =
  | { k: 'set' | 'lin' | 'exp'; t: number; v: number }
  | { k: 'target'; t: number; v: number; tau: number }
  | { k: 'curve'; t: number; d: number; c: Float32Array }

interface Shadow {
  ctx: BaseAudioContext
  /** value before the first event */
  init: number
  evs: AutoEvent[]
}

const shadows = new WeakMap<AudioParam, Shadow>()

/** value of an automation timeline at time t (Web Audio spec semantics) */
export function automationValue(init: number, evs: readonly AutoEvent[], t: number): number {
  // v0 / t0: value and time where the previous event left off; prev: that event
  let v0 = init
  let t0 = 0
  let prev: AutoEvent | null = null
  const seg = (x: number) => (prev?.k === 'target' ? prev.v + (v0 - prev.v) * Math.exp(-(x - t0) / prev.tau) : v0)
  for (const e of evs) {
    if (e.k === 'lin' || e.k === 'exp') {
      if (t < e.t) {
        const f = e.t > t0 ? Math.max(0, (t - t0) / (e.t - t0)) : 1
        if (e.k === 'lin') return v0 + (e.v - v0) * f
        return v0 * e.v > 0 ? v0 * Math.pow(e.v / v0, f) : v0
      }
      v0 = e.v
      t0 = e.t
      prev = e
      continue
    }
    if (t < e.t) return seg(t)
    const at = seg(e.t)
    if (e.k === 'curve') {
      const n = e.c.length
      if (t < e.t + e.d && n > 1) {
        const x = Math.max(0, ((t - e.t) / e.d) * (n - 1))
        const i = Math.min(n - 2, Math.floor(x))
        return e.c[i] + (e.c[i + 1] - e.c[i]) * (x - i)
      }
      v0 = n ? e.c[n - 1] : at
      t0 = e.t + e.d
      prev = { k: 'set', t: t0, v: v0 }
      continue
    }
    v0 = e.k === 'set' ? e.v : at
    t0 = e.t
    prev = e
  }
  return seg(t)
}

/**
 * Record a param's automation so hold() can tell its value at any time on
 * browsers without cancelAndHoldAtTime. Call before scheduling anything on it;
 * `force` tracks even when the native method exists (tests).
 */
export function trackParam(ctx: BaseAudioContext, p: AudioParam, force = false) {
  if ((nativeHold() && !force) || shadows.has(p)) return
  const sh: Shadow = { ctx, init: p.value, evs: [] }
  shadows.set(p, sh)
  const add = (e: AutoEvent) => {
    // keep the list sorted; same-time events go after the ones already there
    let i = sh.evs.length
    while (i > 0 && sh.evs[i - 1].t > e.t) i--
    sh.evs.splice(i, 0, e)
    // a set in the past pins everything after it: forget what came before
    const now = sh.ctx.currentTime
    let j = -1
    for (let k = 0; k < sh.evs.length && sh.evs[k].t <= now; k++) if (sh.evs[k].k === 'set') j = k
    if (j > 0) sh.evs.splice(0, j)
  }
  const o = {
    set: p.setValueAtTime.bind(p),
    lin: p.linearRampToValueAtTime.bind(p),
    exp: p.exponentialRampToValueAtTime.bind(p),
    target: p.setTargetAtTime.bind(p),
    curve: p.setValueCurveAtTime.bind(p),
    cancel: p.cancelScheduledValues.bind(p),
  }
  p.setValueAtTime = (v, t) => (add({ k: 'set', t, v }), o.set(v, t))
  p.linearRampToValueAtTime = (v, t) => (add({ k: 'lin', t, v }), o.lin(v, t))
  p.exponentialRampToValueAtTime = (v, t) => (add({ k: 'exp', t, v }), o.exp(v, t))
  p.setTargetAtTime = (v, t, tau) => (add({ k: 'target', t, v, tau }), o.target(v, t, tau))
  p.setValueCurveAtTime = (c, t, d) => (add({ k: 'curve', t, d, c: Float32Array.from(c) }), o.curve(c, t, d))
  p.cancelScheduledValues = (t) => {
    // events at or after t go, and so does a curve still running at t
    sh.evs = sh.evs.filter((e) => e.t < t && !(e.k === 'curve' && e.t + e.d > t))
    return o.cancel(t)
  }
}

/** keep the value the param has at t, drop everything scheduled after it */
export function hold(p: AudioParam, t: number, emulate = false) {
  if (!emulate && typeof p.cancelAndHoldAtTime === 'function') return void p.cancelAndHoldAtTime(t)
  const sh = shadows.get(p)
  if (!sh) return void p.cancelScheduledValues(t)
  const v = automationValue(sh.init, sh.evs, t)
  const curve = sh.evs.find((e) => e.k === 'curve' && e.t < t && e.t + e.d > t)
  if (curve) {
    // a curve can't be cut short in place: replace what is left of it up to t
    const from = Math.max(sh.ctx.currentTime, curve.t)
    const n = 32
    const part = Float32Array.from({ length: n }, (_, i) => automationValue(sh.init, sh.evs, from + ((t - from) * i) / (n - 1)))
    p.cancelScheduledValues(curve.t)
    if (t - from > 0.001) p.setValueCurveAtTime(part, from, t - from)
    else p.setValueAtTime(v, t)
    return
  }
  // the first event after t is a ramp that is running at t: end it there, same shape
  const ramp = sh.evs.find((e) => e.t > t)
  p.cancelScheduledValues(t)
  if (ramp?.k === 'lin') p.linearRampToValueAtTime(v, t)
  else if (ramp?.k === 'exp' && v * ramp.v > 0) p.exponentialRampToValueAtTime(v, t)
  else p.setValueAtTime(v, t)
}

class Stage {
  readonly input: GainNode
  readonly output: GainNode
  readonly dry: GainNode
  readonly wet: GainNode
  private attached = false
  private idleAt = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private ctx: BaseAudioContext
  private head: AudioNode

  constructor(ctx: BaseAudioContext, head: AudioNode, tail: AudioNode) {
    this.ctx = ctx
    this.head = head
    this.input = ctx.createGain()
    this.output = ctx.createGain()
    this.dry = ctx.createGain()
    this.wet = ctx.createGain()
    this.wet.gain.value = 0
    this.input.connect(this.dry).connect(this.output)
    tail.connect(this.wet).connect(this.output)
    trackParam(ctx, this.dry.gain)
    trackParam(ctx, this.wet.gain)
  }

  /** feed the wet branch (before scheduling: a beat repeat needs some history) */
  attach() {
    clearTimeout(this.timer)
    this.idleAt = Infinity
    if (!this.attached) this.input.connect(this.head)
    this.attached = true
  }

  /** switch to the wet branch at t, dropping anything scheduled from t on */
  engage(t: number, extra: AudioParam[] = []) {
    this.attach()
    for (const p of [this.dry.gain, this.wet.gain, ...extra]) hold(p, t)
    this.dry.gain.setValueAtTime(this.dry.gain.value > 0.5 ? 1 : 0, t)
    this.dry.gain.linearRampToValueAtTime(0, t + XF)
    this.wet.gain.setValueAtTime(this.wet.gain.value, t)
    this.wet.gain.linearRampToValueAtTime(1, t + XF)
  }

  /** back to dry, landing exactly on t (wet is `wetFrom` just before), then detach */
  release(t: number, extra: AudioParam[] = [], wetFrom = 1) {
    for (const p of [this.dry.gain, this.wet.gain, ...extra]) hold(p, t - XF)
    this.dry.gain.setValueAtTime(0, t - XF)
    this.dry.gain.linearRampToValueAtTime(1, t)
    this.wet.gain.setValueAtTime(wetFrom, t - XF)
    this.wet.gain.linearRampToValueAtTime(0, t)
    this.idleAt = t
    this.detachLater()
  }

  /** immediately dry (stop / reseed) */
  reset() {
    const now = this.ctx.currentTime
    for (const p of [this.dry.gain, this.wet.gain]) p.cancelScheduledValues(0)
    this.dry.gain.setValueAtTime(1, now)
    this.wet.gain.setValueAtTime(0, now)
    this.idleAt = now
    this.detachLater()
  }

  private detachLater() {
    clearTimeout(this.timer)
    if (!this.attached || this.idleAt === Infinity) return
    const ms = (this.idleAt - this.ctx.currentTime + 1) * 1000
    this.timer = setTimeout(() => {
      if (this.ctx.currentTime < this.idleAt + 0.5) return this.detachLater()
      this.input.disconnect(this.head)
      this.attached = false
    }, Math.max(100, ms))
  }
}

export class Jam {
  private ctx: BaseAudioContext
  private filt: Stage
  private lp: BiquadFilterNode[]
  private hp: BiquadFilterNode[]
  private rev: GainNode
  /** when the running filter move lets go (Infinity while held) */
  private filtUntil = 0
  private rep: Stage
  private repIn: GainNode
  private repFb: GainNode
  private repDelay: DelayNode
  private tape: Stage
  private tapeDelay: DelayNode

  constructor(ctx: BaseAudioContext, src: AudioNode, dst: AudioNode, conv: AudioNode, wIn: AudioNode) {
    this.ctx = ctx
    // filter: 24 dB/oct low-pass pair into a high-pass pair, both parked wide open
    const bq = (type: BiquadFilterType, f: number) => {
      const b = ctx.createBiquadFilter()
      b.type = type
      b.frequency.value = f
      b.Q.value = 0.5
      return b
    }
    this.lp = [bq('lowpass', 20000), bq('lowpass', 20000)]
    this.hp = [bq('highpass', 10), bq('highpass', 10)]
    this.lp[0].connect(this.lp[1]).connect(this.hp[0]).connect(this.hp[1])
    this.filt = new Stage(ctx, this.lp[0], this.hp[1])
    // extra reverb return for breakdowns (the hall convolver runs anyway)
    this.rev = ctx.createGain()
    this.rev.gain.value = 0
    conv.connect(this.rev).connect(wIn)

    // beat repeat: a delay line that, once its input is gated off and its
    // feedback set to 1, loops the last `slice` seconds
    this.repIn = ctx.createGain()
    this.repDelay = ctx.createDelay(2)
    this.repDelay.delayTime.value = 0.25
    this.repFb = ctx.createGain()
    this.repFb.gain.value = 0
    this.repIn.connect(this.repDelay).connect(this.repFb).connect(this.repDelay)
    this.rep = new Stage(ctx, this.repIn, this.repDelay)

    // tape stop: a delay whose time grows at a rate approaching 1, so the
    // playback speed (1 - d') falls linearly to zero
    this.tapeDelay = ctx.createDelay(5)
    this.tapeDelay.delayTime.value = 0
    this.tape = new Stage(ctx, this.tapeDelay, this.tapeDelay)

    src.connect(this.filt.input)
    this.filt.output.connect(this.rep.input)
    this.rep.output.connect(this.tape.input)
    this.tape.output.connect(dst)
    for (const p of [...this.filtParams, this.repIn.gain, this.repFb.gain, this.repDelay.delayTime, this.tapeDelay.delayTime]) trackParam(ctx, p)
  }

  /** start feeding a stage now (call ahead of time for a beat repeat) */
  prepare(stage: JamStage) {
    ;({ filter: this.filt, repeat: this.rep, tape: this.tape })[stage].attach()
  }

  private get filtParams() {
    return [...this.lp, ...this.hp].flatMap((b) => [b.frequency, b.Q]).concat(this.rev.gain)
  }

  /**
   * a filter move from t0: sweeps glide until `until` and then sit at the
   * extreme, kill cuts to the lows at once, breakdown closes the low-pass and
   * opens extra reverb over `until`
   */
  filter(kind: JamFilter, t0: number, until: number) {
    // Jumping biquad coefficients while the filter holds signal thumps. From
    // idle, preset the filters while the wet branch is still silent; when
    // replacing a running move, glide to the new start over a few ms.
    const idle = t0 >= this.filtUntil
    const ps = Math.max(this.ctx.currentTime, t0 - 0.06)
    this.filtUntil = Infinity
    this.filt.engage(t0, this.filtParams)
    if (idle) for (const p of this.filtParams) hold(p, ps)
    const at = (p: AudioParam, v: number) => {
      if (idle) p.setValueAtTime(v, ps)
      else p.setTargetAtTime(v, t0, 0.008)
      p.setValueAtTime(v, t0 + (idle ? 0 : 0.04))
    }
    const pair = (bs: BiquadFilterNode[], from: number, to: number, q: number) => {
      for (const b of bs) {
        at(b.frequency, from)
        if (to !== from) b.frequency.exponentialRampToValueAtTime(to, Math.max(t0 + 0.06, until))
      }
      at(bs[0].Q, q)
      at(bs[1].Q, 0.6)
    }
    const end = Math.max(t0 + 0.05, until)
    if (kind === 'riser') pair(this.hp, 30, 3200, 6)
    else pair(this.hp, 10, 10, 0.5)
    if (kind === 'kill') pair(this.lp, 190, 190, 0.6)
    else if (kind === 'fall') pair(this.lp, 18000, 260, 5)
    else if (kind === 'breakdown') pair(this.lp, 16000, 750, 1.6)
    else pair(this.lp, 20000, 20000, 0.5)
    at(this.rev.gain, this.rev.gain.value)
    this.rev.gain.linearRampToValueAtTime(kind === 'breakdown' ? 1.1 : 0, kind === 'breakdown' ? end : t0 + 0.05)
  }

  /** slam back to the dry mix at t; the extra reverb rings out */
  filterEnd(t: number) {
    this.filt.release(t, this.filtParams)
    this.filtUntil = t
    this.rev.gain.setTargetAtTime(0, t, 0.35)
    // park wide open while the wet branch is silent
    const park = t + 0.03
    for (const b of this.lp) b.frequency.setValueAtTime(20000, park)
    for (const b of this.hp) b.frequency.setValueAtTime(10, park)
    for (const b of [...this.lp, ...this.hp]) b.Q.setValueAtTime(0.5, park)
  }

  /** loop the `slice` seconds before t0 from t0 on (prepare('repeat') at least `slice` earlier) */
  repeat(t0: number, slice: number) {
    const ps = [this.repIn.gain, this.repFb.gain, this.repDelay.delayTime]
    this.rep.engage(t0, ps)
    this.repDelay.delayTime.setValueAtTime(slice, Math.max(this.ctx.currentTime, t0 - slice - 0.02))
    // swap recording for looping with a tiny crossfade at the seam
    this.repIn.gain.setValueAtTime(1, t0 - 0.002)
    this.repIn.gain.linearRampToValueAtTime(0, t0)
    this.repFb.gain.setValueAtTime(0, t0 - 0.002)
    this.repFb.gain.linearRampToValueAtTime(1, t0)
  }

  repeatEnd(t: number) {
    this.rep.release(t, [this.repIn.gain, this.repFb.gain])
    this.repIn.gain.setValueAtTime(1, t + 0.01)
    this.repFb.gain.setValueAtTime(0, t + 0.01)
  }

  /** spin down over `spin` seconds from t0, then silence until tapeEnd */
  tapeStop(t0: number, spin: number) {
    const d = this.tapeDelay.delayTime
    this.tape.engage(t0, [d])
    const n = 64
    const curve = Float32Array.from({ length: n }, (_, i) => ((i / (n - 1)) * spin) ** 2 / (2 * spin))
    d.setValueAtTime(0, t0)
    d.setValueCurveAtTime(curve, t0 + 0.001, spin)
    // a slowing tape loses level too; silent once it has stopped
    const w = this.tape.wet.gain
    w.setValueAtTime(1, t0 + 0.45 * spin)
    w.linearRampToValueAtTime(0, t0 + spin)
  }

  /** the music (which kept running underneath) drops straight back in at t */
  tapeEnd(t: number) {
    const d = this.tapeDelay.delayTime
    this.tape.release(t, [d], 0)
    d.setValueAtTime(0, t + 0.01)
  }

  /** everything back to dry right now */
  reset() {
    for (const s of [this.filt, this.rep, this.tape]) s.reset()
    const now = this.ctx.currentTime
    this.filtUntil = now
    const ps = [...this.filtParams, this.repIn.gain, this.repFb.gain, this.tapeDelay.delayTime]
    for (const p of ps) p.cancelScheduledValues(0)
    for (const b of this.lp) b.frequency.setValueAtTime(20000, now)
    for (const b of this.hp) b.frequency.setValueAtTime(10, now)
    this.rev.gain.setValueAtTime(0, now)
    this.repIn.gain.setValueAtTime(1, now)
    this.repFb.gain.setValueAtTime(0, now)
    this.tapeDelay.delayTime.setValueAtTime(0, now)
  }
}
