<script setup lang="ts">
// #tune: blind A/B listening page. Each round renders a short excerpt twice
// (two values of one tuning knob, or two flavors of an instrument), the
// listener picks the better one, and an adaptive staircase narrows in.
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue'
import { planSong } from '../engine/planner'
import { STYLES } from '../engine/styles'
import { DEFAULT_GEN, type StyleId } from '../engine/types'
import { renderSongClip, type Clip } from './excerpt'
import { choose, Deck, freshState, loadState, preferredTuning, Renderer, results, saveState, testDone, testProgress, trialFor, type Pair, type Saved, type Trial } from './session'
import { stairPair, stairResult, roundResult, type Pick } from './stair'
import { TESTS, type KnobTest, type Test } from './tests'

type AB = 'A' | 'B'

const s = ref<Saved>(loadState())
const renderer = new Renderer()
const deck = new Deck()

const firstOpen = (st: Saved, from = -1) => {
  for (let k = 1; k <= TESTS.length; k++) {
    const i = (from + k + TESTS.length) % TESTS.length
    if (!testDone(TESTS[i], st) && !st.skipped.includes(TESTS[i].id)) return i
  }
  return -1
}

const started = ref(false)
const cur = ref(firstOpen(s.value))
const trial = shallowRef<Trial | null>(null)
const pair = shallowRef<Pair | null>(null)
const err = ref('')
const playing = ref<AB | 'preview' | null>(null)
const heard = reactive({ A: false, B: false })
const pos = ref(0)
const reveal = ref('')
const copied = ref('')
const history: { s: Saved; cur: number }[] = []
const undoable = ref(0)

const test = computed<Test | null>(() => (cur.value >= 0 ? TESTS[cur.value] : null))
const res = computed(() => results(s.value))
const resJson = computed(() => JSON.stringify(res.value, null, 2))
const totals = computed(() => {
  let done = 0
  let answered = 0
  for (const t of TESTS) {
    if (testDone(t, s.value)) done++
    answered += testProgress(t, s.value)[0]
  }
  return { done, answered }
})

let loadTok = 0
let seqTok = 0

function persist() {
  saveState(s.value)
}

async function loadTrial() {
  stopAll()
  heard.A = heard.B = false
  pair.value = null
  err.value = ''
  const t = test.value
  const tr = t ? trialFor(t, s.value) : null
  trial.value = tr
  if (!tr) return
  const tok = ++loadTok
  try {
    const p = await renderer.get(tr, 10)
    if (tok !== loadTok) return
    pair.value = p
    speculate(tr)
    // (never over a song preview the listener started)
    if (s.value.autoplay && started.value && playing.value !== 'preview') void playBoth()
  } catch (e) {
    if (tok !== loadTok) return
    if ((e as Error).message === 'evicted') return void loadTrial()
    err.value = String((e as Error).message ?? e)
  }
}

/** prepare what the next trial will be for either answer, and the next test's first trial */
function speculate(tr: Trial) {
  for (const pick of ['lo', 'hi'] as Pick[]) {
    const nt = trialFor(tr.test, choose(s.value, tr, pick))
    if (nt) void renderer.get(nt, 5).catch(() => {})
  }
  const ni = firstOpen(s.value, cur.value)
  if (ni >= 0 && ni !== cur.value) {
    const nt = trialFor(TESTS[ni], s.value)
    if (nt) void renderer.get(nt, 1).catch(() => {})
  }
}

const clipOf = (w: AB): Clip | null => {
  const p = pair.value
  const tr = trial.value
  if (!p || !tr) return null
  return (w === 'A') !== tr.swap ? p.lo : p.hi
}

async function play(w: AB, seq = false): Promise<boolean> {
  const c = clipOf(w)
  if (!c) return false
  if (!seq) seqTok++
  started.value = true
  playing.value = w
  heard[w] = true
  const ended = await deck.play(c)
  if (ended && playing.value === w) playing.value = null
  return ended
}

async function playBoth() {
  const tok = ++seqTok
  if (!(await play('A', true)) || tok !== seqTok) return
  await new Promise((r) => setTimeout(r, 350))
  if (tok === seqTok) await play('B', true)
}

