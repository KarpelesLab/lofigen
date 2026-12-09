import { reactive, toRaw, watch } from 'vue'
import { DEFAULT_FX, DEFAULT_GEN, type FxSettings, type GenSettings, type SongPlan, type StyleId, type Taste } from './engine/types'
import { playlistVinyl } from './engine/planner'
import { STYLE_MAP } from './engine/styles'
import { SCENE_MAP } from './scenes'
import { encodeShare, encodeSong, readHash, validPlan } from './links'

const KEY = 'lofigen:v1'

interface Saved {
  gen: GenSettings
  fx: FxSettings
  seed?: number
  vinylAuto?: boolean
  /** scene last picked (null once nothing was picked) */
  scene?: string | null
}

export const randomSeed = () => Math.floor(Math.random() * 1e9)

function merge(saved: Partial<Saved> | null): Saved {
  const gen: GenSettings = { ...DEFAULT_GEN, ...(saved?.gen ?? {}), layers: { ...DEFAULT_GEN.layers, ...(saved?.gen?.layers ?? {}) } }
  gen.styles = gen.styles.filter((s) => s in STYLE_MAP)
  if (!gen.styles.length) gen.styles = [...DEFAULT_GEN.styles]
  const fx: FxSettings = { ...DEFAULT_FX, ...(saved?.fx ?? {}) }
  const scene = saved?.scene && saved.scene in SCENE_MAP ? saved.scene : null
  return { gen, fx, seed: saved?.seed, vinylAuto: saved?.vinylAuto ?? true, scene }
}

function fromStorage(): Partial<Saved> | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null')
  } catch {
    return null
  }
}

interface SavedTaste {
  taste?: Taste
  ratings?: [number, 1 | -1][]
  drift?: boolean
}
const TASTE_KEY = 'lofigen:taste'
const savedTaste: SavedTaste | null = (() => {
  try {
    return JSON.parse(localStorage.getItem(TASTE_KEY) || 'null')
  } catch {
    return null
  }
})()

/** local time of day in hours, rounded to 30 min so upcoming songs aren't re-planned every minute */
function clockHour(): number {
  const d = new Date()
  return Math.round((d.getHours() + d.getMinutes() / 60) * 2) / 2 % 24
}

// a playlist link (#<settings>) or a song link (#s=<settings + plan>, decoded asynchronously)
const link = await readHash(location.hash.slice(1))
const hashState: Partial<Saved> | null = link.share
/** the song a song link points at: cued in the deck, the radio continues after it */
export const linkedSong: SongPlan | null = link.plan
const initial = merge(hashState ?? fromStorage())

export const state = reactive({
  gen: initial.gen,
  fx: initial.fx,
  /** seed shared via link (used for live + export) */
  seed: hashState?.seed ?? randomSeed(),
  /** let each playlist pick its own vinyl level (none or 10–20%) */
  vinylAuto: initial.vinylAuto ?? true,
  /** scene picked last (its hue tints the visualizer while its settings are untouched) */
  scene: initial.scene ?? null,
  /** live radio: learned taste from 👍/👎 */
  taste: (savedTaste?.taste ?? {}) as Taste,
  /** live radio: rated songs (plan seed -> +1 / -1), newest last */
  ratings: (savedTaste?.ratings ?? []) as [number, 1 | -1][],
  /** live radio: slide from upbeat mornings to sleepy nights with the local clock */
  drift: savedTaste?.drift ?? false,
  /** local hour fed to the planner while drift is on (30 min steps) */
  driftHour: clockHour(),
})

/** FX actually used for a playlist seed (resolves the auto vinyl level) */
export function effectiveFx(seed: number): FxSettings {
  return { ...state.fx, vinyl: state.vinylAuto ? playlistVinyl(seed) : state.fx.vinyl }
}

if (hashState) history.replaceState(null, '', location.pathname + location.search)

watch(
  () => [state.gen, state.fx, state.vinylAuto, state.scene],
  () => localStorage.setItem(KEY, JSON.stringify({ gen: state.gen, fx: state.fx, vinylAuto: state.vinylAuto, scene: state.scene })),
  { deep: true },
)
watch(
  () => [state.taste, state.ratings, state.drift],
  () => localStorage.setItem(TASTE_KEY, JSON.stringify({ taste: state.taste, ratings: state.ratings, drift: state.drift })),
  { deep: true },
)
if (typeof window !== 'undefined')
  window.setInterval(() => {
    const h = clockHour()
    if (h !== state.driftHour) state.driftHour = h
  }, 60000)

