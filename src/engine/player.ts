// Endless live player: renders songs ahead of time and schedules them gaplessly
// on a realtime AudioContext through the (live-tweakable) master chain.
import { MediaSessionSync, OutputRoute } from './background'
import { Master, type JamStage } from './fx'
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
  /** a given plan (favorite, song link), not one of the radio's */
  given?: boolean
}

export type PlayerState = 'stopped' | 'loading' | 'playing' | 'paused'

export interface NowPlaying {
  plan: SongPlan
  elapsed: number
  section: Section | null
}

/** live performance effects on the jam pad */
export type JamKind = 'kill' | 'riser' | 'fall' | 'breakdown' | 'repeat8' | 'repeat16' | 'tape'
export type JamStatus = Partial<Record<JamKind, 'armed' | 'on'>>

interface JamSlot {
  id: number
  kind: JamKind
  /** context time the effect kicks in */
  t0: number
  /** context time of the press (tap vs hold) */
  pressed: number
  /** where a tap ends */
  tapEnd: number
  /** earliest sensible end */
  minEnd: number
  /** grid a held effect is released on */
  unit: 'beat' | 'bar'
  end: number | null
}

const JAM_STAGE: Record<JamKind, JamStage> = {
  kill: 'filter',
  riser: 'filter',
  fall: 'filter',
  breakdown: 'filter',
  repeat8: 'repeat',
  repeat16: 'repeat',
  tape: 'tape',
}
/** scheduling headroom for jam moves (s) */
const LEAD = 0.05
/** a press shorter than this is a tap: the effect runs its default length */
const TAP = 0.35
/** while the page is hidden, keep at least this much audio queued (timers get throttled) */
const HIDDEN_AHEAD = 240
/** never hold more than this much not-yet-played audio (~350 kB/s of float stereo) */
const MAX_AHEAD = 360
/** a skip to an already rendered song: the new one starts this soon, over a quick fade */
const SKIP_LEAD = 0.08

const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

export class LivePlayer {
  ctx: AudioContext | null = null
  analyser: AnalyserNode | null = null
  state: PlayerState = 'stopped'
  seed: number
  history: SongPlan[] = []
  onChange: () => void = () => {}
  error: string | null = null

  private master: Master | null = null
  private route: OutputRoute | null = null
  private session = new MediaSessionSync()
  private gen: GenSettings
  private fx: FxSettings
  private version = 0
  /** bumped by taste changes: they never discard rendered songs */
  private tasteVersion = 0
  private index = 0
  private queue: Scheduled[] = []
  private busy = false
  private watchdog: number | null = null
  private skipTo: number | null = null
  /** "more like this": upcoming songs are variations of this one */
  pinned: SongPlan | null = null
  /** given plans (favorites, a song link) to play before the radio carries on */
  private given: SongPlan[] = []
  /** renders of given plans, started the moment they are picked (alongside any radio render) */
  private givenRenders = new Map<SongPlan, { job: Promise<AudioBuffer>; done: boolean }>()
  /** a radio song rendered (or rendering) but put aside for given songs: it plays once the radio resumes */
  private spare: { plan: SongPlan; job: Promise<AudioBuffer>; version: number } | null = null
  /** wakes the pump out of waiting on a render (given songs were picked) */
  private kick: () => void = () => {}
  /** live radio: the song index the set arc (gen.arc) starts from */
  private arcStart = 0

