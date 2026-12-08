<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{ label: string; min?: number; max?: number; step?: number; format?: (v: number) => string; hint?: string }>(),
  { min: 0, max: 1, step: 0.01 },
)
const model = defineModel<number>({ required: true })
const pct = computed(() => ((model.value - props.min) / (props.max - props.min)) * 100)
const shown = computed(() => (props.format ? props.format(model.value) : `${Math.round(pct.value)}%`))
</script>

<template>
  <label class="slider" :title="hint">
    <span class="top">
      <span class="name">{{ label }}</span>
      <span class="val mono">{{ shown }}</span>
    </span>
    <input
      type="range"
      :min="min"
      :max="max"
      :step="step"
      :value="model"
      :style="{ '--p': pct + '%' }"
      @input="model = +($event.target as HTMLInputElement).value"
    />
  </label>
</template>

<style scoped>
.slider {
  display: block;
  margin: 0.15rem 0 0.7rem;
}
.top {
  display: flex;
  justify-content: space-between;
  font-size: 0.88rem;
  margin-bottom: 0.2rem;
}
.name {
  color: var(--paper);
}
.val {
  color: var(--mute);
  font-size: 0.8rem;
}
input[type='range'] {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 22px;
  background: transparent;
  margin: 0;
}
input[type='range']::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: 4px;
  background: linear-gradient(90deg, var(--accent) var(--p), var(--line) var(--p));
}
input[type='range']::-moz-range-track {
  height: 4px;
  border-radius: 4px;
  background: linear-gradient(90deg, var(--accent) var(--p), var(--line) var(--p));
}
input[type='range']::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 16px;
  height: 16px;
  margin-top: -6px;
  border-radius: 50%;
  background: var(--paper);
  border: 3px solid var(--ink);
  box-shadow: 0 0 0 1px var(--accent);
}
input[type='range']::-moz-range-thumb {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--paper);
  border: 3px solid var(--ink);
  box-shadow: 0 0 0 1px var(--accent);
}
input[type='range']:focus-visible {
  outline: none;
}
input[type='range']:focus-visible::-webkit-slider-thumb {
  box-shadow: 0 0 0 3px var(--accent);
}
</style>