let lastPlayed: AB = 'A'
function replay() {
  void play(playing.value === 'A' || playing.value === 'B' ? playing.value : lastPlayed)
}

function stopAll() {
  seqTok++
  deck.stop()
  playing.value = null
}

function answer(w: AB | 'same') {
  const tr = trial.value
  if (!tr || !pair.value) return
  const pick: Pick = w === 'same' ? 'same' : (w === 'A') !== tr.swap ? 'lo' : 'hi'
  history.push({ s: s.value, cur: cur.value })
  if (history.length > 30) history.shift()
  undoable.value = history.length
  s.value = choose(s.value, tr, pick)
  persist()
  const [a, b] = tr.swap ? [tr.hi.label, tr.lo.label] : [tr.lo.label, tr.hi.label]
  reveal.value = `A was ${a}, B was ${b}`
  setTimeout(() => (reveal.value = ''), 2600)
  if (testDone(tr.test, s.value)) cur.value = firstOpen(s.value, cur.value)
  void loadTrial()
}

function skip() {
  const t = test.value
  if (!t) return
  if (!s.value.skipped.includes(t.id)) s.value = { ...s.value, skipped: [...s.value.skipped, t.id] }
  persist()
  cur.value = firstOpen(s.value, cur.value)
  void loadTrial()
}

function undo() {
  const h = history.pop()
  undoable.value = history.length
  if (!h) return
  s.value = h.s
  cur.value = h.cur
  persist()
  void loadTrial()
}

function open(i: number) {
  const t = TESTS[i]
  if (s.value.skipped.includes(t.id)) s.value = { ...s.value, skipped: s.value.skipped.filter((x) => x !== t.id) }
  cur.value = i
  started.value = true
  persist()
  void loadTrial()
}

function redo(i: number) {
  const t = TESTS[i]
  const n: Saved = { ...s.value, stairs: { ...s.value.stairs }, rounds: { ...s.value.rounds }, skipped: s.value.skipped.filter((x) => x !== t.id) }
  delete n.stairs[t.id]
  delete n.rounds[t.id]
  s.value = n
  open(i)
}

function resetAll() {
  if (!confirm('Forget every answer and start over?')) return
  s.value = freshState()
  history.length = 0
  undoable.value = 0
  persist()
  cur.value = firstOpen(s.value)
  void loadTrial()
}

function toggleAutoplay() {
  s.value = { ...s.value, autoplay: !s.value.autoplay }
  persist()
}

function start() {
  started.value = true
  if (pair.value) void playBoth()
}

async function copy() {
  const text = `${res.value.summary.map((l) => `- ${l}`).join('\n')}\n\n\`\`\`json\n${resJson.value}\n\`\`\`\n`
  try {
    await navigator.clipboard.writeText(text)
    copied.value = 'copied to the clipboard'
  } catch {
    const ta = document.querySelector<HTMLTextAreaElement>('.json')
    ta?.select()
    copied.value = 'select-all done: press Ctrl+C'
  }
  setTimeout(() => (copied.value = ''), 3000)
}

// ---------------------------------------------------------------- preview
const pv = reactive({ style: 'chillhop' as StyleId, state: 'idle' as 'idle' | 'rendering' | 'ready', which: 'tuned' as 'tuned' | 'defaults', title: '', err: '' })
let pvClips: { tuned: Clip; defaults: Clip } | null = null
const tuned = computed(() => preferredTuning(s.value))
const tunedList = computed(() => Object.entries(tuned.value).map(([k, v]) => `${k} ×${v}`).join(', '))

async function renderPreview() {
  stopAll()
  pv.state = 'rendering'
  pv.err = ''
  try {
    const plan = planSong(Math.floor(Math.random() * 1e9), 0, { ...DEFAULT_GEN, styles: [pv.style], songLength: 80 })
    const tune = { ...tuned.value }
    const t = await renderer.run(() => renderSongClip(plan, tune), 20)
    const d = await renderer.run(() => renderSongClip(plan, {}), 20)
    pvClips = { tuned: t, defaults: d }
    pv.title = `${plan.title} · ${plan.styleName} · ${plan.keys} / ${plan.lead} / ${plan.bass}`
    pv.state = 'ready'
    playPreview('tuned')
  } catch (e) {
    pv.state = 'idle'
    pv.err = String((e as Error).message ?? e)
  }
}

