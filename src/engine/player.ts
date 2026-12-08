// Endless live player: renders songs ahead of time and schedules them gaplessly
// on a realtime AudioContext through the (live-tweakable) master chain.
import { Master } from './fx'
import { GAP, nextStart, planSong } from './planner'
import { renderSong } from './render'
import type { FxSettings, GenSettings, Section, SongPlan } from './types'

interface Scheduled {
  plan: SongPlan
  buffer: AudioBuffer
  src: AudioBufferSourceNode
  gain: GainNode
  start: number
  /** when the following song should begin */
  nextAt: number
  /** user skipped it: the next song starts at nextAt */
  skipped?: boolean
  /** generation settings version the song was planned with */
  version: number
}

export type PlayerState = 'stopped' | 'loading' | 'playing' | 'paused'

export interface NowPlaying {
  plan: SongPlan
  elapsed: number
  section: Section | null
}

export class LivePlayer {
  ctx: AudioContext | null = null
  analyser: AnalyserNode | null = null
  state: PlayerState = 'stopped'
  seed: number
  history: SongPlan[] = []
  onChange: () => void = () => {}
  error: string | null = null

  private master: Master | null = null
  private gen: GenSettings
  private fx: FxSettings
  private version = 0
  private index = 0
  private queue: Scheduled[] = []
  private busy = false
  private watchdog: number | null = null
  private skipTo: number | null = null
  /** "more like this": upcoming songs are variations of this one */
  pinned: SongPlan | null = null

  constructor(gen: GenSettings, fx: FxSettings, seed: number) {
    this.gen = gen
    this.fx = fx
    this.seed = seed
  }

  private ensureCtx() {
    if (this.ctx) return this.ctx
    const ctx = new AudioContext({ latencyHint: 'playback' })
    this.ctx = ctx
    this.master = new Master(ctx, this.fx)
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 2048
    this.analyser.smoothingTimeConstant = 0.82
    this.master.output.connect(this.analyser).connect(ctx.destination)
    return ctx
  }

  async play() {
    const ctx = this.ensureCtx()
    if (this.fading) this.cancelFade()
    if (this.state === 'paused') {
      await ctx.resume()
      this.state = 'playing'
      this.onChange()
      return
    }
    if (this.state !== 'stopped') return
    this.state = 'loading'
    this.error = null
    this.onChange()
    await ctx.resume()
    if (this.watchdog === null) this.watchdog = window.setInterval(() => this.pump(), 2000)
    this.pump()
  }

  async pause() {
    if (!this.ctx || this.state !== 'playing') return
    await this.ctx.suspend()
    this.state = 'paused'
    this.onChange()
  }

  private fading = false
  /** fade the radio out over `sec` seconds, then pause (sleep timer) */
  async fadeOut(sec: number) {
    const ctx = this.ctx
    const out = this.master?.output
    if (!ctx || !out || this.state !== 'playing' || this.fading) return
    this.fading = true
    const now = ctx.currentTime
    out.gain.cancelScheduledValues(now)
    out.gain.setValueAtTime(out.gain.value, now)
    // equal-loudness-ish: most of the drop happens late
    out.gain.setValueCurveAtTime(Float32Array.from({ length: 64 }, (_, i) => Math.cos(((i / 63) * Math.PI) / 2) ** 2), now, sec)
    await new Promise((r) => setTimeout(r, sec * 1000 + 100))
    if (!this.fading) return
    await this.pause()
    this.cancelFade()
  }

  /** abort a running fade and restore full volume */
  cancelFade() {
    this.fading = false
    const out = this.master?.output
    if (!this.ctx || !out) return
    out.gain.cancelScheduledValues(0)
    out.gain.setValueAtTime(1, this.ctx.currentTime)
  }

  stop() {
    for (const q of this.queue) {
      try {
        q.src.stop()
      } catch {
        /* not started */
      }
    }
    this.queue = []
    this.state = 'stopped'
    if (this.watchdog !== null) clearInterval(this.watchdog)
    this.watchdog = null
    this.ctx?.suspend()
    this.onChange()
  }

  /** restart the endless stream from a given seed */
  reseed(seed: number) {
    const was = this.state
    this.stop()
    this.seed = seed
    this.index = 0
    this.history = []
    if (was === 'playing' || was === 'loading') this.play()
    this.onChange()
  }

