// Synth voices built from native Web Audio nodes. Works on any BaseAudioContext
// (we use OfflineAudioContext for rendering songs).
import type { NoteEv } from './composer'
import { ksPluck } from './samples'
import { mtof } from './theory'
import { TUNE } from './tuning'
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

// ------------------------------------------------------------ keys & pads tables (kp*)
/** Hammond drawbars (16' 5⅓' 8' 4' 2⅔' 2' 1⅗' 1⅓' 1', 0..8) as harmonics of f/2 */
const kpDrawbars = (bars: number[]) => {
  const h = new Array(16).fill(0)
  ;[1, 3, 2, 4, 6, 8, 10, 12, 16].forEach((n, i) => (h[n - 1] = bars[i] ? 10 ** ((bars[i] - 8) * 0.15) : 0))
  return h
}
/** organ registrations: drawbars, percussion harmonic (0 = off) */
const KP_ORGAN: [bars: number[], perc: number, gain: number][] = [
  [[8, 8, 8, 0, 0, 0, 0, 0, 0], 3, 1.3], // jazz trio, 3rd percussion
  [[6, 8, 8, 6, 0, 0, 0, 0, 0], 0, 1.5], // soft ballad
  [[8, 8, 8, 8, 0, 0, 0, 0, 8], 2, 1.6], // gospel, 2nd percussion
  [[8, 3, 8, 6, 0, 4, 0, 0, 3], 0, 1.21], // rock / "green onions"-ish
  [[0, 0, 8, 8, 0, 0, 0, 0, 0], 3, 1.12], // reggae bubble: 8' + 4', percussive
]
/**
 * additive tables. Always peak-normalized: node-web-audio-api ignores
 * disableNormalization, so relative levels live inside one table, never across tables.
 */
const kpPianoHi = [0, 0, 0, 0.2, 0.13, 0.09, 0.065, 0.045, 0.032, 0.02, 0.014, 0.01]
const KP_WAVES: Record<string, number[]> = {
  // piano: one string of the pair carries only the low partials, the other the full
  // spectrum (played sharp, so its upper partials sit above the harmonic series)
  pianoLo: [1, 0.5, 0.3],
  pianoFull: kpPianoHi.map((a, i) => a + ([1, 0.5, 0.3][i] ?? 0)),
  pianoFullSoft: kpPianoHi.map((a, i) => a * 0.35 + ([1, 0.5, 0.3][i] ?? 0)),
  pianoFullHard: kpPianoHi.map((a, i) => a * 1.6 + ([1, 0.5, 0.3][i] ?? 0)),
  // warm pad recipes: odd-heavy glass with a soft octave; hollow reed on a sub-octave (built on f/2)
  glass: [1, 0.25, 0.28, 0, 0.1, 0, 0.04],
  hollowSub: [0.4, 1, 0.045, 0.08, 0.016, 0.35, 0, 0.04, 0, 0.16, 0, 0, 0, 0.07],
  // juno: a sawtooth on f plus a square sub-octave at 0.35 (built on f/2)
  sawSub: Array.from({ length: 40 }, (_, i) => (i % 2 ? 1 : 0.35) / (i + 1)),
  // string machine: 8' + 4' sawtooths in one table
  machine: Array.from({ length: 32 }, (_, i) => (i % 2 ? 2 : 1) / (i + 1)),
}
for (const [i, [bars]] of KP_ORGAN.entries()) KP_WAVES[`organ:${i}`] = kpDrawbars(bars)
// formants for the choir pad, a little lower and wider than the solo vox
const KP_CHOIR: { f: [number, number, number]; a: [number, number, number] }[] = [
  { f: [720, 1100, 2700], a: [1, 0.55, 0.14] }, // aah
  { f: [420, 780, 2650], a: [1, 0.3, 0.08] }, // ooh
]