function playPreview(which: 'tuned' | 'defaults', keepPos = true) {
  if (!pvClips) return
  const at = keepPos && playing.value === 'preview' ? deck.position : 0
  seqTok++
  pv.which = which
  playing.value = 'preview'
  void deck.play(pvClips[which], Math.min(at, pvClips[which].music.duration - 1)).then((ended) => {
    if (ended && playing.value === 'preview') playing.value = null
  })
}

// ---------------------------------------------------------------- staircase picture
function axis(t: KnobTest) {
  const W = 300
  const x = (o: number) => 10 + ((o - t.min) / (t.max - t.min)) * (W - 20)
  const ticks = [0.25, 0.5, 0.71, 1, 1.41, 2, 4].filter((m) => Math.log2(m) >= t.min - 1e-6 && Math.log2(m) <= t.max + 1e-6).map((m) => ({ m, x: x(Math.log2(m)) }))
  const st = s.value.stairs[t.id]
  const rows = (st?.trials ?? []).map((r, i) => ({ y: 30 + i * 11, lo: x(r.lo), hi: x(r.hi), pick: r.pick }))
  const next = st ? stairPair(t, st) : stairPair(t, { c: 0, s: t.step0, trials: [], lastDir: 0, reversals: 0 })
  return { W, H: 34 + Math.max(rows.length, 1) * 11 + 8, ticks, rows, est: x(st?.c ?? 0), next: next.map(x), nextY: 30 + rows.length * 11 }
}

const pic = computed(() => (test.value?.kind === 'knob' ? axis(test.value) : null))

function summaryOf(t: Test): string {
  if (t.kind === 'knob') {
    const r = stairResult(t, s.value.stairs[t.id], false)
    return r.trials ? `×${r.multiplier.toFixed(2)}` : ''
  }
  const r = roundResult(t, s.value.rounds[t.id], false)
  return r.trials ? (r.best ?? '—') : ''
}

/** -1..1 position of a multiplier on the result bars (log scale, ×0.25..×4) */
const barPos = (m: number) => Math.max(-1, Math.min(1, Math.log2(m) / 2))

// ---------------------------------------------------------------- keyboard
function onKey(e: KeyboardEvent) {
  const tag = (e.target as HTMLElement)?.tagName
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return
  const k = e.key
  let hit = true
  if (!started.value && (k === 'Enter' || k === ' ')) start()
  else if (k === '1') void play('A')
  else if (k === '2') void play('B')
  else if (k === 'Enter') void playBoth()
  else if (k === 'r' || k === 'R') replay()
  else if (k === 'ArrowLeft') answer('A')
  else if (k === 'ArrowRight') answer('B')
  else if (k === ' ') answer('same')
  else if (k === 's' || k === 'S') skip()
  else if (k === 'u' || k === 'U' || k === 'Backspace') undo()
  else if (k === 'Escape') stopAll()
  else if ((k === 't' || k === 'T') && pv.state === 'ready') playPreview(pv.which === 'tuned' ? 'defaults' : 'tuned')
  else hit = false
  if (hit) e.preventDefault()
}

watchPlaying()
function watchPlaying() {
  let raf = 0
  const tick = () => {
    if (playing.value) {
      lastPlayed = playing.value === 'B' ? 'B' : playing.value === 'A' ? 'A' : lastPlayed
      pos.value = deck.duration ? Math.min(1, deck.position / deck.duration) : 0
    } else pos.value = 0
    raf = requestAnimationFrame(tick)
  }
  onMounted(() => (raf = requestAnimationFrame(tick)))
  onBeforeUnmount(() => cancelAnimationFrame(raf))
}

onMounted(() => {
  document.title = 'lofigen · listening lab'
  window.addEventListener('keydown', onKey)
  void loadTrial()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  deck.stop()
})
</script>

