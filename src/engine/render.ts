// Renders one SongPlan to an AudioBuffer with an OfflineAudioContext.
import { compose, type DrumKind, type NoteEv, type Score } from './composer'
import { Instruments, type InstId } from './instruments'
import { crushCurve, getIR, getKit, tanhCurve } from './samples'
import type { SongPlan, Timbre } from './types'
import { integratedLoudness } from './loudness'
import { STYLE_MAP } from './styles'

const DRUM_GAIN: Record<DrumKind, number> = {
  kick: 1, snare: 0.72, rim: 0.45, hat: 0.3, ohat: 0.26, shaker: 0.14, ride: 0.26, brush: 0.35, perc: 0.45,
  crash: 0.32, clap: 0.62, tom: 0.6, riser: 0.18, bell: 0.2, phat: 0.26,
}
/** velocity tilt per piece: [corner Hz of the tilt, velocity that plays the sample as is] */
const DRUM_VEL: Record<Exclude<DrumKind, 'riser'>, [number, number]> = {
  kick: [900, 0.9], snare: [2500, 0.9], clap: [2000, 0.85], tom: [1500, 0.8], perc: [1500, 0.6], rim: [2000, 0.6], brush: [2500, 0.6],
  hat: [6000, 0.6], ohat: [5000, 0.6], ride: [5000, 0.6], shaker: [6000, 0.5], crash: [4000, 0.7], bell: [2000, 0.7], phat: [3500, 0.5],
}
const DRUM_PAN: Partial<Record<DrumKind, number>> = { hat: 0.3, ohat: 0.3, shaker: -0.4, ride: 0.35, perc: -0.25, rim: 0.1, crash: -0.35, clap: 0.05, bell: 0.45, phat: 0.25 }

/** instruments that go through a distortion + cabinet stage on their bus */
const DRIVE: Partial<Record<string, [drive: number, cab: number]>> = {
  distguitar: [7, 4200], distlead: [9, 4500], reese: [2.2, 2500], acid: [2, 6000], organ: [1.6, 7000], clav: [1.4, 8000], logdrum: [2.4, 3200],
  mutegtr: [2.2, 3600],
}

const KEYS_GAIN: Record<string, number> = {
  rhodes: 1.05, wurli: 0.95, piano: 1.2, guitar: 1.1, vibes: 1.0, musicbox: 0.85, synthkeys: 1.3, distguitar: 0.3, organ: 1.3,
  clav: 1.0, stab: 1.7, pluck: 1.5, chip: 1.3, harp: 1.0, marimba: 1.1, epiano: 1.1, cleangtr: 1.5, koto: 1.0, mutegtr: 1.15, horns: 1.7,
}

export interface RenderedSong {
  plan: SongPlan
  buffer: AudioBuffer
  /** loudness-normalisation gain that was applied (1 when raw) */
  gain: number
}

/** score parts that can be rendered on their own (stems) */
export type ScorePart = 'keys' | 'keys2' | 'pad' | 'lead' | 'extra' | 'bass' | 'drums'

export interface RenderOptions {
  /** skip post-processing (tape stop, loudness normalisation, end fade) */
  raw?: boolean
  /**
   * render only these parts of the score. The song is composed exactly as
   * usual (same notes, same kick ducking), so the part renders sum to the full
   * song before any non-linear song-bus stage (only the per-song crunch is one).
   */
  only?: ScorePart[]
  /** use this normalisation gain instead of measuring the render's loudness */
  gain?: number
}

/** target RMS of a rendered song before the master chain (~ -18 dBFS) */
/** integrated loudness target of the raw song (before the master chain), LUFS */
const TARGET_LUFS = -12.5
const CHILL_OFFSET = -1