  skip() {
    const ctx = this.ctx
    if (!ctx || this.state === 'stopped') return
    const now = ctx.currentTime
    const cur = this.current()
    if (cur) {
      cur.gain.gain.setTargetAtTime(0, now, 0.25)
      try {
        cur.src.stop(now + 1.5)
      } catch {
        /* ignore */
      }
      cur.nextAt = now + 0.9
      cur.skipped = true
    }
    // pull the upcoming song forward (or drop it if it was already rendered with old settings)
    const up = this.queue.filter((q) => q.start > now)
    for (const q of up) {
      try {
        q.src.stop()
      } catch {
        /* ignore */
      }
      this.queue.splice(this.queue.indexOf(q), 1)
      if (q.version === this.version) this.schedule(q.plan, q.buffer, now + 0.9, q.version)
      else this.index = Math.min(this.index, q.plan.index)
    }
    if (!up.length) this.skipTo = now + 0.9
    if (this.state === 'paused') this.ctx?.resume().then(() => ((this.state = 'playing'), this.onChange()))
    this.pump()
    this.onChange()
  }

  setFx(fx: FxSettings) {
    this.fx = fx
    this.master?.set(fx)
  }

  /** keep generating variations of a song (or stop with null) */
  pin(plan: SongPlan | null) {
    this.pinned = plan
    this.setGen(this.gen)
    this.onChange()
  }

  /** new generation settings: songs that haven't started yet get re-rendered */
  setGen(gen: GenSettings) {
    this.gen = gen
    this.version++
    const ctx = this.ctx
    if (!ctx) return
    const now = ctx.currentTime
    for (const q of this.queue.filter((q) => q.start > now + 1.5)) {
      try {
        q.src.stop()
      } catch {
        /* ignore */
      }
      this.queue.splice(this.queue.indexOf(q), 1)
      this.history = this.history.filter((h) => h !== q.plan)
      this.index = Math.min(this.index, q.plan.index)
    }
    this.pump()
  }

  current(): Scheduled | null {
    if (!this.ctx) return null
    const now = this.ctx.currentTime
    let cur: Scheduled | null = null
    for (const q of this.queue) if (q.start <= now) cur = q
    return cur
  }

  upNext(): SongPlan | null {
    if (!this.ctx) return null
    const now = this.ctx.currentTime
    return this.queue.find((q) => q.start > now)?.plan ?? null
  }

  nowPlaying(): NowPlaying | null {
    const cur = this.current()
    if (!cur || !this.ctx) return null
    const elapsed = this.ctx.currentTime - cur.start
    const barN = Math.floor(elapsed / cur.plan.bar)
    const section = cur.plan.sections.find((s) => barN >= s.startBar && barN < s.startBar + s.bars) ?? null
    return { plan: cur.plan, elapsed, section }
  }

  private schedule(plan: SongPlan, buffer: AudioBuffer, start: number, version: number) {
    const ctx = this.ctx!
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const gain = ctx.createGain()
    src.connect(gain).connect(this.master!.input)
    src.start(start)
    src.onended = () => {
      gain.disconnect()
      this.pump()
      this.onChange()
    }
    this.master!.setTempo(plan.bpm, start)
    const item: Scheduled = { plan, buffer, src, gain, start, nextAt: start + plan.musicLen + GAP, version }
    this.queue.push(item)
    if (!this.history.includes(plan)) this.history.push(plan)
    if (this.history.length > 50) this.history.shift()
  }

  private async pump() {
    if (this.busy || !this.ctx) return
    this.busy = true
    try {
      while (this.state === 'playing' || this.state === 'loading') {
        const ctx = this.ctx
        const now = ctx.currentTime
        this.queue = this.queue.filter((q) => q.start + q.buffer.duration > now - 0.5)
        const upcoming = this.queue.filter((q) => q.start > now)
        if (upcoming.length >= 1) break
        const last = this.queue[this.queue.length - 1]
        const prevPlan = last?.plan ?? this.history[this.history.length - 1]
        const version = this.version
        const plan = this.pinned
          ? planSong(this.seed, this.index, this.gen, { template: this.pinned, prev: prevPlan })
          : planSong(this.seed, this.index, this.gen, { prev: prevPlan })
        const t0 = performance.now()
        const { buffer } = await renderSong(plan, ctx.sampleRate)
        console.debug(`[lofigen] rendered “${plan.title}” (${plan.musicLen.toFixed(0)}s) in ${(performance.now() - t0).toFixed(0)}ms`)
        if ((this.state as PlayerState) === 'stopped') break
        if (version !== this.version) continue // settings changed while rendering
        this.index = plan.index + 1
        const n2 = ctx.currentTime
        const lastNow = this.queue[this.queue.length - 1] ?? last
        let start = lastNow ? (lastNow.skipped ? lastNow.nextAt : nextStart(lastNow.start, lastNow.plan, plan)) : n2 + 0.15
        if (this.skipTo !== null) {
          start = Math.min(start, this.skipTo)
          this.skipTo = null
        }
        start = Math.max(start, n2 + 0.12)
        this.schedule(plan, buffer, start, version)
        if (this.state === 'loading') this.state = 'playing'
        this.onChange()
      }
    } catch (e) {
      console.error(e)
      this.error = String(e)
      this.stop()
    } finally {
      this.busy = false
    }
  }
}
