<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import ExportPanel from './components/ExportPanel.vue'
import Favorites from './components/Favorites.vue'
import ScenePanel from './components/ScenePanel.vue'
import Thumbs from './components/Thumbs.vue'
import JamPad from './components/JamPad.vue'
import Slider from './components/Slider.vue'
import ShareCard from './components/ShareCard.vue'
import Timeline from './components/Timeline.vue'
import Visualizer from './components/Visualizer.vue'
import { exportPlanned, exportStemsZip, fmt } from './engine/exporter'
import { midiBlob } from './engine/midi'
import { opusSupported } from './engine/opus'
import { LivePlayer, type NowPlaying, type PlayerState } from './engine/player'
import { STYLES, STYLE_MAP } from './engine/styles'
import { NOTE_NAMES } from './engine/theory'
import type { Layers, SongPlan, StyleId } from './engine/types'
import { effectiveFx, embedCode, favs, isFav, linkedSong, liveGen, randomSeed, resetDefaults, sceneActive, shareLink, songLink, state, surprise, toggleFav } from './store'
import { SCENE_MAP } from './scenes'

const player = new LivePlayer(liveGen(), effectiveFx(state.seed), state.seed)
const liveFx = () => player.setFx(effectiveFx(player.seed))

const ui = reactive({
  state: 'stopped' as PlayerState,
  error: null as string | null,
  upNext: null as SongPlan | null,
  seed: player.seed,
  history: [] as SongPlan[],
  pinned: null as SongPlan | null,
  /** a given song (song link) waiting for play */
  cued: null as SongPlan | null,
})
const np = shallowRef<NowPlaying | null>(null)
const analyser = shallowRef<AnalyserNode | null>(null)

function refresh() {
  ui.state = player.state
  ui.error = player.error
  ui.seed = player.seed
  np.value = player.nowPlaying()
  ui.upNext = player.upNext()
  ui.history = player.history.filter((p) => p !== ui.upNext).reverse()
  analyser.value = player.analyser
  ui.pinned = player.pinned
  ui.cued = player.cued()
}
player.onChange = refresh
// song link: cue that exact song, then carry on with the radio of its playlist
if (linkedSong) {
  player.reseed(player.seed, linkedSong.playlistSeed === player.seed ? linkedSong.index + 1 : 0)
  player.playPlans([linkedSong], false)
}
let tick = 0

const plan = computed(() => np.value?.plan ?? (ui.state === 'stopped' || ui.state === 'loading' ? ui.cued : null))
// sleep / focus timer: fade out and pause when it runs out
const SLEEP_OPTS = [0, 15, 30, 45, 60, 90]
const FADE = 30
const sleepAt = ref<number | null>(null)
const sleepLeft = ref(0)
function cycleSleep() {
  const cur = sleepAt.value ? Math.round((sleepAt.value - Date.now()) / 60000) : 0
  const next = SLEEP_OPTS.find((m) => m > cur) ?? 0
  player.cancelFade()
  sleepAt.value = next ? Date.now() + next * 60000 : null
  sleepTick()
}
function sleepTick() {
  if (!sleepAt.value) return
  sleepLeft.value = Math.max(0, (sleepAt.value - Date.now()) / 1000)
  if (sleepLeft.value <= FADE && ui.state === 'playing') {
    const left = sleepLeft.value
    sleepAt.value = null
    player.fadeOut(Math.max(1, left))
  }
}
const sleepLabel = computed(() => (sleepAt.value ? `☾ ${fmt(sleepLeft.value)}` : '☾ timer'))

// bug reports / requests: a new GitHub issue pre-filled with what's needed to reproduce
const ISSUES = 'https://github.com/KarpelesLab/lofigen/issues/new'
function issueUrl(kind: 'bug' | 'idea') {
  const p = plan.value
  const lines = [
    kind === 'bug' ? '**What happened / what sounds wrong:**\n\n\n**What you expected:**\n\n' : '**Idea or request:**\n\n',
    '---',
    p ? `Song #${p.index + 1}: *${p.title}* (${p.styleName}, ${keyLabel(p)}, ${Math.round(p.bpm)} bpm, ${p.keys}/${p.lead}/${p.bass}) at ${fmt(np.value?.elapsed ?? 0)}` : 'Song: (nothing playing)',
    `Settings: ${shareLink(player.seed)}`,
    `Browser: ${navigator.userAgent}`,
  ]
  const q = new URLSearchParams({ title: kind === 'bug' ? '' : 'Idea: ', body: lines.join('\n'), labels: kind === 'bug' ? 'bug' : 'enhancement' })
  return `${ISSUES}?${q}`
}
function openIssue(kind: 'bug' | 'idea') {
  window.open(issueUrl(kind), '_blank', 'noopener')
}

