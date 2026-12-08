// Opus export: WebCodecs AudioEncoder + a tiny Ogg muxer (RFC 3533 / RFC 7845).
// The last page's granule position trims the encoder padding, so the decoded
// file is exactly as long as the WAV would be.

const SR = 48000

let crcTable: Uint32Array | null = null
function crc32(data: Uint8Array, crc = 0): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let i = 0; i < 256; i++) {
      let r = i << 24
      for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1
      crcTable[i] = r >>> 0
    }
  }
  for (let i = 0; i < data.length; i++) crc = ((crc << 8) ^ crcTable[((crc >>> 24) ^ data[i]) & 0xff]) >>> 0
  return crc
}

class OggWriter {
  parts: Uint8Array<ArrayBuffer>[] = []
  private seq = 0
  private serial = (Math.random() * 0xffffffff) >>> 0
  private pending: Uint8Array[] = []
  private lacing: number[] = []

  /** queue a packet; pages are cut so that no page holds more than 255 lacing values */
  packet(p: Uint8Array, granule: number) {
    const lace: number[] = []
    for (let n = p.length; ; n -= 255) {
      lace.push(Math.min(255, n))
      if (n < 255) break
    }
    if (this.lacing.length + lace.length > 255) throw new Error('flush before adding')
    this.pending.push(p)
    this.lacing.push(...lace)
    this.granule = granule
  }
  granule = 0
  room(p: Uint8Array) {
    return this.lacing.length + Math.floor(p.length / 255) + 1 <= 255
  }
  get queued() {
    return this.pending.length
  }

  page(flags = 0, granule = this.granule) {
    const body = this.pending.reduce((a, b) => a + b.length, 0)
    const n = this.lacing.length
    const out = new Uint8Array(27 + n + body)
    const v = new DataView(out.buffer)
    out.set([0x4f, 0x67, 0x67, 0x53]) // OggS
    out[5] = flags
    v.setUint32(6, granule % 0x100000000, true)
    v.setUint32(10, Math.floor(granule / 0x100000000), true)
    v.setUint32(14, this.serial, true)
    v.setUint32(18, this.seq++, true)
    out[26] = n
    out.set(this.lacing, 27)
    let o = 27 + n
    for (const p of this.pending) {
      out.set(p, o)
      o += p.length
    }
    v.setUint32(22, crc32(out), true)
    this.parts.push(out)
    this.pending = []
    this.lacing = []
  }
}

function opusHead(preSkip: number): Uint8Array {
  const b = new Uint8Array(19)
  const v = new DataView(b.buffer)
  b.set(new TextEncoder().encode('OpusHead'))
  b[8] = 1
  b[9] = 2
  v.setUint16(10, preSkip, true)
  v.setUint32(12, SR, true)
  return b
}

function opusTags(tags: Record<string, string>): Uint8Array {
  const te = new TextEncoder()
  const vendor = te.encode('lofigen (WebCodecs)')
  const items = Object.entries(tags).map(([k, val]) => te.encode(`${k}=${val}`))
  const b = new Uint8Array(8 + 4 + vendor.length + 4 + items.reduce((a, x) => a + 4 + x.length, 0))
  const v = new DataView(b.buffer)
  b.set(te.encode('OpusTags'))
  v.setUint32(8, vendor.length, true)
  b.set(vendor, 12)
  let o = 12 + vendor.length
  v.setUint32(o, items.length, true)
  o += 4
  for (const x of items) {
    v.setUint32(o, x.length, true)
    b.set(x, o + 4)
    o += 4 + x.length
  }
  return b
}

const CONFIG = { codec: 'opus', sampleRate: SR, numberOfChannels: 2, bitrate: 160000 }

export async function opusSupported(): Promise<boolean> {
  if (typeof AudioEncoder === 'undefined') return false
  try {
    return !!(await AudioEncoder.isConfigSupported(CONFIG)).supported
  } catch {
    return false
  }
}

const soft = (x: number) => {
  const ax = Math.abs(x)
  return ax > 0.89 ? Math.sign(x) * (0.89 + 0.1 * Math.tanh((ax - 0.89) / 0.1)) : x
}

/**
 * Encode 48 kHz stereo audio to an Ogg Opus blob. `produce` pushes audio
 * chunks (in order) into the sink it is given; `duration` is the exact length.
 */
export async function encodeOpus(
  produce: (sink: (L: Float32Array, R: Float32Array) => Promise<void>) => Promise<void>,
  duration: number,
  signal?: AbortSignal,
  tags: Record<string, string> = { ENCODER: 'lofigen' },
): Promise<Blob> {
  const total = Math.round(duration * SR)
  const ogg = new OggWriter()
  let preSkip = 312
  let headed = false
  let samples = 0
  let failure: unknown = null
  const packets: { data: Uint8Array; n: number }[] = []

  const writeHead = () => {
    headed = true
    ogg.packet(opusHead(preSkip), 0)
    ogg.page(2, 0)
    ogg.packet(opusTags(tags), 0)
    ogg.page(0, 0)
  }
  const drain = (final: boolean) => {
    if (!headed) writeHead()
    while (packets.length) {
      const p = packets[0]
      if (!ogg.room(p.data)) ogg.page()
      packets.shift()
      samples += p.n
      ogg.packet(p.data, Math.min(samples, preSkip + total))
      // ~1 second per page keeps seeking granular (end trimming only on the last page)
      if (ogg.queued >= 50 && samples < preSkip + total) ogg.page()
    }
    if (final) ogg.page(4, preSkip + total)
  }

  const enc = new AudioEncoder({
    output(chunk, meta) {
      const desc = meta?.decoderConfig?.description
      if (desc && !headed) {
        const d = ArrayBuffer.isView(desc) ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength) : new Uint8Array(desc)
        if (d.length >= 12 && String.fromCharCode(...d.subarray(0, 8)) === 'OpusHead') preSkip = d[10] | (d[11] << 8)
      }
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      packets.push({ data, n: Math.round(((chunk.duration ?? 20000) * SR) / 1e6) })
    },
    error(e) {
      failure = e
    },
  })
  enc.configure(CONFIG)

  let ts = 0
  await produce(async (L, R) => {
    if (failure) throw failure
    const step = SR // one second per AudioData
    for (let o = 0; o < L.length; o += step) {
      const n = Math.min(step, L.length - o)
      const buf = new Float32Array(n * 2)
      for (let i = 0; i < n; i++) {
        buf[i] = soft(L[o + i])
        buf[n + i] = soft(R[o + i])
      }
      const ad = new AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: n, numberOfChannels: 2, timestamp: (ts * 1e6) / SR, data: buf })
      ts += n
      enc.encode(ad)
      ad.close()
      while (enc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 2))
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError')
    }
    drain(false)
  })
  // Chrome's flush() doesn't push out the codec lookahead: feed some silence so
  // every real sample gets encoded; the final granule trims it off again.
  const padN = 1920
  const pad = new AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: padN, numberOfChannels: 2, timestamp: (ts * 1e6) / SR, data: new Float32Array(padN * 2) })
  enc.encode(pad)
  pad.close()
  await enc.flush()
  enc.close()
  if (failure) throw failure
  drain(true)
  return new Blob(ogg.parts, { type: 'audio/ogg' })
}