/**
 * Settings for the live radio: the vibe plus the learned taste and the
 * time-of-day drift. Exports and share links use `state.gen` alone, so they
 * stay deterministic for a seed.
 */
export function liveGen(): GenSettings {
  const g: GenSettings = structuredClone(toRaw(state.gen))
  if (hasTaste()) g.taste = structuredClone(toRaw(state.taste))
  if (state.drift) g.drift = state.driftHour
  return g
}

const sharePayload = (seed: number) => ({ gen: state.gen, fx: state.fx, seed, vinylAuto: state.vinylAuto, scene: sceneActive() })
const siteUrl = () => `${location.origin}${location.pathname}`

export function shareLink(seed: number): string {
  return `${siteUrl()}#${encodeShare(sharePayload(seed))}`
}

const songHash = (plan: SongPlan, seed: number) => encodeSong({ ...sharePayload(seed), plan: toRaw(plan) })

/** a link to one exact song (its full plan), plus the settings so the radio carries on from its playlist */
export async function songLink(plan: SongPlan, seed = plan.playlistSeed ?? state.seed): Promise<string> {
  return `${siteUrl()}#${await songHash(plan, seed)}`
}

/** HTML to embed the mini player (embed.html) with this playlist, or with one exact song when given */
export async function embedCode(seed: number, plan?: SongPlan): Promise<string> {
  const hash = plan ? await songHash(plan, plan.playlistSeed ?? seed) : encodeShare(sharePayload(seed))
  const src = new URL(`embed.html#${hash}`, siteUrl()).href
  return `<iframe src="${src}" width="480" height="160" style="border:0;border-radius:14px" allow="autoplay" title="lofigen"></iframe>`
}

export function resetDefaults() {
  Object.assign(state.gen, structuredClone(DEFAULT_GEN))
  Object.assign(state.fx, { ...DEFAULT_FX })
  state.vinylAuto = true
  state.scene = null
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
    night: Math.random() < 0.08 ? r(0.2, 0.5) : 0,
    cafe: Math.random() < 0.08 && chill ? r(0.2, 0.5) : 0,
  })
  state.vinylAuto = true
  state.scene = null
}

// ---- scenes ----

