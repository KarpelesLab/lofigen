// Offline WAV export (full mix or stems). Songs are rendered one by one, mixed
// into fixed-size chunks and pushed through the master chain chunk by chunk
// (with a pre-roll so filters, reverb and delays are warmed up), which keeps
// memory bounded even for multi-hour mixes.
import { Master } from './fx'
import { planMix } from './planner'
import { loudnessGain, renderSong, type ScorePart } from './render'
import type { FxSettings, GenSettings, SongPlan } from './types'
import { toPcm16, wavHeader } from './wav'
import { ZipWriter } from './zip'

export interface ExportProgress {
  frac: number
  message: string
}

export interface ExportOptions {
  fx: FxSettings
  sampleRate: number
  onProgress?: (p: ExportProgress) => void
  signal?: AbortSignal
  /** Vorbis-comment tags for Opus files */
  tags?: Record<string, string>
}

const CHUNK = 45
const PREROLL = 6

export async function exportMix(seed: number, gen: GenSettings, duration: number, o: ExportOptions) {
  const { songs, starts } = planMix(seed, gen, duration)
  const blob = await exportPlanned(songs, starts, duration, o)
  return { blob, songs, starts }
}

export type ExportFormat = 'wav' | 'opus'

export async function exportPlanned(
  songs: SongPlan[],
  starts: number[],
  duration: number,
  o: ExportOptions & { format?: ExportFormat },
): Promise<Blob> {
  if (o.format === 'opus') {
    const { encodeOpus } = await import('./opus')
    return encodeOpus((sink) => renderMastered(songs, starts, duration, { ...o, sampleRate: 48000 }, sink), duration, o.signal, { ARTIST: 'lofigen', ENCODER: 'lofigen', ...o.tags })
  }
  const parts: BlobPart[] = []
  await streamPlanned(songs, starts, duration, o, (b) => {
    parts.push(b)
  })
  return new Blob(parts, { type: 'audio/wav' })
}

/** Render and hand out the WAV file piece by piece (header first). */
export async function streamPlanned(
  songs: SongPlan[],
  starts: number[],
  duration: number,
  o: ExportOptions,
  write: (b: ArrayBuffer | Int16Array<ArrayBuffer>) => void | Promise<void>,
): Promise<void> {
  await write(wavHeader(Math.round(duration * o.sampleRate), o.sampleRate))
  await renderMastered(songs, starts, duration, o, (L, R) => write(toPcm16(L, R)))
}

/** Render the mix and hand out mastered float audio, chunk by chunk, in order. */
export async function renderMastered(
  songs: SongPlan[],
  starts: number[],
  duration: number,
  o: ExportOptions,
  sink: (L: Float32Array, R: Float32Array) => void | Promise<void>,
): Promise<void> {
  await renderLanes(songs, starts, duration, o, [{ parts: null, fx: o.fx }], ([[L, R]]) => sink(L, R))
}

// ---------------------------------------------------------------------------
// Stems

export type StemId = 'drums' | 'bass' | 'keys' | 'pads' | 'lead' | 'ambience'

export const STEM_PARTS: Record<Exclude<StemId, 'ambience'>, ScorePart[]> = {
  drums: ['drums'],
  bass: ['bass'],
  keys: ['keys', 'keys2'],
  pads: ['pad'],
  lead: ['lead', 'extra'],
}

const AMBIENCE_FX = ['vinyl', 'rain', 'fire', 'waves', 'night'] as const

export interface Stem {
  id: StemId
  /** score parts rendered on this stem (empty for the ambience bed) */
  parts: ScorePart[]
  /** master chain settings for this stem (null: pre-master) */
  fx: FxSettings | null
}

/**
 * The stems of an export. Mastered stems each go through their own copy of the
 * master chain (same settings, ambience beds removed); the ambience beds
 * (vinyl, rain, ...) get a stem of their own when any is on. Pre-master stems
 * are the loudness-normalised song buses, before any master FX.
 */
