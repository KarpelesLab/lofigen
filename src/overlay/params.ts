// Query parameters of the streamer overlay (?overlay&pos=br&size=l&theme=glass...)
import { STYLES } from '../engine/styles'
import type { StyleId } from '../engine/types'

export type OverlayPos = 'tl' | 'tr' | 'bl' | 'br' | 'top' | 'bottom' | 'center'
export type OverlayTheme = 'dark' | 'light' | 'glass' | 'none'

export interface OverlayParams {
  pos: OverlayPos
  /** scale factor (s = 0.75, m = 1, l = 1.4, xl = 1.8, or a number) */
  scale: number
  theme: OverlayTheme
  /** play / skip buttons (they still show up if the browser blocks autoplay) */
  controls: boolean
  /** the spinning record label */
  label: boolean
  /** song progress bar */
  progress: boolean
  /** "procedurally generated · free to use" credit line */
  credit: boolean
  /** fixed accent hue instead of the song's */
  hue: number | null
  seed: number | null
  styles: StyleId[] | null
}

const POS: OverlayPos[] = ['tl', 'tr', 'bl', 'br', 'top', 'bottom', 'center']
const THEMES: OverlayTheme[] = ['dark', 'light', 'glass', 'none']
const SIZES: Record<string, number> = { xs: 0.55, s: 0.75, m: 1, l: 1.4, xl: 1.8 }

export function isOverlayRoute(loc: Location = location): boolean {
  return new URLSearchParams(loc.search).has('overlay') || loc.hash === '#overlay'
}

export function overlayParams(search = location.search): OverlayParams {
  const q = new URLSearchParams(search)
  const flag = (k: string, def: boolean) => {
    const v = q.get(k)
    return v === null ? def : !['0', 'false', 'no', 'off', 'hide'].includes(v.toLowerCase())
  }
  const num = (k: string) => {
    const v = q.get(k)
    return v !== null && v !== '' && Number.isFinite(+v) ? +v : null
  }
  const size = q.get('size') ?? 'm'
  const ids = STYLES.map((s) => s.id)
  const styles = q.get('styles')?.split(',').map((s) => s.trim()).filter((s): s is StyleId => ids.includes(s as StyleId))
  return {
    pos: POS.includes(q.get('pos') as OverlayPos) ? (q.get('pos') as OverlayPos) : 'bl',
    scale: SIZES[size] ?? Math.max(0.3, Math.min(4, Number.isFinite(+size) ? +size : 1)),
    theme: THEMES.includes(q.get('theme') as OverlayTheme) ? (q.get('theme') as OverlayTheme) : 'dark',
    controls: flag('controls', true),
    label: flag('label', true),
    progress: flag('progress', true),
    credit: flag('credit', true),
    hue: num('hue'),
    seed: num('seed'),
    styles: styles?.length ? styles : null,
  }
}
