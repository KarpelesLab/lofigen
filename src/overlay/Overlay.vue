<script setup lang="ts">
// Streamer overlay: a transparent, OBS-friendly now-playing card (?overlay).
// The radio plays as usual; this view only shows the song and its record label.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { drawLabel } from '../components/labelArt'
import { LivePlayer, type NowPlaying, type PlayerState } from '../engine/player'
import { NOTE_NAMES } from '../engine/theory'
import { effectiveFx, liveGen, state } from '../store'
import { overlayParams } from './params'

const P = overlayParams()
const seed = P.seed ?? state.seed
const gen = liveGen()
if (P.styles) gen.styles = P.styles
const player = new LivePlayer(gen, effectiveFx(seed), seed)

const status = ref<PlayerState>('stopped')
const np = shallowRef<NowPlaying | null>(null)
const blocked = ref(false)
const refresh = () => {
  status.value = player.state
  np.value = player.nowPlaying()
}
player.onChange = refresh

const plan = computed(() => np.value?.plan ?? null)
const hue = computed(() => P.hue ?? plan.value?.hue ?? 28)
const meta = computed(() => {
  const p = plan.value
  return p ? `${p.styleName} · ${NOTE_NAMES[p.key]} ${p.mode} · ${Math.round(p.bpm)} bpm` : status.value === 'loading' ? 'tuning in…' : 'paused'
})
const frac = computed(() => (np.value ? Math.min(1, Math.max(0, np.value.elapsed / np.value.plan.musicLen)) : 0))

// the record: vinyl grooves + the song's generated label, redrawn per song
const disc = ref<HTMLCanvasElement | null>(null)
const DISC = 96
function drawDisc() {
  const c = disc.value
  if (!c) return
  const px = Math.round(DISC * P.scale * Math.min(2, window.devicePixelRatio || 1) * 1.5)
  c.width = c.height = px
  const g = c.getContext('2d')!
  const R = px / 2
  g.setTransform(1, 0, 0, 1, R, R)
  g.clearRect(-R, -R, px, px)
  g.fillStyle = '#0d0c12'
  g.beginPath()
  g.arc(0, 0, R, 0, Math.PI * 2)
  g.fill()
  g.lineWidth = Math.max(1, R * 0.006)
  for (let r = R * 0.64; r < R * 0.97; r += R * 0.028) {
    g.strokeStyle = `rgba(255,255,255,${0.04 + 0.03 * Math.sin(r * 0.7)})`
    g.beginPath()
    g.arc(0, 0, r, 0, Math.PI * 2)
    g.stroke()
  }
  // sheen
  g.fillStyle = 'rgba(255,255,255,0.07)'
  g.beginPath()
  g.moveTo(0, 0)
  g.arc(0, 0, R * 0.97, -0.9, -0.4)
  g.fill()
  drawLabel(g, plan.value, R * 0.62, hue.value)
}
watch([plan, hue], drawDisc)

let timer = 0
async function start() {
  blocked.value = false
  const p = player.play()
  // autoplay without a user gesture is blocked in normal browsers (OBS allows it)
  window.setTimeout(() => {
    if (player.analyser?.context.state !== 'running') blocked.value = true
  }, 1500)
  await p
  blocked.value = false
  refresh()
}
async function toggle() {
  if (player.state === 'playing') await player.pause()
  else await start()
  refresh()
}