export async function renderSong(plan: SongPlan, sampleRate: number, opts: RenderOptions = {}): Promise<RenderedSong> {
  const score = compose(plan)
  if (opts.only) {
    const keep = new Set(opts.only)
    for (const k of ['keys', 'keys2', 'pad', 'lead', 'extra', 'bass', 'drums'] as const) if (!keep.has(k)) score[k] = []
  }
  const total = plan.musicLen + plan.tail
  const length = Math.ceil(total * sampleRate)
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate })
  // node-web-audio-api's suspend() is unreliable (native panics), so in Node the
  // note voices are pre-rendered into per-part stems in short windows instead.
  const jit = typeof window !== 'undefined' && !(globalThis as { __lofigenNoJit?: boolean }).__lofigenNoJit
  const stems = !jit && !(globalThis as { __lofigenNoStems?: boolean }).__lofigenNoStems
  const { jobs, ins, lanes } = buildGraph(ctx, plan, score, stems)
  if (stems) await renderStems(ctx, lanes)
  // Create note nodes just in time: Chrome keeps pulling every connected node on
  // each render quantum, so building the whole song up-front is quadratic.
  const W = 2
  const buckets: (() => void)[][] = []
  for (const j of jobs) (buckets[Math.max(0, Math.floor(j.t / W))] ??= []).push(j.run)
  const runBucket = (k: number) => buckets[k]?.forEach((f) => f())
  runBucket(0)
  runBucket(1)
  let flushed = false
  const flushAll = (from: number) => {
    if (flushed) return
    flushed = true
    for (let j = from; j < buckets.length; j++) runBucket(j)
  }
  if (!jit) flushAll(2)
  else
    for (let k = 1; k * W < total - 0.05 && k + 1 < buckets.length; k++) {
      ctx
        .suspend(k * W)
        .then(() => {
          ins.reap(k * W)
          if (!flushed) runBucket(k + 1)
          return ctx.resume()
        })
        .catch((e) => {
          // never lose notes: fall back to scheduling the rest immediately
          console.warn('[lofigen] suspend failed, scheduling remaining notes up front', e)
          flushAll(k + 1)
        })
    }
  const buffer = await ctx.startRendering()
  const gain = opts.raw ? 1 : postProcess(buffer, plan, score, opts.gain)
  return { plan, buffer, gain }
}

interface Job {
  t: number
  run: () => void
}

/** one instrument part: its notes end up summed (and panned) into `bus` */
interface Lane {
  bus: GainNode
  notes: { inst: InstId; e: NoteEv; pan: number; tn: Timbre }[]
}

const slotOf = (pan: number | undefined) => Math.round((pan ?? 0) * 3) / 3

/**
 * Render every lane's voices in short windows (each its own small context, so
 * the engine never carries thousands of idle nodes), then feed the resulting
 * stereo stems into the lanes' buses in the main graph.
 */
async function renderStems(main: OfflineAudioContext, lanes: Lane[]) {
  const sr = main.sampleRate
  const length = main.length
  const used = lanes.filter((l) => l.notes.length)
  if (!used.length) return
  const stems = used.map(() => [new Float32Array(length), new Float32Array(length)])
  const all = used.flatMap((l, li) => l.notes.map((n) => ({ ...n, li }))).sort((a, b) => a.e.t - b.e.t)
  // ~4 s windows, aligned to the 128-frame render quantum so k-rate automation
  // lands on the same frames as in a single-context render
  const WN = 128 * Math.round((4 * sr) / 128)
  const C = used.length * 2
  let prev: Instruments | null = null
  let k = 0
  for (let s0 = 0; s0 < length && k < all.length; s0 += WN) {
    const w0 = s0 / sr
    const notes: typeof all = []
    while (k < all.length && all[k].e.t < (s0 + WN) / sr) notes.push(all[k++])
    if (!notes.length) continue
    const end = Math.max(...notes.map((n) => n.e.t + n.e.d)) + 3.5
    const len = Math.min(length - s0, Math.ceil((end - w0) * sr))
    if (len <= 0) continue
    const ctx = new OfflineAudioContext({ numberOfChannels: C, length: len, sampleRate: sr })
    ctx.destination.channelInterpretation = 'discrete'
    const merger = ctx.createChannelMerger(C)
    merger.connect(ctx.destination)
    const slots = used.map((_, li) => {
      const sum = ctx.createGain()
      sum.channelCount = 2
      sum.channelCountMode = 'explicit'
      const split = ctx.createChannelSplitter(2)
      sum.connect(split)
      split.connect(merger, 0, li * 2)
      split.connect(merger, 1, li * 2 + 1)
      const m = new Map<number, AudioNode>([[0, sum]])
      return (p: number) => {
        let n = m.get(p)
        if (!n) {
          const sp = ctx.createStereoPanner()
          sp.pan.value = p * 0.8
          sp.connect(sum)
          m.set(p, sp)
          n = sp
        }
        return n
      }
    })
    const ins = new Instruments(ctx)
    ins.toff = w0
    if (prev) ins.inherit(prev)
    prev = ins
    for (const n of notes) ins.play(n.inst, { ...n.e, t: n.e.t - w0 }, slots[n.li](n.pan), n.tn)
    const buf = await ctx.startRendering()
    for (let li = 0; li < used.length; li++)
      for (let c = 0; c < 2; c++) {
        const src = buf.getChannelData(li * 2 + c)
        const dst = stems[li][c]
        for (let i = 0; i < src.length; i++) dst[s0 + i] += src[i]
      }
  }
  used.forEach((l, li) => {
    const b = main.createBuffer(2, length, sr)
    b.getChannelData(0).set(stems[li][0])
    b.getChannelData(1).set(stems[li][1])
    const src = main.createBufferSource()
    src.buffer = b
    src.connect(l.bus)
    src.start(0)
  })
}

