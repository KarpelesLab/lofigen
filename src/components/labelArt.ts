// Record label art generated from a SongPlan: deterministic from the plan (hue,
// style, title, key, bpm, seed). Rendered once per song to an offscreen canvas,
// then blitted every frame by the visualizer (and reused by the share card).
import { Rng } from '../engine/rng'
import { NOTE_NAMES } from '../engine/theory'
import type { SongPlan, StyleId } from '../engine/types'

const SERIF = "'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif"
const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
const SANS = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
const INK = (a: number) => `rgba(18,16,26,${a})`
const LIGHT = (a: number) => `rgba(255,248,236,${a})`

/** catalog number, e.g. "LFG-0427" — derived from the song seed */
export function catalogNo(plan: SongPlan): string {
  return `LFG-${String(plan.seed % 10000).padStart(4, '0')}`
}

export function keyText(plan: SongPlan): string {
  return `${NOTE_NAMES[plan.key]} ${plan.mode}`
}

/** text laid out along a circle; top = reads clockwise over the top, else upright along the bottom */
function arcText(g: CanvasRenderingContext2D, text: string, radius: number, px: number, font: (px: number) => string, top: boolean, maxAngle: number) {
  g.font = font(px)
  let w = g.measureText(text).width
  if (w / radius > maxAngle) {
    px *= maxAngle / (w / radius)
    g.font = font(px)
    w = g.measureText(text).width
  }
  const span = w / radius
  g.save()
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  let a = top ? -Math.PI / 2 - span / 2 : Math.PI / 2 + span / 2
  for (const ch of text) {
    const cw = g.measureText(ch).width / radius
    const mid = top ? a + cw / 2 : a - cw / 2
    g.save()
    g.rotate(mid)
    g.translate(radius, 0)
    g.rotate(top ? Math.PI / 2 : -Math.PI / 2)
    g.fillText(ch, 0, 0)
    g.restore()
    a = top ? a + cw : a - cw
  }
  g.restore()
}

type Pattern = (g: CanvasRenderingContext2D, r: number, rng: Rng, hue: number) => void

const stripes = (g: CanvasRenderingContext2D, r: number, step: number, width: number) => {
  for (let x = -r; x < r; x += step) g.fillRect(x, -r, width, 2 * r)
}

