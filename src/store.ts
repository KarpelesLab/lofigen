import { reactive, watch } from 'vue'
import { DEFAULT_FX, DEFAULT_GEN, type FxSettings, type GenSettings } from './engine/types'
import { playlistVinyl } from './engine/planner'
import { STYLE_MAP } from './engine/styles'

const KEY = 'lofigen:v1'

interface Saved {
  gen: GenSettings
  fx: FxSettings
  seed?: number
  vinylAuto?: boolean
}

export const randomSeed = () => Math.floor(Math.random() * 1e9)

function merge(saved: Partial<Saved> | null): Saved {
  const gen: GenSettings = { ...DEFAULT_GEN, ...(saved?.gen ?? {}), layers: { ...DEFAULT_GEN.layers, ...(saved?.gen?.layers ?? {}) } }
  gen.styles = gen.styles.filter((s) => s in STYLE_MAP)
  if (!gen.styles.length) gen.styles = [...DEFAULT_GEN.styles]
  const fx: FxSettings = { ...DEFAULT_FX, ...(saved?.fx ?? {}) }
  return { gen, fx, seed: saved?.seed, vinylAuto: saved?.vinylAuto ?? true }
}

function fromHash(): Partial<Saved> | null {
  const h = location.hash.slice(1)
  if (!h) return null
  try {
    const json = decodeURIComponent(escape(atob(h.replace(/-/g, '+').replace(/_/g, '/'))))
    return JSON.parse(json)
  } catch {
    return null
  }
}

function fromStorage(): Partial<Saved> | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null')
  } catch {
    return null
  }
}

const hashState = fromHash()
const initial = merge(hashState ?? fromStorage())

export const state = reactive({
  gen: initial.gen,
  fx: initial.fx,
  /** seed shared via link (used for live + export) */
  seed: hashState?.seed ?? randomSeed(),
  /** let each playlist pick its own vinyl level (none or 10–20%) */
  vinylAuto: initial.vinylAuto ?? true,
})

/** FX actually used for a playlist seed (resolves the auto vinyl level) */
export function effectiveFx(seed: number): FxSettings {
  return { ...state.fx, vinyl: state.vinylAuto ? playlistVinyl(seed) : state.fx.vinyl }
}

if (hashState) history.replaceState(null, '', location.pathname + location.search)

watch(
  () => [state.gen, state.fx, state.vinylAuto],
  () => localStorage.setItem(KEY, JSON.stringify({ gen: state.gen, fx: state.fx, vinylAuto: state.vinylAuto })),
  { deep: true },
)

export function shareLink(seed: number): string {
  const json = JSON.stringify({ gen: state.gen, fx: state.fx, seed, vinylAuto: state.vinylAuto })
  const b = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${location.origin}${location.pathname}#${b}`
}

export function resetDefaults() {
  Object.assign(state.gen, structuredClone(DEFAULT_GEN))
  Object.assign(state.fx, { ...DEFAULT_FX })
  state.vinylAuto = true
}

const r = (lo: number, hi: number) => lo + Math.random() * (hi - lo)

/** "Surprise me": a random but coherent vibe */
export function surprise(styleIds: { id: GenSettings['styles'][number]; group: string; neighbors: GenSettings['styles'] }[]) {
  const anchor = styleIds[Math.floor(Math.random() * styleIds.length)]
  const styles = [anchor.id, ...anchor.neighbors.filter(() => Math.random() < 0.6)]
  Object.assign(state.gen, {
    styles,
    energy: r(0.25, 0.9),
    complexity: r(0.3, 0.85),
    tempo: r(-0.5, 0.5),
    swing: r(0.3, 0.7),
    pump: r(0.1, 0.6),
    variety: r(0.15, 0.6),
  })
  const chill = anchor.group === 'chill'
  Object.assign(state.fx, {
    muffle: r(0, chill ? 0.35 : 0.15),
    wobble: r(0, chill ? 0.6 : 0.25),
    saturation: r(0.1, 0.6),
    crush: Math.random() < 0.2 ? r(0.1, 0.5) : 0,
    space: r(0.1, 0.5),
    echo: r(0, 0.35),
    width: r(0.45, 0.8),
    sweep: Math.random() < 0.3 ? r(0.2, 0.7) : 0,
    chorus: Math.random() < 0.35 ? r(0.2, 0.7) : 0,
    rain: Math.random() < 0.25 ? r(0.2, 0.6) : 0,
    fire: Math.random() < 0.12 ? r(0.2, 0.6) : 0,
    waves: Math.random() < 0.12 ? r(0.2, 0.6) : 0,
  })
  state.vinylAuto = true
}
