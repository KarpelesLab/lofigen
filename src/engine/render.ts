// Renders one SongPlan to an AudioBuffer with an OfflineAudioContext.
import { compose, type DrumKind, type NoteEv, type Score } from './composer'
import { Instruments, type InstId } from './instruments'
import { crushCurve, getIR, tanhCurve } from './samples'
import type { SongPlan } from './types'

const DRUM_GAIN: Record<DrumKind, number> = {
  kick: 1, snare: 0.72, rim: 0.45, hat: 0.3, ohat: 0.26, shaker: 0.14, ride: 0.26, brush: 0.35, perc: 0.45,
}
const DRUM_PAN: Partial<Record<DrumKind, number>> = { hat: 0.3, ohat: 0.3, shaker: -0.4, ride: 0.35, perc: -0.25, rim: 0.1 }

export interface RenderedSong {
  plan: SongPlan
  buffer: AudioBuffer
}

/** target RMS of a rendered song before the master chain (~ -18 dBFS) */
const TARGET_RMS = 0.125

export async function renderSong(plan: SongPlan, sampleRate: number, opts: { raw?: boolean } = {}): Promise<RenderedSong> {
  const score = compose(plan)
  const total = plan.musicLen + plan.tail
  const length = Math.ceil(total * sampleRate)
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate })
  buildGraph(ctx, plan, score)
  const buffer = await ctx.startRendering()
  if (!opts.raw) postProcess(buffer, plan, score)
  return { plan, buffer }
}

function buildGraph(ctx: OfflineAudioContext, plan: SongPlan, sc: Score) {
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
    if (a.ramp) out.gain.exponentialRampToValueAtTime(Math.max(1e-4, a.v), a.t)
    else out.gain.setValueAtTime(a.v, a.t)
  }
  out.connect(ctx.destination)
  const songLp = ctx.createBiquadFilter()
  songLp.type = 'lowpass'
  songLp.Q.value = 0.9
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

  // sidechain ducking from the kick
  const duck = g(1)
  const amt = 0.5 * plan.pump
  if (amt > 0.01) {
    for (const k of [...sc.kicks].sort((a, b) => a - b)) {
      duck.gain.setTargetAtTime(1 - amt, k, 0.004)
      duck.gain.setTargetAtTime(1, k + 0.045, 0.1)
    }
  }
  duck.connect(mix)

  const part = (gain: number, dest: AudioNode, verb: number, echoSend = 0) => {
    const bus = g(gain)
    bus.connect(dest)
    if (verb > 0) bus.connect(g(verb)).connect(room)
    if (echoSend > 0) bus.connect(g(echoSend)).connect(echo)
    const slots = new Map<number, AudioNode>()
    return (pan: number | undefined) => {
      const p = Math.round((pan ?? 0) * 3) / 3
      if (p === 0) return bus
      let s = slots.get(p)
      if (!s) {
        s = panner(p * 0.8)
        s.connect(bus)
        slots.set(p, s)
      }
      return s
    }
  }

  // keys: optional autopan tremolo for electric pianos
  let keysDest: AudioNode = duck
  if (plan.keys === 'rhodes' || plan.keys === 'wurli') {
    const ap = panner(0)
    const lfo = ctx.createOscillator()
    lfo.frequency.value = 1 / (plan.beat * 2)
    const depth = g(0.35)
    lfo.connect(depth).connect(ap.pan)
    lfo.start(0)
    ap.connect(duck)
    keysDest = ap
  }
  const keysGain = { rhodes: 1.05, wurli: 0.95, piano: 1.2, guitar: 1.1, vibes: 1.0, musicbox: 0.85, synthkeys: 1.6 }[plan.keys]
  const keys = part(keysGain, keysDest, 0.35)
  const play = (inst: InstId, evs: NoteEv[], dest: (p?: number) => AudioNode) => {
    for (const e of evs) ins.play(inst, e, dest(e.pan))
  }
  play(plan.keys, sc.keys, keys)

  if (sc.pad.length) {
    const pad = part(0.5, duck, 0.7)
    play(`pad:${plan.pad}`, sc.pad, pad)
  }

  if (sc.lead.length) {
    const lead = part(0.7, mix, 0.45, 0.35)
    play(plan.lead, sc.lead, () => lead(0.15))
  }

  if (sc.extra.length) {
    const extra = part(0.55, mix, 0.6, 0.5)
    play(sc.extraInst, sc.extra, () => extra(-0.35))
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
    const bass = part(plan.bass === '808' ? 0.13 : 0.42, dest, 0)
    play(plan.bass, sc.bass, bass)
  }

  if (sc.drums.length) {
    ins.setKit(plan.kit)
    const drumBus = g({ dusty: 0.4, tight: 0.45, soft: 0.55, jazz: 0.95, '808': 0.5 }[plan.kit])
    if (plan.kit === 'dusty' || plan.kit === 'tight') {
      const sh = ctx.createWaveShaper()
      sh.curve = tanhCurve(plan.kit === 'dusty' ? 1.6 : 1.3)
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = plan.kit === 'dusty' ? 8500 : 12000
      drumBus.connect(sh).connect(lp).connect(mix)
    } else drumBus.connect(mix)
    drumBus.connect(g(0.12)).connect(room)
    const slots = new Map<number, AudioNode>()
    const slot = (p: number) => {
      if (!p) return drumBus
      let s = slots.get(p)
      if (!s) {
        s = panner(p)
        s.connect(drumBus)
        slots.set(p, s)
      }
      return s
    }
    for (const e of sc.drums) ins.drum({ ...e, v: e.v * DRUM_GAIN[e.kind] }, slot(DRUM_PAN[e.kind] ?? 0))
  }
}

function postProcess(buffer: AudioBuffer, plan: SongPlan, sc: Score) {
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

  // loudness normalisation over the musical part
  const end = Math.min(chans[0].length, Math.floor(plan.musicLen * sr))
  let s = 0
  for (const ch of chans) for (let i = 0; i < end; i++) s += ch[i] * ch[i]
  const rms = Math.sqrt(s / (2 * Math.max(1, end)))
  if (rms > 1e-6) {
    const gn = TARGET_RMS / rms
    for (const ch of chans) for (let i = 0; i < ch.length; i++) ch[i] *= gn
  }
  // fade the very end of the tail to zero
  const fl = Math.floor(0.3 * sr)
  for (const ch of chans) for (let i = 0; i < fl; i++) ch[ch.length - 1 - i] *= i / fl
}
