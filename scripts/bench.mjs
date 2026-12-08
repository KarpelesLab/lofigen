// Time song renders and the master pass. usage: node scripts/bench.mjs [n]
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
const n = +(process.argv[2] || 4)
const server = await createServer({ server: { port: 5196 }, logLevel: 'error' })
await server.listen()
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable' })
const page = await browser.newPage()
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
await page.goto('http://localhost:5196/')
const res = await page.evaluate(async (n) => {
  const { renderSong } = await import('/src/engine/render.ts')
  const { planSong } = await import('/src/engine/planner.ts')
  const { compose } = await import('/src/engine/composer.ts')
  const { Master } = await import('/src/engine/fx.ts')
  const types = await import('/src/engine/types.ts')
  const out = []
  for (let i = 0; i < n; i++) {
    const p = planSong(42, i, { ...types.DEFAULT_GEN, styles: ['chillhop', 'jazz', 'sleepy', 'boombap', 'bossa', 'dusk', 'rainy'] })
    const sc = compose(p)
    const nev = sc.keys.length + sc.lead.length + sc.bass.length + sc.pad.length + sc.extra.length + sc.drums.length
    const t = performance.now()
    await renderSong(p, 44100)
    out.push(`${p.style.padEnd(9)} ${p.keys.padEnd(9)} ${p.musicLen.toFixed(0)}s events=${nev} render=${(performance.now() - t).toFixed(0)}ms`)
  }
  const len = 44100 * 60
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: len, sampleRate: 44100 })
  const m = new Master(ctx, types.DEFAULT_FX, 0)
  const src = ctx.createBufferSource(); src.buffer = ctx.createBuffer(2, len, 44100); src.connect(m.input); m.output.connect(ctx.destination); src.start()
  const t = performance.now(); await ctx.startRendering(); out.push(`master 60s: ${(performance.now() - t).toFixed(0)}ms`)
  return out
}, n)
console.log(res.join('\n'))
await browser.close(); await server.close()
