// Sound-regression snapshot: a compact fingerprint of every layer of every style
// (one short song per style, fixed seed, each layer rendered alone, raw): level,
// spectral centroid, crest factor and a coarse 6-band spectrum. scripts/test.ts
// compares against the committed scripts/sound-snapshot.json with tolerances.
//
//   npm run snapshot                     regenerate everything (after an intended change)
//   npx tsx scripts/snapshot.ts jazz,dub  regenerate only these styles
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as wa from 'node-web-audio-api'
Object.assign(globalThis, { OfflineAudioContext: wa.OfflineAudioContext })
const { renderSong } = await import('../src/engine/render')
const { planSong } = await import('../src/engine/planner')
const { STYLES } = await import('../src/engine/styles')
const { DEFAULT_GEN } = await import('../src/engine/types')

export const SNAPSHOT_PATH = fileURLToPath(new URL('./sound-snapshot.json', import.meta.url))
const SEED = 7
const SR = 22050
const LEN = 30
export const LAYERS = ['drums', 'bass', 'keys', 'lead', 'pad', 'extras'] as const
export type Layer = (typeof LAYERS)[number]
/** band edges in Hz (the last band runs to Nyquist) */
const BANDS = [150, 400, 1000, 2500, 6000]

export interface Print {
  /** RMS of the mono sum, dBFS */
  rms: number
  /** spectral centroid (magnitude-weighted), Hz */
  centroid: number
  /** peak / RMS, dB */
  crest: number
  /** share of power in <150, 150-400, 400-1k, 1k-2.5k, 2.5k-6k, 6k+ Hz, dB */
  bands: number[]
}
export interface StyleSnap {
  /** the planned instruments, to explain a diff when the plan itself changed */
  plan: string
  layers: Partial<Record<Layer, Print | null>>
}
export interface Snapshot {
  seed: number
  sampleRate: number
  songLength: number
  styles: Record<string, StyleSnap>
}

/** in-place radix-2 FFT */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1
    for (; j & b; b >>= 1) j ^= b
    j ^= b
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len
    const wr = Math.cos(a)
    const wi = Math.sin(a)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const p = i + k
        const q = p + len / 2
        const xr = re[q] * cr - im[q] * ci
        const xi = re[q] * ci + im[q] * cr
        re[q] = re[p] - xr
        im[q] = im[p] - xi
        re[p] += xr
        im[p] += xi
        const t = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = t
      }
    }
  }
}

const r1 = (x: number) => Math.round(x * 10) / 10

function measure(L: Float32Array, R: Float32Array, sr: number): Print | null {
  const n = L.length
  let s = 0
  let pk = 0
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    x[i] = (L[i] + R[i]) / 2
    s += x[i] * x[i]
    pk = Math.max(pk, Math.abs(x[i]))
  }
  const ms = s / n
  if (ms < 1e-10) return null // silent (-100 dB): the layer isn't in this song
  // averaged power spectrum, Hann frames with 50% overlap
  const N = 2048
  const P = new Float64Array(N / 2)
  const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let o = 0; o + N <= n; o += N / 2) {
    for (let i = 0; i < N; i++) (re[i] = x[o + i] * win[i]), (im[i] = 0)
    fft(re, im)
    for (let k = 1; k < N / 2; k++) P[k] += re[k] * re[k] + im[k] * im[k]
  }
  let tot = 0
  let mag = 0
  let fw = 0
  const band = new Float64Array(BANDS.length + 1)
  for (let k = 1; k < N / 2; k++) {
    const f = (k * sr) / N
    const a = Math.sqrt(P[k])
    tot += P[k]
    mag += a
    fw += f * a
    let b = 0
    while (b < BANDS.length && f >= BANDS[b]) b++
    band[b] += P[k]
  }
  return {
    rms: r1(10 * Math.log10(ms)),
    centroid: Math.round(fw / mag),
    crest: r1(20 * Math.log10(pk / Math.sqrt(ms))),
    bands: Array.from(band, (p) => r1(10 * Math.log10(p / tot + 1e-12))),
  }
}

/** fingerprints of the given layers of one style's snapshot song */
export async function fingerprint(style: string, layers: readonly Layer[] = LAYERS): Promise<StyleSnap> {
  const base = planSong(SEED, 0, { ...DEFAULT_GEN, styles: [style as never], variety: 0, songLength: LEN })
  const none = Object.fromEntries(LAYERS.map((l) => [l, false])) as Record<Layer, boolean>
  const out: StyleSnap = { plan: `${base.keys}${base.keys2 ? '+' + base.keys2 : ''}/${base.lead}/${base.bass}/${base.pad}/${base.kit}`, layers: {} }
  for (const l of layers) {
    const { buffer } = await renderSong({ ...base, layers: { ...none, [l]: true } }, SR, { raw: true })
    out.layers[l] = measure(buffer.getChannelData(0), buffer.getChannelData(1), SR)
  }
  return out
}