function buildGraph(ctx: OfflineAudioContext, plan: SongPlan, sc: Score, stems: boolean): { jobs: Job[]; ins: Instruments; lanes: Lane[] } {
  const jobs: Job[] = []
  const lanes: Lane[] = []
  const ins = new Instruments(ctx)
  const g = (v = 1) => {
    const n = ctx.createGain()
    n.gain.value = v
    return n
  }
  const panner = (p: number) => {
    const n = ctx.createStereoPanner()
    n.pan.value = p
    return n
  }

  // song output: automation gain + filter
  const out = g()
  for (const a of sc.gain) {
    if (a.ramp && a.lin) out.gain.linearRampToValueAtTime(a.v, a.t)
    else if (a.ramp) out.gain.exponentialRampToValueAtTime(Math.max(1e-4, a.v), a.t)
    else out.gain.setValueAtTime(a.v, a.t)
  }
  out.connect(ctx.destination)
  const songLp = ctx.createBiquadFilter()
  songLp.type = 'lowpass'
  songLp.Q.value = 0.9
  songLp.frequency.automationRate = 'k-rate'
  for (const a of sc.filter) {
    if (a.ramp) songLp.frequency.exponentialRampToValueAtTime(a.v, a.t)
    else songLp.frequency.setValueAtTime(a.v, a.t)
  }
  songLp.connect(out)

  // optional per-song crunch (sampler-style bit reduction)
  const mix = g()
  if (plan.crush > 0) {
    const dry = g(1 - plan.crush * 0.6)
    const wet = g(plan.crush * 0.6)
    const sh = ctx.createWaveShaper()
    sh.curve = crushCurve(Math.round(10 - 4 * plan.crush))
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 9000 - 4000 * plan.crush
    mix.connect(dry).connect(lp)
    mix.connect(sh).connect(wet).connect(lp)
    lp.connect(songLp)
  } else mix.connect(songLp)

  // room reverb
  const room = ctx.createConvolver()
  room.normalize = false
  const [irL, irR] = getIR('room', ctx.sampleRate)
  const irb = ctx.createBuffer(2, irL.length, ctx.sampleRate)
  irb.getChannelData(0).set(irL)
  irb.getChannelData(1).set(irR)
  room.buffer = irb
  const roomRet = g(0.55 * plan.reverb)
  room.connect(roomRet).connect(songLp)

  // lead echo (dotted eighth)
  const echo = ctx.createDelay(3)
  echo.delayTime.value = plan.beat * 0.75
  const efb = g(0.32)
  const elp = ctx.createBiquadFilter()
  elp.type = 'lowpass'
  elp.frequency.value = 2600
  echo.connect(elp).connect(efb).connect(echo)
  const eret = g(0.28)
  elp.connect(eret).connect(mix)

  // sidechain ducking from the kick, as an envelope buffer driving the gain
  // (thousands of automation events on one AudioParam are very slow)
  const duck = g(1)
  const amt = 0.5 * plan.pump
  if (amt > 0.01 && sc.kicks.length) {
    duck.gain.value = 0
    const sr = ctx.sampleRate
    const env = ctx.createBuffer(1, ctx.length, sr)
    const d = env.getChannelData(0)
    d.fill(1)
    const kicks = [...sc.kicks].sort((a, b) => a - b)
    const atk = 0.004 * sr
    const hold = 0.045 * sr
    const rel = 0.1 * sr
    for (const k of kicks) {
      const s0 = Math.floor(k * sr)
      const n = Math.min(d.length - s0, Math.floor(hold + rel * 5))
      for (let i = 0; i < n; i++) {
        const dip = i < hold ? 1 - Math.exp(-i / atk) : Math.exp(-(i - hold) / rel)
        const v = 1 - amt * dip
        if (v < d[s0 + i]) d[s0 + i] = v
      }
    }
    const es = ctx.createBufferSource()
    es.buffer = env
    es.connect(duck.gain)
    es.start(0)
  }
  duck.connect(mix)

  const part = (gain: number, dest: AudioNode, verb: number, echoSend = 0) => {
    const bus = g(gain)
    bus.connect(dest)
    if (verb > 0) bus.connect(g(verb)).connect(room)
    if (echoSend > 0) bus.connect(g(echoSend)).connect(echo)
    const slots = new Map<number, AudioNode>()
    const lane: Lane = { bus, notes: [] }
    lanes.push(lane)
    const slot = (p: number) => {
      if (p === 0) return bus
      let s = slots.get(p)
      if (!s) {
        s = panner(p * 0.8)
        s.connect(bus)
        slots.set(p, s)
      }
      return s
    }
    return { lane, slot }
  }

  const drive = (inst: string, dest: AudioNode): AudioNode => {
    const d = DRIVE[inst]
    if (!d) return dest
    const pre = g(1)
    const sh = ctx.createWaveShaper()
    sh.curve = tanhCurve(d[0])
    sh.oversample = '2x'
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 80
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = d[1]
    pre.connect(sh).connect(hp).connect(lp).connect(g(d[0] > 4 ? 0.5 : 0.8)).connect(dest)
    return pre
  }

  // keys: optional autopan tremolo for electric pianos (fast rotary for organ)
  let keysDest: AudioNode = duck
  if (plan.keys === 'rhodes' || plan.keys === 'wurli' || plan.keys === 'organ') {
    const ap = panner(0)
    const lfo = ctx.createOscillator()
    lfo.frequency.value = plan.keys === 'organ' ? 5.5 : 1 / (plan.beat * 2)
    const depth = g(plan.keys === 'organ' ? 0.2 : 0.35)
    lfo.connect(depth).connect(ap.pan)
    lfo.start(0)
    ap.connect(duck)
    keysDest = ap
  }
  const keys = part(KEYS_GAIN[plan.keys] ?? 1, drive(plan.keys, keysDest), 0.35, plan.keysEcho)
  const tone = plan.tone
  const play = (inst: InstId, evs: NoteEv[], to: ReturnType<typeof part>, tn = tone.keys, fixedPan?: number) => {
    for (const e of evs) {
      const p = slotOf(fixedPan ?? e.pan)
      if (stems) to.lane.notes.push({ inst, e, pan: p, tn })
      else {
        const d = to.slot(p)
        jobs.push({ t: e.t, run: () => ins.play(inst, e, d, tn) })
      }
    }
  }
  play(plan.keys, sc.keys, keys)
  if (plan.keys2 && sc.keys2.length) {
    const k2 = part(0.6 * (KEYS_GAIN[plan.keys2] ?? 1), drive(plan.keys2, duck), 0.45, plan.keysEcho * 0.5 + 0.1)
    play(plan.keys2, sc.keys2, k2, { ...tone.keys, character: 1 - tone.keys.character, variant: ((tone.keys.variant ?? 0.5) + 0.37) % 1 })
  }

  if (sc.pad.length) {
    const pad = part(0.5, duck, 0.7)
    play(`pad:${plan.pad}`, sc.pad, pad, tone.pad)
  }

  if (sc.lead.length) {
    const lead = part(plan.lead === 'supersaw' ? 0.5 : 0.7, drive(plan.lead, mix), 0.45, 0.35)
    play(plan.lead, sc.lead, lead, tone.lead, 0.15)
  }

  if (sc.extra.length) {
    const extra = part(0.55, mix, 0.6, 0.5)
    play(sc.extraInst, sc.extra, extra, tone.lead, -0.35)
  }

  if (sc.bass.length) {
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 28
    let dest: AudioNode = hp
    hp.connect(duck)
    if (plan.bass === '808') {
      const sh = ctx.createWaveShaper()
      sh.curve = tanhCurve(2.2)
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 1800
      sh.connect(lp).connect(hp)
      dest = sh
    }
    const bassGain: Record<string, number> = { '808': 0.13, acid: 0.55, reese: 0.3, pick: 0.42, slap: 0.4, chipbass: 0.32, dxbass: 0.65, logdrum: 0.17 }
    const bass = part(bassGain[plan.bass] ?? 0.42, drive(plan.bass, dest), 0)
    play(plan.bass, sc.bass, bass, tone.bass)
  }

  if (sc.drums.length) {
    const drumBus = g({ dusty: 0.4, tight: 0.45, soft: 0.55, jazz: 1.2, '808': 0.5, rock: 0.42, '909': 0.28, break: 0.42, chip: 0.4, linn: 0.55, wood: 0.5, deep: 0.45, afro: 0.62 }[plan.kit])
    if (plan.kit === 'dusty' || plan.kit === 'tight') {
      const sh = ctx.createWaveShaper()
      sh.curve = tanhCurve(plan.kit === 'dusty' ? 1.6 : 1.3)
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = plan.kit === 'dusty' ? 8500 : 12000
      drumBus.connect(sh).connect(lp).connect(mix)
    } else drumBus.connect(mix)
    drumBus.connect(g(0.12)).connect(room)
    // one-shots are cheap to mix in JS and very expensive as thousands of nodes
    const src = ctx.createBufferSource()
    src.buffer = mixDrums(ctx, plan, sc)
    src.connect(drumBus)
    src.start(0)
  }
  jobs.sort((a, b) => a.t - b.t)
  return { jobs, ins, lanes }
}