// one glyph / pattern per style, drawn in a disc of radius r around the origin
const PATTERNS: Record<StyleId, Pattern> = {
  chillhop(g, r, rng) {
    // halftone dots swelling towards a seed-chosen corner
    const step = r * rng.range(0.085, 0.11)
    const fx = rng.range(-0.6, 0.6) * r
    const fy = rng.range(-0.6, 0.6) * r
    g.fillStyle = INK(0.22)
    for (let y = -r; y < r; y += step)
      for (let x = -r + ((y / step) & 1 ? step / 2 : 0); x < r; x += step) {
        const d = Math.hypot(x - fx, y - fy) / (2 * r)
        g.beginPath()
        g.arc(x, y, step * 0.42 * Math.max(0.12, 1 - d * 1.3), 0, Math.PI * 2)
        g.fill()
      }
  },
  jazz(g, r, rng) {
    // art-deco sunburst
    const n = 2 * rng.int(9, 15)
    g.fillStyle = INK(0.16)
    for (let i = 0; i < n; i += 2) {
      g.beginPath()
      g.moveTo(0, 0)
      g.arc(0, 0, r, (i / n) * Math.PI * 2, ((i + 1) / n) * Math.PI * 2)
      g.fill()
    }
    g.strokeStyle = LIGHT(0.35)
    g.lineWidth = r * 0.015
    for (const k of [0.3, 0.36]) {
      g.beginPath()
      g.arc(0, 0, r * k, 0, Math.PI * 2)
      g.stroke()
    }
  },
  sleepy(g, r, rng) {
    // crescent moon and a scatter of stars
    const mx = r * rng.range(0.28, 0.42) * rng.pick([-1, 1])
    const my = r * rng.range(-0.08, 0.06)
    g.fillStyle = LIGHT(0.55)
    g.beginPath()
    g.arc(mx, my, r * 0.24, 0, Math.PI * 2)
    g.fill()
    g.globalCompositeOperation = 'destination-out'
    g.beginPath()
    g.arc(mx + r * 0.1, my - r * 0.06, r * 0.21, 0, Math.PI * 2)
    g.fill()
    g.globalCompositeOperation = 'source-over'
    for (let i = 0; i < 26; i++) {
      const a = rng.next() * Math.PI * 2
      const d = Math.sqrt(rng.next()) * r
      const s = r * rng.range(0.008, 0.025)
      g.fillStyle = LIGHT(rng.range(0.3, 0.7))
      g.beginPath()
      g.arc(Math.cos(a) * d, Math.sin(a) * d, s, 0, Math.PI * 2)
      g.fill()
    }
  },
  boombap(g, r, rng) {
    // chunky diagonal stripes, like an old 12" sleeve
    g.rotate(rng.pick([-1, 1]) * Math.PI / 4)
    g.fillStyle = INK(0.2)
    stripes(g, r, r * 0.28, r * 0.12)
    g.fillStyle = LIGHT(0.18)
    stripes(g, r, r * 0.28, r * 0.03)
  },
  bossa(g, r, rng) {
    // rolling waves
    const amp = r * rng.range(0.04, 0.07)
    const len = r * rng.range(0.35, 0.55)
    g.lineWidth = r * 0.035
    for (let y = -r, i = 0; y < r; y += r * 0.14, i++) {
      g.strokeStyle = i % 2 ? LIGHT(0.25) : INK(0.2)
      g.beginPath()
      for (let x = -r; x <= r; x += r * 0.04) g.lineTo(x, y + Math.sin((x / len) * Math.PI * 2 + i) * amp)
      g.stroke()
    }
  },
  dusk(g, r, rng, hue) {
    // sliced setting sun
    const cy = r * rng.range(0.05, 0.2)
    const sun = g.createLinearGradient(0, cy - r * 0.5, 0, cy + r * 0.3)
    sun.addColorStop(0, 'rgba(255,236,170,0.85)')
    sun.addColorStop(1, 'rgba(255,120,90,0.6)')
    g.fillStyle = sun
    g.beginPath()
    g.arc(0, cy, r * 0.5, Math.PI, 0)
    g.fill()
    g.save()
    g.clip()
    g.fillStyle = `hsla(${hue}, 60%, 40%, 0.75)`
    for (let k = 0, y = cy - r * 0.18; y < cy; k++, y += r * 0.07) g.fillRect(-r, y, 2 * r, r * 0.012 * (k + 1))
    g.restore()
    g.fillStyle = INK(0.22)
    g.fillRect(-r, cy, 2 * r, r)
  },
  rainy(g, r, rng) {
    // slanted rain streaks
    g.rotate(0.25)
    g.lineCap = 'round'
    g.lineWidth = r * 0.018
    for (let i = 0; i < 70; i++) {
      const x = rng.range(-r, r)
      const y = rng.range(-r, r)
      const l = r * rng.range(0.06, 0.16)
      g.strokeStyle = rng.chance(0.5) ? LIGHT(0.4) : INK(0.25)
      g.beginPath()
      g.moveTo(x, y)
      g.lineTo(x, y + l)
      g.stroke()
    }
  },
  indie(g, r, rng) {
    // tilted checkerboard
    g.rotate(rng.range(-0.3, 0.3))
    const s = r * rng.range(0.16, 0.22)
    g.fillStyle = INK(0.18)
    for (let y = -r * 1.5, j = 0; y < r * 1.5; y += s, j++) for (let x = -r * 1.5 + (j & 1) * s; x < r * 1.5; x += 2 * s) g.fillRect(x, y, s, s)
  },
  techno(g, r, rng) {
    // registration grid of plus signs
    const s = r * rng.range(0.13, 0.17)
    g.strokeStyle = INK(0.3)
    g.lineWidth = r * 0.012
    for (let y = -r; y <= r; y += s)
      for (let x = -r; x <= r; x += s) {
        g.beginPath()
        g.moveTo(x - s * 0.18, y)
        g.lineTo(x + s * 0.18, y)
        g.moveTo(x, y - s * 0.18)
        g.lineTo(x, y + s * 0.18)
        g.stroke()
      }
    g.strokeStyle = LIGHT(0.35)
    g.strokeRect(-r * 0.62, -r * 0.62, r * 1.24, r * 1.24)
  },
  house(g, r, rng) {
    // concentric rings, like a speaker cone
    const n = rng.int(5, 9)
    for (let i = n; i > 0; i--) {
      g.fillStyle = i % 2 ? INK(0.16) : LIGHT(0.12)
      g.beginPath()
      g.arc(0, 0, (r * i) / n, 0, Math.PI * 2)
      g.fill()
    }
  },
  dnb(g, r, rng) {
    // zig-zag bands
    g.rotate(rng.range(-0.4, 0.4))
    const step = r * 0.12
    g.lineWidth = r * 0.04
    g.lineJoin = 'miter'
    for (let y = -r * 1.2, i = 0; y < r * 1.2; y += r * 0.22, i++) {
      g.strokeStyle = i % 2 ? LIGHT(0.3) : INK(0.25)
      g.beginPath()
      for (let x = -r * 1.2, k = 0; x <= r * 1.2; x += step, k++) g.lineTo(x, y + (k & 1 ? step * 0.6 : 0))
      g.stroke()
    }
  },
  outrun(g, r, rng) {
    // sun over a perspective grid
    const hz = r * rng.range(0.0, 0.12)
    g.fillStyle = LIGHT(0.45)
    g.beginPath()
    g.arc(0, hz, r * 0.42, Math.PI, 0)
    g.fill()
    g.fillStyle = INK(0.3)
    g.fillRect(-r, hz, 2 * r, r)
    g.strokeStyle = LIGHT(0.4)
    g.lineWidth = r * 0.012
    for (let i = -8; i <= 8; i++) {
      g.beginPath()
      g.moveTo(i * r * 0.04, hz)
      g.lineTo(i * r * 0.3, r)
      g.stroke()
    }
    for (let k = 1; k < 8; k++) {
      const y = hz + (r - hz) * Math.pow(k / 8, 1.8)
      g.beginPath()
      g.moveTo(-r, y)
      g.lineTo(r, y)
      g.stroke()
    }
  },
  funk(g, r, rng) {
    // starburst
    const n = rng.int(10, 16)
    g.fillStyle = LIGHT(0.25)
    g.beginPath()
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * Math.PI * 2
      const d = i % 2 ? r * 0.36 : r * 0.72
      g.lineTo(Math.cos(a) * d, Math.sin(a) * d)
    }
    g.closePath()
    g.fill()
    g.fillStyle = INK(0.18)
    g.beginPath()
    g.arc(0, 0, r * 0.3, 0, Math.PI * 2)
    g.fill()
  },
  dub(g, r) {
    // red / gold / green rings
    const cols = ['hsla(2,75%,45%,0.55)', 'hsla(45,90%,55%,0.55)', 'hsla(140,60%,32%,0.6)']
    for (let i = 0; i < 3; i++) {
      g.fillStyle = cols[i]
      g.beginPath()
      g.arc(0, 0, r * (1 - i * 0.22), 0, Math.PI * 2)
      g.arc(0, 0, r * (0.82 - i * 0.22), 0, Math.PI * 2, true)
      g.fill()
    }
  },
  chip(g, r, rng) {
    // mirrored pixel sprite, unique per song
    const n = 7
    const px = (r * 1.0) / n
    g.fillStyle = INK(0.32)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < Math.ceil(n / 2); x++)
        if (rng.chance(0.5)) {
          g.fillRect((x - n / 2) * px, (y - n / 2) * px - r * 0.05, px, px)
          g.fillRect((n - 1 - x - n / 2) * px, (y - n / 2) * px - r * 0.05, px, px)
        }
    g.fillStyle = LIGHT(0.12)
    const s = r * 0.08
    for (let y = -r; y < r; y += s * 2) for (let x = -r; x < r; x += s * 2) g.fillRect(x, y, s * 0.2, s * 0.2)
  },
  citypop(g, r, rng) {
    // 80s city skyline under neon horizon bands
    g.fillStyle = LIGHT(0.16)
    for (let i = 0; i < 5; i++) g.fillRect(-r, -r * 0.05 - i * r * 0.11, 2 * r, r * 0.04)
    g.fillStyle = INK(0.38)
    for (let x = -r; x < r; ) {
      const w = r * rng.range(0.08, 0.16)
      const h = r * rng.range(0.15, 0.55)
      g.fillRect(x, r * 0.25 - h, w - r * 0.015, h + r)
      x += w
    }
    g.fillStyle = LIGHT(0.45)
    for (let i = 0; i < 40; i++) g.fillRect(rng.range(-r, r), r * rng.range(-0.25, 0.2), r * 0.018, r * 0.025)
  },
  koto(g, r, rng) {
    // seigaiha (overlapping wave scales)
    const s = r * rng.range(0.2, 0.26)
    g.lineWidth = r * 0.018
    for (let row = 0, y = -r; y < r + s; y += s * 0.5, row++)
      for (let x = -r - s + (row % 2 ? s : 0); x < r + s; x += s * 2)
        for (const k of [1, 0.7, 0.4]) {
          g.strokeStyle = k === 1 ? INK(0.25) : LIGHT(0.2)
          g.fillStyle = INK(0.06)
          g.beginPath()
          g.arc(x, y, s * k, Math.PI, 0)
          if (k === 1) g.fill()
          g.stroke()
        }
  },
  afrobeat(g, r, rng) {
    // kente weave: checkerboard of horizontal / vertical stripe blocks, with a zigzag band
    const s = r * rng.range(0.24, 0.32)
    const lines = rng.int(3, 4)
    for (let row = 0; row * s < 2 * r; row++)
      for (let col = 0; col * s < 2 * r; col++) {
        const gx = -r + col * s
        const gy = -r + row * s
        const across = (row + col) % 2 === 0
        g.fillStyle = across ? INK(0.2) : LIGHT(0.16)
        for (let k = 0; k < lines; k++) {
          const o = ((k + 0.25) / lines) * s
          if (across) g.fillRect(gx, gy + o, s * 0.96, (s / lines) * 0.45)
          else g.fillRect(gx + o, gy, (s / lines) * 0.45, s * 0.96)
        }
      }
    g.strokeStyle = LIGHT(0.4)
    g.lineWidth = r * 0.035
    const y0 = r * rng.range(-0.3, 0.3)
    const z = r * 0.09
    g.beginPath()
    for (let x = -r, up = 0; x <= r + z; x += z, up ^= 1) g.lineTo(x, y0 + (up ? -z : z) * 0.7)
    g.stroke()
  },
  amapiano(g, r, rng) {
    // concentric log-drum pulses and a dotted shaker ring
    const n = rng.int(4, 7)
    for (let i = n; i > 0; i--) {
      g.fillStyle = i % 2 ? INK(0.2) : LIGHT(0.14)
      g.beginPath()
      g.arc(r * 0.12, r * 0.1, (r * 1.1 * i) / n, 0, Math.PI * 2)
      g.fill()
    }
    g.fillStyle = LIGHT(0.4)
    const m = 2 * rng.int(10, 16)
    for (let i = 0; i < m; i++) {
      const a = (i / m) * Math.PI * 2
      g.beginPath()
      g.arc(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82, r * (i % 2 ? 0.015 : 0.03), 0, Math.PI * 2)
      g.fill()
    }
  },
}

