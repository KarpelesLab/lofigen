// Minimal store-only ZIP writer (no compression, no dependencies). WAV and MIDI
// barely compress anyway, so "stored" entries keep it tiny and streamable:
// files are added as lists of chunks and CRC-32 is computed on the way.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(data: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return ~c >>> 0
}

type Chunk = Uint8Array<ArrayBuffer>

const bytesOf = (b: ArrayBuffer | ArrayBufferView<ArrayBuffer> | string): Chunk =>
  typeof b === 'string'
    ? (new TextEncoder().encode(b) as Chunk)
    : b instanceof ArrayBuffer
      ? new Uint8Array(b)
      : new Uint8Array(b.buffer, b.byteOffset, b.byteLength)

/** DOS date/time of a Date */
function dosTime(d: Date): [time: number, date: number] {
  return [
    (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  ]
}

export class ZipWriter {
  private parts: Chunk[] = []
  private central: Chunk[] = []
  private offset = 0
  private count = 0
  private readonly when: [number, number]

  constructor(date = new Date()) {
    this.when = dosTime(date)
  }

  /** add a file from one or more chunks (ArrayBuffers, typed arrays or strings) */
  add(name: string, data: (ArrayBuffer | ArrayBufferView<ArrayBuffer> | string)[] | ArrayBuffer | ArrayBufferView<ArrayBuffer> | string) {
    const chunks = (Array.isArray(data) ? data : [data]).map(bytesOf)
    let crc = 0
    let size = 0
    for (const c of chunks) {
      crc = crc32(c, crc)
      size += c.length
    }
    if (size >= 0xffffffff || this.offset + size >= 0xffffffff) throw new Error('zip: archive too large (no zip64 support)')
    const fname = new TextEncoder().encode(name)
    const [time, date] = this.when
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true) // version needed
    local.setUint16(6, 0x0800, true) // UTF-8 names
    local.setUint16(8, 0, true) // stored
    local.setUint16(10, time, true)
    local.setUint16(12, date, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, size, true)
    local.setUint32(22, size, true)
    local.setUint16(26, fname.length, true)
    local.setUint16(28, 0, true)

    const cen = new DataView(new ArrayBuffer(46))
    cen.setUint32(0, 0x02014b50, true)
    cen.setUint16(4, 20, true) // version made by
    cen.setUint16(6, 20, true)
    cen.setUint16(8, 0x0800, true)
    cen.setUint16(10, 0, true)
    cen.setUint16(12, time, true)
    cen.setUint16(14, date, true)
    cen.setUint32(16, crc, true)
    cen.setUint32(20, size, true)
    cen.setUint32(24, size, true)
    cen.setUint16(28, fname.length, true)
    cen.setUint32(42, this.offset, true)
    this.central.push(new Uint8Array(cen.buffer), fname as Chunk)

    this.parts.push(new Uint8Array(local.buffer), fname as Chunk, ...chunks)
    this.offset += 30 + fname.length + size
    this.count++
  }

  /** the archive as a list of byte chunks (local entries, central directory, end record) */
  finish(): Chunk[] {
    const cdSize = this.central.reduce((n, c) => n + c.length, 0)
    const end = new DataView(new ArrayBuffer(22))
    end.setUint32(0, 0x06054b50, true)
    end.setUint16(8, this.count, true)
    end.setUint16(10, this.count, true)
    end.setUint32(12, cdSize, true)
    end.setUint32(16, this.offset, true)
    return [...this.parts, ...this.central, new Uint8Array(end.buffer)]
  }

  blob(): Blob {
    return new Blob(this.finish(), { type: 'application/zip' })
  }
}