/** gain that brings a song (its musical part) to the loudness target */
export function loudnessGain(chans: Float32Array[], plan: SongPlan, sr: number): number {
  const end = Math.min(chans[0].length, Math.floor(plan.musicLen * sr))
  const lufs = integratedLoudness(chans, sr, 0, end)
  if (!Number.isFinite(lufs)) return 1
  const target = TARGET_LUFS + (STYLE_MAP[plan.style]?.group === 'chill' ? CHILL_OFFSET : 0)
  return 10 ** (Math.max(-9, Math.min(9, target - lufs)) / 20)
}

function postProcess(buffer: AudioBuffer, plan: SongPlan, sc: Score, fixedGain?: number): number {
  const sr = buffer.sampleRate
  const chans = [buffer.getChannelData(0), buffer.getChannelData(1)]

  if (sc.tapeStopAt !== null) {
    const s0 = Math.floor(sc.tapeStopAt * sr)
    const D = Math.min(1.1, plan.musicLen + plan.tail - sc.tapeStopAt - 0.05)
    const n = Math.floor(D * sr)
    for (const ch of chans) {
      const src = ch.slice(s0, s0 + n + 2)
      for (let i = 0; i < n && s0 + i < ch.length; i++) {
        const t = i / sr
        const pos = (t - (t * t) / (2 * D)) * sr
        const k = Math.floor(pos)
        const fr = pos - k
        const v = (src[k] ?? 0) * (1 - fr) + (src[k + 1] ?? 0) * fr
        ch[s0 + i] = v * (1 - (i / n) ** 4)
      }
      ch.fill(0, Math.min(ch.length, s0 + n))
    }
  }

  // tape-speed wobble (imperfection layer): the playback speed swings up then down
  // over the window, so the read position wanders a few ms and lands back in time
  for (const w of sc.wobble ?? []) {
    const s0 = Math.max(0, Math.floor(w.t * sr))
    const n = Math.min(Math.floor(w.d * sr), chans[0].length - s0 - 2)
    if (n <= 0) continue
    const amp = (w.depth * n) / (2 * Math.PI) // samples of drift at the peak / 2
    const pad = Math.ceil(2 * amp) + 2
    for (const ch of chans) {
      const src = ch.slice(s0, Math.min(ch.length, s0 + n + pad))
      for (let i = 0; i < n; i++) {
        const pos = i + amp * (1 - Math.cos((2 * Math.PI * i) / n))
        const k = Math.floor(pos)
        const fr = pos - k
        ch[s0 + i] = (src[k] ?? 0) * (1 - fr) + (src[k + 1] ?? 0) * fr
      }
    }
  }

  // loudness normalisation (BS.1770, K-weighted & gated) over the musical part
  const gn = fixedGain ?? loudnessGain(chans, plan, sr)
  if (gn !== 1) for (const ch of chans) for (let i = 0; i < ch.length; i++) ch[i] *= gn
  // fade the very end of the tail to zero
  const fl = Math.floor(0.3 * sr)
  for (const ch of chans) for (let i = 0; i < fl; i++) ch[ch.length - 1 - i] *= i / fl
  return gn
}

