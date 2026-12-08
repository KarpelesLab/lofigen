import { reactive, watch } from 'vue'
import { DEFAULT_FX, DEFAULT_GEN, type FxSettings, type GenSettings } from './engine/types'
import { STYLE_MAP } from './engine/styles'

const KEY = 'lofigen:v1'

interface Saved {
  gen: GenSettings
  fx: FxSettings
  seed?: number
}

export const randomSeed = () => Math.floor(Math.random() * 1e9)

function merge(saved: Partial<Saved> | null): Saved {
  const gen: GenSettings = { ...DEFAULT_GEN, ...(saved?.gen ?? {}), layers: { ...DEFAULT_GEN.layers, ...(saved?.gen?.layers ?? {}) } }
  gen.styles = gen.styles.filter((s) => s in STYLE_MAP)
  if (!gen.styles.length) gen.styles = [...DEFAULT_GEN.styles]
  const fx: FxSettings = { ...DEFAULT_FX, ...(saved?.fx ?? {}) }
  return { gen, fx, seed: saved?.seed }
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
})

if (hashState) history.replaceState(null, '', location.pathname + location.search)

watch(
  () => [state.gen, state.fx],
  () => localStorage.setItem(KEY, JSON.stringify({ gen: state.gen, fx: state.fx })),
  { deep: true },
)

export function shareLink(seed: number): string {
  const json = JSON.stringify({ gen: state.gen, fx: state.fx, seed })
  const b = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${location.origin}${location.pathname}#${b}`
}

export function resetDefaults() {
  Object.assign(state.gen, structuredClone(DEFAULT_GEN))
  Object.assign(state.fx, { ...DEFAULT_FX })
}
