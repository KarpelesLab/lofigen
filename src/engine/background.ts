// Keeping the radio alive on a locked phone / in a background tab.
//
// Mobile browsers treat a bare AudioContext as "web content making noise":
// iOS Safari suspends (state "interrupted") it when the screen locks, and
// neither iOS nor Android show lock-screen controls for it. A playing
// <audio> element is a real media session though, so on mobile the master
// output is routed through a MediaStreamAudioDestinationNode into a hidden
// <audio> element instead of straight to ctx.destination. Never both at
// once (that would double the signal with a latency offset: an audible echo).
// Desktop keeps the direct, lowest-latency path.
import type { SongPlan } from './types'

/** route through a media element? (localStorage 'lofigen.bgAudio' = 'on' | 'off' overrides) */
export function wantMediaElement(): boolean {
  if (typeof navigator === 'undefined') return false
  try {
    const o = localStorage.getItem('lofigen.bgAudio')
    if (o === 'on') return true
    if (o === 'off') return false
  } catch {
    /* storage blocked */
  }
  const ua = navigator.userAgent
  const iPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
  return /Android|iPhone|iPad|iPod/i.test(ua) || iPadOS
}

/** where the master output goes: ctx.destination, or a stream into an <audio> element */
export class OutputRoute {
  readonly el: HTMLAudioElement | null = null
  private ctx: AudioContext
  private node: AudioNode
  private dest: MediaStreamAudioDestinationNode | null = null
  private direct = false
  private selfPause = false
  /** the browser / OS paused the element (headphones unplugged, audio focus lost) */
  onExternalPause: () => void = () => {}

  constructor(ctx: AudioContext, node: AudioNode) {
    this.ctx = ctx
    this.node = node
    // iOS 16.4+: a "playback" session ignores the ring/silent switch and may keep playing when locked
    const as = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
    if (as) {
      try {
        as.type = 'playback'
      } catch {
        /* ignore */
      }
    }
    if (wantMediaElement() && typeof ctx.createMediaStreamDestination === 'function') {
      try {
        this.dest = ctx.createMediaStreamDestination()
        const el = document.createElement('audio')
        el.setAttribute('playsinline', '')
        el.setAttribute('aria-hidden', 'true')
        el.className = 'lofigen-out'
        el.style.display = 'none'
        el.srcObject = this.dest.stream
        el.addEventListener('pause', () => {
          if (!this.selfPause && !this.direct) this.onExternalPause()
          this.selfPause = false
        })
        document.body.appendChild(el)
        this.el = el
        node.connect(this.dest)
        console.debug('[lofigen] output via media element (background playback)')
        return
      } catch (e) {
        console.warn('[lofigen] media element output unavailable', e)
        this.dest = null
      }
    }
    this.useDirect()
  }

  private useDirect() {
    if (this.direct) return
    this.direct = true
    if (this.dest) {
      try {
        this.node.disconnect(this.dest)
      } catch {
        /* ignore */
      }
    }
    this.el?.pause()
    this.el?.remove()
    ;(this as { el: HTMLAudioElement | null }).el = null
    this.node.connect(this.ctx.destination)
  }

  /** call synchronously from the user gesture that starts playback */
  start() {
    const el = this.el
    if (!el || this.direct) return
    el.play().catch((e) => {
      // autoplay policy or no MediaStream playback: fall back to the plain path
      console.warn('[lofigen] media element output refused, using direct output', e)
      this.useDirect()
    })
  }

  pause() {
    if (!this.el || this.el.paused) return
    this.selfPause = true
    this.el.pause()
  }
}

let artCache: { hue: number; url: string } | null = null
function artwork(hue: number): string | null {
  if (artCache?.hue === hue) return artCache.url
  try {
    const c = document.createElement('canvas')
    c.width = c.height = 256
    const g = c.getContext('2d')!
    const grad = g.createLinearGradient(0, 0, 256, 256)
    grad.addColorStop(0, `hsl(${hue} 45% 22%)`)
    grad.addColorStop(1, `hsl(${(hue + 40) % 360} 55% 48%)`)
    g.fillStyle = grad
    g.fillRect(0, 0, 256, 256)
    g.fillStyle = `hsl(${hue} 80% 85% / 0.9)`
    g.beginPath()
    g.arc(128, 128, 56, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = `hsl(${hue} 45% 18%)`
    g.beginPath()
    g.arc(128, 128, 9, 0, Math.PI * 2)
    g.fill()
    artCache = { hue, url: c.toDataURL('image/png') }
    return artCache.url
  } catch {
    return null
  }
}

/** lock-screen / notification metadata, transport state and position */
export class MediaSessionSync {
  private plan: SongPlan | null = null
  private ok = typeof navigator !== 'undefined' && 'mediaSession' in navigator

  setHandlers(h: { play: () => void; pause: () => void; next: () => void; stop: () => void }) {
    if (!this.ok) return
    const ms = navigator.mediaSession
    const set = (a: MediaSessionAction, fn: () => void) => {
      try {
        ms.setActionHandler(a, fn)
      } catch {
        /* action not supported */
      }
    }
    set('play', h.play)
    set('pause', h.pause)
    set('nexttrack', h.next)
    set('stop', h.stop)
  }

  update(plan: SongPlan | null, elapsed: number, playing: boolean) {
    if (!this.ok) return
    const ms = navigator.mediaSession
    if (plan && plan !== this.plan) {
      const art = artwork(plan.hue)
      ms.metadata = new MediaMetadata({
        title: plan.title,
        artist: 'lofigen',
        album: plan.styleName,
        artwork: art ? [{ src: art, sizes: '256x256', type: 'image/png' }] : [],
      })
    }
    this.plan = plan
    ms.playbackState = plan ? (playing ? 'playing' : 'paused') : 'none'
    if (plan && 'setPositionState' in ms) {
      try {
        const duration = plan.musicLen
        ms.setPositionState({ duration, position: Math.max(0, Math.min(duration, elapsed)), playbackRate: 1 })
      } catch {
        /* ignore */
      }
    }
  }
}