export function applyScene(id: string) {
  const sc = SCENE_MAP[id]
  if (!sc) return
  Object.assign(state.gen, { styles: [...sc.styles], ...sc.feel })
  Object.assign(state.fx, sc.fx)
  state.vinylAuto = sc.vinyl === 'auto'
  if (sc.vinyl !== 'auto') state.fx.vinyl = sc.vinyl
  state.scene = id
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.005
/** the picked scene, as long as its settings haven't been changed since */
export function sceneActive(): string | null {
  const sc = state.scene ? SCENE_MAP[state.scene] : null
  if (!sc) return null
  const g = state.gen
  const sameStyles = g.styles.length === sc.styles.length && sc.styles.every((s) => g.styles.includes(s))
  const feelOk = (Object.keys(sc.feel) as (keyof typeof sc.feel)[]).every((k) => near(g[k], sc.feel[k]))
  const fxOk = (Object.keys(sc.fx) as (keyof typeof sc.fx)[]).every((k) => near(state.fx[k], sc.fx[k]))
  const vinylOk = sc.vinyl === 'auto' ? state.vinylAuto : !state.vinylAuto && near(state.fx.vinyl, sc.vinyl)
  return sameStyles && feelOk && fxOk && vinylOk ? sc.id : null
}

// ---- taste: 👍 / 👎 quietly steer the live radio ----

const TASTE_CLAMP = 4
const add = (m: Record<string, number>, k: string, d: number) => {
  const v = Math.max(-TASTE_CLAMP, Math.min(TASTE_CLAMP, (m[k] ?? 0) + d))
  if (Math.abs(v) < 1e-6) delete m[k]
  else m[k] = Math.round(v * 1000) / 1000
}

export function hasTaste(): boolean {
  const t = state.taste
  return !!(t.tempo || t.energy || Object.keys(t.styles ?? {}).length || Object.keys(t.instruments ?? {}).length)
}

export function ratingOf(p: SongPlan): 1 | -1 | 0 {
  return state.ratings.find(([s]) => s === p.seed)?.[1] ?? 0
}

/** apply (or undo, with sign -1) one rating's effect on the taste */
function nudge(p: SongPlan, sign: number) {
  const t = state.taste
  const styles = (t.styles ??= {}) as Record<string, number>
  const inst = (t.instruments ??= {})
  add(styles, p.style, sign)
  if (p.theme !== p.style) add(styles, p.theme, 0.3 * sign)
  for (const k of [p.keys, p.keys2, p.lead, p.bass, p.pad]) if (k && k !== 'none') add(inst, k, 0.6 * sign)
  // tempo: where the song sat inside its style's range (-1 slow .. 1 fast)
  const [lo, hi] = STYLE_MAP[p.style].bpm
  const pos = Math.max(-1, Math.min(1, ((p.bpm - lo) / Math.max(1, hi - lo)) * 2 - 1))
  const tempo = Math.max(-0.5, Math.min(0.5, (t.tempo ?? 0) + 0.1 * sign * pos))
  // energy: relative to the energy slider
  const energy = Math.max(-0.3, Math.min(0.3, (t.energy ?? 0) + 0.3 * sign * (p.energy - state.gen.energy)))
  if (Math.abs(tempo) < 1e-6) delete t.tempo
  else t.tempo = Math.round(tempo * 1000) / 1000
  if (Math.abs(energy) < 1e-6) delete t.energy
  else t.energy = Math.round(energy * 1000) / 1000
}

/** rate a song; rating it the same way again clears the rating */
export function rate(p: SongPlan, v: 1 | -1): 1 | -1 | 0 {
  const prev = ratingOf(p)
  if (prev) nudge(p, -prev)
  state.ratings = state.ratings.filter(([s]) => s !== p.seed)
  if (prev === v) return 0
  nudge(p, v)
  state.ratings.push([p.seed, v])
  if (state.ratings.length > 300) state.ratings.splice(0, state.ratings.length - 300)
  return v
}

export function resetTaste() {
  state.taste = {}
  state.ratings = []
}

/** short human summary of the learned taste, strongest first */
export function tasteSummary(): { up: StyleId[]; down: StyleId[] } {
  const e = Object.entries(state.taste.styles ?? {}) as [StyleId, number][]
  return {
    up: e.filter(([, v]) => v >= 0.9).sort((a, b) => b[1] - a[1]).map(([k]) => k),
    down: e.filter(([, v]) => v <= -0.9).sort((a, b) => a[1] - b[1]).map(([k]) => k),
  }
}

// ---- favorites: "my station", songs kept as their full plans ----

const FAV_KEY = 'lofigen:favorites'
const FAV_MAX = 500
export interface Favorite {
  /** when it was kept (ms) */
  at: number
  title: string
  style: string
  plan: SongPlan
}
const savedFavs: { list?: Favorite[]; station?: string } | null = (() => {
  try {
    return JSON.parse(localStorage.getItem(FAV_KEY) || 'null')
  } catch {
    return null
  }
})()

export const favs = reactive({
  /** newest first */
  list: (savedFavs?.list ?? []).filter((f) => validPlan(f?.plan)),
  /** optional station name, shown in the header and the page title */
  station: typeof savedFavs?.station === 'string' ? savedFavs.station : '',
})
watch(
  favs,
  () => {
    try {
      localStorage.setItem(FAV_KEY, JSON.stringify(favs))
    } catch (e) {
      console.warn('[lofigen] could not save favorites', e)
    }
  },
  { deep: true },
)

export const isFav = (p: SongPlan) => favs.list.some((f) => f.plan.seed === p.seed && f.plan.title === p.title)

/** keep a song (or forget it if it's kept already); returns whether it's kept now */
export function toggleFav(p: SongPlan): boolean {
  if (isFav(p)) {
    removeFav(p)
    return false
  }
  const plan = structuredClone(toRaw(p))
  favs.list.unshift({ at: Date.now(), title: plan.title, style: plan.styleName, plan })
  if (favs.list.length > FAV_MAX) favs.list.length = FAV_MAX
  return true
}

export function removeFav(p: SongPlan) {
  favs.list = favs.list.filter((f) => !(f.plan.seed === p.seed && f.plan.title === p.title))
}
