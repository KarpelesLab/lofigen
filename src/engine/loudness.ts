// ITU-R BS.1770 integrated loudness (K-weighted, gated), used to level songs
// so a sub-heavy dub track and a bright chiptune feel equally loud.

type Biquad = [number, number, number, number, number] // b0 b1 b2 a1 a2

// K-weighting coefficients, derived for any sample rate (pyloudnorm's formulation).
function kWeighting(sr: number): Biquad[] {
  // stage 1: high shelf (+4 dB above ~1.5 kHz)
  const G = 3.999843853973347
  let Q = 0.7071752369554196
  let fc = 1681.974450955533
  let K = Math.tan((Math.PI * fc) / sr)
  const Vh = 10 ** (G / 20)
  const Vb = Vh ** 0.4996667741545416
  let a0 = 1 + K / Q + K * K
  const shelf: Biquad = [
    (Vh + (Vb * K) / Q + K * K) / a0,
    (2 * (K * K - Vh)) / a0,
    (Vh - (Vb * K) / Q + K * K) / a0,
    (2 * (K * K - 1)) / a0,
    (1 - K / Q + K * K) / a0,
  ]
  // stage 2: RLB high-pass (~38 Hz)
  Q = 0.5003270373238773
  fc = 38.13547087602444
  K = Math.tan((Math.PI * fc) / sr)
  a0 = 1 + K / Q + K * K
  const hp: Biquad = [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0]
  return [shelf, hp]
}

function filter(x: Float32Array, start: number, end: number, f: Biquad[]): Float32Array {
  let y = x.subarray(start, end) as Float32Array
  for (const [b0, b1, b2, a1, a2] of f) {
    const out = new Float32Array(y.length)
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0
    for (let i = 0; i < y.length; i++) {
      const v = y[i]
      const o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
      x2 = x1; x1 = v; y2 = y1; y1 = o
      out[i] = o
    }
    y = out
  }
  return y
}

/** Integrated loudness in LUFS of [start,end) samples; -Infinity for silence. */
export function integratedLoudness(chans: Float32Array[], sr: number, start = 0, end = chans[0].length): number {
  const f = kWeighting(sr)
  const w = chans.map((c) => filter(c, start, end, f))
  const n = w[0].length
  const block = Math.round(0.4 * sr)
  const hop = Math.round(0.1 * sr)
  if (n < block) return -Infinity
  // prefix sums of channel energy -> O(1) per block
  const cum = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) {
    let e = 0
    for (const c of w) e += c[i] * c[i]
    cum[i + 1] = cum[i] + e
  }
  const z: number[] = []
  for (let s = 0; s + block <= n; s += hop) z.push((cum[s + block] - cum[s]) / block)
  const lk = (m: number) => -0.691 + 10 * Math.log10(m)
  const abs = z.filter((m) => lk(m) > -70)
  if (!abs.length) return -Infinity
  const rel = lk(abs.reduce((a, b) => a + b, 0) / abs.length) - 10
  const gated = abs.filter((m) => lk(m) > rel)
  return lk(gated.reduce((a, b) => a + b, 0) / gated.length)
}
