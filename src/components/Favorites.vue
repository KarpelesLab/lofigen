<script setup lang="ts">
// "My station": songs kept with ♥ (their full plans, so they replay exactly)
import { ref } from 'vue'
import { fmt } from '../engine/exporter'
import type { SongPlan } from '../engine/types'
import { favs, removeFav, songLink } from '../store'

defineProps<{ dl: Record<number, number | 'done'>; playing: SongPlan | null; embedded: number | 'list' | null }>()
const emit = defineEmits<{ play: [plans: SongPlan[]]; download: [plan: SongPlan]; embed: [plan: SongPlan]; prerender: [plan: SongPlan] }>()

const CODE = '</>'
// resting on ▶ starts rendering that song, so a click plays it almost at once
let hover = 0
const warm = (p: SongPlan) => {
  clearTimeout(hover)
  hover = window.setTimeout(() => emit('prerender', p), 150)
}
const cool = () => clearTimeout(hover)

const copied = ref<number | null>(null)
async function copy(p: SongPlan) {
  await navigator.clipboard.writeText(await songLink(p))
  copied.value = p.seed
  setTimeout(() => copied.value === p.seed && (copied.value = null), 1800)
}
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
function playAll(shuffle: boolean) {
  const plans = favs.list.map((f) => f.plan)
  if (shuffle)
    for (let i = plans.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[plans[i], plans[j]] = [plans[j], plans[i]]
    }
  emit('play', plans)
}
</script>

<template>
  <section class="panel favs">
    <h2>{{ favs.station || 'My station' }}</h2>
    <p class="hint">Songs you keep with ♥ are saved in this browser, exactly as they played. The radio carries on after them.</p>
    <label class="station">
      <span>station name</span>
      <input v-model.trim="favs.station" maxlength="40" placeholder="e.g. Night shift FM" />
    </label>
    <template v-if="favs.list.length">
      <div class="all">
        <button class="btn small" @click="playAll(false)">▶ play all ({{ favs.list.length }})</button>
        <button class="btn small ghost" @click="playAll(true)">⤮ shuffle</button>
      </div>
      <ul>
        <li v-for="f in favs.list" :key="`${f.plan.seed}:${f.title}`" :class="{ cur: playing?.seed === f.plan.seed && playing?.title === f.title }">
          <span class="dot" :style="{ background: `hsl(${f.plan.hue} 80% 65%)` }"></span>
          <span class="ht">{{ f.title }}</span>
          <span class="hm">{{ f.style }} · {{ fmt(f.plan.musicLen) }} · kept {{ day(f.at) }}</span>
          <span class="acts">
            <button class="btn small ghost" title="Play this song now" @pointerenter="warm(f.plan)" @pointerleave="cool" @click="emit('play', [f.plan])">▶</button>
            <button class="btn small ghost" title="Copy a link to this exact song" @click="copy(f.plan)">{{ copied === f.plan.seed ? '✓' : '🔗' }}</button>
            <button class="btn small ghost" title="Copy the HTML of a mini player with this song, to put on a web page" @click="emit('embed', f.plan)">{{ embedded === f.plan.seed ? '✓' : CODE }}</button>
            <button class="btn small ghost" title="Download" :disabled="typeof dl[f.plan.seed] === 'number'" @click="emit('download', f.plan)">
              {{ typeof dl[f.plan.seed] === 'number' ? Math.round((dl[f.plan.seed] as number) * 100) + '%' : dl[f.plan.seed] === 'done' ? '✓' : '⤓' }}
            </button>
            <button class="btn small ghost" title="Remove from your station" @click="removeFav(f.plan)">✕</button>
          </span>
        </li>
      </ul>
    </template>
    <p v-else class="empty">Nothing kept yet. Hit <b>♥ keep</b> on a song you love.</p>
  </section>
</template>

<style scoped>
.station {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  font-size: 0.8rem;
  color: var(--mute);
  margin-bottom: 0.7rem;
}
.station input {
  flex: 1;
  min-width: 0;
  background: var(--ink);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 0.3rem 0.5rem;
}
.all {
  display: flex;
  gap: 0.35rem;
  margin-bottom: 0.3rem;
}
ul {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 320px;
  overflow: auto;
}
li {
  display: grid;
  grid-template-columns: auto 1fr auto;
  column-gap: 0.6rem;
  align-items: center;
  padding: 0.45rem 0;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 50%, transparent);
}
li.cur .ht {
  color: var(--accent);
}
.dot {
  grid-row: span 2;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.ht {
  font-family: var(--serif);
  font-style: italic;
}
.hm {
  grid-column: 2;
  font-size: 0.76rem;
  color: var(--mute);
}
.acts {
  grid-row: 1 / span 2;
  grid-column: 3;
  display: flex;
  gap: 0.2rem;
}
.empty {
  color: var(--mute);
  font-size: 0.88rem;
  margin: 0;
}
</style>