export function stemLayout(fx: FxSettings, premaster = false): Stem[] {
  const dry = { ...fx }
  for (const k of AMBIENCE_FX) dry[k] = 0
  const stems: Stem[] = (Object.keys(STEM_PARTS) as (keyof typeof STEM_PARTS)[]).map((id) => ({
    id,
    parts: STEM_PARTS[id],
    fx: premaster ? null : dry,
  }))
  if (!premaster && AMBIENCE_FX.some((k) => fx[k] > 0)) stems.push({ id: 'ambience', parts: [], fx })
  return stems
}

/** Render stems as WAV files, piece by piece (each stem's header first, then its chunks in order). */
export async function streamStems(
  songs: SongPlan[],
  starts: number[],
  duration: number,
  o: ExportOptions,
  stems: Stem[],
  write: (stem: number, b: ArrayBuffer | Int16Array<ArrayBuffer>) => void | Promise<void>,
): Promise<void> {
  const frames = Math.round(duration * o.sampleRate)
  for (let i = 0; i < stems.length; i++) await write(i, wavHeader(frames, o.sampleRate))
  await renderLanes(songs, starts, duration, o, stems, async (out) => {
    for (let i = 0; i < out.length; i++) await write(i, toPcm16(out[i][0], out[i][1]))
  })
}

export const STEMS_README = `lofigen stems

Each WAV is one group of instruments, all the same length and aligned to the
sample: drums, bass, keys (chords and their doubling instrument), pads, lead
(lead melody and extras: counter-lines, vocal chops, sparkles) and, when
enabled, ambience (vinyl crackle, rain, fireplace, ocean, crickets).

Mastered stems (the default): every stem went through its own copy of the
master chain with the same settings as the full mix. The master chain has
non-linear stages (tape saturation, bus compression, limiter), so the stems
summed together are close to, but not bit-identical with, the full mix: the
compressor reacts to each stem alone instead of to the whole. Pre-master stems
(CLI --stems-raw) are the song buses before any master FX; they sum to the
un-mastered song (barring the optional per-song crunch).

All music is synthesized procedurally by lofigen (no samples) and is free to
use: https://github.com/KarpelesLab/lofigen
`

/** Render stems and pack them as a store-only ZIP (one WAV per stem + a README). */
export async function exportStemsZip(
  songs: SongPlan[],
  starts: number[],
  duration: number,
  o: ExportOptions & { premaster?: boolean; name?: string },
): Promise<Blob> {
  const stems = stemLayout(o.fx, o.premaster)
  const parts: (ArrayBuffer | Int16Array<ArrayBuffer>)[][] = stems.map(() => [])
  await streamStems(songs, starts, duration, o, stems, (i, b) => {
    parts[i].push(b)
  })
  const zip = new ZipWriter()
  const base = o.name ?? 'lofigen'
  stems.forEach((s, i) => zip.add(`${base}-${s.id}.wav`, parts[i]))
  zip.add('README.txt', STEMS_README)
  return zip.blob()
}

interface Lane {
  /** score parts on this lane, null for the whole song */
  parts: ScorePart[] | null
  /** master chain settings, null to skip the master chain */
  fx: FxSettings | null
}

/**
 * The export core: renders songs (whole, or split into lanes of score parts),
 * lays them out on the timeline in fixed-size chunks and pushes each lane
 * through its own master chain, handing out float audio chunk by chunk.
 */
