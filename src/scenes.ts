// One-click scenes: a style selection, feel, master FX and ambience together,
// plus a hue for the visualizer.
import type { FxSettings, GenSettings, StyleId } from './engine/types'

type Feel = Pick<GenSettings, 'energy' | 'complexity' | 'tempo' | 'swing' | 'pump' | 'variety'>
type SceneFx = Omit<FxSettings, 'volume' | 'vinyl'>

export interface Scene {
  id: string
  name: string
  icon: string
  blurb: string
  styles: StyleId[]
  feel: Feel
  fx: SceneFx
  /** fixed crackle level, or 'auto' (each playlist picks) */
  vinyl: number | 'auto'
  hue: number
}

export const SCENES: Scene[] = [
  {
    id: 'cafe',
    name: 'Rainy café',
    icon: '☕',
    blurb: 'jazz chords, rain on the window',
    styles: ['jazz', 'chillhop', 'rainy', 'bossa'],
    feel: { energy: 0.4, complexity: 0.7, tempo: -0.1, swing: 0.6, pump: 0.25, variety: 0.35 },
    fx: { muffle: 0.2, wobble: 0.3, saturation: 0.3, crush: 0, space: 0.3, echo: 0.1, width: 0.6, sweep: 0, chorus: 0, rain: 0.45, fire: 0, waves: 0, night: 0, cafe: 0.4 },
    vinyl: 0.15,
    hue: 205,
  },
  {
    id: 'drive',
    name: '3 am drive',
    icon: '🌃',
    blurb: 'synthwave, neon, empty roads',
    styles: ['outrun', 'dusk', 'dnb'],
    feel: { energy: 0.55, complexity: 0.5, tempo: 0, swing: 0.3, pump: 0.5, variety: 0.4 },
    fx: { muffle: 0.05, wobble: 0.15, saturation: 0.35, crush: 0, space: 0.35, echo: 0.25, width: 0.75, sweep: 0.2, chorus: 0.35, rain: 0, fire: 0, waves: 0, night: 0, cafe: 0 },
    vinyl: 0,
    hue: 285,
  },
  {
    id: 'beach',
    name: 'Beach at dusk',
    icon: '🌅',
    blurb: 'bossa and dub with the tide coming in',
    styles: ['bossa', 'dub', 'dusk', 'chillhop'],
    feel: { energy: 0.45, complexity: 0.55, tempo: -0.05, swing: 0.55, pump: 0.3, variety: 0.45 },
    fx: { muffle: 0.12, wobble: 0.35, saturation: 0.3, crush: 0, space: 0.3, echo: 0.3, width: 0.7, sweep: 0, chorus: 0.2, rain: 0, fire: 0, waves: 0.5, night: 0, cafe: 0 },
    vinyl: 'auto',
    hue: 18,
  },
  {
    id: 'study',
    name: 'Late-night study',
    icon: '📚',
    blurb: 'steady beats that stay out of the way',
    styles: ['chillhop', 'jazz', 'rainy', 'sleepy', 'boombap'],
    feel: { energy: 0.35, complexity: 0.45, tempo: -0.1, swing: 0.5, pump: 0.3, variety: 0.25 },
    fx: { muffle: 0.25, wobble: 0.3, saturation: 0.3, crush: 0, space: 0.25, echo: 0.1, width: 0.55, sweep: 0, chorus: 0, rain: 0, fire: 0, waves: 0, night: 0.3, cafe: 0 },
    vinyl: 0.15,
    hue: 42,
  },
  {
    id: 'warehouse',
    name: 'Warehouse',
    icon: '🏭',
    blurb: 'techno and house, filters up',
    styles: ['techno', 'house', 'dnb'],
    feel: { energy: 0.8, complexity: 0.5, tempo: 0.15, swing: 0.4, pump: 0.6, variety: 0.35 },
    fx: { muffle: 0, wobble: 0, saturation: 0.45, crush: 0, space: 0.3, echo: 0.15, width: 0.7, sweep: 0.4, chorus: 0, rain: 0, fire: 0, waves: 0, night: 0, cafe: 0 },
    vinyl: 0,
    hue: 160,
  },
  {
    id: 'sunday',
    name: 'Sunday morning',
    icon: '🌤',
    blurb: 'bright, unhurried, a bit funky',
    styles: ['bossa', 'chillhop', 'funk', 'indie', 'jazz'],
    feel: { energy: 0.55, complexity: 0.6, tempo: 0.15, swing: 0.55, pump: 0.3, variety: 0.5 },
    fx: { muffle: 0.08, wobble: 0.2, saturation: 0.25, crush: 0, space: 0.25, echo: 0.1, width: 0.65, sweep: 0, chorus: 0.15, rain: 0, fire: 0, waves: 0, night: 0, cafe: 0 },
    vinyl: 'auto',
    hue: 50,
  },
  {
    id: 'arcade',
    name: 'Arcade',
    icon: '🕹',
    blurb: 'chiptune and outrun, crunchy',
    styles: ['chip', 'outrun', 'indie'],
    feel: { energy: 0.7, complexity: 0.6, tempo: 0.2, swing: 0.35, pump: 0.4, variety: 0.4 },
    fx: { muffle: 0, wobble: 0, saturation: 0.35, crush: 0.25, space: 0.2, echo: 0.15, width: 0.6, sweep: 0, chorus: 0, rain: 0, fire: 0, waves: 0, night: 0, cafe: 0 },
    vinyl: 0,
    hue: 95,
  },
  {
    id: 'snow',
    name: 'Snowed in',
    icon: '❄',
    blurb: 'slow piano by the fire',
    styles: ['sleepy', 'rainy', 'jazz', 'dusk'],
    feel: { energy: 0.25, complexity: 0.5, tempo: -0.3, swing: 0.5, pump: 0.2, variety: 0.3 },
    fx: { muffle: 0.3, wobble: 0.4, saturation: 0.3, crush: 0, space: 0.45, echo: 0.15, width: 0.6, sweep: 0, chorus: 0.1, rain: 0, fire: 0.45, waves: 0, night: 0, cafe: 0 },
    vinyl: 0.12,
    hue: 220,
  },
]

export const SCENE_MAP: Record<string, Scene> = Object.fromEntries(SCENES.map((s) => [s.id, s]))
