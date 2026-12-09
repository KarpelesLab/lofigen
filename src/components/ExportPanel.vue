<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { exportPlanned, exportStemsZip, fmt, stemLayout } from '../engine/exporter'
import { midiBlob } from '../engine/midi'
import { opusSupported } from '../engine/opus'
import { ARCS, planMix } from '../engine/planner'
import type { SetArc } from '../engine/types'
import { NOTE_NAMES } from '../engine/theory'
import { effectiveFx, randomSeed, state } from '../store'

const props = defineProps<{ liveSeed: number }>()

const h = ref(0)
const m = ref(30)
const s = ref(0)
type Fmt = 'wav44' | 'wav48' | 'opus' | 'stems'
const format = ref<Fmt>((localStorage.getItem('lofigen.format') as Fmt) || 'wav44')
const canOpus = ref(false)
onMounted(async () => {
  canOpus.value = await opusSupported()
  if (!canOpus.value && format.value === 'opus') format.value = 'wav44'
})
const sampleRate = computed(() => (format.value === 'wav44' || format.value === 'stems' ? 44100 : 48000))
/** stems are held in memory as WAVs (one per stem), so keep them shorter */
const STEMS_MAX = 20 * 60
const stemCount = computed(() => stemLayout(effectiveFx(seed.value)).length)
const seed = ref(props.liveSeed)
const busy = ref(false)
const progress = ref(0)
const message = ref('')
const error = ref('')
const result = ref<{ url: string; name: string; size: number } | null>(null)
const copied = ref(false)
let abort: AbortController | null = null

const duration = computed(() => Math.max(0, h.value * 3600 + m.value * 60 + s.value))
const valid = computed(() => duration.value >= 20 && duration.value <= (format.value === 'stems' ? STEMS_MAX : 4 * 3600))
const sizeMB = computed(() => (format.value === 'opus' ? (duration.value * 160000) / 8 : duration.value * sampleRate.value * 4 * (format.value === 'stems' ? stemCount.value : 1)) / 1e6)

const presets = [
  ['1 min', 60],
  ['3 min', 180],
  ['10 min', 600],
  ['30 min', 1800],
  ['1 hour', 3600],
  ['2 hours', 7200],
] as const

function setDur(sec: number) {
  h.value = Math.floor(sec / 3600)
  m.value = Math.floor((sec % 3600) / 60)
  s.value = sec % 60
}

// set shape: an energy / tempo / style arc across the whole mix (export only)
const arc = ref<SetArc>(ARCS.some((x) => x.id === localStorage.getItem('lofigen.arc')) ? (localStorage.getItem('lofigen.arc') as SetArc) : 'flat')
const arcBlurb = computed(() => ARCS.find((x) => x.id === arc.value)?.blurb ?? '')
function setArc(v: SetArc) {
  arc.value = v
  localStorage.setItem('lofigen.arc', v)
}

// (the live radio's session shape, state.gen.arc, doesn't apply to downloads: they use this one)
const mix = computed(() => (valid.value ? planMix(seed.value, { ...state.gen, arc: arc.value === 'flat' ? undefined : arc.value }, duration.value) : null))
const tracklist = computed(() =>
  mix.value ? mix.value.songs.map((p, i) => `${fmt(mix.value!.starts[i])} ${p.title}`).join('\n') : '',
)

async function copyTracklist() {
  await navigator.clipboard.writeText(tracklist.value)
  copied.value = true
  setTimeout(() => (copied.value = false), 1500)
}