onMounted(() => {
  // the page itself must be transparent for OBS browser sources (see the global style below)
  document.documentElement.classList.add('lofigen-overlay')
  document.title = 'lofigen · overlay'
  drawDisc()
  timer = window.setInterval(refresh, 500)
  start()
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <div class="ov" :class="[`pos-${P.pos}`, `theme-${P.theme}`]" :style="{ '--s': P.scale, '--h': hue }">
    <div class="card">
      <canvas v-if="P.label" ref="disc" class="disc" :class="{ spin: status === 'playing' }"></canvas>
      <div class="text">
        <div class="kicker">now playing</div>
        <div class="title">{{ plan?.title ?? 'lofigen radio' }}</div>
        <div class="meta">{{ meta }}</div>
        <div v-if="P.progress" class="bar"><div :style="{ width: frac * 100 + '%' }"></div></div>
        <div v-if="P.credit" class="credit">lofigen · procedurally generated · free to use</div>
      </div>
      <div v-if="P.controls || blocked" class="ctl">
        <button :title="status === 'playing' ? 'pause' : 'play'" @click="toggle">{{ status === 'playing' ? '❚❚' : '▶' }}</button>
        <button v-if="P.controls" title="next song" @click="player.skip()">⏭</button>
      </div>
    </div>
    <button v-if="blocked" class="unblock" @click="start">▶ click to start the music</button>
  </div>
</template>

<style scoped>
.ov {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  padding: calc(24px * var(--s));
  pointer-events: none;
  --accent: hsl(var(--h) 85% 66%);
  --fg: #f3e9d7;
  --dim: rgba(243, 233, 215, 0.72);
  --panel: rgba(18, 16, 26, 0.74);
  --edge: rgba(255, 255, 255, 0.08);
}
.pos-tl { align-items: flex-start; justify-content: flex-start; }
.pos-tr { align-items: flex-end; justify-content: flex-start; }
.pos-bl { align-items: flex-start; justify-content: flex-end; }
.pos-br { align-items: flex-end; justify-content: flex-end; }
.pos-top { align-items: center; justify-content: flex-start; }
.pos-bottom { align-items: center; justify-content: flex-end; }
.pos-center { align-items: center; justify-content: center; }
.theme-light {
  --fg: #1d1a26;
  --dim: rgba(29, 26, 38, 0.7);
  --panel: rgba(243, 233, 215, 0.9);
  --edge: rgba(0, 0, 0, 0.08);
  --accent: hsl(var(--h) 70% 42%);
}
.theme-glass {
  --panel: rgba(255, 255, 255, 0.1);
  --edge: rgba(255, 255, 255, 0.22);
}
.card {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: calc(16px * var(--s));
  padding: calc(14px * var(--s)) calc(20px * var(--s)) calc(14px * var(--s)) calc(14px * var(--s));
  border-radius: calc(22px * var(--s));
  background: var(--panel);
  border: 1px solid var(--edge);
  box-shadow: 0 calc(10px * var(--s)) calc(40px * var(--s)) rgba(0, 0, 0, 0.35);
  backdrop-filter: blur(14px) saturate(1.2);
  color: var(--fg);
  font-family: var(--sans);
  max-width: calc(560px * var(--s));
}
.theme-none .card {
  background: none;
  border: none;
  box-shadow: none;
  backdrop-filter: none;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9), 0 0 12px rgba(0, 0, 0, 0.6);
}
.disc {
  flex: none;
  width: calc(96px * var(--s));
  height: calc(96px * var(--s));
  border-radius: 50%;
  box-shadow: 0 calc(4px * var(--s)) calc(16px * var(--s)) rgba(0, 0, 0, 0.5);
  animation: spin 1.8s linear infinite;
  animation-play-state: paused;
}
.disc.spin {
  animation-play-state: running;
}
@keyframes spin {
  to { transform: rotate(360deg); }
}
.text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: calc(3px * var(--s));
}
.kicker {
  font-family: var(--mono);
  font-size: calc(10.5px * var(--s));
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--accent);
}
.title {
  font-family: var(--serif);
  font-style: italic;
  font-size: calc(26px * var(--s));
  line-height: 1.1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.meta {
  font-family: var(--mono);
  font-size: calc(12.5px * var(--s));
  color: var(--dim);
  white-space: nowrap;
}
.bar {
  margin-top: calc(5px * var(--s));
  height: calc(3px * var(--s));
  border-radius: 3px;
  background: color-mix(in srgb, var(--fg) 15%, transparent);
  overflow: hidden;
}
.bar div {
  height: 100%;
  background: var(--accent);
  transition: width 0.5s linear;
}
.credit {
  margin-top: calc(3px * var(--s));
  font-size: calc(10px * var(--s));
  color: var(--dim);
  opacity: 0.8;
}
.ctl {
  display: flex;
  gap: calc(6px * var(--s));
  margin-left: calc(4px * var(--s));
}
.ctl button,
.unblock {
  pointer-events: auto;
  font: inherit;
  font-size: calc(13px * var(--s));
  color: var(--fg);
  background: color-mix(in srgb, var(--fg) 10%, transparent);
  border: 1px solid var(--edge);
  border-radius: 999px;
  width: calc(34px * var(--s));
  height: calc(34px * var(--s));
  cursor: pointer;
}
.unblock {
  width: auto;
  margin-top: calc(10px * var(--s));
  padding: 0 calc(16px * var(--s));
  background: var(--panel);
}
</style>

<style>
html.lofigen-overlay,
html.lofigen-overlay body {
  background: transparent !important;
  transition: none;
  min-height: 0;
  overflow: hidden;
}
html.lofigen-overlay body::after {
  display: none;
}
</style>
