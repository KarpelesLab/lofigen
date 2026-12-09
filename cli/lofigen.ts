#!/usr/bin/env -S npx tsx
// Command-line renderer: runs the exact same engine as the web app, using
// node-web-audio-api as the Web Audio implementation.
//
//   npx tsx cli/lofigen.ts --duration 10m --out mix.wav [--seed 42] [--styles techno,house] ...
//   npx tsx cli/lofigen.ts --list-styles
import { createWriteStream } from 'node:fs'
import { parseArgs } from 'node:util'
import * as wa from 'node-web-audio-api'

// expose the Web Audio globals the engine expects
Object.assign(globalThis, { OfflineAudioContext: wa.OfflineAudioContext, AudioBuffer: wa.AudioBuffer })

const { planMix, playlistVinyl, ARCS } = await import('../src/engine/planner')
const { streamPlanned, fmt } = await import('../src/engine/exporter')
const { STYLES } = await import('../src/engine/styles')
const { NOTE_NAMES } = await import('../src/engine/theory')
const { DEFAULT_FX, DEFAULT_GEN } = await import('../src/engine/types')
type StyleId = (typeof STYLES)[number]['id']

const HELP = `lofigen: procedural lofi / groove music generator

Usage: npx tsx cli/lofigen.ts [options]

  -d, --duration <t>   length: seconds, or 90s / 10m / 1h30m (default 3m)
  -o, --out <file>     output WAV (default lofigen-<seed>.wav)
  -s, --seed <n>       playlist seed (default random)
      --styles <list>  comma list of style ids (default: the chill set). "all" for everything
      --variety <0-1>  0 = one theme, 1 = any style can follow any (default 0.35)
      --energy <0-1>   drum density (default 0.5)
      --complexity <0-1>  harmony/melody complexity (default 0.55)
      --tempo <-1..1>  tempo bias inside each style's range
      --song-length <s>  average song length in seconds (default 150)
      --human <0-1>    human feel: rate of tasteful mistakes (default 0.35, 0 = machine-tight)
      --arc <name>     set shape across the mix: flat (default), warmup (warm-up, peak,
                       cool-down), build (slow build), winddown (wind down for sleep)
      --fx k=v,...     master FX, e.g. muffle=0.3,wobble=0.5,rain=0.4,vinyl=0.15
                       (keys: ${Object.keys(DEFAULT_FX).join(', ')})
      --rate <hz>      44100 or 48000 (default 44100)
      --list-styles    print available styles and exit
      --plan           print the tracklist without rendering
      --sampler <dir>  render one short clip per style (x --count) into <dir> for
                       quick listening, plus an index.txt describing each clip
      --count <n>      clips per style for --sampler (default 2)
      --clip <t>       clip length for --sampler (default 60s)
      --stems <dir>    write stems (drums, bass, keys, pads, lead, + ambience when on)
                       as WAVs into <dir>, each through the same master chain
      --stems-raw      with --stems: pre-master stems (they sum to the song exactly)
      --midi <file>    write the score as a Standard MIDI File (type 1)
      --song <n>       export only the n-th song of the planned mix (1-based)
                       With --stems / --midi, a WAV is only written if --out is given.
  -h, --help
`

