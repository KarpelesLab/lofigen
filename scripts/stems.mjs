// Per-layer RMS of a song (unnormalised) to check the mix balance. usage: node scripts/stems.mjs [seed] [index] [styles]
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
const [seed = '1', index = '0', styles = ''] = process.argv.slice(2)
const server = await createServer({ server: { port: 5198 }, logLevel: 'error' })
await server.listen()
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable' })
const page = await browser.newPage()
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
await page.goto('http://localhost:5198/')
const res = await page.evaluate(async ({ seed, index, styles }) => {
  const { renderSong } = await import('/src/engine/render.ts')
  const { planSong } = await import('/src/engine/planner.ts')
  const types = await import('/src/engine/types.ts')
  const gen = { ...types.DEFAULT_GEN, songLength: 120 }
  if (styles) gen.styles = styles.split(',')
  const base = planSong(+seed, +index, gen)
  const out = { plan: `${base.style} keys=${base.keys} lead=${base.lead} bass=${base.bass} pad=${base.pad} drums=${base.drums}/${base.kit} comp=${base.comp} bl=${base.bassline}` }
  const all = { drums: false, bass: false, keys: false, lead: false, pad: false, extras: false }
  for (const l of Object.keys(all)) {
    const plan = { ...base, layers: { ...all, [l]: true } }
    const { buffer } = await renderSong(plan, 44100, { raw: true })
    let s = 0, pk = 0, lo = 0
    const L = buffer.getChannelData(0), R = buffer.getChannelData(1)
    let f = 0
    for (let i = 0; i < L.length; i++) { const m = (L[i] + R[i]) / 2; s += m * m; pk = Math.max(pk, Math.abs(m)); f += 0.01 * (m - f); lo += f * f }
    out[l] = `rms ${(10 * Math.log10(s / L.length + 1e-12)).toFixed(1)} dB  peak ${pk.toFixed(2)}  <70Hz ${(10 * Math.log10(lo / L.length + 1e-12)).toFixed(1)}`
  }
  return out
}, { seed, index, styles })
console.log(res)
await browser.close(); await server.close()
