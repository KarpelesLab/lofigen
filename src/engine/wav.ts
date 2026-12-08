export function wavHeader(frames: number, sampleRate: number, channels = 2): ArrayBuffer {
  const bytesPerSample = 2
  const dataLen = frames * channels * bytesPerSample
  const b = new ArrayBuffer(44)
  const v = new DataView(b)
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + dataLen, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, channels, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * channels * bytesPerSample, true)
  v.setUint16(32, channels * bytesPerSample, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, dataLen, true)
  return b
}

/** interleave + TPDF dither to 16-bit */
export function toPcm16(L: Float32Array, R: Float32Array, start = 0, end = L.length): Int16Array<ArrayBuffer> {
  const n = end - start
  const out = new Int16Array(n * 2)
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 2; c++) {
      let x = (c ? R : L)[start + i]
      // soft knee above -1 dBFS so nothing ever hard-clips
      const ax = Math.abs(x)
      if (ax > 0.89) x = Math.sign(x) * (0.89 + 0.1 * Math.tanh((ax - 0.89) / 0.1))
      const d = (Math.random() - Math.random()) / 32768
      const y = Math.max(-1, Math.min(1, x + d))
      out[i * 2 + c] = Math.round(y * 32767)
    }
  }
  return out
}