<template>
  <div class="lab">
    <header class="top">
      <div>
        <h1>listening lab</h1>
        <p class="sub">lofigen was tuned by numbers. Your ears decide now: blind A/B rounds, an adaptive staircase per knob.</p>
      </div>
      <div class="meter">
        <span><b>{{ totals.done }}</b> / {{ TESTS.length }} tests</span>
        <span><b>{{ totals.answered }}</b> answers</span>
        <a href="#results">results ↓</a>
        <a href="./" title="back to the radio">radio ↗</a>
      </div>
    </header>

    <div class="body">
      <nav class="tests" aria-label="tests">
        <button
          v-for="(t, i) in TESTS"
          :key="t.id"
          class="trow"
          :class="{ on: i === cur, done: testDone(t, s), skipped: s.skipped.includes(t.id) }"
          @click="open(i)"
        >
          <span class="kind">{{ t.kind === 'knob' ? 'knob' : 'model' }}</span>
          <span class="name">{{ t.label }}</span>
          <span class="val">{{ s.skipped.includes(t.id) ? 'skipped' : summaryOf(t) }}</span>
          <span class="prog"><i :style="{ width: (100 * testProgress(t, s)[0]) / testProgress(t, s)[1] + '%' }"></i></span>
        </button>
      </nav>

      <main class="booth">
        <section v-if="!started" class="intro card">
          <h2>Before you start</h2>
          <ul>
            <li>Use headphones or decent speakers, at a comfortable level.</li>
            <li>Each round plays the same few bars twice, <b>A</b> then <b>B</b>. Only one detail differs (the levels are matched).</li>
            <li>Pick the one that sounds <i>better</i>, or <b>same</b> if you can't tell or don't care. There are no wrong answers.</li>
            <li>About 5–8 rounds per knob. Skip anything you don't want to judge.</li>
          </ul>
          <button class="go" @click="start">Start listening <kbd>Enter</kbd></button>
        </section>

        <section v-if="test && trial" class="card trial">
          <div class="thead">
            <div>
              <div class="eyebrow">{{ test.kind === 'knob' ? 'tuning knob' : 'instrument model' }} · round {{ trial.n + 1 }}<template v-if="test.kind === 'flavor'"> of {{ testProgress(test, s)[1] }}</template></div>
              <h2>{{ test.label }}</h2>
            </div>
            <div class="on-what">{{ pair?.label ?? trial.subject.name }}</div>
          </div>
          <p class="hint">{{ test.hint }}</p>

          <div class="pads">
            <button class="pad" :class="{ live: playing === 'A', heard: heard.A }" :disabled="!pair" @click="play('A')">
              <span class="big">A</span>
              <span class="k"><kbd>1</kbd> play</span>
              <span class="bar"><i :style="{ width: playing === 'A' ? pos * 100 + '%' : '0' }"></i></span>
            </button>
            <button class="pad" :class="{ live: playing === 'B', heard: heard.B }" :disabled="!pair" @click="play('B')">
              <span class="big">B</span>
              <span class="k"><kbd>2</kbd> play</span>
              <span class="bar"><i :style="{ width: playing === 'B' ? pos * 100 + '%' : '0' }"></i></span>
            </button>
          </div>
          <div v-if="!pair && !err" class="wait"><span class="dot"></span> rendering the excerpt…</div>
          <div v-if="err" class="error">Could not render this round: {{ err }} <button class="ghost" @click="skip">skip this test</button></div>

          <div class="answers">
            <button class="ans" :disabled="!pair" @click="answer('A')"><kbd>←</kbd> A is better</button>
            <button class="ans same" :disabled="!pair" @click="answer('same')"><kbd>space</kbd> same / can't tell</button>
            <button class="ans" :disabled="!pair" @click="answer('B')">B is better <kbd>→</kbd></button>
          </div>

          <div class="tools">
            <button class="ghost" :disabled="!pair" @click="playBoth">▶ A then B <kbd>Enter</kbd></button>
            <button class="ghost" :disabled="!pair" @click="replay">↻ repeat <kbd>R</kbd></button>
            <button class="ghost" @click="undo" :disabled="!undoable">↶ undo <kbd>U</kbd></button>
            <button class="ghost" @click="skip">skip test <kbd>S</kbd></button>
            <label class="auto"><input type="checkbox" :checked="s.autoplay" @change="toggleAutoplay" /> auto-play A then B</label>
          </div>
          <div class="reveal" :class="{ show: reveal }">{{ reveal }}</div>

          <svg v-if="pic" class="stair" :viewBox="`0 0 ${pic.W} ${pic.H}`" role="img" aria-label="staircase so far">
            <line x1="10" :x2="pic.W - 10" y1="16" y2="16" class="ax" />
            <g v-for="tk in pic.ticks" :key="tk.m">
              <line :x1="tk.x" :x2="tk.x" y1="13" y2="19" class="ax" />
              <text :x="tk.x" y="9" class="tick">×{{ tk.m }}</text>
            </g>
            <line :x1="pic.est" :x2="pic.est" y1="20" :y2="pic.H - 4" class="est" />
            <g v-for="(r, i) in pic.rows" :key="i">
              <line :x1="r.lo" :x2="r.hi" :y1="r.y" :y2="r.y" class="span" />
              <circle :cx="r.lo" :cy="r.y" r="3.2" :class="r.pick === 'lo' ? 'won' : r.pick === 'same' ? 'tie' : 'lost'" />
              <circle :cx="r.hi" :cy="r.y" r="3.2" :class="r.pick === 'hi' ? 'won' : r.pick === 'same' ? 'tie' : 'lost'" />
            </g>
            <g class="nextpair">
              <line :x1="pic.next[0]" :x2="pic.next[1]" :y1="pic.nextY" :y2="pic.nextY" class="span dash" />
              <circle :cx="pic.next[0]" :cy="pic.nextY" r="3.2" class="q" />
              <circle :cx="pic.next[1]" :cy="pic.nextY" r="3.2" class="q" />
            </g>
          </svg>
          <p v-if="pic" class="legend">each row is a round (the pair was blind: which side was A is random). The line is the current estimate.</p>
        </section>

        <section v-else-if="started && cur < 0" class="card alldone">
          <h2>All tests answered</h2>
          <p>Thank you. Copy the results below and send them over, or redo any test from the list.</p>
        </section>

        <section id="results" class="card results">
          <div class="rhead">
            <h2>Results</h2>
            <div class="rbtn">
              <button class="go small" @click="copy">Copy results</button>
              <button class="ghost" @click="resetAll">reset all</button>
            </div>
          </div>
          <p v-if="copied" class="copied">{{ copied }}</p>
          <div class="rgrid">
            <template v-for="(t, i) in TESTS" :key="t.id">
              <div v-if="t.kind === 'knob' && res.knobs[t.id].trials" class="rrow">
                <span class="rname">{{ t.label }}</span>
                <span class="rbar"><i class="mid"></i><b :style="{ left: 50 + 50 * barPos(res.knobs[t.id].multiplier) + '%' }"></b></span>
                <span class="rval">×{{ res.knobs[t.id].multiplier.toFixed(2) }}</span>
                <span class="rconf" :title="`confidence ${res.knobs[t.id].confidence}`">{{ res.knobs[t.id].trials }} rounds · {{ Math.round(res.knobs[t.id].confidence * 100) }}%</span>
                <button class="ghost tiny" @click="redo(i)">redo</button>
              </div>
              <div v-else-if="t.kind === 'flavor' && res.flavors[t.id].trials" class="rrow">
                <span class="rname">{{ t.label }}</span>
                <span class="rflav">
                  <span v-for="(v, k) in res.flavors[t.id].scores" :key="k" :class="{ best: k === res.flavors[t.id].best }">{{ k }} <small>{{ Math.round(v * 100) }}%</small></span>
                </span>
                <span class="rconf">{{ res.flavors[t.id].trials }} rounds</span>
                <button class="ghost tiny" @click="redo(i)">redo</button>
              </div>
            </template>
          </div>
          <p v-if="!totals.answered" class="muted">Nothing answered yet.</p>
          <details>
            <summary>summary and JSON</summary>
            <ul class="sum">
              <li v-for="l in res.summary" :key="l">{{ l }}</li>
            </ul>
            <textarea class="json" readonly :value="resJson"></textarea>
          </details>

          <div class="preview">
            <h3>Listen with these values</h3>
            <p class="muted">Renders a full song twice, with your preferred knob values ({{ tunedList || 'none yet: all at ×1' }}) and with today's defaults. Switch between them at the same spot.</p>
            <div class="pvrow">
              <select v-model="pv.style" aria-label="style">
                <option v-for="st in STYLES" :key="st.id" :value="st.id">{{ st.name }}</option>
              </select>
              <button class="go small" :disabled="pv.state === 'rendering'" @click="renderPreview">{{ pv.state === 'rendering' ? 'rendering…' : 'Render a song' }}</button>
              <template v-if="pv.state === 'ready'">
                <button class="seg" :class="{ on: playing === 'preview' && pv.which === 'tuned' }" @click="playPreview('tuned')">tuned</button>
                <button class="seg" :class="{ on: playing === 'preview' && pv.which === 'defaults' }" @click="playPreview('defaults')">defaults</button>
                <span class="muted"><kbd>T</kbd> toggles</span>
                <button class="ghost" @click="stopAll">stop</button>
              </template>
            </div>
            <p v-if="pv.title" class="muted small">{{ pv.title }}</p>
            <p v-if="pv.err" class="error">{{ pv.err }}</p>
          </div>
        </section>

        <footer class="keys">
          <span><kbd>1</kbd><kbd>2</kbd> play A / B</span>
          <span><kbd>Enter</kbd> A then B</span>
          <span><kbd>R</kbd> repeat</span>
          <span><kbd>←</kbd><kbd>→</kbd> choose</span>
          <span><kbd>space</kbd> same</span>
          <span><kbd>S</kbd> skip</span>
          <span><kbd>U</kbd> undo</span>
          <span><kbd>Esc</kbd> stop</span>
        </footer>
      </main>
    </div>
  </div>
