import { chromium } from 'playwright-core'
import { createServer } from 'vite'
const server = await createServer({ server: { port: 5195 }, logLevel: 'error' })
await server.listen()
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable' })
const page = await browser.newPage()
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
await page.goto('http://localhost:5195/')
const res = await page.evaluate(async (idx) => {
  const { renderSong } = await import('/src/engine/render.ts')
  const { planSong } = await import('/src/engine/planner.ts')
  const types = await import('/src/engine/types.ts')
  const out = []
  const base = planSong(42, idx, { ...types.DEFAULT_GEN, styles: ['chillhop', 'jazz', 'sleepy', 'boombap', 'bossa', 'dusk', 'rainy'] })
  out.push(`${base.style} keys=${base.keys} lead=${base.lead} bass=${base.bass} pad=${base.pad} kit=${base.kit}`)
  const none = { drums: false, bass: false, keys: false, lead: false, pad: false, extras: false }
  for (const l of ['none', ...Object.keys(none)]) {
    const p = { ...base, layers: { ...none, ...(l !== 'none' ? { [l]: true } : {}) } }
    const t = performance.now()
    await renderSong(p, 44100)
    out.push(`${l.padEnd(7)} ${(performance.now() - t).toFixed(0)}ms`)
  }
  return out
}, +(process.argv[2] || 0))
console.log(res.join('\n'))
await browser.close(); await server.close()