/** tolerances: level and crest in dB, centroid as a ratio, bands in dB */
export const TOL = { rms: 1.5, centroid: 0.15, crest: 3, bands: 3 }
const BAND_NAMES = ['<150', '150-400', '400-1k', '1k-2.5k', '2.5k-6k', '6k+']

/** human-readable list of what moved beyond tolerance (empty: matches) */
export function compare(style: string, want: StyleSnap, got: StyleSnap): string[] {
  const out: string[] = []
  for (const l of Object.keys(got.layers) as Layer[]) {
    const a = want.layers[l]
    const b = got.layers[l]
    const at = `${style}/${l}`
    if (a === undefined) {
      out.push(`${at}: not in the snapshot`)
      continue
    }
    if (!a || !b) {
      if (a || b) out.push(`${at}: ${a ? 'was audible, now silent' : `was silent, now ${b!.rms} dB`}`)
      continue
    }
    const moved: string[] = []
    const d = (x: number) => (x > 0 ? '+' : '') + x.toFixed(1)
    if (Math.abs(b.rms - a.rms) > TOL.rms) moved.push(`level ${a.rms} -> ${b.rms} dB (${d(b.rms - a.rms)})`)
    const cr = b.centroid / a.centroid
    if (Math.abs(Math.log(cr)) > Math.log(1 + TOL.centroid)) moved.push(`centroid ${a.centroid} -> ${b.centroid} Hz (${d((cr - 1) * 100)}%)`)
    if (Math.abs(b.crest - a.crest) > TOL.crest) moved.push(`crest ${a.crest} -> ${b.crest} dB (${d(b.crest - a.crest)})`)
    a.bands.forEach((x, i) => {
      // ignore bands that hold almost nothing (very quiet bands are noisy)
      if (Math.max(x, b.bands[i]) > -30 && Math.abs(b.bands[i] - x) > TOL.bands) moved.push(`band ${BAND_NAMES[i]} Hz ${x} -> ${b.bands[i]} dB (${d(b.bands[i] - x)})`)
    })
    if (moved.length) out.push(`${at}: ${moved.join(', ')}`)
  }
  if (out.length && want.plan !== got.plan) out.unshift(`${style}: the plan changed too: ${want.plan} -> ${got.plan}`)
  return out
}

export function loadSnapshot(): Snapshot {
  return JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8'))
}

/** one style per line block, one layer per line: compact and diff-friendly */
function serialize(s: Snapshot): string {
  const lines = [`{`, `  "seed": ${s.seed},`, `  "sampleRate": ${s.sampleRate},`, `  "songLength": ${s.songLength},`, `  "styles": {`]
  const ids = Object.keys(s.styles)
  ids.forEach((id, i) => {
    const st = s.styles[id]
    lines.push(`    ${JSON.stringify(id)}: {`, `      "plan": ${JSON.stringify(st.plan)},`, `      "layers": {`)
    const ls = Object.keys(st.layers) as Layer[]
    ls.forEach((l, j) => lines.push(`        ${JSON.stringify(l)}: ${JSON.stringify(st.layers[l])}${j < ls.length - 1 ? ',' : ''}`))
    lines.push(`      }`, `    }${i < ids.length - 1 ? ',' : ''}`)
  })
  lines.push(`  }`, `}`, ``)
  return lines.join('\n')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const all = STYLES.map((s) => s.id as string)
  const only = process.argv[2]?.split(',')
  let old: Snapshot | null = null
  try {
    old = loadSnapshot()
  } catch {
    // no snapshot yet: start a fresh one
  }
  const snap: Snapshot = { seed: SEED, sampleRate: SR, songLength: LEN, styles: only && old ? { ...old.styles } : {} }
  const t0 = performance.now()
  for (const id of all) {
    if (only && !only.includes(id)) continue
    const prev = old?.styles[id]
    const got = await fingerprint(id)
    const diff = prev ? compare(id, prev, got) : []
    snap.styles[id] = got
    console.log(`${id.padEnd(9)} ${got.plan}${diff.length ? '\n  ' + diff.join('\n  ') : ''}`)
  }
  // keep the styles in styles.ts order
  snap.styles = Object.fromEntries(all.filter((id) => snap.styles[id]).map((id) => [id, snap.styles[id]]))
  writeFileSync(SNAPSHOT_PATH, serialize(snap))
  console.log(`wrote ${SNAPSHOT_PATH} (${((performance.now() - t0) / 1000).toFixed(1)}s)`)
}