const { values: a } = parseArgs({
  options: {
    duration: { type: 'string', short: 'd', default: '3m' },
    out: { type: 'string', short: 'o' },
    seed: { type: 'string', short: 's' },
    styles: { type: 'string' },
    variety: { type: 'string' },
    energy: { type: 'string' },
    complexity: { type: 'string' },
    tempo: { type: 'string' },
    'song-length': { type: 'string' },
    human: { type: 'string' },
    arc: { type: 'string' },
    fx: { type: 'string' },
    rate: { type: 'string', default: '44100' },
    'list-styles': { type: 'boolean' },
    sampler: { type: 'string' },
    count: { type: 'string', default: '2' },
    clip: { type: 'string', default: '60s' },
    plan: { type: 'boolean' },
    stems: { type: 'string' },
    'stems-raw': { type: 'boolean' },
    midi: { type: 'string' },
    song: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
})

if (a.help) {
  console.log(HELP)
  process.exit(0)
}
if (a['list-styles']) {
  for (const s of STYLES) console.log(`${s.id.padEnd(10)} ${s.name.padEnd(18)} ${s.group.padEnd(7)} ${s.bpm[0]}-${s.bpm[1]} bpm  ${s.blurb}`)
  process.exit(0)
}

function parseDuration(s: string): number {
  if (/^\d+(\.\d+)?$/.test(s)) return +s
  const m = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/)
  if (!m || !s) throw new Error(`bad duration: ${s}`)
  return (+(m[1] ?? 0)) * 3600 + (+(m[2] ?? 0)) * 60 + +(m[3] ?? 0)
}

async function render(songs: Parameters<typeof streamPlanned>[0], starts: number[], dur: number, out: string, fxs: typeof DEFAULT_FX) {
  const file = createWriteStream(out)
  let lastMsg = ''
  await streamPlanned(songs, starts, dur, {
    fx: fxs,
    sampleRate: +a.rate!,
    onProgress: (p) => {
      if (p.message !== lastMsg && process.stderr.isTTY) process.stderr.write(`\r\x1b[K${Math.round(p.frac * 100)}% ${p.message}`)
      lastMsg = p.message
    },
  }, (b) => new Promise<void>((res) => (file.write(Buffer.from(b instanceof ArrayBuffer ? b : b.buffer)) ? res() : file.once('drain', res))))
  await new Promise((r) => file.end(r))
  if (process.stderr.isTTY) process.stderr.write('\r\x1b[K')
}

if (a.sampler) {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const dir = a.sampler
  mkdirSync(dir, { recursive: true })
  const clip = parseDuration(a.clip!)
  const ids = a.styles && a.styles !== 'all' ? (a.styles.split(',') as StyleId[]) : STYLES.map((s) => s.id)
  const base = a.seed !== undefined ? +a.seed : 1
  const index: string[] = []
  for (const id of ids) {
    for (let n = 0; n < +a.count!; n++) {
      const g = { ...structuredClone(DEFAULT_GEN), styles: [id], variety: 0, songLength: clip }
      for (const k of ['energy', 'complexity', 'tempo'] as const) if (a[k] !== undefined) g[k] = +a[k]!
      const sd = base * 1000 + n
      const { songs, starts } = planMix(sd, g, clip)
      const p = songs[0]
      const name = `${id}-${n + 1}.wav`
      const t = Date.now()
      await render(songs, starts, clip, `${dir}/${name}`, { ...DEFAULT_FX, vinyl: 0 })
      const line = `${name.padEnd(16)} seed ${sd}  ${NOTE_NAMES[p.key]} ${p.mode} ${p.bpm.toFixed(0)}bpm  keys=${p.keys}${p.keys2 ? '+' + p.keys2 : ''} lead=${p.lead} bass=${p.bass} pad=${p.pad} drums=${p.drums}/${p.kit} comp=${p.comp} bassline=${p.bassline}`
      index.push(line)
      console.log(`${line}  (${((Date.now() - t) / 1000).toFixed(1)}s)`)
    }
  }
  writeFileSync(`${dir}/index.txt`, index.join('\n') + '\n')
  process.exit(0)
}