/** short excitation transients, generated once per sample rate */
const KP_HITS = new Map<string, Float32Array>()
type KpHit = 'hammer' | 'click' | 'thump' | 'ping' | 'pingLong' | 'perc'
/** ping / pingLong / perc: decaying 1 kHz sines (tau 80 / 200 / 250 ms), pitched with playbackRate (which also shortens them) */
function kpHitData(kind: KpHit, sr: number, level = 1): Float32Array {
  const key = `${kind}${sr}@${level}`
  let d = KP_HITS.get(key)
  if (d) return d
  if (level !== 1) {
    d = kpHitData(kind, sr).map((x) => x * level)
    KP_HITS.set(key, d)
    return d
  }
  d = new Float32Array(Math.floor(sr * { click: 0.015, hammer: 0.08, thump: 0.08, ping: 0.6, pingLong: 1.2, perc: 1.5 }[kind]))
  let s = kind.length * 7919 + 17
  let lp = 0
  let prev = 0
  const a = (fc: number) => 1 - Math.exp((-2 * Math.PI * fc) / sr)
  const aH = a(2800)
  const aT = a(700)
  let pk = 0
  for (let i = 0; i < d.length; i++) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0
    const n = s / 2147483648 - 1
    const tt = i / sr
    if (kind === 'hammer') {
      // felt on steel: a dull knock plus a brief noisy contact
      lp += (n - lp) * aH
      d[i] = lp * Math.exp(-tt / 0.004) * 2.5 + Math.sin(2 * Math.PI * 105 * tt) * Math.exp(-tt / 0.018) * 0.5
    } else if (kind === 'ping' || kind === 'pingLong' || kind === 'perc') {
      d[i] = Math.sin(2 * Math.PI * 1000 * tt) * Math.exp(-tt / { ping: 0.08, pingLong: 0.2, perc: 0.25 }[kind])
    } else if (kind === 'click') {
      d[i] = (n - prev) * Math.exp(-tt / 0.0012)
      prev = n
    } else {
      lp += (n - lp) * aT
      d[i] = lp * Math.exp(-tt / 0.006) * 3 + Math.sin(2 * Math.PI * 72 * tt) * Math.exp(-tt / 0.014) * 0.6
    }
    pk = Math.max(pk, Math.abs(d[i]))
  }
  for (let i = 0; i < d.length; i++) d[i] /= pk
  KP_HITS.set(key, d)
  return d
}
const kpPick = (va: number, n: number) => Math.min(n - 1, Math.floor(va * n))
const kpCents = (c: number) => 2 ** (c / 1200)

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
    g.gain.linearRampToValueAtTime(depthHz * TUNE.vibrato, t + delay)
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
      case 'wurli':
        this.kpEP(ev, out, inst === 'wurli')
        break
      case 'piano':
        this.kpPiano(ev, out)
        break
      case 'guitar':
        this.kpGuitar(ev, out)
        break
      case 'vibes':
        this.kpVibes(ev, out)
        break
      case 'musicbox':
        this.kpMusicbox(ev, out)
        break
      case 'bell':
        this.lbBell(ev, out)
        break
      case 'synthkeys':
        this.kpSynthkeys(ev, out)
        break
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
      case 'pad:choir':
        this.kpPad(inst.slice(4), ev, out)
        break
      // ---- new keys
      case 'distguitar':
        this.kpDistguitar(ev, out)
        break
      case 'organ':
        this.kpOrgan(ev, out)
        break
      case 'clav':
        this.kpClav(ev, out)
        break
      case 'stab':
        this.kpStab(ev, out)
        break
      case 'pluck':
        this.kpPluck(ev, out)
        break
      case 'chip':
        this.kpChip(ev, out)
        break
      case 'harp':
        this.kpHarp(ev, out)
        break
      case 'marimba':
        this.kpMarimba(ev, out)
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
        // variants: 0 classic, 1 glassy (more tine, less body bark), 2 warm (round body, soft tine)
        const k = kpPick(T.variant ?? 0.5, 3)
        const amp = this.gain(0)
        const dec = (m < 60 ? 1.5 : m < 72 ? 1.0 : 0.65) * dk * [1, 0.85, 1.2][k]
        const stop = this.env(amp.gain, t, d, { a: 0.003, peak: v * 0.36 * [1, 1.19, 0.89][k], tau: dec, sus: 0, rel: 0.3 }) + 0.2
        const c1 = this.osc('sine', f * kpCents(-dt * 0.35), t, stop)
        const c2 = this.osc('sine', f * kpCents(dt * 0.35), t, stop)
        const mb = this.osc('sine', f, t, stop)
        const mbg = this.gain(0)
        const I = (0.4 + 1.4 * v * v) * br * [1, 0.75, 1.3][k]
        mbg.gain.setValueAtTime(I * f, t)
        mbg.gain.setTargetAtTime(I * f * 0.15, t, 0.3)
        mb.connect(mbg).connect(c1.frequency)
        if (f * 14 < this.sr * 0.45) {
          const mt = this.osc('sine', f * 14, t, t + 0.5)
          const mtg = this.gain(0)
          // index ~1-2.5 at the strike: strong 13f/15f sidebands that die in ~50 ms
          mtg.gain.setValueAtTime(f * 14 * (0.5 + 1.1 * v) * br * (m < 72 ? 1 : 0.5) * (0.6 + 0.8 * T.character) * [1, 1.5, 0.55][k], t)
          mtg.gain.setTargetAtTime(0, t, [0.05, 0.07, 0.04][k])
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
        // pickup: 0 neck (round), 1 middle, 2 bridge (thin, bright); harder picking is brighter
        const pu = kpPick(T.variant ?? 0.5, 3)
        const hp = this.filter('highpass', [150, 200, 320][pu], 0.7)
        const lp = this.filter('lowpass', (3500 + 3500 * T.bright) * [0.65, 1, 1.25][pu] * (0.75 + 0.35 * v), 0.8)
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
        // pitch settle after the tsume (harder per variant), plus a per-note tuning wobble
        const tun = 2 ** ((Math.sin(m * 12.9898 + (t + this.toff) * 78.233) * 43758.5453 % 1) * 2.5 / 1200)
        src.playbackRate.setValueAtTime([1.005, 1.008, 1.012][kpPick(T.variant ?? 0.5, 3)] * tun, t)
        src.playbackRate.setTargetAtTime(tun, t, 0.035)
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
        // variants: pickup tone (neck / middle / bridge) and how hard the palm mutes
        const mk = kpPick(T.variant ?? 0.5, 3)
        const choke = (d > 0.25 ? 0.16 : 0.05) * dk * [1.3, 1, 0.8][mk] + 0.02
        amp.gain.setValueAtTime(0, t)
        amp.gain.linearRampToValueAtTime(v * 1.2, t + 0.006)
        amp.gain.setTargetAtTime(0, t + 0.006, choke)
        amp.gain.setTargetAtTime(0, off, 0.02)
        const hp = this.filter('highpass', 220, 0.7)
        const mid = this.filter('peaking', [850, 1100, 1450][mk] + 500 * T.character, 1.4)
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
        // section voicing: 0 trumpet + tenor, 1 trumpet + trombone (darker), 2 bright trumpets
        const hk = kpPick(T.variant ?? 0.5, 3)
        const hb = [1, 0.8, 1.2][hk]
        lp.frequency.linearRampToValueAtTime(Math.min(f * (4 + 3 * T.bright) * (0.75 + 0.4 * v) * hb, 9000), t + 0.03)
        lp.frequency.setTargetAtTime(f * (2.2 + 1.6 * T.bright) * hb, t + 0.03, 0.15)
        const tpt = this.osc('sawtooth', f, t, stop, -dt * 0.4)
        const ten = this.osc('sawtooth', f, t, stop, dt * 0.4)
        for (const [o, c] of [[tpt, -dt * 0.4], [ten, dt * 0.4]] as const) {
          o.detune.setValueAtTime(c - 35, t)
          o.detune.setTargetAtTime(c, t, 0.018)
        }
        tpt.connect(lp)
        ten.connect(this.gain(0.8)).connect(lp)
        this.osc('square', f / 2, t, stop).connect(this.gain([0.18, 0.3, 0.1][hk])).connect(lp)
        lp.connect(amp).connect(out)
        break
      }
      case 'pad:none':
      case 'none':
        break
    }
  }

  // ------------------------------------------------------------ keys & pads (kp*)
  // Each keys/pad voice has a few models picked per song by Timbre.variant, and
  // per-note humanization derived from the note itself (never Math.random).

  /** deterministic per-note value in [0,1): same note at the same absolute time -> same value */
  private kpHash(m: number, t: number, salt = 0) {
    const x = Math.sin(m * 12.9898 + (t + this.toff) * 78.233 + salt * 37.719) * 43758.5453
    return x - Math.floor(x)
  }

  private kpNote(ev: NoteEv) {
    const T = this.tn
    const h = this.kpHash(ev.m, ev.t)
    return {
      t: ev.t, d: ev.d, v: ev.v, m: ev.m, f: mtof(ev.m), T,
      va: T.variant ?? 0.5,
      br: 0.55 + 0.9 * T.bright,
      dk: 0.55 + 0.9 * T.decay,
      dt: 2 + 14 * T.detune,
      /** per-note tuning wobble in cents */
      hd: (h - 0.5) * (1.5 + 3 * T.detune),
    }
  }

  private kpWave(name: string): PeriodicWave {
    const key = `kp:${name}`
    let w = this.waves.get(key)
    if (!w) {
      const h = KP_WAVES[name]
      const real = new Float32Array(h.length + 1)
      const imag = new Float32Array(h.length + 1)
      h.forEach((a, i) => (imag[i + 1] = a))
      w = this.ctx.createPeriodicWave(real, imag)
      this.waves.set(key, w)
    }
    return w
  }

  private kpOsc(name: string, f: number, t: number, stop: number, detune = 0) {
    const o = this.osc('sine', f * kpCents(detune), t, stop)
    o.setPeriodicWave(this.kpWave(name))
    return o
  }

  /** sine LFO whose phase follows absolute time, so every note of a song sees the same rotor / motor */
  private kpLfo(rate: number, t: number, stop: number) {
    const B = 16
    const ph = (((rate * (t + this.toff)) % 1) + 1) % 1
    const b = Math.round(ph * B) % B
    const key = `kp:lfo${b}`
    let w = this.waves.get(key)
    if (!w) {
      const a = (2 * Math.PI * b) / B
      w = this.ctx.createPeriodicWave(Float32Array.of(0, Math.sin(a)), Float32Array.of(0, Math.cos(a)))
      this.waves.set(key, w)
    }
    const o = this.osc('sine', rate, t, stop)
    o.setPeriodicWave(w)
    return o
  }

  /**
   * one-shot transient (hammer knock, key click, damper thump). The level is baked
   * into the buffer (use a few fixed levels): nodes are only freed when a render
   * window ends, so every node per note counts, however short-lived.
   */
  private kpHit(kind: KpHit, out: AudioNode, t: number, level: number, rate = 1, end = Infinity) {
    const src = this.ctx.createBufferSource()
    src.buffer = this.buf(`kp:${kind}@${level}`, kpHitData(kind, this.sr, level))
    src.playbackRate.value = rate
    src.connect(out)
    src.start(t)
    if (end < t + src.buffer.duration / rate) src.stop(end)
    this.curEnd = Math.max(this.curEnd, t + src.buffer.duration / rate + 0.01)
  }

  /** Rhodes (0 stage, 1 suitcase, 2 bright Dyno/DX-ish) and Wurlitzer (0 mellow 140B, 1 barky 200A) */
  private kpEP(ev: NoteEv, out: AudioNode, wurli: boolean) {
    const { t, d, v, m, f, T, va, br, dk, hd } = this.kpNote(ev)
    const k = kpPick(va, wurli ? 2 : 3)
    const off = Math.max(t + d, t + 0.01)
    const vv = v * v
    const dec = (wurli ? 0.9 : m < 60 ? 1.6 : m < 72 ? 1.1 : 0.7) * dk * (!wurli && k === 1 ? 1.2 : 1)
    const amp = this.gain(0)
    const pk = v * (wurli ? [0.68, 0.64][k] : [0.64, 0.56, 0.59][k])
    amp.gain.setValueAtTime(0, t)
    amp.gain.linearRampToValueAtTime(pk, t + 0.003)
    // the strike energy fades fast, the tone bar / reed sustain carries on
    amp.gain.setTargetAtTime(pk * (wurli ? 0.75 : 0.62), t + 0.003, 0.07)
    amp.gain.setTargetAtTime(0, Math.min(t + 0.12, off), dec)
    amp.gain.setTargetAtTime(0, off, 0.07)
    const stop = off + 0.45
    const car = this.osc('sine', f * kpCents(hd), t, stop)
    // 200A: a 1:2 modulator gives the hollow odd-harmonic reed buzz
    const fm = f * (wurli && k === 1 ? 2 : 1)
    const mod = this.osc('sine', fm * kpCents(hd), t, stop)
    const mg = this.gain(0)
    // bark: the index grows with the square of velocity, so hard hits growl
    const I = (wurli ? (k ? 0.9 + 3.4 * vv : 0.9 + 2.4 * vv) : [0.35 + 2.4 * vv, 0.3 + 1.8 * vv, 0.5 + 3.0 * vv][k]) * (m < 72 ? 1 : 0.6) * br
    mg.gain.setValueAtTime(I * fm, t)
    mg.gain.setTargetAtTime(I * fm * (wurli ? 0.25 : 0.1 + 0.08 * v), t, wurli ? 0.2 : 0.3)
    mod.connect(mg).connect(car.frequency)
    car.connect(amp).connect(out)
    // tine / reed strike: a short bell partial, louder when hit hard
    const tr = wurli ? 5 : [7, 6, 14][k]
    if (f * tr < this.sr * 0.4) {
      // (a pitched one-shot through the amp, which already scales with velocity)
      const ta = (wurli ? 0.1 : [0.12, 0.06, 0.15][k]) * (0.3 + 1.4 * T.character) * Math.min(1.2, br) * (v > 0.7 ? 1.1 : v < 0.45 ? 0.7 : 0.9) * TUNE.tine
      this.kpHit(k === 2 && !wurli ? 'pingLong' : 'ping', amp, t, Math.round((ta / (0.85 * pk / v)) * 50) / 50, (f * tr * kpCents(hd)) / 1000, stop)
    }
    // damper felt landing on the tine at key-up
    if (off - t > 0.1 && v > 0.3) this.kpHit('thump', out, off, (k === 1 && !wurli ? 0.04 : 0.028) * TUNE.thump, Math.max(0.6, 0.8 + (m - 48) / 60))
  }

  /** piano: 0 grand, 1 upright, 2 felt (una corda), 3 tack / honky-tonk */
  private kpPiano(ev: NoteEv, out: AudioNode) {
    const { t, d, v, m, f, va, br, dk, dt, hd } = this.kpNote(ev)
    const k = kpPick(va, 4)
    const P = [
      { lp: 1, st: 1, uni: 1, dec: 1, ham: 0.12, hr: 1, a: 0.003, rel: 0.08, hi: 'pianoFull' },
      { lp: 0.8, st: 1.8, uni: 1.7, dec: 0.72, ham: 0.17, hr: 0.9, a: 0.003, rel: 0.07, hi: 'pianoFull' },
      { lp: 0.42, st: 0.8, uni: 0.8, dec: 1.1, ham: 0.08, hr: 0.55, a: 0.009, rel: 0.12, hi: 'pianoFullSoft' },
      { lp: 1.5, st: 2.2, uni: 3.2, dec: 0.6, ham: 0.25, hr: 1.5, a: 0.002, rel: 0.06, hi: 'pianoFullHard' },
    ][k]
    const G = 1
    const off = Math.max(t + d, t + 0.01)
    // register-dependent decay: long bass strings, short treble
    const dec = Math.min(4, Math.max(0.5, 2.6 * 2 ** ((54 - m) / 20))) * dk * P.dec
    const amp = this.gain(0)
    const pk = v * 0.45 * G * (k === 3 ? 1.19 : 1)
    amp.gain.setValueAtTime(0, t)
    amp.gain.linearRampToValueAtTime(pk, t + P.a)
    // prompt sound, then the long aftersound
    amp.gain.setTargetAtTime(pk * 0.52, t + P.a, 0.09)
    amp.gain.setTargetAtTime(0, Math.min(t + 0.2, off), dec)
    amp.gain.setTargetAtTime(0, off, P.rel)
    const stop = off + 0.5
    // velocity -> brightness: harder hits open the filter further; it closes fast
    // (the prompt sound), then keeps closing slowly through the aftersound, so the
    // partials above it keep fading faster than the ones below
    const lp = this.filter('lowpass', Math.min(16000, (f * (3 + 7 * v * v) + 400) * br * P.lp), 0.5)
    const fk = k === 2 ? 0.75 : 1
    // (slow sweeps: control rate is plenty, and per-sample coefficients are costly)
    lp.frequency.automationRate = 'k-rate'
    lp.frequency.setTargetAtTime((f * 1.6 + 300) * fk, t, 0.35 * P.dec)
    lp.frequency.setTargetAtTime((f * 0.9 + 60) * fk, t + 0.5 * P.dec, dec * 0.7)
    // unison strings, slightly apart (wide for honky-tonk)
    const u = dt * 0.22 * P.uni
    // the full string is pulled sharp by stiffness (more up the keyboard), so its upper
    // partials sit above the other string's; the closing filter fades them before the body
    const st = Math.min(20, Math.max(1.5, 3 + 0.3 * (m - 48))) * P.st
    this.kpOsc('pianoLo', f, t, stop, -u + hd).connect(lp)
    this.kpOsc(P.hi, f, t, stop, u + st * 0.5 + hd).connect(lp)
    lp.connect(amp).connect(out)
    // hammer knock, brighter (faster) up the keyboard and louder with velocity
    // (into the filter: harder hits are brighter knocks too)
    this.kpHit('hammer', lp, t, P.ham, P.hr * Math.min(1.8, Math.max(0.6, 0.55 + (m - 36) / 45)))
  }

  /** nylon guitar: 0 classical, 1 bright, 2 thumb (dark, soft) */
  private kpGuitar(ev: NoteEv, out: AudioNode) {
    const { t, d, v, m, va, br, hd } = this.kpNote(ev)
    const k = kpPick(va, 3)
    const src = this.ctx.createBufferSource()
    src.buffer = this.buf(`ks${m}`, ksPluck(m, this.sr))
    // the string is pulled slightly sharp by the pluck and settles
    src.playbackRate.setValueAtTime(2 ** ((hd + 4 + 5 * v) / 1200), t)
    src.playbackRate.setTargetAtTime(2 ** (hd / 1200), t, 0.04)
    const amp = this.gain(0)
    const off = Math.max(t + d, t + 0.05)
    amp.gain.setValueAtTime(v * 0.9, t)
    amp.gain.setTargetAtTime(0, off, [0.07, 0.06, 0.05][k])
    if (k === 1) src.connect(amp)
    else src.connect(this.filter('lowpass', Math.min(16000, (k === 2 ? 900 + 2600 * v * v : 1800 + 5500 * v * v) * br), 0.6)).connect(amp)
    amp.connect(out)
    src.start(t)
    src.stop(Math.min(off + 0.5, t + src.buffer.duration))
    this.curEnd = Math.max(this.curEnd, off + 0.5)
  }

  /** vibraphone: 0 soft mallets, motor off; 1 slow motor; 2 hard mallets, fast motor */
  private kpVibes(ev: NoteEv, out: AudioNode) {
    const { t, d, v, f, va, br, dk, hd } = this.kpNote(ev)
    const k = kpPick(va, 3)
    const hard = [0.6, 1, 1.5][k] * (0.35 + 0.9 * v)
    const ff = f * 2 ** (hd / 1200)
    const D = [0, 0.35, 0.5][k]
    const dest = k ? this.gain(1 - D / 2) : out
    const P: [number, number, number][] = [[1, 1, 2.2 * dk], [4, 0.25 * br * hard, 0.25]]
    if (!k) P.push([10, 0.06 * br * hard, 0.05])
    const end = this.sineStack(dest, t, d, ff, v * 0.5 * (1 + D / 2), P, 0.6)
    if (k) {
      // the motor turns the resonator discs: one shared tremolo for all bars
      const l = this.kpLfo(k === 1 ? 3.2 : 5.6, t, end)
      l.connect(this.gain(D / 2)).connect((dest as GainNode).gain)
      dest.connect(out)
    }
  }

  /** music box: 0 small comb, 1 large disc box (paired teeth beat against each other) */
  private kpMusicbox(ev: NoteEv, out: AudioNode) {
    const { t, d, v, f, va, br, dk, hd } = this.kpNote(ev)
    // cheap combs are a little out of tune
    const ff = f * 2 ** ((hd * 2) / 1200)
    if (kpPick(va, 2) === 0)
      this.sineStack(out, t, Math.max(d, 1.2), ff, v * 0.45, [[1, 1, 0.9 * dk], [3, 0.32 * br, 0.3], [5.9, 0.14 * br, 0.07]], 0.4)
    else
      this.sineStack(out, t, Math.max(d, 1.4), ff, v * 0.48, [[1, 0.7, 1.3 * dk], [1.0035, 0.42, 1.1 * dk], [3, 0.24 * br, 0.35]], 0.5)
  }

  /** synth keys: 0 poly pluck, 1 chorus poly with sub, 2 poly brass swell */
  private kpSynthkeys(ev: NoteEv, out: AudioNode) {
    const { t, d, v, f, T, va, br, dk, dt, hd } = this.kpNote(ev)
    const k = kpPick(va, 3)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: [0.012, 0.01, 0.04][k], peak: v * (k === 1 ? 0.36 : 0.3), tau: 0.35, sus: 0.5, rel: [0.3, 0.35, 0.25][k] })
    const lp = this.filter('lowpass', 1000, [1, 0.7, 1.5][k])
    if (k === 0) {
      lp.frequency.value = (2500 + 3000 * v) * br
      lp.frequency.setTargetAtTime((700 + f) * br, t, 0.4 * dk)
    } else if (k === 1) {
      lp.frequency.value = (1600 + 2200 * v) * br
      lp.frequency.setTargetAtTime((500 + f * 1.2) * br, t, 0.6 * dk)
    } else {
      lp.frequency.setValueAtTime((400 + f) * br, t)
      lp.frequency.linearRampToValueAtTime((1800 + 3200 * v) * br, t + 0.08)
      lp.frequency.setTargetAtTime((900 + f) * br, t + 0.08, 0.5 * dk)
    }
    const wt = T.character < 0.4 ? 'sawtooth' : T.character < 0.75 ? 'pulse25' : 'triangle'
    if (k === 1) for (const c of [-dt * 1.5, dt * 1.5]) this.kpOsc('sawSub', f / 2, t, stop, c + hd).connect(lp)
    else for (const c of [-dt, dt]) this.osc(wt, f * kpCents(c + hd), t, stop).connect(lp)
    lp.connect(amp).connect(out)
  }

  /** overdriven guitar: 0 crunch, 1 fuzz, 2 neck pickup (dark, round) */
  private kpDistguitar(ev: NoteEv, out: AudioNode) {
    const { t, d, v, f, T, va, br, dk, dt, hd } = this.kpNote(ev)
    const k = kpPick(va, 3)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.004, peak: v * 0.35, tau: 1.2 * dk, sus: 0.6, rel: 0.06 })
    const lp = this.filter('lowpass', Math.min(f * [8, 10, 5][k] * br * (0.7 + 0.5 * v), 4500), 0.7)
    const w = k === 1 ? 1.8 : 1
    const o1 = this.osc('sawtooth', f * kpCents(-dt * 0.4 * w + hd), t, stop)
    const o2 = this.osc(k === 2 ? 'triangle' : k === 0 && T.character > 0.5 ? 'square' : 'sawtooth', f * kpCents(dt * 0.4 * w + hd), t, stop)
    // the pick bends the string sharp for a moment
    for (const o of [o1, o2]) {
      o.detune.automationRate = 'k-rate'
      o.detune.setValueAtTime(25 * v * TUNE.pick, t)
      o.detune.setTargetAtTime(0, t, 0.012)
      o.connect(lp)
    }
    lp.connect(amp).connect(out)
  }

  /** tonewheel organ: drawbar registration and Leslie speed (stopped / chorale / tremolo) per song */
  private kpOrgan(ev: NoteEv, out: AudioNode) {
    const { t, d, v, f, T, va, dt, hd } = this.kpNote(ev)
    const reg = kpPick(va, KP_ORGAN.length)
    const perc = KP_ORGAN[reg][1]
    const les = Math.floor(va * KP_ORGAN.length * 3) % 3
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.006, peak: v * 0.32 * KP_ORGAN[reg][2], tau: 3, sus: 0.95, rel: 0.05 })
    const o = this.kpOsc(`organ:${reg}`, f / 2, t, stop, -dt * 0.15 + hd * 0.3)
    o.connect(amp)
    if (perc && f * perc < this.sr * 0.4) {
      // single-trigger percussion: a decaying 2nd or 3rd harmonic
      this.kpHit('perc', amp, t, 0.55, (f * perc * kpCents(hd * 0.3)) / 1000, stop)
    }
    if (les && d > 0.2) {
      // rotating horn doppler, in phase across notes (the bus adds the swirl of the autopan)
      o.frequency.automationRate = 'k-rate'
      this.kpLfo(les === 1 ? 0.8 : 6.6, t, stop).connect(this.gain(f * 0.5 * (les === 1 ? 0.004 : 0.0025))).connect(o.frequency)
    }
    amp.connect(out)
    // key contact click (organs are not velocity sensitive)
    this.kpHit('click', out, t, (T.character < 0.5 ? 0.05 : 0.09) * TUNE.keyClick, 0.7 + 0.6 * T.bright)
  }

  /** clavinet pickup/filter tabs: 0 brilliant, 1 treble, 2 medium, 3 soft (lower pickup) */
  private kpClav(ev: NoteEv, out: AudioNode) {
    const { t, d, v, f, T, va, br, dk, hd } = this.kpNote(ev)
    const k = kpPick(va, 4)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * 0.4 * [1, 1, 0.68, 0.68][k], tau: 0.3 * dk, sus: 0.25, rel: 0.025 })
    const hp = this.filter('highpass', [220, 380, 180, 120][k], 0.7)
    const lp = this.filter('lowpass', f * (5 + 8 * v) * br * [1.2, 1.1, 0.8, 0.5][k], [2, 2.5, 1.6, 1.2][k])
    lp.frequency.setTargetAtTime(f * 3 * br * [1.2, 1.2, 0.9, 0.6][k], t, 0.07)
    const wt = k === 0 ? (T.character > 0.5 ? 'pulse25' : 'pulse12') : k === 1 ? 'pulse12' : 'pulse25'
    this.osc(wt, f * kpCents(hd), t, stop).connect(hp).connect(lp).connect(amp).connect(out)
    // the yarn damper slapping the string at key-up
    if (d > 0.05 && v > 0.3) this.kpHit('thump', out, Math.max(t + d, t + 0.02), 0.04 * TUNE.thump, 1.5)
  }

  /** chord stab: 0 detuned saws, 1 M1-style organ stab, 2 dub chord (square, dark, longer) */
  private kpStab(ev: NoteEv, out: AudioNode) {
    const { t, d, v, f, T, va, br, dk, dt, hd } = this.kpNote(ev)
    const k = kpPick(va, 3)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, d, { a: 0.002, peak: v * [0.32, 0.36, 0.14][k], tau: [0.18, 0.22, 0.3][k] * dk, sus: [0.15, 0.2, 0.25][k], rel: 0.06 })
    const lp = this.filter('lowpass', 1000, k === 1 ? 1 : 2 + 4 * T.character)
    if (k === 0) {
      lp.frequency.value = (900 + 5000 * v) * br
      lp.frequency.setTargetAtTime(450 * br, t, 0.1 * dk)
      this.osc('sawtooth', f * kpCents(-dt + hd), t, stop).connect(lp)
      this.osc('sawtooth', f * kpCents(dt + hd), t, stop).connect(lp)
      this.osc('square', f / 2, t, stop).connect(this.gain(0.4)).connect(lp)
    } else if (k === 1) {
      lp.frequency.value = (2500 + 3500 * v) * br
      lp.frequency.setTargetAtTime(1500 * br, t, 0.15 * dk)
      this.kpOsc('organ:2', f / 2, t, stop, -dt * 0.3 + hd).connect(lp)
      this.kpOsc('organ:2', f / 2, t, stop, dt * 0.3 + hd).connect(lp)
    } else {
      lp.frequency.value = (600 + 2600 * v) * br
      lp.frequency.setTargetAtTime(320 * br, t, 0.18 * dk)
      this.osc('square', f * kpCents(-dt * 0.5 + hd), t, stop).connect(lp)
      this.osc('square', f * kpCents(dt * 0.5 + hd), t, stop).connect(lp)
    }
    lp.connect(amp).connect(out)
  }

  /** synth pluck: 0 saw pair, 1 hollow square + saw, 2 resonant zap */
  private kpPluck(ev: NoteEv, out: AudioNode) {
    const { t, d, v, f, T, va, dt, hd } = this.kpNote(ev)
    const k = kpPick(va, 3)
    const amp = this.gain(0)
    const stop = this.env(amp.gain, t, Math.min(d, 0.4), { a: 0.002, peak: v * 0.42 * [1, 0.72, 0.85][k], tau: 0.12 + 0.4 * T.decay, sus: 0, rel: 0.15 })
    const lp = this.filter('lowpass', f * (4 + 8 * T.bright) * (0.6 + 0.6 * v), (1 + 3 * T.character) * (k === 2 ? 1.8 : 1))
    lp.frequency.setTargetAtTime(f * 1.2, t, (0.05 + 0.12 * T.decay) * [1, 1.3, 0.7][k])
    const s = k === 2 ? 0.3 : 0.5
    this.osc(k === 1 ? 'square' : 'sawtooth', f * kpCents(-dt * s + hd), t, stop).connect(lp)
    this.osc('sawtooth', f * kpCents(dt * s + hd), t, stop).connect(lp)
    lp.connect(amp).connect(out)
  }

  /** 8-bit pulse: 0 plain, 1 octave blip on attack, 2 thin 12.5% duty; volume steps in 1/15ths at 60 Hz */
  private kpChip(ev: NoteEv, out: AudioNode) {
    const { t, d, v, f, T, va } = this.kpNote(ev)
    const k = kpPick(va, 3)
    const amp = this.gain(0)
    const off = Math.max(t + d, t + 0.02)
    const pk = v * (k === 2 ? 0.33 : 0.22)
    const tau = 0.25 + 1.5 * T.decay
    const q = (x: number) => (Math.max(1, Math.round((x / pk) * 15)) / 15) * pk
    const nf = Math.min(Math.ceil((off - t) * 60), 90)
    for (let i = 0; i < nf; i++) amp.gain.setValueAtTime(q(pk * (0.5 + 0.5 * Math.exp(-i / 60 / tau))), t + i / 60)
    amp.gain.setTargetAtTime(0, off, 0.007)
    const stop = off + 0.05
    const o = this.osc(k === 2 ? 'pulse12' : T.character > 0.5 ? 'pulse50' : 'pulse25', f, t, stop)
    if (k === 1) {
      o.detune.setValueAtTime(1200, t)
      o.detune.setValueAtTime(0, t + 1 / 60)
    }
    o.connect(amp).connect(out)
  }

  /** harp: 0 concert (warm, long), 1 celtic (brighter, shorter), 2 lyre (hollow, strong octave) */
  private kpHarp(ev: NoteEv, out: AudioNode) {
    const { t, d, v, m, f, va, br, dk, hd } = this.kpNote(ev)
    const P = [[1.5, 0.35, 0.15, 0.06], [1.1, 0.42, 0.25, 0.12], [1.3, 0.6, 0.08, 0.04]][kpPick(va, 3)]
    const reg = Math.min(1.6, Math.max(0.6, 2 ** ((60 - m) / 24)))
    const hard = 0.45 + 0.8 * v
    this.sineStack(out, t, Math.max(d, 1.5), f * 2 ** (hd / 1200), v * 0.5, [[1, 1, P[0] * dk * reg], [2, P[1] * br * hard, 0.5 * reg], [3, P[2] * br * hard, 0.2], [4.02, P[3] * br * hard, 0.1]], 0.8)
  }

  /** mallets: 0 rosewood marimba, 1 xylophone, 2 soft-mallet marimba */
  private kpMarimba(ev: NoteEv, out: AudioNode) {
    const { t, d, v, m, f, va, br, dk, hd } = this.kpNote(ev)
    const k = kpPick(va, 3)
    // resonator tubes: low bars ring longer
    const reg = Math.min(2, Math.max(0.5, 2 ** ((60 - m) / 18)))
    const hard = 0.4 + 0.9 * v
    const P: [number, number, number][] =
      k === 0 ? [[1, 1, 0.35 * dk * reg], [3.93, 0.3 * br * hard, 0.06], [9.2, 0.08 * br * hard, 0.02]]
      : k === 1 ? [[1, 1, 0.2 * dk * reg], [3, 0.4 * br * hard, 0.07], [6.1, 0.14 * br * hard, 0.025]]
      : [[1, 1, 0.45 * dk * reg], [3.93, 0.12 * br * hard, 0.05]]
    this.sineStack(out, t, Math.max(d, 0.4), f * 2 ** (hd / 1200), v * (k === 1 ? 0.76 : 0.6), P, 0.2)
  }

  /** pads: warm (4 waveform recipes), strings (0 chamber section, 1 string machine), choir (0 aah, 1 ooh, 2 ooh->aah) */
  private kpPad(kind: string, ev: NoteEv, out: AudioNode) {
    const { t, d, v, f, T, va, br, dk, dt } = this.kpNote(ev)
    const amp = this.gain(0)
    const a = (kind === 'strings' ? 0.5 : kind === 'choir' ? 1.2 : 0.9) * dk
    const off = Math.max(t + d, t + a)
    const stop = off + 2.2
    const peak = (G: number) => {
      amp.gain.setValueAtTime(0, t)
      amp.gain.linearRampToValueAtTime(v * 0.12 * G, t + a)
      amp.gain.setTargetAtTime(0, off, 0.45)
    }
    if (kind === 'warm') {
      const k = kpPick(va, 4)
      peak([1, 1.96, 1.26, 1.32][k])
      const fc = 1900 * br * [1, 0.8, 1.2, 0.9][k]
      const lp = this.filter('lowpass', fc, [0.6, 1.4, 0.5, 0.7][k])
      // the filter opens with the swell
      lp.frequency.setValueAtTime(fc * 0.45, t)
      lp.frequency.linearRampToValueAtTime(fc, t + a)
      if (d > 2) {
        lp.detune.automationRate = 'k-rate'
        this.kpLfo(0.13 + 0.1 * T.character, t, stop).connect(this.gain(450)).connect(lp.detune)
      }
      if (k === 0) for (const det of [-dt * 0.7, 0, dt * 0.8]) this.osc('pad', f * kpCents(det), t, stop).connect(lp)
      else if (k === 1) {
        for (const det of [-dt * 0.9, dt * 0.9]) this.kpOsc('sawSub', f / 2, t, stop, det).connect(lp)
      } else if (k === 2) for (const det of [-dt * 0.5, dt * 0.6]) this.kpOsc('glass', f, t, stop, det).connect(lp)
      else for (const det of [-dt * 0.5, dt * 0.6]) this.kpOsc('hollowSub', f / 2, t, stop, det).connect(lp)
      lp.connect(amp).connect(out)
    } else if (kind === 'strings') {
      const k = kpPick(va, 2)
      peak(k ? 1.24 : 1)
      const fc = (k ? 2400 : 1600) * br
      const lp = this.filter('lowpass', fc, k ? 0.5 : 0.6)
      const oscs = k
        ? [this.kpOsc('machine', f, t, stop, -dt * 0.5), this.osc('sawtooth', f * kpCents(dt * 0.5), t, stop)]
        : [-dt * 0.7, 0, dt * 0.8].map((c) => this.osc('sawtooth', f * kpCents(c), t, stop))
      // one LFO, tapped in opposite directions: the voices drift apart and back
      const lfo = this.osc('sine', k ? 0.63 : 5.3, t, stop)
      const g1 = this.gain(0)
      const g2 = this.gain(0)
      const dep = k ? 14 : 9
      g1.gain.setValueAtTime(0, t)
      g1.gain.linearRampToValueAtTime(dep, t + (k ? 0.05 : 0.4))
      g2.gain.setValueAtTime(0, t)
      g2.gain.linearRampToValueAtTime(-dep * 0.8, t + (k ? 0.05 : 0.55))
      // pitch modulation at control rate: per-sample detune is costly and buys nothing here
      for (const o of oscs) o.detune.automationRate = 'k-rate'
      lfo.connect(g1).connect(oscs[0].detune)
      lfo.connect(g2).connect(oscs[oscs.length - 1].detune)
      if (k) {
        // string machine: 8' + 4' saws with an ensemble-like slow drift
        for (const o of oscs) o.connect(lp)
      } else {
        // section: bows bite in slightly flat and darker, players vibrato independently
        lp.frequency.setValueAtTime(Math.min(fc, f * 1.5 + 300), t)
        lp.frequency.linearRampToValueAtTime(fc, t + Math.min(0.3, a))
        oscs.forEach((o, i) => {
          o.detune.setValueAtTime(5 * i - 14, t)
          o.detune.setTargetAtTime(0, t, 0.07)
          o.connect(lp)
        })
      }
      lp.connect(amp).connect(out)
    } else {
      // choir: two glottal sources (a section, not a soloist) through wide formants
      const k = kpPick(va, 3)
      peak(2.6)
      // the sources drift against each other like a section; the second sings an
      // octave up, so the pair never beats down to silence
      const o1 = this.osc('glottal', f * kpCents(-dt * 0.35), t, stop)
      const o2 = this.osc('glottal', f * 2 * kpCents(dt * 0.35), t, stop)
      // a gentle vibrato that settles in after the onset, each note at its own rate (so
      // the chord's voices don't pulse together) and the octave voice a touch faster.
      // An automation curve on detune at control rate: no extra nodes per note
      if (d > 0.6) {
        const t0 = t + 0.25
        const r = 4.6 + 1.1 * this.kpHash(ev.m, t, 3)
        const cents = 9 + 7 * T.character
        const ramp = Math.min(1.2, d * 0.5)
        const CPS = 100 // curve points per second
        const n = Math.ceil((stop - t0) * CPS) + 1
        ;[o1, o2].forEach((o, i) => {
          const c = new Float32Array(n)
          const w = 2 * Math.PI * r * (1 + 0.045 * i)
          for (let j = 0; j < n; j++) {
            const x = j / CPS
            c[j] = cents * (1 - 0.2 * i) * Math.min(1, x / ramp) * Math.sin(w * x)
          }
          o.detune.automationRate = 'k-rate'
          o.detune.setValueCurveAtTime(c, t0, (n - 1) / CPS)
        })
      }
      const v1 = KP_CHOIR[k === 0 ? 0 : 1]
      const v2 = KP_CHOIR[k === 1 ? 1 : 0]
      const glide = Math.min(3, Math.max(a, d * 0.7))
      // F1 straight in, F2 at its level; F3 (presence) as a peak on top of F1's band
      const b1 = this.filter('bandpass', v1.f[0], 5)
      const b2 = this.filter('bandpass', v1.f[1], 7)
      const g2 = this.gain(v1.a[1] * 1.4)
      const p3 = this.filter('peaking', v1.f[2], 3)
      p3.gain.value = 9 * br
      for (const o of [o1, o2]) {
        o.connect(b1)
        o.connect(b2)
      }
      if (k === 2) {
        for (const [b, i] of [[b1, 0], [b2, 1], [p3, 2]] as const) {
          b.frequency.setValueAtTime(v1.f[i], t + a * 0.3)
          b.frequency.linearRampToValueAtTime(v2.f[i], t + glide)
        }
        g2.gain.setValueAtTime(v1.a[1] * 1.4, t + a * 0.3)
        g2.gain.linearRampToValueAtTime(v2.a[1] * 1.4, t + glide)
      }
      b1.connect(amp)
      b2.connect(g2).connect(amp)
      amp.connect(p3).connect(out)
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
    const air = v * (0.015 + 0.05 * T.character) * [2, 1, 1.4][vr] * (1.25 - 0.5 * v) * TUNE.breath
    this.lbBurst(ng.gain, t, t + d, from ? air : v * (vr === 2 ? 0.55 : 0.35) * TUNE.chiff, air, 0.025, 0.04)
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
      const air = v * (vr === 0 ? 0.2 : tin ? 0.05 : 0.1) * TUNE.breath
      this.lbBurst(ng.gain, t, t + d, from ? air : air * (tin ? 6 : 2) * TUNE.chiff, air, 0.03, 0.04)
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
    const vib = d > 0.3 ? this.lbVib(t, stop, 5, f * 0.003 * TUNE.vibrato, 0.35) : null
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
    const vib = d > 0.3 ? this.lbVib(t, stop, 5.5, f * (0.006 + 0.01 * T.detune) * TUNE.vibrato, Math.min(0.3, d * 0.5)) : null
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
        o.detune.setValueAtTime(c + 12 * TUNE.pick, t)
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
    const vib = d > 0.4 ? this.lbVib(t, stop, 5.3, f * 0.004 * TUNE.vibrato, 0.35) : null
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
    const vib = vr === 1 && d > 0.3 ? this.lbVib(t, stop, 4.8, f * (0.002 + 0.004 * T.detune) * TUNE.vibrato, 0.3) : null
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
    const air = v * 0.035 * [3, 1, 1.2][vr] * (1.3 - 0.6 * v) * TUNE.breath
    this.lbBurst(ng.gain, t, off, from ? air : air + v * 0.06 * TUNE.chiff, air, 0.06, 0.04)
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
    this.env(ng.gain, t, d, { a: 0.02, peak: v * 0.025 * [1, 1, 3][vr] * TUNE.breath, tau: 0.08, sus: [0.2, 0.2, 0.5][vr], rel: 0.1 })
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
    this.env(ng.gain, t, d, { a: 0.015, peak: v * 0.3 * br * k * gust * TUNE.breath * (gust > 1 ? TUNE.chiff : 1), tau: 0.09, sus: (0.3 + 0.2 * T.character) / gust, rel: 0.15 })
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
    tg.gain.linearRampToValueAtTime(v * 0.9 * [1.4, 1, 0.7][vr] * TUNE.thump, t + 0.003)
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
    const lp = this.filter('lowpass', this.lbClamp(f * 45 * tone * (0.5 + 0.6 * v) * TUNE.pick), 0.9)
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
    cg.gain.setValueAtTime(v * (pop ? 0.35 : 0.18) * TUNE.fretClick, t)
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