function likeThis() {
  if (ui.pinned) player.pin(null)
  else if (plan.value) player.pin(plan.value)
}
const hue = computed(() => SCENE_MAP[sceneActive() ?? '']?.hue ?? plan.value?.hue ?? 28)
watch(hue, (h) => document.documentElement.style.setProperty('--hue', String(h)), { immediate: true })

// lock-screen metadata and media keys are handled by the player (engine/background.ts)
watch([plan, () => favs.station], ([p, st]) => {
  if (p) document.title = `${p.title} · ${st || 'lofigen'}`
})

async function toggle() {
  if (ui.state === 'playing') await player.pause()
  else await player.play()
  refresh()
}

watch(() => [state.fx, state.vinylAuto], liveFx, { deep: true })
const autoVinyl = computed(() => effectiveFx(ui.seed).vinyl)
let genTimer = 0
const pendingGen = ref(false)
// live settings = vibe + learned taste + time-of-day drift (exports use state.gen alone).
// A vibe change re-plans the songs that haven't started; taste and drift only
// steer songs that aren't rendered yet, so a rendered next song is never lost.
let sentGen = JSON.stringify(liveGen())
let sentVibe = JSON.stringify(state.gen)
watch(
  // read the reactive state itself (liveGen() goes through toRaw, which Vue can't track)
  () => JSON.stringify([state.gen, state.taste, state.drift, state.driftHour]),
  () => {
    const j = JSON.stringify(liveGen())
    clearTimeout(genTimer)
    const vibe = JSON.stringify(state.gen)
    if (vibe === sentVibe) {
      pendingGen.value = false
      if (j !== sentGen) player.setTaste(liveGen())
      sentGen = j
      return
    }
    pendingGen.value = true
    genTimer = window.setTimeout(() => {
      sentGen = j
      sentVibe = vibe
      player.setGen(liveGen())
      pendingGen.value = false
      refresh()
    }, 700)
  },
)
/** 👎 on the playing song: skip straight to the next one (the new taste steers the songs after it) */
function onRated(v: number) {
  if (v !== -1) return
  // the taste watcher runs later: hand the new taste over first so the song rendered next uses it
  sentGen = JSON.stringify(liveGen())
  if (JSON.stringify(state.gen) === sentVibe) player.setTaste(liveGen())
  player.skip()
}

function toggleStyle(id: StyleId) {
  const on = state.gen.styles.includes(id)
  if (on && state.gen.styles.length === 1) return
  state.gen.styles = on ? state.gen.styles.filter((s) => s !== id) : [...state.gen.styles, id]
}
function soloStyle(id: StyleId) {
  state.gen.styles = [id]
}

const GROUPS = [
  { id: 'chill', name: 'Chill', styles: STYLES.filter((s) => s.group === 'chill') },
  { id: 'groove', name: 'Groove', styles: STYLES.filter((s) => s.group === 'groove') },
] as const
function selectGroup(id: string) {
  state.gen.styles = STYLES.filter((s) => id === 'all' || s.group === id).map((s) => s.id)
}
const varietyFmt = (v: number) => (v < 0.15 ? 'one theme' : v < 0.45 ? 'themed' : v < 0.8 ? 'eclectic' : 'anything goes')

const LAYERS: [keyof Layers, string][] = [
  ['drums', 'Drums'],
  ['bass', 'Bass'],
  ['keys', 'Chords'],
  ['lead', 'Melody'],
  ['pad', 'Pads'],
  ['extras', 'Sparkles'],
]

const AMB = [
  ['vinyl', 'Vinyl crackle'],
  ['rain', 'Rain'],
  ['fire', 'Fireplace'],
  ['waves', 'Ocean waves'],
  ['night', 'Night crickets'],
  ['cafe', 'Café murmur'],
] as const