async function render() {
  if (!mix.value || busy.value) return
  error.value = ''
  if (result.value) URL.revokeObjectURL(result.value.url)
  result.value = null
  busy.value = true
  progress.value = 0
  abort = new AbortController()
  localStorage.setItem('lofigen.format', format.value)
  const t0 = performance.now()
  try {
    const { songs, starts } = mix.value
    const onProgress = (p: { frac: number; message: string }) => {
      progress.value = p.frac
      const el = (performance.now() - t0) / 1000
      const eta = p.frac > 0.03 ? ` · ~${fmt((el / p.frac) * (1 - p.frac))} left` : ''
      message.value = p.message + eta
    }
    const stems = format.value === 'stems'
    const base = `lofigen-${seed.value}-${fmt(duration.value).replace(/:/g, '.')}`
    const blob = stems
      ? await exportStemsZip(songs, starts, duration.value, { fx: effectiveFx(seed.value), sampleRate: sampleRate.value, name: base, signal: abort.signal, onProgress })
      : await exportPlanned(songs, starts, duration.value, {
          fx: effectiveFx(seed.value),
          sampleRate: sampleRate.value,
          format: format.value === 'opus' ? 'opus' : 'wav',
          tags: { TITLE: `lofigen mix #${seed.value} (${fmt(duration.value)})`, ALBUM: 'lofigen' },
          signal: abort.signal,
          onProgress,
        })
    const name = stems ? `${base}-stems.zip` : `${base}.${format.value === 'opus' ? 'opus' : 'wav'}`
    result.value = { url: URL.createObjectURL(blob), name, size: blob.size }
    const a = document.createElement('a')
    a.href = result.value.url
    a.download = name
    a.click()
    message.value = `Rendered ${fmt(duration.value)} in ${fmt((performance.now() - t0) / 1000)}`
  } catch (e) {
    if ((e as Error).name !== 'AbortError') error.value = String(e)
    message.value = ''
  } finally {
    busy.value = false
    abort = null
  }
}

function saveMidi() {
  if (!mix.value) return
  const a = document.createElement('a')
  a.href = URL.createObjectURL(midiBlob(mix.value.songs, mix.value.starts))
  a.download = `lofigen-${seed.value}-${fmt(duration.value).replace(/:/g, '.')}.mid`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}

function cancel() {
  abort?.abort()
}

const keyName = (k: number) => NOTE_NAMES[k]
</script>

<template>
  <section class="panel export">
    <h2>Take it home</h2>
    <p class="hint">Render a mix to a file. Songs are fitted so the last one ends exactly on time. The current vibe and effects are used.</p>

    <div class="label">Length</div>
    <div class="dur">
      <label><input v-model.number="h" type="number" min="0" max="4" class="mono" /><span>h</span></label>
      <label><input v-model.number="m" type="number" min="0" max="59" class="mono" /><span>m</span></label>
      <label><input v-model.number="s" type="number" min="0" max="59" class="mono" /><span>s</span></label>
    </div>
    <div class="presets">
      <button v-for="[l, v] in presets" :key="l" class="btn small ghost" :class="{ on: duration === v }" @click="setDur(v)">{{ l }}</button>
    </div>

    <div class="row2">
      <div>
        <div class="label">Seed</div>
        <div class="seed">
          <input v-model.number="seed" type="number" class="mono" />
          <button class="btn small ghost" title="Random seed" @click="seed = randomSeed()">🎲</button>
          <button class="btn small ghost" title="Use the live player's seed" @click="seed = liveSeed">live</button>
        </div>
      </div>
      <div>
        <div class="label">Format</div>
        <select v-model="format" class="mono">
          <option value="wav44">WAV · 44.1 kHz</option>
          <option value="wav48">WAV · 48 kHz</option>
          <option v-if="canOpus" value="opus">Opus · 160 kbps</option>
          <option value="stems">Stems · WAV zip</option>
        </select>
      </div>
    </div>

    <div class="label">Set shape</div>
    <div class="arc">
      <select :value="arc" class="mono" @change="setArc(($event.target as HTMLSelectElement).value as SetArc)">
        <option v-for="x in ARCS" :key="x.id" :value="x.id">{{ x.name }}</option>
      </select>
      <span class="hint">{{ arcBlurb }}</span>
    </div>

    <div v-if="mix" class="tracks">
      <div class="label">
        Tracklist · {{ mix.songs.length }} song{{ mix.songs.length > 1 ? 's' : '' }} · vinyl {{ effectiveFx(seed).vinyl ? Math.round(effectiveFx(seed).vinyl * 100) + '%' : 'off' }}
        <button class="btn small ghost copy" @click="copyTracklist">{{ copied ? 'copied ✓' : 'copy' }}</button>
        <button class="btn small ghost copy" title="The mix's score as a Standard MIDI File (one track per part, tempo changes per song)" @click="saveMidi">⤓ MIDI</button>
      </div>
      <ol>
        <li v-for="(p, i) in mix.songs" :key="i">
          <span class="mono t">{{ fmt(mix.starts[i]) }}<span v-if="p.mixIn" class="mixin" title="beat-matched mix from the previous song">⇄</span></span>
          <span class="title">{{ p.title }}</span>
          <span class="meta">{{ p.styleName }} · {{ keyName(p.key) }} {{ p.mode }} · {{ Math.round(p.bpm) }}</span>
        </li>
      </ol>
    </div>
    <p v-else class="warn">Pick a length between 20 seconds and {{ format === 'stems' ? fmt(STEMS_MAX).replace(':00', ' minutes') : '4 hours' }}.</p>
    <p v-if="format === 'stems'" class="hint">
      Stems: drums, bass, keys, pads, lead<span v-if="stemCount > 5"> and ambience</span> as separate WAVs in a zip, each through the same master FX.
      Bus compression and the limiter react to each stem alone, so their sum is close to the full mix but not bit-identical.
    </p>

    <div class="go">
      <button v-if="!busy" class="btn primary" :disabled="!valid" @click="render">Render {{ format === 'opus' ? 'Opus' : format === 'stems' ? 'stems' : 'WAV' }} · {{ sizeMB < 1000 ? sizeMB.toFixed(0) + ' MB' : (sizeMB / 1000).toFixed(2) + ' GB' }}</button>
      <button v-else class="btn" @click="cancel">Cancel</button>
      <a v-if="result && !busy" class="btn ghost" :href="result.url" :download="result.name">⤓ {{ result.name }}</a>
    </div>
    <div v-if="busy" class="bar"><div :style="{ width: progress * 100 + '%' }"></div></div>
    <p v-if="message" class="msg mono">{{ message }}</p>
    <p v-if="error" class="warn">{{ error }}</p>
    <p v-if="duration > 7200 && valid" class="hint">Long renders take a while and hold the file in memory. Keep this tab open.</p>
  </section>