// scenes that only read the right way up
const UPRIGHT = new Set<StyleId>(['sleepy', 'dusk', 'outrun', 'chip', 'citypop'])

/**
 * Draw a record label of radius r centered at the origin.
 * plan = null draws the generic "lofigen" label (hue only).
 */
export function drawLabel(g: CanvasRenderingContext2D, plan: SongPlan | null, r: number, hue = plan?.hue ?? 28) {
  const rng = new Rng(plan ? plan.seed ^ 0x51ab : 1)
  const h2 = hue + (plan ? rng.range(-35, 35) : 20)
  g.save()
  g.beginPath()
  g.arc(0, 0, r, 0, Math.PI * 2)
  g.clip()
  const bg = g.createRadialGradient(-r * 0.3, -r * 0.3, 0, 0, 0, r * 1.05)
  bg.addColorStop(0, `hsl(${hue}, 80%, 72%)`)
  bg.addColorStop(1, `hsl(${h2}, 62%, 46%)`)
  g.fillStyle = bg
  g.fillRect(-r, -r, 2 * r, 2 * r)

  if (plan) {
    g.save()
    const spin = rng.next() * Math.PI * 2
    if (!UPRIGHT.has(plan.style)) g.rotate(spin)
    PATTERNS[plan.style]?.(g, r, rng, hue)
    g.restore()
  }

  // outer text ring
  g.fillStyle = INK(0.22)
  g.beginPath()
  g.arc(0, 0, r, 0, Math.PI * 2)
  g.arc(0, 0, r * 0.76, 0, Math.PI * 2, true)
  g.fill()
  g.strokeStyle = LIGHT(0.35)
  g.lineWidth = Math.max(1, r * 0.008)
  g.beginPath()
  g.arc(0, 0, r * 0.76, 0, Math.PI * 2)
  g.stroke()

  g.fillStyle = LIGHT(0.92)
  if (plan) {
    arcText(g, plan.title.toUpperCase(), r * 0.875, r * 0.12, (p) => `600 ${p}px ${SANS}`, true, Math.PI * 1.15)
    const sub = `${plan.styleName} · ${keyText(plan)} · ${Math.round(plan.bpm)} BPM`.toUpperCase()
    arcText(g, sub, r * 0.875, r * 0.085, (p) => `${p}px ${MONO}`, false, Math.PI * 0.75)
  } else {
    arcText(g, 'ENDLESS PROCEDURAL LOFI', r * 0.875, r * 0.1, (p) => `600 ${p}px ${SANS}`, true, Math.PI)
    arcText(g, '33⅓ RPM · SIDE ∞', r * 0.875, r * 0.085, (p) => `${p}px ${MONO}`, false, Math.PI * 0.7)
  }

  // center: brand + catalog number on a soft plate
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = LIGHT(0.25)
  g.beginPath()
  g.ellipse(0, -r * 0.33, r * 0.36, r * 0.13, 0, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = INK(0.85)
  g.font = `italic ${Math.round(r * 0.2)}px ${SERIF}`
  g.fillText('lofigen', 0, -r * 0.34)
  g.font = `600 ${Math.round(r * 0.075)}px ${MONO}`
  g.fillStyle = LIGHT(0.25)
  const cat = plan ? `${catalogNo(plan)} · SIDE ${rng.chance(0.5) ? 'A' : 'B'}` : 'SIDE ∞'
  const cw = g.measureText(cat).width + r * 0.08
  g.beginPath()
  g.roundRect(-cw / 2, r * 0.27, cw, r * 0.12, r * 0.06)
  g.fill()
  g.fillStyle = INK(0.85)
  g.fillText(cat, 0, r * 0.335)
  g.restore()

  // spindle hole
  g.fillStyle = '#0b0a0f'
  g.beginPath()
  g.arc(0, 0, r * 0.075, 0, Math.PI * 2)
  g.fill()
}

/** pre-render a label to an offscreen canvas of `px` × `px` device pixels */
export function renderLabel(plan: SongPlan | null, px: number, hue?: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = c.height = Math.max(16, Math.round(px))
  const g = c.getContext('2d')!
  g.translate(c.width / 2, c.height / 2)
  drawLabel(g, plan, c.width / 2, hue)
  return c
}
