<script setup lang="ts">
// Live performance pads: tempo-synced kills, sweeps, breakdowns, beat repeats
// and tape stops on whatever is playing now. Tap = the effect's musical
// length; hold = until you let go (it releases on the next beat / downbeat);
// latch = click once to start, again to release.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { JamKind, JamStatus, LivePlayer } from '../engine/player'

const props = defineProps<{ player: LivePlayer; playing: boolean }>()

const PADS: { kind: JamKind; label: string; key: string; code: string; hint: string }[] = [
  { kind: 'kill', label: 'kill', key: 'K', code: 'KeyK', hint: 'Cut to the lows, slam back on the next downbeat' },
  { kind: 'riser', label: 'riser ↑', key: 'R', code: 'KeyR', hint: 'Resonant high-pass sweep up, drops back on the downbeat' },
  { kind: 'fall', label: 'fall ↓', key: 'F', code: 'KeyF', hint: 'Low-pass sweep down, opens back up on the downbeat' },
  { kind: 'breakdown', label: 'breakdown', key: 'B', code: 'KeyB', hint: 'Low-pass and extra reverb for a few bars' },
  { kind: 'repeat8', label: 'repeat ⅛', key: 'S', code: 'KeyS', hint: 'Beat repeat: loop an eighth note' },
  { kind: 'repeat16', label: 'repeat 1/16', key: 'D', code: 'KeyD', hint: 'Beat repeat: loop a sixteenth note' },
  { kind: 'tape', label: 'tape stop', key: 'T', code: 'KeyT', hint: 'Spin the tape down, back in on the next bar' },
]
const BARS = [1, 2, 4, 8]

const bars = ref(2)
const latch = ref(false)
const status = ref<JamStatus>({})
/** pads currently held (or latched): kind -> player jam id */
const held = new Map<JamKind, number>()

function press(kind: JamKind) {
  if (!props.playing) return
  if (latch.value && held.has(kind)) {
    props.player.jamRelease(held.get(kind)!, 'hold')
    held.delete(kind)
    return
  }
  const id = props.player.jamPress(kind, { bars: bars.value })
  if (id === null) return
  held.set(kind, id)
  poll()
}
function release(kind: JamKind) {
  if (latch.value) return
  const id = held.get(kind)
  if (id === undefined) return
  held.delete(kind)
  props.player.jamRelease(id)
}
function releaseAll() {
  for (const [kind, id] of held) {
    props.player.jamRelease(id, latch.value ? 'hold' : undefined)
    held.delete(kind)
  }
}
function toggleLatch() {
  releaseAll()
  latch.value = !latch.value
}

function onDown(e: PointerEvent, kind: JamKind) {
  if (e.button !== 0) return
  ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  press(kind)
}

const byCode = new Map(PADS.map((p) => [p.code, p.kind]))
function typing(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
}
function onKeyDown(e: KeyboardEvent) {
  const kind = byCode.get(e.code)
  if (!kind || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return
  e.preventDefault()
  press(kind)
}
function onKeyUp(e: KeyboardEvent) {
  const kind = byCode.get(e.code)
  if (kind) release(kind)
}
function onBlur() {
  // a key held while the window loses focus never sends keyup
  if (!latch.value) releaseAll()
}

function poll() {
  status.value = props.player.jamStatus()
  if (!props.playing && held.size && !latch.value) releaseAll()
}
let timer = 0
onMounted(() => {
  timer = window.setInterval(poll, 80)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', onBlur)
})
</script>

<template>
  <div class="jam" :class="{ off: !playing }">
    <div class="head">
      <span class="lbl">jam</span>
      <span class="dim">tap, hold or latch · synced to the beat</span>
      <span class="opts">
        <span class="dim">bars</span>
        <button
          v-for="b in BARS"
          :key="b"
          class="opt mono"
          :class="{ on: bars === b }"
          :title="`Sweeps and breakdowns last ${b} bar${b > 1 ? 's' : ''} when tapped`"
          @click="bars = b"
        >{{ b }}</button>
        <button class="opt" :class="{ on: latch }" title="Latch: click a pad to start, click again to release" @click="toggleLatch">latch</button>
      </span>
    </div>
    <div class="pads">
      <button
        v-for="p in PADS"
        :key="p.kind"
        class="pad"
        :class="status[p.kind]"
        :disabled="!playing"
        :title="`${p.hint} (${p.key})`"
        @pointerdown="onDown($event, p.kind)"
        @pointerup="release(p.kind)"
        @pointercancel="release(p.kind)"
        @keydown.enter.prevent
        @contextmenu.prevent
      >
        <span class="nm">{{ p.label }}</span>
        <kbd>{{ p.key }}</kbd>
      </button>
    </div>
  </div>
</template>

<style scoped>
.jam {
  margin-top: 1rem;
  user-select: none;
  -webkit-user-select: none;
}
.jam.off {
  opacity: 0.55;
}
.head {
  display: flex;
  align-items: baseline;
  gap: 0.6rem;
  flex-wrap: wrap;
  font-size: 0.75rem;
  margin-bottom: 0.4rem;
}
.lbl {
  text-transform: uppercase;
  letter-spacing: 0.12em;
  color: var(--mute);
}
.dim {
  color: var(--mute);
}
.opts {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 0.25rem;
}
.opt {
  background: transparent;
  border: 1px solid var(--line);
  color: var(--paper-dim);
  border-radius: 6px;
  padding: 0.1rem 0.45rem;
  font-size: 0.72rem;
  cursor: pointer;
}
.opt.on {
  border-color: var(--accent);
  color: var(--accent);
}
.pads {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
  gap: 0.4rem;
}
.pad {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.3rem;
  padding: 0.55rem 0.6rem;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: color-mix(in srgb, var(--accent) 6%, transparent);
  color: var(--paper);
  font-size: 0.8rem;
  cursor: pointer;
  touch-action: none;
  transition: background 0.08s, border-color 0.08s, transform 0.05s;
}
.pad:hover:not(:disabled) {
  border-color: var(--accent);
}
.pad:active:not(:disabled) {
  transform: scale(0.97);
}
.pad:disabled {
  cursor: default;
}
.pad.armed {
  border-color: var(--accent);
  animation: blink 0.25s steps(2) infinite;
}
.pad.on {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--ink);
}
kbd {
  font-family: inherit;
  font-size: 0.65rem;
  opacity: 0.6;
  border: 1px solid currentColor;
  border-radius: 4px;
  padding: 0 0.25rem;
}
@keyframes blink {
  to {
    border-color: var(--line);
  }
}
</style>
