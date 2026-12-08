// 1200×630 "now playing" card (Open Graph size) for sharing a song.
import type { SongPlan } from '../engine/types'
import { catalogNo, drawLabel, keyText } from './labelArt'

const SERIF = "'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif"
const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
const SANS = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
export const CARD_W = 1200
export const CARD_H = 630

function wrap(g: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w
    if (g.measureText(t).width <= maxW || !cur) cur = t
    else {
      lines.push(cur)
      cur = w
    }
  }
  if (cur) lines.push(cur)
  if (lines.length > maxLines) {
    const keep = lines.slice(0, maxLines)
    let last = keep[maxLines - 1]
    while (last.length > 1 && g.measureText(last + '…').width > maxW) last = last.slice(0, -1)
    keep[maxLines - 1] = last.trimEnd() + '…'
    return keep
  }
  return lines
}

function chip(g: CanvasRenderingContext2D, x: number, y: number, text: string, accent: string | null): number {
  g.font = `500 22px ${SANS}`
  const w = g.measureText(text).width + 32
  g.beginPath()
  g.roundRect(x, y, w, 40, 20)
  g.fillStyle = accent ? accent.replace('hsl(', 'hsla(').replace(')', ', 0.18)') : 'rgba(255,255,255,0.06)'
  g.fill()
  g.strokeStyle = accent ?? '#34304a'
  g.lineWidth = 1.5
  g.stroke()
  g.fillStyle = accent ?? '#f3e9d7'
  g.textBaseline = 'middle'
  g.fillText(text, x + 16, y + 21)
  return w
}

/** site address shown on the card (no hash: the share link itself is copied separately) */
export function siteAddress(): string {
  return (location.host + location.pathname).replace(/\/index\.html$/, '/').replace(/\/$/, '')
}

export function renderCard(plan: SongPlan, playlistSeed: number, site = siteAddress()): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = CARD_W
  c.height = CARD_H
  const g = c.getContext('2d')!
  const hue = plan.hue
  const accent = `hsl(${hue}, 85%, 66%)`

  // background
  g.fillStyle = '#12101a'
  g.fillRect(0, 0, CARD_W, CARD_H)
  let rg = g.createRadialGradient(180, -60, 0, 180, -60, 760)
  rg.addColorStop(0, `hsla(${hue}, 70%, 40%, 0.45)`)
  rg.addColorStop(1, 'hsla(0,0%,0%,0)')
  g.fillStyle = rg
  g.fillRect(0, 0, CARD_W, CARD_H)
  rg = g.createRadialGradient(1260, 200, 0, 1260, 200, 620)
  rg.addColorStop(0, `hsla(${hue + 200}, 50%, 35%, 0.32)`)
  rg.addColorStop(1, 'hsla(0,0%,0%,0)')
  g.fillStyle = rg
  g.fillRect(0, 0, CARD_W, CARD_H)

  // record with halo bars
  const cx = 315
  const cy = CARD_H / 2
  const R = 250
  for (let i = 0; i < 160; i++) {
    const th = (i / 160) * Math.PI * 2
    const v = 0.5 + 0.5 * Math.sin(i * 0.37 + (plan.seed % 97)) * Math.sin(i * 0.11 + 1.3)
    const r0 = R + 12
    const r1 = r0 + 4 + v * v * 34
    g.strokeStyle = `hsla(${hue + (i % 80) * 0.8}, 85%, ${58 + v * 18}%, ${0.25 + v * 0.55})`
    g.lineWidth = 4
    g.lineCap = 'round'
    g.beginPath()
    g.moveTo(cx + Math.cos(th) * r0, cy + Math.sin(th) * r0)
    g.lineTo(cx + Math.cos(th) * r1, cy + Math.sin(th) * r1)
    g.stroke()
  }
  g.save()
  g.translate(cx, cy)
  const disc = g.createRadialGradient(0, 0, R * 0.2, 0, 0, R)
  disc.addColorStop(0, '#1b1922')
  disc.addColorStop(1, '#0b0a0f')
  g.fillStyle = disc
  g.beginPath()
  g.arc(0, 0, R, 0, Math.PI * 2)
  g.fill()
  for (let r = R * 0.46; r < R * 0.97; r += 3.2) {
    g.strokeStyle = `rgba(255,255,255,${0.03 + 0.025 * Math.sin(r * 0.7)})`
    g.lineWidth = 1
    g.beginPath()
    g.arc(0, 0, r, 0, Math.PI * 2)
    g.stroke()
  }
  g.fillStyle = 'rgba(255,255,255,0.05)'
  for (const a of [-0.9, Math.PI - 0.9]) {
    g.beginPath()
    g.moveTo(0, 0)
    g.arc(0, 0, R * 0.97, a - 0.3, a + 0.3)
    g.fill()
  }
  drawLabel(g, plan, R * 0.48)
  g.restore()

  // text column
  const x = 640
  const maxW = CARD_W - x - 60
  g.textBaseline = 'alphabetic'
  g.fillStyle = accent
  g.font = `600 20px ${MONO}`
  g.fillText('NOW PLAYING ON LOFIGEN', x, 120)

  g.fillStyle = '#f3e9d7'
  let size = 72
  g.font = `${size}px ${SERIF}`
  let lines = wrap(g, plan.title, maxW, 3)
  if (lines.length > 2) {
    size = 56
    g.font = `${size}px ${SERIF}`
    lines = wrap(g, plan.title, maxW, 3)
  }
  let y = 120 + size * 1.15
  for (const l of lines) {
    g.fillText(l, x, y)
    y += size * 1.1
  }

  y += 12
  let cxp = x
  cxp += chip(g, cxp, y, plan.styleName, accent) + 10
  cxp += chip(g, cxp, y, keyText(plan), null) + 10
  if (cxp + 120 > CARD_W - 60) {
    cxp = x
    y += 50
  }
  chip(g, cxp, y, `${Math.round(plan.bpm)} bpm`, null)

  g.textBaseline = 'alphabetic'
  g.fillStyle = '#b9ad99'
  g.font = `22px ${MONO}`
  g.fillText(`seed #${playlistSeed}  ·  ${catalogNo(plan)}`, x, y + 92)

  // footer
  g.strokeStyle = '#34304a'
  g.lineWidth = 1
  g.beginPath()
  g.moveTo(x, CARD_H - 112)
  g.lineTo(CARD_W - 60, CARD_H - 112)
  g.stroke()
  g.fillStyle = '#7d7590'
  g.font = `italic 22px ${SERIF}`
  g.fillText('an endless lofi radio, composed in your browser', x, CARD_H - 74)
  g.fillStyle = accent
  g.font = `600 24px ${MONO}`
  g.fillText(site, x, CARD_H - 40)
  return c
}

export const cardBlob = (c: HTMLCanvasElement) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encoding failed'))), 'image/png'))

/** filename-safe slug of the song title */
export const cardFileName = (plan: SongPlan) =>
  `lofigen-${plan.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'song'}.png`