const pct = (v: number) => `${Math.round(v * 100)}%`
const tempoFmt = (v: number) => (Math.abs(v) < 0.08 ? 'style default' : v < 0 ? `slower ${Math.round(-v * 100)}%` : `faster ${Math.round(v * 100)}%`)
const swingFmt = (v: number) => (v < 0.1 ? 'straight' : Math.abs(v - 0.5) < 0.06 ? 'style default' : v < 0.5 ? 'light' : 'heavy')
const lenFmt = (v: number) => fmt(v)

const keyLabel = (p: SongPlan) => `${NOTE_NAMES[p.key]} ${p.mode}`
const INST: Record<string, string> = {
  rhodes: 'Rhodes', wurli: 'Wurlitzer', piano: 'Felt piano', guitar: 'Nylon guitar', vibes: 'Vibraphone', musicbox: 'Music box',
  synthkeys: 'Poly synth', flute: 'Flute', bell: 'Bells', softsaw: 'Soft lead', whistle: 'Whistle', round: 'Round bass',
  upright: 'Upright bass', '808': '808', synth: 'Synth bass', distguitar: 'Fuzz guitar', organ: 'Organ', clav: 'Clavinet',
  stab: 'Synth stabs', pluck: 'Pluck synth', chip: 'Square wave', harp: 'Harp', marimba: 'Marimba', distlead: 'Lead guitar',
  supersaw: 'Supersaw', brass: 'Synth brass', melodica: 'Melodica', chiplead: 'Pulse lead', kalimba: 'Kalimba', sax: 'Sax', vox: 'Vocal',
  acid: 'Acid 303', reese: 'Reese bass', pick: 'Picked bass', slap: 'Slap bass', chipbass: 'Triangle bass',
  epiano: 'FM e-piano', cleangtr: 'Chorus guitar', koto: 'Koto', shakuhachi: 'Shakuhachi', dxbass: 'FM bass', logdrum: 'Log drum',
  mutegtr: 'Muted guitar', horns: 'Horn section',
}
const instruments = (p: SongPlan) =>
  [INST[p.keys] + (p.keys2 ? ` + ${INST[p.keys2].toLowerCase()}` : ''), p.lead !== 'none' ? INST[p.lead] : null, INST[p.bass]].filter(Boolean).join(' · ')

// share
const shared = ref(false)
async function share() {
  await navigator.clipboard.writeText(shareLink(player.seed))
  shared.value = true
  setTimeout(() => (shared.value = false), 1800)
}
/** copy the mini-player <iframe> for the playlist (or one song): `embedded` remembers what was copied, for the ✓ */
const CODE = '</>'
const embedded = ref<number | 'list' | null>(null)
async function copyEmbed(p?: SongPlan) {
  await navigator.clipboard.writeText(await embedCode(player.seed, p))
  const k = p ? p.seed : 'list'
  embedded.value = k
  setTimeout(() => embedded.value === k && (embedded.value = null), 1800)
}
function newSeed() {
  state.seed = randomSeed()
  player.reseed(state.seed)
  liveFx()
  refresh()
}

// my station / song links
const linked = ref<number | null>(null)
async function copySongLink(p: SongPlan) {
  await navigator.clipboard.writeText(await songLink(p))
  linked.value = p.seed
  setTimeout(() => linked.value === p.seed && (linked.value = null), 1800)
}
function playGiven(plans: SongPlan[]) {
  player.playPlans(plans)
  refresh()
}