function mixDrums(ctx: OfflineAudioContext, plan: SongPlan, sc: Score): AudioBuffer {
  const sr = ctx.sampleRate
  const kit = getKit(plan.kit, sr, plan.tone?.drums)
  const buf = ctx.createBuffer(2, ctx.length, sr)
  const L = buf.getChannelData(0)
  const R = buf.getChannelData(1)
  // open hats are choked by the next hat (the foot closes the cymbals)
  const hatTimes = sc.drums.filter((e) => e.kind === 'hat' || e.kind === 'ohat' || e.kind === 'phat').map((e) => e.t).sort((a, b) => a - b)
  const nextHat = (t: number) => {
    let lo = 0, hi = hatTimes.length
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (hatTimes[m] <= t + 0.02) lo = m + 1
      else hi = m
    }
    return lo < hatTimes.length ? hatTimes[lo] : Infinity
  }
  const count: Partial<Record<DrumKind, number>> = {}
  const last: Partial<Record<DrumKind, number>> = {}
  for (const e of sc.drums) {
    if (e.kind === 'riser') {
      riser(L, R, e.t, e.d ?? 2, e.v * DRUM_GAIN.riser, sr)
      continue
    }
    const set = kit[e.kind]
    const i = (count[e.kind] = (count[e.kind] ?? 0) + 1)
    // round robin: a deterministic shuffle that never repeats the previous variant
    const prev = last[e.kind] ?? 0
    const r = set.length > 1 ? (prev + 1 + ((Math.imul(i, 0x9e3779b1) >>> 16) % (set.length - 1))) % set.length : 0
    last[e.kind] = r
    const smp = set[r]
    // accented snares blend in the rimshot rendering
    const w = e.kind === 'snare' ? Math.min(1, Math.max(0, (e.v - 0.84) / 0.16)) * 0.7 : 0
    const hard = w > 0 ? kit.snareHard[r % kit.snareHard.length] : smp
    const rate = e.rate ?? 1 + (((i * 7919) % 13) - 6) * 0.003
    const p = DRUM_PAN[e.kind] ?? 0
    const gain = e.v * DRUM_GAIN[e.kind]
    const gl = gain * Math.cos(((p + 1) * Math.PI) / 4) * Math.SQRT2
    const gr = gain * Math.sin(((p + 1) * Math.PI) / 4) * Math.SQRT2
    // velocity tilt: soft hits lose top end and attack, hard ones gain some
    const [fc, vref] = DRUM_VEL[e.kind]
    const bright = Math.min(1.25, Math.max(0.3, (e.v / vref) ** 0.8))
    const a = 1 - Math.exp((-2 * Math.PI * fc) / sr)
    let lp = 0
    const start = e.t * sr
    const s0 = Math.ceil(start)
    let n = Math.floor((Math.min(smp.length, hard.length) - 1) / rate)
    let fade = 0
    if (e.kind === 'ohat') {
      const c = Math.floor((nextHat(e.t) - e.t) * sr)
      if (c < n) {
        const nn = Math.min(n, c + Math.floor(0.012 * sr))
        fade = nn - Math.max(0, c)
        n = nn
      }
    }
    const fadeAt = n - fade
    for (let k = 0; k < n && s0 + k < L.length; k++) {
      const pos = (s0 + k - start) * rate
      const j = Math.floor(pos)
      const fr = pos - j
      let v = smp[j] * (1 - fr) + smp[j + 1] * fr
      if (w > 0) v += w * (hard[j] * (1 - fr) + hard[j + 1] * fr - v)
      lp += a * (v - lp)
      v = lp + bright * (v - lp)
      if (k >= fadeAt) v *= (n - k) / fade
      L[s0 + k] += v * gl
      R[s0 + k] += v * gr
    }
  }
  return buf
}

/** white-noise sweep rising into a drop */
function riser(L: Float32Array, R: Float32Array, t: number, d: number, gain: number, sr: number) {
  const s0 = Math.floor(t * sr)
  const n = Math.min(Math.floor(d * sr), L.length - s0)
  let seed = 0x9e3779b9
  let l1 = 0, l2 = 0, r1 = 0, r2 = 0
  for (let i = 0; i < n; i++) {
    const x = i / n
    const fc = 300 * Math.pow(9000 / 300, x)
    const a = 1 - Math.exp((-2 * Math.PI * fc) / sr)
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const nl = seed / 2147483648 - 1
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const nr = seed / 2147483648 - 1
    // band-ish: low pass minus a slower low pass
    l1 += a * (nl - l1)
    l2 += a * 0.25 * (l1 - l2)
    r1 += a * (nr - r1)
    r2 += a * 0.25 * (r1 - r2)
    const env = gain * x * x * (i > n - 0.01 * sr ? (n - i) / (0.01 * sr) : 1)
    L[s0 + i] += (l1 - l2) * env * 2
    R[s0 + i] += (r1 - r2) * env * 2
  }
}
