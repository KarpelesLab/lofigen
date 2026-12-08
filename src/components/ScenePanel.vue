<script setup lang="ts">
// Scenes (one-click presets) plus the live-radio steering: time-of-day drift and learned taste.
import { computed } from 'vue'
import { STYLE_MAP } from '../engine/styles'
import { SCENES } from '../scenes'
import { applyScene, resetTaste, sceneActive, state, tasteSummary } from '../store'

const active = computed(() => sceneActive())

const daypart = computed(() => {
  const h = state.driftHour
  return h >= 5 && h < 11 ? 'morning: upbeat' : h < 17 && h >= 11 ? 'afternoon: easy-going' : h >= 17 && h < 22 ? 'evening: dusky' : 'late night: sleepy'
})

const taste = computed(() => {
  const t = tasteSummary()
  const names = (ids: string[]) => ids.slice(0, 3).map((id) => STYLE_MAP[id as keyof typeof STYLE_MAP].name).join(', ')
  const bits: string[] = []
  if (t.up.length) bits.push(`more ${names(t.up)}`)
  if (t.down.length) bits.push(`less ${names(t.down)}`)
  const tp = state.taste.tempo ?? 0
  if (Math.abs(tp) >= 0.1) bits.push(tp > 0 ? 'a bit faster' : 'a bit slower')
  return bits.join(' · ')
})
</script>

<template>
  <section class="panel scenes">
    <div class="head">
      <h2>Scenes</h2>
      <p class="hint">One click sets the styles, feel, effects and ambience together. Tweak anything afterwards.</p>
    </div>
    <div class="row">
      <button
        v-for="sc in SCENES"
        :key="sc.id"
        class="scene"
        :class="{ on: active === sc.id }"
        :style="{ '--h': sc.hue }"
        :title="sc.blurb"
        :aria-pressed="active === sc.id"
        @click="applyScene(sc.id)"
      >
        <span class="ic" aria-hidden="true">{{ sc.icon }}</span>
        <span class="nm">{{ sc.name }}</span>
      </button>
    </div>
    <div class="radio">
      <label class="tog" title="Live radio only: upcoming songs lean upbeat in the morning, dusky in the evening and sleepy late at night (local clock). Downloads are not affected.">
        <input v-model="state.drift" type="checkbox" /> time-of-day drift
        <span v-if="state.drift" class="dimv">· {{ daypart }}</span>
      </label>
      <span class="taste">
        <template v-if="state.ratings.length">
          <span class="dimv" title="Your 👍/👎 reweight styles, instruments, tempo and energy of upcoming songs (live radio only)">
            taste from {{ state.ratings.length }} rating{{ state.ratings.length === 1 ? '' : 's' }}<template v-if="taste"> · {{ taste }}</template>
          </span>
          <button class="btn small ghost" @click="resetTaste">reset taste</button>
        </template>
        <span v-else class="dimv">👍 / 👎 songs to steer the radio</span>
      </span>
    </div>
  </section>
</template>

<style scoped>
.scenes {
  margin-top: 1rem;
}
.head {
  display: flex;
  align-items: baseline;
  gap: 1rem;
  flex-wrap: wrap;
}
.head .hint {
  margin: 0;
}
.row {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 0.4rem;
  margin-top: 0.6rem;
}
.scene {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  text-align: left;
  border: 1px solid var(--line);
  background: var(--ink);
  border-radius: 12px;
  padding: 0.5rem 0.65rem;
  color: var(--paper);
  transition: border-color 0.15s, background 0.15s;
}
.scene:hover {
  border-color: hsl(var(--h) 70% 60% / 0.6);
}
.scene.on {
  border-color: hsl(var(--h) 70% 60% / 0.9);
  background: hsl(var(--h) 60% 50% / 0.14);
}
.scene .nm {
  font-weight: 600;
  font-size: 0.88rem;
}
.radio {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.6rem;
  margin-top: 0.7rem;
}
.tog {
  font-size: 0.85rem;
  color: var(--paper-dim);
  display: flex;
  gap: 0.35rem;
  align-items: center;
  cursor: pointer;
}
.tog input {
  accent-color: var(--accent);
}
.taste {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.dimv {
  color: var(--mute);
  font-size: 0.8rem;
}
</style>