const duration = parseDuration(a.duration!)
if (duration < 20) throw new Error('duration must be at least 20 seconds')
const seed = a.seed !== undefined ? +a.seed : Math.floor(Math.random() * 1e9)
const gen = structuredClone(DEFAULT_GEN)
if (a.styles) {
  const ids = STYLES.map((s) => s.id)
  gen.styles = a.styles === 'all' ? ids : (a.styles.split(',').map((x) => x.trim()) as StyleId[])
  const bad = gen.styles.filter((x) => !ids.includes(x))
  if (bad.length) throw new Error(`unknown styles: ${bad.join(', ')} (see --list-styles)`)
}
for (const k of ['variety', 'energy', 'complexity', 'tempo'] as const) if (a[k] !== undefined) gen[k] = +a[k]!
if (a['song-length']) gen.songLength = +a['song-length']
if (a.human !== undefined) gen.imperfection = +a.human
if (a.arc) {
  const arc = ARCS.find((x) => x.id === a.arc)
  if (!arc) throw new Error(`unknown arc: ${a.arc} (${ARCS.map((x) => x.id).join(', ')})`)
  gen.arc = arc.id
}
const fx = { ...DEFAULT_FX, vinyl: playlistVinyl(seed) }
for (const kv of a.fx?.split(',') ?? []) {
  const [k, v] = kv.split('=')
  if (!(k in fx)) throw new Error(`unknown fx: ${k}`)
  ;(fx as Record<string, number>)[k] = +v
}

let { songs, starts } = planMix(seed, gen, duration)
let length = duration
if (a.song) {
  const n = +a.song
  if (!(n >= 1 && n <= songs.length)) throw new Error(`--song must be 1..${songs.length}`)
  songs = [songs[n - 1]]
  starts = [0]
  length = songs[0].musicLen + songs[0].tail
}
console.log(`seed ${seed} · ${fmt(length)} · ${songs.length} songs · vinyl ${Math.round(fx.vinyl * 100)}%${gen.arc ? ` · arc ${gen.arc}` : ''}`)
songs.forEach((p, i) =>
  console.log(`  ${fmt(starts[i]).padStart(7)} ${p.mixIn ? "⇄" : " "} ${p.title.padEnd(28)} ${p.styleName.padEnd(16)} ${NOTE_NAMES[p.key]} ${p.mode.padEnd(10)} ${p.bpm.toFixed(0)} bpm  ${p.keys}/${p.lead}/${p.bass}`),
)
if (a.plan) process.exit(0)

const base = a.song ? `lofigen-${seed}-${a.song}` : `lofigen-${seed}`
if (a.midi) {
  const { songsToMidi } = await import('../src/engine/midi')
  const { writeFileSync } = await import('node:fs')
  const { bytes, counts } = songsToMidi(songs, starts)
  writeFileSync(a.midi, bytes)
  console.log(`wrote ${a.midi} (${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')})`)
}
if (a.stems) {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { stemLayout, streamStems, STEMS_README } = await import('../src/engine/exporter')
  mkdirSync(a.stems, { recursive: true })
  const stems = stemLayout(fx, a['stems-raw'])
  const files = stems.map((s) => `${a.stems}/${base}-${s.id}.wav`)
  const outs = files.map((f) => createWriteStream(f))
  const t0 = Date.now()
  let lastMsg = ''
  await streamStems(songs, starts, length, {
    fx,
    sampleRate: +a.rate!,
    onProgress: (p) => {
      if (p.message !== lastMsg && process.stderr.isTTY) process.stderr.write(`\r\x1b[K${Math.round(p.frac * 100)}% ${p.message}`)
      lastMsg = p.message
    },
  }, stems, (i, b) => new Promise<void>((res) => (outs[i].write(Buffer.from(b instanceof ArrayBuffer ? b : b.buffer)) ? res() : outs[i].once('drain', res))))
  await Promise.all(outs.map((f) => new Promise((r) => f.end(r))))
  writeFileSync(`${a.stems}/README.txt`, STEMS_README)
  if (process.stderr.isTTY) process.stderr.write('\r\x1b[K')
  console.log(`wrote ${files.length} ${a['stems-raw'] ? 'pre-master ' : ''}stems to ${a.stems}/ in ${((Date.now() - t0) / 1000).toFixed(1)}s`)
}
if (a.out || !(a.stems || a.midi)) {
  const out = a.out ?? `${base}.wav`
  const t0 = Date.now()
  await render(songs, starts, length, out, fx)
  console.log(`wrote ${out} in ${((Date.now() - t0) / 1000).toFixed(1)}s`)
}