</template>

<style scoped>
.dur {
  display: flex;
  gap: 0.5rem;
}
.dur label {
  display: flex;
  align-items: baseline;
  gap: 0.25rem;
  color: var(--mute);
}
input[type='number'],
select {
  background: var(--ink);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 0.4em 0.6em;
  width: 4.2em;
  font-size: 1.05rem;
}
select {
  width: auto;
  font-size: 0.9rem;
}
.seed input {
  width: 9em;
  font-size: 0.9rem;
}
.seed {
  display: flex;
  gap: 0.35rem;
  align-items: center;
}
.presets {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin-top: 0.6rem;
}
.presets .on {
  border-color: var(--accent);
  color: var(--accent);
}
.arc {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
}
.arc .hint {
  margin: 0;
}
.row2 {
  display: flex;
  gap: 1.2rem;
  flex-wrap: wrap;
}
.tracks ol {
  list-style: none;
  padding: 0;
  margin: 0;
  max-height: 210px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: 12px;
}
.tracks li {
  display: grid;
  grid-template-columns: 4.6em 1fr auto;
  gap: 0.6rem;
  padding: 0.35rem 0.7rem;
  font-size: 0.86rem;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 50%, transparent);
}
.tracks li:last-child {
  border-bottom: 0;
}
.tracks .t {
  color: var(--mute);
}
.mixin {
  color: var(--accent);
  margin-left: 0.3em;
}
.tracks .title {
  font-family: var(--serif);
  font-style: italic;
}
.tracks .meta {
  color: var(--mute);
  font-size: 0.78rem;
}
.copy {
  margin-left: 0.5rem;
  text-transform: none;
  letter-spacing: 0;
}
.go {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
  margin-top: 1.1rem;
}
.go a {
  text-decoration: none;
  color: var(--paper);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bar {
  margin-top: 0.8rem;
  height: 6px;
  border-radius: 6px;
  background: var(--line);
  overflow: hidden;
}
.bar div {
  height: 100%;
  background: linear-gradient(90deg, var(--accent), var(--amber-2));
  transition: width 0.3s;
}
.msg {
  font-size: 0.78rem;
  color: var(--paper-dim);
  margin: 0.5rem 0 0;
}
.warn {
  color: var(--rose);
  font-size: 0.85rem;
}
</style>