  constructor(gen: GenSettings, fx: FxSettings, seed: number) {
    this.gen = gen
    this.fx = fx
    this.seed = seed
    this.session.setHandlers({
      play: () => this.play(),
      pause: () => this.pause(),
      next: () => this.skip(),
      stop: () => this.pause(),
    })
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        // hidden: queue more audio; visible again: recover from an OS interruption
        if (!hidden()) this.revive()
        this.pump()
        this.changed()
      })
    }
  }

  private changed() {
    const np = this.state === 'stopped' ? null : this.nowPlaying()
    this.session.update(np?.plan ?? null, np?.elapsed ?? 0, this.state === 'playing')
    this.onChange()
  }

  private ensureCtx() {
    if (this.ctx) return this.ctx
    const ctx = new AudioContext({ latencyHint: 'playback' })
    this.ctx = ctx
    this.master = new Master(ctx, this.fx)
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 2048
    this.analyser.smoothingTimeConstant = 0.82
    this.master.output.connect(this.analyser)
    this.route = new OutputRoute(ctx, this.analyser)
    this.route.onExternalPause = () => this.pause()
    // iOS "interrupted" (call, Siri, lock without a media session): resume when allowed
    ctx.onstatechange = () => {
      if (this.state === 'playing' && ctx.state !== 'running') this.revive()
    }
    return ctx
  }

  /** the OS suspended the context behind our back: try to get it running again */
  private revive() {
    const ctx = this.ctx
    if (!ctx || this.state !== 'playing' || ctx.state === 'running' || ctx.state === 'closed') return
    this.route?.start()
    ctx.resume().catch(() => {})
  }

  async play() {
    const ctx = this.ensureCtx()
    // must happen synchronously inside the user gesture
    this.route?.start()
    if (this.fading) this.cancelFade()
    if (this.state === 'paused') {
      this.state = 'playing'
      await ctx.resume()
      this.changed()
      return
    }
    if (this.state !== 'stopped') return
    this.state = 'loading'
    this.error = null
    this.changed()
    await ctx.resume()
    if (this.watchdog === null) this.watchdog = window.setInterval(() => this.tick(), 2000)
    this.pump()
  }

  private tick() {
    this.revive()
    this.pump()
    this.changed()
  }

  async pause() {
    if (!this.ctx || this.state !== 'playing') return
    // flip the state first so onstatechange doesn't fight the suspend
    this.state = 'paused'
    this.route?.pause()
    await this.ctx.suspend()
    this.changed()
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
    this.jams = {}
    this.master?.jam?.reset()
    this.state = 'stopped'
    if (this.watchdog !== null) clearInterval(this.watchdog)
    this.watchdog = null
    this.route?.pause()
    this.ctx?.suspend()
    this.changed()
  }

  /** restart the endless stream from a given seed (at song `index`) */
  reseed(seed: number, index = 0) {
    const was = this.state
    this.stop()
    this.seed = seed
    this.index = index
    this.history = []
    this.given = []
    this.givenRenders.clear()
    this.spare = null
    this.arcStart = index
    // whatever the radio was rendering belongs to the old playlist: stop waiting for it
    this.version++
    this.kick()
    if (was === 'playing' || was === 'loading') this.play()
    this.changed()
  }

  skip() {
    const ctx = this.ctx
    if (!ctx || this.state === 'stopped') return
    const now = ctx.currentTime
    const cur = this.current()
    const up = this.queue.filter((q) => q.start > now)
    // the next song is ready: cut over almost at once; otherwise fade out while it renders
    const g = this.given[0]
    const ready = up.length > 0 ? !!up[0].given || up[0].version === this.version : !!g && !!this.givenRenders.get(g)?.done
    const at = now + (ready ? SKIP_LEAD : 0.9)
    if (cur) {
      cur.gain.gain.cancelScheduledValues(now)
      cur.gain.gain.setTargetAtTime(0, now + (ready ? SKIP_LEAD * 0.5 : 0), ready ? 0.06 : 0.25)
      try {
        cur.src.stop(now + (ready ? 0.6 : 1.5))
      } catch {
        /* ignore */
      }
      cur.nextAt = at
      cur.skipped = true
    }
    // pull the upcoming songs forward (or drop them if they were rendered with old settings)
    let prev: Scheduled | null = null
    let stale = false
    for (const q of up) {
      try {
        q.src.stop()
      } catch {
        /* ignore */
      }
      this.queue.splice(this.queue.indexOf(q), 1)
      // once one song is stale, everything after it has to be re-planned too
      stale ||= !q.given && q.version !== this.version
      if (!stale) {
        prev = this.schedule(q.plan, q.buffer, prev ? this.startAfter(prev, q.plan, !!q.given) : at, q.version, q.given)
      } else if (q.given) {
        this.given.push(q.plan)
        this.history = this.history.filter((h) => h !== q.plan)
      } else {
        this.index = Math.min(this.index, q.plan.index)
        this.history = this.history.filter((h) => h !== q.plan)
      }
    }
    if (!prev) this.skipTo = at
    if (this.state === 'paused') {
      this.state = 'playing'
      this.route?.start()
      ctx.resume().then(() => this.changed())
    }
    this.pump()
    this.changed()
  }

  setFx(fx: FxSettings) {
    this.fx = fx
    this.master?.set(fx)
  }

  /** keep generating variations of a song (or stop with null) */
  pin(plan: SongPlan | null) {
    this.pinned = plan
    this.setGen(this.gen)
    this.changed()
  }

  /**
   * taste / time-of-day drift changed: it applies from the next song that isn't
   * rendered yet. Rendered songs are kept, so a 👎 can skip to one at once.
   */
  setTaste(gen: GenSettings) {
    this.gen = gen
    this.tasteVersion++
  }

  /** new generation settings: songs that haven't started yet get re-rendered */
  setGen(gen: GenSettings) {
    const arcChanged = (gen.arc ?? 'flat') !== (this.gen.arc ?? 'flat')
    this.gen = gen
    this.version++
    this.spare = null
    const ctx = this.ctx
    if (ctx) this.dropUpcoming(ctx.currentTime + 1.5, true)
    // a new set shape starts from the next song that isn't locked in yet
    if (arcChanged) this.arcStart = this.index
    if (ctx) this.pump()
  }

  /** the generation settings a radio song is planned with (the set arc anchored where it was picked) */
  private planGen(): GenSettings {
    return this.gen.arc && this.gen.arc !== 'flat' ? { ...this.gen, arcStart: this.arcStart } : this.gen
  }

  /** forget the queued songs starting after t (they get planned / rendered again) */
  private dropUpcoming(t: number, keepGiven = false) {
    const drop = this.queue.filter((q) => q.start > t && !(keepGiven && q.given))
    for (const q of drop) {
      try {
        q.src.stop()
      } catch {
        /* ignore */
      }
      this.queue.splice(this.queue.indexOf(q), 1)
      this.history = this.history.filter((h) => h !== q.plan)
      if (!q.given) this.index = Math.min(this.index, q.plan.index)
    }
    // given songs go back in line, in order
    this.given.unshift(...drop.filter((q) => q.given).map((q) => q.plan))
  }

  /**
   * play these exact plans (favorites, a song link), then carry on with the radio.
   * `now`: cut to the first one (as soon as it's rendered); otherwise they are
   * cued and start with the next press of play.
   */
  playPlans(plans: SongPlan[], now = true) {
    if (!plans.length) return
    if (this.ctx && this.state !== 'stopped') {
      // the radio's next song is ready: keep it for when the radio resumes
      const t = this.ctx.currentTime
      const keep = this.queue.find((q) => q.start > t && !q.given && q.version === this.version)
      this.dropUpcoming(t)
      if (keep) this.spare = { plan: keep.plan, job: Promise.resolve(keep.buffer), version: keep.version }
    }
    this.given = [...plans]
    for (const p of this.givenRenders.keys()) if (!this.given.includes(p)) this.givenRenders.delete(p)
    if (!now) return this.changed()
    if (this.state === 'stopped') this.play()
    // start rendering the pick right away, next to whatever the radio is rendering
    this.prerender(plans[0])
    this.kick()
    if (this.state !== 'loading') this.skip()
  }

  /**
   * start rendering a plan that may be picked soon (hovering ▶ on a favorite),
   * so playing it starts almost at once. Only the latest such plan is kept.
   */
  prerender(plan: SongPlan) {
    const ctx = this.ctx
    if (!ctx || this.givenRenders.has(plan)) return
    for (const p of this.givenRenders.keys()) if (!this.given.includes(p)) this.givenRenders.delete(p)
    const r = { job: renderSong(plan, ctx.sampleRate).then((x) => x.buffer), done: false }
    r.job.then(
      () => (r.done = true),
      () => this.givenRenders.delete(plan),
    )
    this.givenRenders.set(plan, r)
  }

  /** keep a radio song for later, if it's still the radio's next one (and nothing better is kept) */
  private putAside(plan: SongPlan, job: Promise<AudioBuffer>, version: number) {
    if (plan.index === this.index && version === this.version && !this.spare) this.spare = { plan, job, version }
  }

  /** the given plan waiting to be played first, if any */
  cued(): SongPlan | null {
    return this.given[0] ?? null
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

  /** when `plan` starts after `prev`: a given song never beat-matches into whatever came before it */
  private startAfter(prev: Scheduled, plan: SongPlan, given: boolean) {
    if (prev.skipped) return prev.nextAt
    return given ? prev.start + prev.plan.musicLen + GAP : nextStart(prev.start, prev.plan, plan)
  }

  private schedule(plan: SongPlan, buffer: AudioBuffer, start: number, version: number, given = false): Scheduled {
    const ctx = this.ctx!
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const gain = ctx.createGain()
    src.connect(gain).connect(this.master!.input)
    src.start(start)
    this.master!.setTempo(plan.bpm, start)
    const item: Scheduled = { plan, buffer, src, gain, start, nextAt: start + plan.musicLen + GAP, version, given }
    src.onended = () => {
      // let go of the audio right away (a skipped song would otherwise linger)
      src.disconnect()
      gain.disconnect()
      const i = this.queue.indexOf(item)
      if (i >= 0) this.queue.splice(i, 1)
      this.pump()
      this.changed()
    }
    this.queue.push(item)
    // one entry per song (a favorite played again moves to the top)
    if (!this.history.includes(plan)) this.history = [...this.history.filter((h) => h.seed !== plan.seed || h.title !== plan.title), plan]
    if (this.history.length > 50) this.history.shift()
    // lock-screen metadata flips when the song actually starts
    setTimeout(() => this.changed(), Math.max(0, start - ctx.currentTime) * 1000 + 60)
    return item
  }

  /** seconds of rendered audio still to play */
  private ahead(now: number) {
    const last = this.queue[this.queue.length - 1]
    if (!last) return 0
    // a skipped song is on its way out
    return Math.max(0, (last.skipped ? last.nextAt : last.start + last.buffer.duration) - now)
  }

  /** is enough audio queued? One song ahead normally; while hidden, minutes of it */
  private enoughQueued(now: number) {
    if (!this.queue.some((q) => q.start > now)) return false
    return !hidden() || this.ahead(now) >= HIDDEN_AHEAD
  }

  /** would rendering this song hold too much audio in memory? (always allow one song ahead) */
  private tooMuch(now: number, plan: SongPlan) {
    if (!this.queue.some((q) => q.start > now)) return false
    return this.ahead(now) + plan.musicLen + GAP > MAX_AHEAD
  }

  private async pump() {
    if (this.busy || !this.ctx) return
    this.busy = true
    try {
      while (this.state === 'playing' || this.state === 'loading') {
        const ctx = this.ctx
        const now = ctx.currentTime
        this.queue = this.queue.filter((q) => q.start + q.buffer.duration > now - 0.5)
        if (this.enoughQueued(now)) break
        const last = this.queue[this.queue.length - 1]
        const prevPlan = last?.plan ?? this.history[this.history.length - 1]
        const version = this.version
        const taste = this.tasteVersion
        const given = this.given[0] ?? null
        // a radio song put aside for given songs is still good if nothing changed since
        const sp = !given && this.spare?.version === version && this.spare.plan.index === this.index ? this.spare : null
        const plan =
          given ??
          sp?.plan ??
          (this.pinned
            ? planSong(this.seed, this.index, this.planGen(), { template: this.pinned, prev: prevPlan })
            : planSong(this.seed, this.index, this.planGen(), { prev: prevPlan }))
        if (this.tooMuch(now, plan)) break
        if (!given) this.spare = null
        const t0 = performance.now()
        if (given) this.prerender(given)
        const job = (given && this.givenRenders.get(given)?.job) || sp?.job || renderSong(plan, ctx.sampleRate).then((x) => x.buffer)
        // given songs picked meanwhile don't wait for this render: it's set aside (or dropped) and they go first
        const woke = new Promise<null>((r) => (this.kick = () => r(null)))
        const buffer = await Promise.race([job, woke])
        this.kick = () => {}
        if (!buffer) {
          if (!given) this.putAside(plan, job, version)
          continue
        }
        if (!sp) console.debug(`[lofigen] rendered “${plan.title}” (${plan.musicLen.toFixed(0)}s) in ${(performance.now() - t0).toFixed(0)}ms${hidden() ? ' (hidden)' : ''}`)
        if ((this.state as PlayerState) === 'stopped') break
        if (given) {
          // the list of given songs changed while rendering (another favorite picked)
          if (this.given[0] !== given) continue
          this.given.shift()
          this.givenRenders.delete(given)
        } else {
          if (this.given.length) {
            // songs were given while rendering: they go first, this one waits
            this.putAside(plan, job, version)
            continue
          }
          if (version !== this.version) continue // settings changed while rendering
          // taste changed while rendering: re-plan, unless this song is needed soon
          if (taste !== this.tasteVersion && this.ahead(ctx.currentTime) > 20) continue
          this.index = plan.index + 1
        }
        const n2 = ctx.currentTime
        const lastNow = this.queue[this.queue.length - 1] ?? last
        let start = lastNow ? this.startAfter(lastNow, plan, !!given) : n2 + 0.15
        if (this.skipTo !== null) {
          start = Math.min(start, this.skipTo)
          this.skipTo = null
        }
        start = Math.max(start, n2 + 0.12)
        this.schedule(plan, buffer, start, given ? this.version : version, !!given)
        if (this.state === 'loading') this.state = 'playing'
        this.changed()
      }
    } catch (e) {
      console.error(e)
      this.error = String(e)
      this.stop()
    } finally {
      this.busy = false
    }
  }

  // ---- jam pad -------------------------------------------------------------

  private jams: Partial<Record<JamStage, JamSlot>> = {}
  private jamId = 0

  /** the song whose grid applies at context time t */
  private songAt(t: number): Scheduled | null {
    let s: Scheduled | null = null
    for (const q of this.queue) if (q.start <= t + 1e-6) s = q
    return s ?? this.queue.find((q) => q.start > t) ?? null
  }

  private unit(t: number, u: 'beat' | 'bar') {
    const p = this.songAt(t)?.plan
    return p ? (u === 'bar' ? p.bar : p.beat) : 0.5
  }

  /** first beat / downbeat at or after t, on the grid of whichever song plays then */
  private quant(t: number, u: 'beat' | 'bar'): number {
    const s = this.songAt(t)
    if (!s) return t
    const step = u === 'bar' ? s.plan.bar : s.plan.beat
    const g = t <= s.start ? s.start : s.start + Math.ceil((t - s.start) / step - 1e-6) * step
    const nxt = this.queue.find((q) => q.start > s.start + 1e-6)
    if (nxt && g > nxt.start + 1e-6) return this.quant(Math.max(t, nxt.start), u)
    return g
  }

  /**
   * hit a jam pad. It starts on the next beat; release with jamRelease: a quick
   * tap runs the effect for its musical length, a hold lasts until release and
   * then lets go on the next beat / downbeat. Returns null if nothing plays.
   */
  jamPress(kind: JamKind, opts: { bars?: number } = {}): number | null {
    const ctx = this.ctx
    const jam = this.master?.jam
    if (!ctx || !jam || this.state !== 'playing' || !this.queue.length) return null
    const now = ctx.currentTime
    const stage = JAM_STAGE[kind]
    const bars = Math.max(1, opts.bars ?? 2)
    const beatT = this.quant(now + LEAD, 'beat')
    const beat = this.unit(beatT, 'beat')
    const bar = this.unit(beatT, 'bar')
    let t0 = beatT
    let tapEnd: number
    let minEnd = t0 + beat
    let unit: 'beat' | 'bar' = 'bar'
    if (kind === 'kill') {
      tapEnd = this.quant(t0 + bar, 'bar')
      jam.filter('kill', t0, t0)
    } else if (kind === 'riser' || kind === 'fall' || kind === 'breakdown') {
      tapEnd = this.quant(t0 + bars * bar - beat / 2, 'bar')
      jam.filter(kind, t0, kind === 'breakdown' ? t0 + beat : tapEnd)
    } else if (kind === 'tape') {
      const spin = Math.min(1.8, Math.max(0.7, 2 * beat))
      minEnd = t0 + spin + 0.05
      tapEnd = this.quant(minEnd, 'bar')
      jam.tapeStop(t0, spin)
    } else {
      // repeat the slice starting on the beat: let it play once, then loop it
      const slice = beat / (kind === 'repeat8' ? 2 : 4)
      jam.prepare('repeat')
      t0 = beatT + slice
      tapEnd = beatT + 2 * beat
      minEnd = t0 + slice
      unit = 'beat'
      jam.repeat(t0, slice)
    }
    const id = ++this.jamId
    this.jams[stage] = { id, kind, t0, pressed: now, tapEnd, minEnd, unit, end: null }
    return id
  }

  /** let go of a pad; `as` forces tap or hold behaviour (latched pads) */
  jamRelease(id: number, as?: 'tap' | 'hold') {
    const ctx = this.ctx
    const jam = this.master?.jam
    if (!ctx || !jam) return
    const slot = Object.values(this.jams).find((s) => s.id === id)
    if (!slot || slot.end !== null) return
    const now = ctx.currentTime
    const tap = as ? as === 'tap' : now - slot.pressed < TAP
    let end = tap ? slot.tapEnd : this.quant(Math.max(now + LEAD, slot.minEnd), slot.unit)
    end = Math.max(end, slot.minEnd, now + LEAD)
    slot.end = end
    const stage = JAM_STAGE[slot.kind]
    if (stage === 'filter') jam.filterEnd(end)
    else if (stage === 'repeat') jam.repeatEnd(end)
    else jam.tapeEnd(end)
  }

  /** which pads are armed (waiting for the grid) or sounding */
  jamStatus(): JamStatus {
    const now = this.ctx?.currentTime ?? 0
    const out: JamStatus = {}
    if (this.state !== 'playing' && this.state !== 'paused') return out
    for (const s of Object.values(this.jams)) {
      if (s.end !== null && now >= s.end) continue
      out[s.kind] = now < s.t0 ? 'armed' : 'on'
    }
    return out
  }
}