</template>

<style scoped>
.lab {
  max-width: 1180px;
  margin: 0 auto;
  padding: 28px 22px 60px;
}
.top {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 20px;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--line);
  padding-bottom: 16px;
  margin-bottom: 22px;
}
h1 {
  font-family: var(--serif);
  font-weight: 400;
  font-size: 34px;
  margin: 0;
  letter-spacing: 0.01em;
}
h1::before {
  content: '';
  display: inline-block;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: radial-gradient(circle, var(--ink) 18%, var(--amber) 22%);
  margin-right: 12px;
  vertical-align: 4px;
}
.sub {
  margin: 4px 0 0;
  color: var(--paper-dim);
  max-width: 60ch;
}
.meter {
  display: flex;
  gap: 18px;
  font-family: var(--mono);
  font-size: 12.5px;
  color: var(--paper-dim);
}
.meter b {
  color: var(--amber-2);
  font-weight: 600;
}
.meter a {
  color: var(--accent);
  text-decoration: none;
}
.body {
  display: grid;
  grid-template-columns: 250px 1fr;
  gap: 22px;
  align-items: start;
}
.tests {
  display: flex;
  flex-direction: column;
  gap: 2px;
  position: sticky;
  top: 16px;
}
.trow {
  display: grid;
  grid-template-columns: 1fr auto;
  grid-template-areas: 'kind kind' 'name val' 'prog prog';
  text-align: left;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 8px;
  padding: 6px 10px 7px;
  color: var(--paper);
  cursor: pointer;
  font: inherit;
}
.trow:hover {
  background: var(--ink-2);
}
.trow.on {
  background: var(--ink-3);
  border-color: var(--line);
}
.trow .kind {
  grid-area: kind;
  font-family: var(--mono);
  font-size: 9.5px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--mute);
}
.trow .name {
  grid-area: name;
  font-size: 14px;
}
.trow .val {
  grid-area: val;
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--amber-2);
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.trow.skipped .name,
.trow.skipped .val {
  color: var(--mute);
}
.trow .prog {
  grid-area: prog;
  height: 2px;
  background: var(--line);
  margin-top: 5px;
  border-radius: 2px;
  overflow: hidden;
}
.trow .prog i {
  display: block;
  height: 100%;
  background: var(--amber);
}
.trow.done .prog i {
  background: hsl(150 45% 55%);
}
.card {
  background: linear-gradient(180deg, var(--ink-2), color-mix(in srgb, var(--ink-2) 70%, var(--ink)));
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 22px 24px;
  margin-bottom: 20px;
}
.intro ul {
  margin: 8px 0 18px;
  padding-left: 18px;
  color: var(--paper-dim);
}
.intro li {
  margin: 4px 0;
}
h2 {
  font-family: var(--serif);
  font-weight: 400;
  font-size: 26px;
  margin: 0;
}
h3 {
  font-family: var(--serif);
  font-weight: 400;
  font-size: 19px;
  margin: 0 0 4px;
}
.thead {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 14px;
  flex-wrap: wrap;
}
.eyebrow {
  font-family: var(--mono);
  font-size: 11px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--mute);
}
.on-what {
  font-family: var(--mono);
  font-size: 12.5px;
  color: var(--accent);
  background: var(--accent-soft);
  padding: 4px 10px;
  border-radius: 999px;
}
.hint {
  color: var(--paper-dim);
  margin: 10px 0 20px;
  max-width: 70ch;
}
.pads {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.pad {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 22px 10px 20px;
  border-radius: 14px;
  border: 1px solid var(--line);
  background: var(--ink-3);
  color: var(--paper);
  cursor: pointer;
  font: inherit;
  overflow: hidden;
  transition: border-color 0.2s, box-shadow 0.2s;
}
.pad:disabled {
  opacity: 0.45;
  cursor: default;
}
.pad .big {
  font-family: var(--serif);
  font-size: 56px;
  line-height: 1;
}
.pad .k {
  font-size: 12px;
  color: var(--mute);
}
.pad.heard .big {
  color: var(--amber-2);
}
.pad.live {
  border-color: var(--amber);
  box-shadow: 0 0 0 3px hsl(30 85% 60% / 0.18), 0 10px 40px -12px hsl(30 85% 60% / 0.5);
}
.pad .bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 4px;
  background: transparent;
}
.pad .bar i {
  display: block;
  height: 100%;
  background: var(--amber);
}
.wait {
  margin-top: 12px;
  color: var(--paper-dim);
  font-size: 13px;
}
.dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--amber);
  margin-right: 6px;
  animation: pulse 1s ease-in-out infinite;
}
@keyframes pulse {
  50% {
    opacity: 0.25;
  }
}
.answers {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  gap: 10px;
  margin-top: 18px;
}
.ans {
  padding: 13px 12px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: var(--ink);
  color: var(--paper);
  font: inherit;
  font-size: 15px;
  cursor: pointer;
}
.ans:hover:not(:disabled) {
  border-color: var(--amber);
  color: var(--amber-2);
}
.ans.same {
  color: var(--paper-dim);
}
.ans:disabled {
  opacity: 0.4;
  cursor: default;
}
.tools {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-top: 14px;
}
.ghost {
  background: transparent;
  border: 1px solid var(--line);
  color: var(--paper-dim);
  border-radius: 8px;
  padding: 5px 10px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.ghost:hover:not(:disabled) {
  color: var(--paper);
  border-color: var(--mute);
}
.ghost:disabled {
  opacity: 0.4;
  cursor: default;
}
.ghost.tiny {
  padding: 1px 7px;
  font-size: 11.5px;
}
.auto {
  margin-left: auto;
  font-size: 13px;
  color: var(--paper-dim);
  display: flex;
  align-items: center;
  gap: 6px;
}
.reveal {
  height: 20px;
  margin-top: 10px;
  font-family: var(--mono);
  font-size: 12px;
  color: var(--mute);
  opacity: 0;
  transition: opacity 0.3s;
}
.reveal.show {
  opacity: 1;
}
.stair {
  width: 100%;
  max-width: 560px;
  display: block;
  margin-top: 8px;
}
.stair .ax {
  stroke: var(--line);
  stroke-width: 1;
}
.stair .tick {
  fill: var(--mute);
  font: 7.5px var(--mono);
  text-anchor: middle;
}
.stair .est {
  stroke: var(--amber);
  stroke-width: 1;
  stroke-dasharray: 2 2;
}
.stair .span {
  stroke: var(--mute);
  stroke-width: 1;
}
.stair .dash {
  stroke-dasharray: 3 2;
}
.stair .won {
  fill: var(--amber);
}
.stair .lost {
  fill: var(--ink);
  stroke: var(--mute);
}
.stair .tie {
  fill: var(--paper-dim);
}
.stair .q {
  fill: var(--ink);
  stroke: var(--amber-2);
  stroke-dasharray: 2 1.5;
}
.legend {
  font-size: 11.5px;
  color: var(--mute);
  margin: 4px 0 0;
}
.go {
  background: var(--amber);
  color: var(--ink);
  border: 0;
  border-radius: 10px;
  padding: 11px 18px;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.go.small {
  padding: 7px 14px;
  font-size: 14px;
}
.go:disabled {
  opacity: 0.6;
}
.go kbd {
  background: hsl(30 50% 30% / 0.25);
  color: var(--ink);
  border-color: transparent;
}
kbd {
  font-family: var(--mono);
  font-size: 11px;
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 0 5px;
  margin: 0 2px;
  color: var(--paper-dim);
  background: var(--ink);
}
.error {
  color: var(--rose);
  margin-top: 12px;
}
.muted {
  color: var(--mute);
}
.small {
  font-size: 12.5px;
}
.rhead {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.rbtn {
  display: flex;
  gap: 8px;
  align-items: center;
}
.copied {
  color: hsl(150 45% 60%);
  font-size: 13px;
  margin: 0 0 8px;
}
.rgrid {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.rrow {
  display: grid;
  grid-template-columns: 170px 1fr 60px 130px auto;
  align-items: center;
  gap: 12px;
  font-size: 13.5px;
}
.rname {
  color: var(--paper);
}
.rbar {
  position: relative;
  height: 6px;
  background: linear-gradient(90deg, hsl(210 40% 40% / 0.5), var(--line) 50%, hsl(30 70% 50% / 0.5));
  border-radius: 3px;
}
.rbar .mid {
  position: absolute;
  left: 50%;
  top: -3px;
  bottom: -3px;
  width: 1px;
  background: var(--mute);
}
.rbar b {
  position: absolute;
  top: 50%;
  width: 10px;
  height: 10px;
  margin: -5px 0 0 -5px;
  border-radius: 50%;
  background: var(--amber-2);
}
.rval {
  font-family: var(--mono);
  color: var(--amber-2);
}
.rconf {
  font-family: var(--mono);
  font-size: 11.5px;
  color: var(--mute);
}
.rflav {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  grid-column: span 2;
  color: var(--paper-dim);
}
.rflav .best {
  color: var(--amber-2);
}
.rflav small {
  color: var(--mute);
  font-family: var(--mono);
}
details {
  margin-top: 16px;
}
summary {
  cursor: pointer;
  color: var(--paper-dim);
  font-size: 13px;
}
.sum {
  font-size: 13px;
  color: var(--paper-dim);
  padding-left: 18px;
}
.json {
  width: 100%;
  height: 220px;
  background: var(--ink);
  color: var(--paper-dim);
  border: 1px solid var(--line);
  border-radius: 8px;
  font: 12px var(--mono);
  padding: 10px;
}
.preview {
  margin-top: 22px;
  padding-top: 18px;
  border-top: 1px solid var(--line);
}
.preview p {
  margin: 0 0 10px;
  font-size: 13.5px;
}
.pvrow {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
select {
  background: var(--ink);
  color: var(--paper);
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 7px 8px;
  font: inherit;
  font-size: 14px;
}
.seg {
  background: var(--ink);
  border: 1px solid var(--line);
  color: var(--paper-dim);
  border-radius: 8px;
  padding: 6px 12px;
  font: inherit;
  font-size: 13.5px;
  cursor: pointer;
}
.seg.on {
  border-color: var(--amber);
  color: var(--amber-2);
}
.keys {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
  font-size: 12px;
  color: var(--mute);
  padding: 4px 4px 0;
}
@media (max-width: 820px) {
  .body {
    grid-template-columns: 1fr;
  }
  .tests {
    position: static;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    order: 2;
  }
  .answers {
    grid-template-columns: 1fr;
  }
  .rrow {
    grid-template-columns: 1fr auto auto;
    gap: 4px 10px;
  }
  .rbar,
  .rflav {
    grid-column: 1 / -1;
    order: 3;
  }
  .rconf {
    display: none;
  }
}
</style>