// per-song download from history (keyed by song seed)
const songDl = reactive<Record<number, number | 'done'>>({})
async function downloadSong(p: SongPlan) {
  if (typeof songDl[p.seed] === 'number') return
  songDl[p.seed] = 0
  try {
    // same format as the export panel's last choice
    const pref = localStorage.getItem('lofigen.format')
    const opus = pref === 'opus' && (await opusSupported())
    const blob = await exportPlanned([p], [0], p.musicLen + p.tail, {
      fx: effectiveFx(player.seed),
      sampleRate: pref === 'wav48' ? 48000 : 44100,
      format: opus ? 'opus' : 'wav',
      tags: { TITLE: p.title, GENRE: p.styleName },
      onProgress: (pr) => (songDl[p.seed] = pr.frac),
    })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${p.title.replace(/[^\w\- ,()]+/g, '')}.${opus ? 'opus' : 'wav'}`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60000)
    songDl[p.seed] = 'done'
  } catch (e) {
    console.error(e)
    delete songDl[p.seed]
  }
}

// per-song stems (zip of WAVs) and MIDI from history
const stemDl = reactive<Record<number, number | 'done'>>({})
const fileName = (p: SongPlan) => p.title.replace(/[^\w\- ,()]+/g, '')
function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
async function downloadStems(p: SongPlan) {
  if (typeof stemDl[p.seed] === 'number') return
  stemDl[p.seed] = 0
  try {
    const pref = localStorage.getItem('lofigen.format')
    const blob = await exportStemsZip([p], [0], p.musicLen + p.tail, {
      fx: effectiveFx(player.seed),
      sampleRate: pref === 'wav48' || pref === 'opus' ? 48000 : 44100,
      name: fileName(p),
      onProgress: (pr) => (stemDl[p.seed] = pr.frac),
    })
    saveBlob(blob, `${fileName(p)} (stems).zip`)
    stemDl[p.seed] = 'done'
  } catch (e) {
    console.error(e)
    delete stemDl[p.seed]
  }
}
function downloadMidi(p: SongPlan) {
  saveBlob(midiBlob([p]), `${fileName(p)}.mid`)
}

function onKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement
  if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return
  if (e.code === 'Space') {
    e.preventDefault()
    toggle()
  } else if (e.key === 'n' || e.key === 'ArrowRight') player.skip()
  else if (e.key === 'l') likeThis()
}

onMounted(() => {
  tick = window.setInterval(() => {
    refresh()
    sleepTick()
  }, 250)
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  clearInterval(tick)
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <header class="top">
    <div class="brand">
      <span class="logo">lofigen</span>
      <span v-if="favs.station" class="station">♥ {{ favs.station }}</span>
      <span class="tag">beats to study, sleep &amp; solder to. Generated in your browser, never the same twice.</span>
    </div>
    <nav>
      <ShareCard :plan="plan" :seed="ui.seed" />
      <button class="btn small ghost" @click="share">{{ shared ? 'link copied ✓' : 'share this vibe' }}</button>
      <button class="btn small ghost" title="Copy the HTML of a mini player with this playlist, to put on a web page" @click="copyEmbed()">{{ embedded === 'list' ? 'embed code copied ✓' : `${CODE} embed` }}</button>
      <button class="btn small ghost" title="Report a bug or suggest an idea on GitHub (pre-filled with the current song and settings)" @click="openIssue('bug')">feedback</button>
      <a class="btn small ghost" href="https://github.com/KarpelesLab/lofigen" target="_blank" rel="noopener">source</a>
    </nav>
  </header>

  <main>
    <section class="deck panel">
      <div class="viz-wrap" @click="toggle">
        <Visualizer :analyser="analyser" :hue="hue" :plan="plan" :playing="ui.state === 'playing'" />
      </div>
      <div class="info">
        <template v-if="plan">
          <div class="now">{{ np ? 'now playing' : ui.state === 'loading' ? 'warming up the tape…' : 'shared song · press play' }}</div>
          <h1 class="title">{{ plan.title }}</h1>
          <div class="chips">
            <span class="chip accent">{{ plan.styleName }}</span>
            <span v-if="plan.theme !== plan.style" class="chip" title="Playlist theme">theme · {{ STYLE_MAP[plan.theme].name }}</span>
            <span class="chip">{{ keyLabel(plan) }}</span>
            <span class="chip mono">{{ plan.bpm.toFixed(0) }} bpm</span>
            <span class="chip">{{ instruments(plan) }}</span>
            <span v-if="plan.mixIn" class="chip" title="Beat-matched mix from the previous song">⇄ mixed</span>
            <span v-if="plan.likeOf" class="chip accent" title="Variation of a song you liked">♥ like {{ plan.likeOf }}</span>
          </div>
          <Timeline :plan="plan" :elapsed="np?.elapsed ?? 0" />
          <div class="times mono">
            <span>{{ fmt(np?.elapsed ?? 0) }}</span>
            <span>{{ np?.section ? ({ A: 'verse', B: 'hook' } as Record<string, string>)[np.section.type] ?? np.section.type : '' }}</span>
            <span>{{ fmt(plan.musicLen) }}</span>
          </div>
        </template>
        <template v-else>
          <div class="now">{{ ui.state === 'loading' ? 'warming up the tape…' : 'press play' }}</div>
          <h1 class="title idle">{{ ui.state === 'loading' ? 'composing your first song' : 'an endless lofi radio' }}</h1>
          <p class="sub">Every song is composed and synthesized on the fly: chords, melodies, drums, tape wobble and all. Tweak the vibe below while it plays.</p>
        </template>

        <div class="controls">
          <button class="play" :class="{ on: ui.state === 'playing' }" :aria-label="ui.state === 'playing' ? 'Pause' : 'Play'" @click="toggle">
            <svg v-if="ui.state === 'playing'" viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
            <svg v-else-if="ui.state === 'loading'" viewBox="0 0 24 24" class="spin"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="30 60" /></svg>
            <svg v-else viewBox="0 0 24 24"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>
          </button>
          <button class="btn" :disabled="ui.state === 'stopped'" title="Next song (N)" @click="player.skip()">next ⏭</button>
          <button
            class="btn"
            :class="{ on: ui.pinned }"
            :disabled="!plan && !ui.pinned"
            :title="ui.pinned ? 'Stop making variations (L)' : 'Keep the instruments and groove of this song, write new music with them (L)'"
            @click="likeThis"
          >{{ ui.pinned ? '♥ unpin' : '♡ more like this' }}</button>
          <Thumbs v-if="plan" :plan="plan" @rated="onRated" />
          <button v-if="plan" class="btn ghost" :class="{ on: isFav(plan) }" title="Keep this song on your station (Favorites)" @click="toggleFav(plan)">{{ isFav(plan) ? '♥ kept' : '♡ keep' }}</button>
          <button v-if="plan" class="btn ghost" title="Copy a link to this exact song" @click="copySongLink(plan)">{{ linked === plan.seed ? 'link copied ✓' : '🔗 song link' }}</button>
          <button
            class="btn ghost"
            :class="{ on: sleepAt }"
            title="Sleep / focus timer: fades out and pauses when it runs out (click to cycle 15 · 30 · 45 · 60 · 90 min · off)"
            @click="cycleSleep"
          >{{ sleepLabel }}</button>
          <button class="btn ghost" title="Restart the radio with a new seed" @click="newSeed">new seed</button>
          <span class="seedlbl mono" title="Seed: share it to get the same songs">#{{ player.seed }}</span>
        </div>
        <JamPad :player="player" :playing="ui.state === 'playing'" />
        <p v-if="ui.pinned" class="next pinned">♥ playing variations of <em>{{ ui.pinned.title }}</em> · <a href="#" @click.prevent="player.pin(null)">back to the playlist</a></p>
        <p v-if="ui.upNext" class="next">up next · <em>{{ ui.upNext.title }}</em> <span>({{ ui.upNext.styleName }})</span></p>
        <p v-else-if="ui.state === 'playing'" class="next">composing the next song…</p>
        <p v-if="pendingGen" class="next">applying your changes to the next song…</p>
        <p v-if="ui.error" class="err">{{ ui.error }}</p>
      </div>
    </section>

    <ScenePanel />

    <div class="grid">
      <section class="panel">
        <h2>Vibe</h2>
        <p class="hint">Shapes the songs being composed. Changes apply from the next song.</p>
        <div class="vibe-actions">
          <button class="btn small" @click="surprise(STYLES)">🎲 surprise me</button>
          <button class="btn small ghost" @click="selectGroup('chill')">all chill</button>
          <button class="btn small ghost" @click="selectGroup('groove')">all groove</button>
          <button class="btn small ghost" @click="selectGroup('all')">everything</button>
        </div>
        <template v-for="grp in GROUPS" :key="grp.id">
          <div class="label">{{ grp.name }} <span v-if="grp.id === 'chill'" class="dim">· click to toggle, double-click to solo</span></div>
          <div class="styles">
            <button
              v-for="s in grp.styles"
              :key="s.id"
              class="style"
              :class="{ on: state.gen.styles.includes(s.id) }"
              :style="{ '--h': s.hue }"
              :title="s.blurb"
              @click="toggleStyle(s.id)"
              @dblclick="soloStyle(s.id)"
            >
              <span class="dot"></span>
              <span class="nm">{{ s.name }}</span>
              <span class="bl">{{ s.blurb }}</span>
            </button>
          </div>
        </template>
        <div class="spacer"></div>
        <Slider v-model="state.gen.variety" label="Playlist variety" :format="varietyFmt" hint="Low: songs stay close to one theme. High: any enabled style can follow any other." />
        <div class="label">Feel</div>
        <Slider v-model="state.gen.energy" label="Energy" :format="pct" hint="Drum density, ghost notes, hats" />
        <Slider v-model="state.gen.complexity" label="Complexity" :format="pct" hint="Chord extensions, melody density, fills" />
        <Slider v-model="state.gen.tempo" label="Tempo" :min="-1" :max="1" :format="tempoFmt" />
        <Slider v-model="state.gen.swing" label="Swing" :format="swingFmt" />
        <Slider v-model="state.gen.pump" label="Sidechain pump" :format="pct" />
        <Slider :model-value="state.gen.imperfection ?? 0" @update:model-value="(v: number) => (state.gen.imperfection = v)" label="Human feel" :format="pct" hint="Tasteful mistakes: late chord stabs, fluffed notes, rushed fills, a dropped hat, a tape wobble. 0 = machine-tight" />
        <Slider v-model="state.gen.songLength" label="Song length" :min="45" :max="360" :step="5" :format="lenFmt" />
        <div class="label">Layers</div>
        <div class="layers">
          <button v-for="[k, l] in LAYERS" :key="k" class="btn small" :class="{ lay: true, on: state.gen.layers[k] }" @click="state.gen.layers[k] = !state.gen.layers[k]">{{ l }}</button>
        </div>
      </section>

      <section class="panel">
        <h2>Effects</h2>
        <p class="hint">The master chain. Changes are live.</p>
        <div class="label">Tape &amp; tone</div>
        <Slider v-model="state.fx.muffle" label="Muffle (low-pass)" :format="pct" />
        <Slider v-model="state.fx.wobble" label="Tape wow &amp; flutter" :format="pct" />
        <Slider v-model="state.fx.saturation" label="Tape saturation" :format="pct" />
        <Slider v-model="state.fx.crush" label="Bit crusher" :format="pct" />
        <div class="label">Space</div>
        <Slider v-model="state.fx.space" label="Reverb" :format="pct" />
        <Slider v-model="state.fx.echo" label="Echo" :format="pct" />
        <Slider v-model="state.fx.width" label="Stereo width" :format="(v) => (v < 0.02 ? 'mono' : pct(v * 2))" />
        <Slider v-model="state.fx.chorus" label="Chorus" :format="(v) => (v < 0.01 ? 'off' : pct(v))" />
        <Slider v-model="state.fx.sweep" label="Auto-filter sweep" :format="(v) => (v < 0.01 ? 'off' : pct(v))" />
        <div class="label">Ambience</div>
        <div class="vinyl">
          <Slider
            v-if="!state.vinylAuto"
            v-model="state.fx.vinyl"
            label="Vinyl crackle"
            :format="(v) => (v < 0.01 ? 'off' : pct(v))"
          />
          <div v-else class="vinyl-auto">
            <span>Vinyl crackle</span>
            <span class="mono dimv">{{ autoVinyl ? pct(autoVinyl) : 'off' }} · picked by this playlist</span>
          </div>
          <label class="tog"><input v-model="state.vinylAuto" type="checkbox" /> auto</label>
        </div>
        <Slider v-for="[k, l] in AMB.slice(1)" :key="k" v-model="state.fx[k]" :label="l" :format="(v) => (v < 0.01 ? 'off' : pct(v))" />
        <div class="label">Output</div>
        <Slider v-model="state.fx.volume" label="Volume" :format="pct" />
        <button class="btn small ghost reset" @click="resetDefaults">reset all to defaults</button>
      </section>

      <div class="col">
        <ExportPanel :live-seed="player.seed" />
        <Favorites :dl="songDl" :playing="np?.plan ?? null" :embedded="embedded" @play="playGiven" @download="downloadSong" @embed="copyEmbed" @prerender="(p: SongPlan) => player.prerender(p)" />
        <section v-if="ui.history.length" class="panel history">
          <h2>Played</h2>
          <p class="hint">Liked one? Save it (in the format picked under <em>Take it home</em>), or ♡ it from the player for more like it.</p>
          <ul>
            <li v-for="p in ui.history" :key="p.seed">
              <span class="dot" :style="{ background: `hsl(${p.hue} 80% 65%)` }"></span>
              <span class="ht">{{ p.title }}</span>
              <span class="hm">{{ p.styleName }} · {{ fmt(p.musicLen) }}</span>
              <Thumbs class="th" :plan="p" small />
              <span class="acts">
                <button class="btn small ghost" :class="{ on: isFav(p) }" title="Keep on your station" @click="toggleFav(p)">{{ isFav(p) ? '♥' : '♡' }}</button>
                <button class="btn small ghost" title="Copy a link to this exact song" @click="copySongLink(p)">{{ linked === p.seed ? '✓' : '🔗' }}</button>
                <button class="btn small ghost" title="Copy the HTML of a mini player with this song, to put on a web page" @click="copyEmbed(p)">{{ embedded === p.seed ? '✓' : CODE }}</button>
                <button class="btn small ghost" :disabled="typeof songDl[p.seed] === 'number'" @click="downloadSong(p)">
                  {{ typeof songDl[p.seed] === 'number' ? Math.round((songDl[p.seed] as number) * 100) + '%' : songDl[p.seed] === 'done' ? '✓ saved' : '⤓ save' }}
                </button>
                <button class="btn small ghost" title="Download stems (drums, bass, keys, pads, lead) as WAVs in a zip" :disabled="typeof stemDl[p.seed] === 'number'" @click="downloadStems(p)">
                  {{ typeof stemDl[p.seed] === 'number' ? Math.round((stemDl[p.seed] as number) * 100) + '%' : stemDl[p.seed] === 'done' ? '✓ stems' : '⤓ stems' }}
                </button>
                <button class="btn small ghost" title="Download the score as a Standard MIDI File" @click="downloadMidi(p)">⤓ MIDI</button>
              </span>
            </li>
          </ul>
        </section>
      </div>
    </div>
  </main>

  <footer>
    <span
      >Synthesized with the Web Audio API · no samples, no servers. Something sounds off?
      <a href="#" @click.prevent="openIssue('bug')">report a bug</a> · <a href="#" @click.prevent="openIssue('idea')">suggest an idea</a> ·
      <a href="./#tune" title="The listening lab: blind A/B choices that tune the instruments by ear">help tune the sound →</a></span
    >
    <span class="mono">space = play/pause · n = next · l = more like this · k r f b s d t = jam</span>
  </footer>
</template>

<style scoped>
.top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  flex-wrap: wrap;
  max-width: 1320px;
  margin: 0 auto;
  padding: 1.4rem 1.5rem 0.6rem;
}
.brand {
  display: flex;
  align-items: baseline;
  gap: 1rem;
  flex-wrap: wrap;
}
.logo {
  font-family: var(--serif);
  font-style: italic;
  font-size: 2rem;
  letter-spacing: -0.01em;
  color: var(--accent);
  transition: color 1.5s;
}
.tag {
  color: var(--mute);
  font-size: 0.9rem;
}
nav {
  display: flex;
  gap: 0.4rem;
}
nav a {
  text-decoration: none;
  color: var(--paper);
}
main {
  max-width: 1320px;
  margin: 0 auto;
  padding: 0.6rem 1.5rem 2rem;
}
.deck {
  display: grid;
  grid-template-columns: minmax(260px, 420px) 1fr;
  gap: 2rem;
  align-items: center;
  padding: 1.5rem 2rem;
}
.viz-wrap {
  aspect-ratio: 1;
  cursor: pointer;
  max-height: 420px;
}
.now {
  font-size: 0.72rem;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--accent);
}
.title {
  font-family: var(--serif);
  font-style: italic;
  font-weight: 500;
  font-size: clamp(2rem, 4.5vw, 3.6rem);
  line-height: 1.05;
  margin: 0.2rem 0 0.8rem;
  letter-spacing: -0.015em;
}
.title.idle {
  color: var(--paper-dim);
}
.sub {
  color: var(--paper-dim);
  max-width: 46ch;
  margin: 0 0 1rem;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}
.chip.accent {
  border-color: var(--accent);
  color: var(--accent);
}
.btn.on {
  border-color: var(--accent);
  color: var(--accent);
}
.next.pinned {
  color: var(--accent);
}
.next.pinned a {
  color: inherit;
}
.times {
  display: flex;
  justify-content: space-between;
  color: var(--mute);
  font-size: 0.8rem;
}
.controls {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin-top: 1.2rem;
  flex-wrap: wrap;
}
.play {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  border: 0;
  background: var(--accent);
  color: var(--ink);
  display: grid;
  place-items: center;
  box-shadow: 0 0 0 0 var(--accent);
  transition: box-shadow 0.3s, transform 0.1s, background 1.5s;
}
.play:hover {
  box-shadow: 0 0 0 6px var(--accent-soft);
}
.play:active {
  transform: scale(0.96);
}
.play svg {
  width: 28px;
  height: 28px;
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
.seedlbl {
  color: var(--mute);
  font-size: 0.8rem;
}
.next {
  color: var(--mute);
  font-size: 0.88rem;
  margin: 0.8rem 0 0;
}
.next em {
  font-family: var(--serif);
  color: var(--paper-dim);
}
.err {
  color: var(--rose);
}
.grid {
  display: grid;
  grid-template-columns: 1fr 1fr 1.15fr;
  gap: 1rem;
  margin-top: 1rem;
  align-items: start;
}
.col {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
.dim {
  text-transform: none;
  letter-spacing: 0;
}
.styles {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.4rem;
}
.style {
  text-align: left;
  border: 1px solid var(--line);
  background: var(--ink);
  border-radius: 12px;
  padding: 0.5rem 0.65rem;
  display: grid;
  grid-template-columns: auto 1fr;
  column-gap: 0.5rem;
  opacity: 0.55;
  transition: opacity 0.15s, border-color 0.15s, background 0.15s;
  user-select: none;
}
.style .dot {
  grid-row: span 2;
  width: 10px;
  height: 10px;
  margin-top: 0.35rem;
  border-radius: 50%;
  background: hsl(var(--h) 80% 65%);
}
.style .nm {
  font-weight: 600;
  font-size: 0.9rem;
}
.style .bl {
  font-size: 0.74rem;
  color: var(--mute);
}
.style.on {
  opacity: 1;
  border-color: hsl(var(--h) 70% 60% / 0.7);
  background: hsl(var(--h) 60% 50% / 0.08);
}
.spacer {
  height: 0.9rem;
}
.vibe-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin-bottom: 0.2rem;
}
.vinyl {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 0.6rem;
  align-items: start;
}
.vinyl-auto {
  display: flex;
  justify-content: space-between;
  font-size: 0.88rem;
  margin: 0.15rem 0 0.9rem;
}
.dimv {
  color: var(--mute);
  font-size: 0.8rem;
}
.tog {
  font-size: 0.78rem;
  color: var(--mute);
  display: flex;
  gap: 0.25rem;
  align-items: center;
  margin-top: 0.15rem;
  cursor: pointer;
}
.tog input {
  accent-color: var(--accent);
}
.layers {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}
.lay {
  opacity: 0.5;
}
.lay.on {
  opacity: 1;
  border-color: var(--accent);
}
.reset {
  margin-top: 0.6rem;
}
.history ul {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 320px;
  overflow: auto;
}
.history li {
  display: grid;
  grid-template-columns: auto 1fr auto auto;
  grid-template-rows: auto auto;
  column-gap: 0.6rem;
  align-items: center;
  padding: 0.45rem 0;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 50%, transparent);
}
.history .dot {
  grid-row: span 2;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.history .ht {
  font-family: var(--serif);
  font-style: italic;
}
.history .hm {
  grid-column: 2;
  font-size: 0.76rem;
  color: var(--mute);
}
.history .th {
  grid-row: 1 / span 2;
  grid-column: 3;
}
.history .acts {
  grid-row: 1 / span 2;
  grid-column: 4;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.25rem;
  max-width: 11rem;
}
.station {
  font-family: var(--serif);
  font-style: italic;
  color: var(--paper-dim);
}
footer {
  max-width: 1320px;
  margin: 0 auto;
  padding: 0 1.5rem 2rem;
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.5rem;
  color: var(--mute);
  font-size: 0.8rem;
}
@media (max-width: 1100px) {
  .grid {
    grid-template-columns: 1fr 1fr;
  }
  .col {
    grid-column: span 2;
  }
}
@media (max-width: 760px) {
  .deck {
    grid-template-columns: 1fr;
    padding: 1.2rem;
    gap: 0.5rem;
  }
  .viz-wrap {
    max-height: 300px;
    margin: 0 auto;
    width: 100%;
    max-width: 300px;
  }
  .grid {
    grid-template-columns: 1fr;
  }
  .col {
    grid-column: auto;
  }
  .styles {
    grid-template-columns: 1fr;
  }
}
</style>
