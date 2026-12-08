// Headless smoke test: renders a short mix in Chrome via the Vite dev server
// and writes it to disk for analysis. usage: node scripts/smoke.mjs <seconds> <out.wav> [seed] [styles]
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { writeFileSync } from 'node:fs'

const [dur = '40', out = 'smoke.wav', seed = '1', styles = ''] = process.argv.slice(2)
const server = await createServer({ server: { port: 5199 }, logLevel: 'error' })
await server.listen()
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome-stable', args: ['--autoplay-policy=no-user-gesture-required'] })
const page = await browser.newPage()
page.on('console', (m) => console.log('[page]', m.text()))
page.on('pageerror', (e) => console.log('[pageerror]', e.message))
await page.goto('http://localhost:5199/')
const t0 = Date.now()
const res = await page.evaluate(async ({ dur, seed, styles }) => {
  const ex = await import('/src/engine/exporter.ts')
  const types = await import('/src/engine/types.ts')
  const gen = { ...types.DEFAULT_GEN }
  if (styles) gen.styles = styles.split(',')
  const t = performance.now()
  const { blob, songs, starts } = await ex.exportMix(+seed, gen, +dur, { fx: types.DEFAULT_FX, sampleRate: 44100, onProgress: (p) => console.log(p.message) })
  const buf = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return { b64: btoa(bin), ms: performance.now() - t, songs: songs.map((s, i) => ({ start: starts[i].toFixed(1), title: s.title, style: s.style, bpm: s.bpm.toFixed(1), key: s.key, mode: s.mode, keys: s.keys, lead: s.lead, bass: s.bass, drums: s.drums, pad: s.pad, comp: s.comp, ending: s.ending, len: s.musicLen.toFixed(1), sections: s.sections.map((x) => x.type + x.bars).join(' ') })) }
}, { dur, seed, styles })
writeFileSync(out, Buffer.from(res.b64, 'base64'))
console.log(JSON.stringify(res.songs, null, 1))
console.log(`render ${(res.ms / 1000).toFixed(1)}s for ${dur}s audio (total ${(Date.now() - t0) / 1000}s)`)
await browser.close()
await server.close()
