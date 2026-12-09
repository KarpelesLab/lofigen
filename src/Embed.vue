<script setup lang="ts">
// The mini player shown in embed.html (meant for an <iframe>)
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import Visualizer from './components/Visualizer.vue'
import { fmt } from './engine/exporter'
import { LivePlayer, type PlayerState } from './engine/player'
import { playlistVinyl } from './engine/planner'
import { STYLE_MAP } from './engine/styles'
import { DEFAULT_FX, DEFAULT_GEN, type GenSettings, type SongPlan } from './engine/types'
import { readHash, type SharePayload } from './links'
import { SCENE_MAP } from './scenes'

const props = defineProps<{ link: { share: SharePayload | null; plan: SongPlan | null }; hash: string }>()

/** what a link asks for: settings, seed and maybe one exact song */
function resolve(link: { share: SharePayload | null; plan: SongPlan | null }) {
  const share = link.share ?? {}
  const gen: GenSettings = { ...DEFAULT_GEN, ...share.gen, layers: { ...DEFAULT_GEN.layers, ...share.gen?.layers } }
  gen.styles = gen.styles.filter((s) => s in STYLE_MAP)
  if (!gen.styles.length) gen.styles = [...DEFAULT_GEN.styles]
  const seed = typeof share.seed === 'number' ? share.seed : Math.floor(Math.random() * 1e9)
  const fx = { ...DEFAULT_FX, ...share.fx }
  if (share.vinylAuto ?? true) fx.vinyl = playlistVinyl(seed)
  return { gen, fx, seed, scene: share.scene ?? '', song: link.plan }
}

const first = resolve(props.link)
const player = new LivePlayer(first.gen, first.fx, first.seed)
const scene = shallowRef(first.scene)
/** the full site, with the same playlist or song */
const siteFor = (hash: string) => new URL(hash ? `./#${hash}` : './', location.href).href
const site = shallowRef(siteFor(props.hash))
function cue(song: SongPlan | null, seed: number, now: boolean) {
  if (!song) return
  player.reseed(seed, song.playlistSeed === seed ? song.index + 1 : 0)
  player.playPlans([song], now)
}
cue(first.song, first.seed, false)

// the page hosting the iframe can switch the playlist or song by changing the hash
async function onHash() {
  const hash = location.hash.slice(1)
  const next = resolve(await readHash(hash))
  const playing = player.state === 'playing' || player.state === 'loading'
  scene.value = next.scene
  site.value = siteFor(hash)
  plan.value = next.song
  player.setFx(next.fx)
  player.setGen(next.gen)
  if (next.song) cue(next.song, next.seed, playing)
  else player.reseed(next.seed)
  refresh()
}

const st = shallowRef<PlayerState>('stopped')
const plan = shallowRef<SongPlan | null>(first.song)
const elapsed = shallowRef(0)
const analyser = shallowRef<AnalyserNode | null>(null)
function refresh() {
  st.value = player.state
  const np = player.nowPlaying()
  plan.value = np?.plan ?? player.cued() ?? (player.state === 'stopped' ? plan.value : null)
  elapsed.value = np?.elapsed ?? 0
  analyser.value = player.analyser
}
player.onChange = refresh

const hue = computed(() => SCENE_MAP[scene.value]?.hue ?? plan.value?.hue ?? 28)
watch(hue, (h) => document.documentElement.style.setProperty('--hue', String(h)), { immediate: true })

async function toggle() {
  if (player.state === 'playing') await player.pause()
  else await player.play()
  refresh()
}
let tick = 0
onMounted(() => {
  tick = window.setInterval(refresh, 250)
  window.addEventListener('hashchange', onHash)
})
onBeforeUnmount(() => {
  clearInterval(tick)
  window.removeEventListener('hashchange', onHash)
})
</script>

<template>
  <div class="mini">
    <div class="viz" @click="toggle">
      <Visualizer :analyser="analyser" :hue="hue" :plan="plan" :playing="st === 'playing'" />
    </div>
    <div class="body">
      <div class="title" :title="plan?.title">{{ plan?.title ?? (st === 'loading' ? 'composing…' : 'lofigen radio') }}</div>
      <div class="meta">
        <span v-if="plan" class="chip accent">{{ plan.styleName }}</span>
        <span v-if="plan" class="chip mono">{{ Math.round(plan.bpm) }} bpm</span>
        <span v-if="plan && st !== 'stopped'" class="mono t">{{ fmt(elapsed) }} / {{ fmt(plan.musicLen) }}</span>
        <span v-else-if="!plan" class="sub">endless procedural lofi</span>
      </div>
      <div class="row">
        <button class="play" :aria-label="st === 'playing' ? 'Pause' : 'Play'" @click="toggle">
          <svg v-if="st === 'playing'" viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
          <svg v-else-if="st === 'loading'" viewBox="0 0 24 24" class="spin"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="30 60" /></svg>
          <svg v-else viewBox="0 0 24 24"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>
        </button>
        <button class="btn small ghost" :disabled="st === 'stopped'" title="Next song" @click="player.skip()">next ⏭</button>
        <a class="brand" :href="site" target="_blank" rel="noopener" title="Open in lofigen">lofigen ↗</a>
      </div>
    </div>
  </div>
</template>

<style>
body.embed {
  min-height: 0;
  background: hsl(var(--hue) 30% 9%);
  overflow: hidden;
}
body.embed::after {
  display: none;
}
</style>

<style scoped>
.mini {
  display: flex;
  align-items: center;
  gap: 0.9rem;
  height: 100vh;
  padding: 0.6rem 0.9rem 0.6rem 0.6rem;
  background:
    radial-gradient(400px 200px at 0% 0%, hsl(var(--hue) 70% 40% / 0.25), transparent 70%),
    var(--ink);
  border: 1px solid var(--line);
  border-radius: 14px;
}
.viz {
  height: min(100%, 150px);
  aspect-ratio: 1;
  flex: none;
  cursor: pointer;
}
.body {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}
.title {
  font-family: var(--serif);
  font-style: italic;
  font-size: 1.35rem;
  line-height: 1.1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.meta {
  display: flex;
  gap: 0.35rem;
  align-items: center;
  flex-wrap: wrap;
  font-size: 0.8rem;
}
.chip.accent {
  border-color: var(--accent);
  color: var(--accent);
}
.t,
.sub {
  color: var(--mute);
}
.row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.15rem;
}
.play {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: 0;
  background: var(--accent);
  color: var(--ink);
  display: grid;
  place-items: center;
  flex: none;
}
.play svg {
  width: 20px;
  height: 20px;
  fill: currentColor;
}
.spin {
  animation: spin 1s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.brand {
  margin-left: auto;
  font-family: var(--serif);
  font-style: italic;
  font-size: 1rem;
  text-decoration: none;
}
</style>