async function renderLanes(
  songs: SongPlan[],
  starts: number[],
  duration: number,
  o: ExportOptions,
  lanes: Lane[],
  sink: (out: [Float32Array, Float32Array][]) => void | Promise<void>,
): Promise<void> {
  const sr = o.sampleRate
  const N = Math.round(duration * sr)
  const cache = new Map<number, (AudioBuffer | null)[]>()
  const startS = starts.map((s) => Math.round(s * sr))
  const check = () => {
    if (o.signal?.aborted) throw new DOMException('Export cancelled', 'AbortError')
  }
  const chunkN = CHUNK * sr
  const preN = PREROLL * sr
  const fadeIn = Math.floor(0.05 * sr)
  const fadeOut = Math.floor(Math.min(3, duration / 4) * sr)
  const whole = lanes.length === 1 && lanes[0].parts === null

  const renderLaneBufs = async (plan: SongPlan): Promise<(AudioBuffer | null)[]> => {
    if (whole) return [(await renderSong(plan, sr)).buffer]
    // each lane on its own, then all normalised by the loudness of their sum
    // (= the whole song), so they keep the balance of the full mix
    const bufs: (AudioBuffer | null)[] = []
    for (const l of lanes) {
      check()
      bufs.push(l.parts?.length ? (await renderSong(plan, sr, { only: l.parts, gain: 1 })).buffer : null)
    }
    const used = bufs.filter((b): b is AudioBuffer => !!b)
    if (!used.length) return bufs
    const len = used[0].length
    const sum = [new Float32Array(len), new Float32Array(len)]
    for (const b of used)
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c)
        for (let i = 0; i < len; i++) sum[c][i] += d[i]
      }
    const gn = loudnessGain(sum, plan, sr)
    for (const b of used)
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c)
        for (let i = 0; i < len; i++) d[i] *= gn
      }
    return bufs
  }

  for (let c0 = 0; c0 < N; c0 += chunkN) {
    check()
    const c1 = Math.min(N, c0 + chunkN)
    const p0 = Math.max(0, c0 - preN)
    const len = c1 - p0
    const mixes = lanes.map(() => [new Float32Array(len), new Float32Array(len)] as const)
    let tempo = songs[0].bpm
    for (let i = 0; i < songs.length; i++) {
      const s0 = startS[i]
      const s1 = s0 + Math.ceil((songs[i].musicLen + songs[i].tail) * sr)
      if (s0 <= c0) tempo = songs[i].bpm
      if (s1 <= p0 || s0 >= c1) continue
      let bufs = cache.get(i)
      if (!bufs) {
        o.onProgress?.({ frac: c0 / N, message: `Rendering song ${i + 1}/${songs.length}: “${songs[i].title}”` })
        bufs = await renderLaneBufs(songs[i])
        check()
        cache.set(i, bufs)
      }
      bufs.forEach((buf, li) => {
        if (!buf) return
        const [L, R] = mixes[li]
        const bl = buf.getChannelData(0)
        const br = buf.getChannelData(1)
        const from = Math.max(p0, s0)
        const to = Math.min(c1, s1, s0 + bl.length)
        for (let k = from; k < to; k++) {
          L[k - p0] += bl[k - s0]
          R[k - p0] += br[k - s0]
        }
      })
    }
    // free songs that can't be needed anymore
    for (const [i] of cache) {
      const s1 = startS[i] + Math.ceil((songs[i].musicLen + songs[i].tail) * sr)
      if (s1 < c1 - preN) cache.delete(i)
    }

    o.onProgress?.({ frac: c0 / N, message: `Mastering ${fmt(c0 / sr)} – ${fmt(c1 / sr)}` })
    const outs: [Float32Array, Float32Array][] = []
    for (let li = 0; li < lanes.length; li++) {
      const fx = lanes[li].fx
      let [oL, oR] = mixes[li]
      if (fx) {
        const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: len, sampleRate: sr })
        const inBuf = ctx.createBuffer(2, len, sr)
        inBuf.getChannelData(0).set(oL)
        inBuf.getChannelData(1).set(oR)
        const src = ctx.createBufferSource()
        src.buffer = inBuf
        const master = new Master(ctx, fx, p0 / sr)
        master.setTempo(tempo)
        src.connect(master.input)
        master.output.connect(ctx.destination)
        src.start(0)
        const out = await ctx.startRendering()
        check()
        // copy when several lanes are held at once (node-web-audio-api may reuse a rendered buffer's memory)
        oL = lanes.length > 1 ? out.getChannelData(0).slice() : out.getChannelData(0)
        oR = lanes.length > 1 ? out.getChannelData(1).slice() : out.getChannelData(1)
      }
      for (let k = c0; k < c1; k++) {
        let gn = 1
        if (k < fadeIn) gn = k / fadeIn
        if (k > N - fadeOut) gn = Math.min(gn, ((N - k) / fadeOut) ** 1.5)
        if (gn < 1) {
          oL[k - p0] *= gn
          oR[k - p0] *= gn
        }
      }
      outs.push([oL.subarray(c0 - p0, c1 - p0), oR.subarray(c0 - p0, c1 - p0)])
    }
    await sink(outs)
  }
  o.onProgress?.({ frac: 1, message: 'Done' })
}

export function fmt(sec: number): string {
  sec = Math.max(0, Math.round(sec))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}
