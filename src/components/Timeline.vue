<script setup lang="ts">
import { computed } from 'vue'
import type { SongPlan } from '../engine/types'

const props = defineProps<{ plan: SongPlan; elapsed: number }>()
const NAMES: Record<string, string> = { intro: 'intro', A: 'verse', B: 'hook', break: 'break', bridge: 'bridge', build: 'build', outro: 'outro' }
const segs = computed(() =>
  props.plan.sections.map((s) => ({ ...s, name: NAMES[s.type], w: (s.bars / props.plan.totalBars) * 100 })),
)
const pos = computed(() => Math.max(0, Math.min(1, props.elapsed / props.plan.musicLen)) * 100)
</script>

<template>
  <div class="tl">
    <div class="segs">
      <div v-for="(s, i) in segs" :key="i" class="seg" :class="'t-' + s.type" :style="{ width: s.w + '%' }" :title="`${s.name} · ${s.bars} bars`">
        <span v-if="s.w > 9">{{ s.name }}</span>
      </div>
    </div>
    <div class="head" :style="{ left: pos + '%' }"></div>
  </div>
</template>

<style scoped>
.tl {
  position: relative;
  margin: 0.6rem 0 0.3rem;
}
.segs {
  display: flex;
  gap: 3px;
  height: 26px;
}
.seg {
  border-radius: 6px;
  background: var(--ink-3);
  font-size: 0.68rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--mute);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
.t-B {
  background: var(--accent-soft);
  color: var(--accent);
}
.t-build {
  background: color-mix(in srgb, var(--accent) 30%, var(--ink-3));
  color: var(--paper);
}
.t-break,
.t-bridge {
  background: color-mix(in srgb, var(--ink-3) 60%, #3a3560);
}
.head {
  position: absolute;
  top: -4px;
  bottom: -4px;
  width: 2px;
  margin-left: -1px;
  background: var(--paper);
  border-radius: 2px;
  box-shadow: 0 0 10px var(--accent);
  transition: left 0.25s linear;
}
</style>
