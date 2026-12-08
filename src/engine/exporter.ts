// Offline WAV export. Songs are rendered one by one, mixed into fixed-size
// chunks and pushed through the master chain chunk by chunk (with a pre-roll so
// filters, reverb and delays are warmed up), which keeps memory bounded even
// for multi-hour mixes.
import { Master } from './fx'
import { planMix } from './planner'
import { renderSong } from './render'
import type { FxSettings, GenSettings, SongPlan } from './types'
import { toPcm16, wavHeader } from './wav'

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
  const sr = o.sampleRate
  const N = Math.round(duration * sr)
  const cache = new Map<number, AudioBuffer>()
  const startS = starts.map((s) => Math.round(s * sr))
  const check = () => {
    if (o.signal?.aborted) throw new DOMException('Export cancelled', 'AbortError')
  }
  const chunkN = CHUNK * sr
  const preN = PREROLL * sr
  const fadeIn = Math.floor(0.05 * sr)
  const fadeOut = Math.floor(Math.min(3, duration / 4) * sr)

  for (let c0 = 0; c0 < N; c0 += chunkN) {
    check()
    const c1 = Math.min(N, c0 + chunkN)
    const p0 = Math.max(0, c0 - preN)
    const len = c1 - p0
    const L = new Float32Array(len)
    const R = new Float32Array(len)
    let tempo = songs[0].bpm
    for (let i = 0; i < songs.length; i++) {
      const s0 = startS[i]
      const s1 = s0 + Math.ceil((songs[i].musicLen + songs[i].tail) * sr)
      if (s0 <= c0) tempo = songs[i].bpm
      if (s1 <= p0 || s0 >= c1) continue
      let buf = cache.get(i)
      if (!buf) {
        o.onProgress?.({ frac: c0 / N, message: `Rendering song ${i + 1}/${songs.length}: “${songs[i].title}”` })
        buf = (await renderSong(songs[i], sr)).buffer
        check()
        cache.set(i, buf)
      }
      const bl = buf.getChannelData(0)
      const br = buf.getChannelData(1)
      const from = Math.max(p0, s0)
      const to = Math.min(c1, s1, s0 + bl.length)
      for (let k = from; k < to; k++) {
        L[k - p0] += bl[k - s0]
        R[k - p0] += br[k - s0]
      }
    }
    // free songs that can't be needed anymore
    for (const [i] of cache) {
      const s1 = startS[i] + Math.ceil((songs[i].musicLen + songs[i].tail) * sr)
      if (s1 < c1 - preN) cache.delete(i)
    }

    o.onProgress?.({ frac: c0 / N, message: `Mastering ${fmt(c0 / sr)} – ${fmt(c1 / sr)}` })
    const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: len, sampleRate: sr })
    const inBuf = ctx.createBuffer(2, len, sr)
    inBuf.getChannelData(0).set(L)
    inBuf.getChannelData(1).set(R)
    const src = ctx.createBufferSource()
    src.buffer = inBuf
    const master = new Master(ctx, o.fx, p0 / sr)
    master.setTempo(tempo)
    src.connect(master.input)
    master.output.connect(ctx.destination)
    src.start(0)
    const out = await ctx.startRendering()
    check()
    const oL = out.getChannelData(0)
    const oR = out.getChannelData(1)
    for (let k = c0; k < c1; k++) {
      let gn = 1
      if (k < fadeIn) gn = k / fadeIn
      if (k > N - fadeOut) gn = Math.min(gn, ((N - k) / fadeOut) ** 1.5)
      if (gn < 1) {
        oL[k - p0] *= gn
        oR[k - p0] *= gn
      }
    }
    await sink(oL.subarray(c0 - p0, c1 - p0), oR.subarray(c0 - p0, c1 - p0))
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
