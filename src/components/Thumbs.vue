<script setup lang="ts">
// 👍 / 👎 for a song: quietly steers the live radio (see store.rate)
import { computed } from 'vue'
import type { SongPlan } from '../engine/types'
import { rate, ratingOf } from '../store'

const props = defineProps<{ plan: SongPlan; small?: boolean }>()
const emit = defineEmits<{ rated: [v: 1 | -1 | 0] }>()
const cur = computed(() => ratingOf(props.plan))
function click(v: 1 | -1) {
  emit('rated', rate(props.plan, v))
}
</script>

<template>
  <span class="thumbs" :class="{ small }">
    <button
      class="btn ghost"
      :class="{ small, on: cur === 1 }"
      :aria-pressed="cur === 1"
      title="More like this style and sound for the rest of the session"
      @click="click(1)"
    >👍</button>
    <button
      class="btn ghost"
      :class="{ small, on: cur === -1 }"
      :aria-pressed="cur === -1"
      :title="small ? 'Less of this style and sound' : 'Less of this style and sound (skips the song)'"
      @click="click(-1)"
    >👎</button>
  </span>
</template>

<style scoped>
.thumbs {
  display: inline-flex;
  gap: 0.25rem;
}
.thumbs .btn {
  filter: grayscale(0.85);
  opacity: 0.75;
}
.thumbs .btn.on {
  filter: none;
  opacity: 1;
  border-color: var(--accent);
  background: var(--accent-soft);
}
.thumbs.small .btn {
  padding: 0.15rem 0.4rem;
}
</style>
