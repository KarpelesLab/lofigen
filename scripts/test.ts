// Engine tests (Node). usage: npm test   (FULL=1 for the slow exhaustive sweep)
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as wa from 'node-web-audio-api'
Object.assign(globalThis, { OfflineAudioContext: wa.OfflineAudioContext })
const { planMix, planSong, nextStart, MIX_BARS, TAIL } = await import('../src/engine/planner')
const { STYLES } = await import('../src/engine/styles')
const { DEFAULT_GEN } = await import('../src/engine/types')
const { compose } = await import('../src/engine/composer')
const { integratedLoudness } = await import('../src/engine/loudness')
const { renderSong } = await import('../src/engine/render')
type Gen = typeof DEFAULT_GEN

const FULL = !!process.env.FULL
let failed = 0
async function test(name: string, fn: () => unknown | Promise<unknown>) {
  const t0 = performance.now()
  try {
    await fn()
    console.log(`  ok  ${name} (${((performance.now() - t0) / 1000).toFixed(1)}s)`)
  } catch (e) {
    failed++
    console.log(`FAIL  ${name}\n      ${(e as Error).message.split('\n').join('\n      ')}`)
  }
}
const allStyles = STYLES.map((s) => s.id)
const gens: [string, Gen][] = [
  ['default', DEFAULT_GEN],
  ['everything', { ...DEFAULT_GEN, styles: allStyles, variety: 1 }],
  ['club', { ...DEFAULT_GEN, styles: ['techno', 'house'], songLength: 100 }],
  ['short songs', { ...DEFAULT_GEN, styles: allStyles, songLength: 40 }],
]

await test('loudness meter matches BS.1770 reference (997 Hz sine, one channel = -3.01 LUFS)', () => {
  for (const sr of [44100, 48000]) {
    const n = sr * 3, a = new Float32Array(n), z = new Float32Array(n)
    for (let i = 0; i < n; i++) a[i] = Math.sin((2 * Math.PI * 997 * i) / sr)
    assert.ok(Math.abs(integratedLoudness([a, z], sr) + 3.01) < 0.02)
  }
})

await test('planning is deterministic', () => {
  for (const [, gen] of gens) {
    const a = JSON.stringify(planMix(42, gen, 1800))
    const b = JSON.stringify(planMix(42, gen, 1800))
    assert.equal(a, b)
  }
})

await test('mixes end exactly on time, songs never overlap except beat-matched mixes', () => {
  let mixes = 0, total = 0
  const durations = FULL ? [60, 95, 180, 600, 1800, 3600, 7200] : [60, 180, 1800, 3600]
  const seeds = FULL ? 40 : 8
  for (const [name, gen] of gens)
    for (const d of durations)
      for (let seed = 1; seed <= seeds; seed++) {
        const { songs, starts } = planMix(seed, gen, d)
        const ctx = `${name} d=${d} seed=${seed}`
        const last = songs.length - 1
        assert.ok(Math.abs(starts[last] + songs[last].musicLen + TAIL - d) < 1e-6, `${ctx}: ends at ${starts[last] + songs[last].musicLen + TAIL}`)
        assert.equal(songs[last].mixOut, false, `${ctx}: last song mixes out`)
        for (let i = 0; i < songs.length; i++) {
          const p = songs[i]
          total++
          assert.ok(p.musicLen > 10, `${ctx}: song ${i} too short (${p.musicLen})`)
          if (i === 0) continue
          const q = songs[i - 1]
          assert.equal(starts[i], nextStart(starts[i - 1], q, p))
          if (p.mixIn) {
            mixes++
            assert.ok(q.mixOut, `${ctx}: song ${i} mixes into a song that doesn't mix out`)
            assert.ok(Math.abs(p.bpm - q.bpm) < 1e-9, `${ctx}: mix with tempo ${q.bpm} -> ${p.bpm}`)
            assert.ok(Math.abs(starts[i] - (starts[i - 1] + q.musicLen - MIX_BARS * q.bar)) < 1e-6)
          } else assert.ok(starts[i] >= starts[i - 1] + q.musicLen - 1e-6, `${ctx}: song ${i} overlaps without a mix`)
        }
      }
  assert.ok(mixes > 0, 'no beat-matched mixes were planned at all')
  console.log(`      ${total} songs, ${mixes} beat-matched mixes`)
})

await test('every style composes with notes in every enabled layer', () => {
  for (const st of allStyles)
    for (let seed = 1; seed <= (FULL ? 20 : 4); seed++) {
      const p = planSong(seed, 0, { ...DEFAULT_GEN, styles: [st], variety: 0 })
      const sc = compose(p)
      assert.ok(sc.drums.length > 0 || !p.layers.drums || p.drums === 'none', `${st}/${seed}: no drums`)
      assert.ok(sc.bass.length > 0 || !p.layers.bass, `${st}/${seed}: no bass`)
      assert.ok(sc.keys.length > 0 || !p.layers.keys, `${st}/${seed}: no keys`)
      for (const ev of [...sc.keys, ...sc.bass, ...sc.lead])
        assert.ok(ev.t >= 0 && ev.t < p.musicLen + 0.5 && Number.isFinite(ev.m), `${st}/${seed}: bad note ${JSON.stringify(ev)}`)
    }
})

await test('"more like this" keeps the instruments, changes the music', () => {
  const base = planSong(7, 3, DEFAULT_GEN)
  const v = planSong(7, 4, DEFAULT_GEN, { template: base })
  for (const k of ['keys', 'lead', 'bass', 'pad', 'kit', 'style'] as const) assert.equal(v[k], base[k], k)
  assert.equal(v.likeOf, base.title)
  assert.notEqual(v.seed, base.seed)
})

await test('rendering is deterministic, loud enough and does not clip', async () => {
  const styles = FULL ? allStyles : (['chillhop', 'techno', 'dub'] as const)
  for (const st of styles) {
    const p = planSong(5, 0, { ...DEFAULT_GEN, styles: [st], variety: 0, songLength: 30 })
    const hash = async () => {
      const { buffer } = await renderSong(p, 22050)
      const L = buffer.getChannelData(0), R = buffer.getChannelData(1)
      for (const ch of [L, R]) for (let i = 0; i < ch.length; i++) assert.ok(Number.isFinite(ch[i]), `${st}: NaN at ${i}`)
      const lufs = integratedLoudness([L, R], 22050, 0, Math.floor(p.musicLen * 22050))
      assert.ok(lufs > -15 && lufs < -11, `${st}: ${lufs.toFixed(1)} LUFS`)
      return createHash('sha1').update(new Uint8Array(L.buffer)).update(new Uint8Array(R.buffer)).digest('hex')
    }
    assert.equal(await hash(), await hash(), `${st}: two renders differ`)
  }
})

await test('windowed stem rendering (Node) matches a single-context render', async () => {
  const g = globalThis as { __lofigenNoStems?: boolean }
  for (const st of ['chillhop', 'dusk'] as const) {
    const p = planSong(5, 0, { ...DEFAULT_GEN, styles: [st], variety: 0, songLength: 30 })
    g.__lofigenNoStems = true
    const a = (await renderSong(p, 22050, { raw: true })).buffer
    g.__lofigenNoStems = false
    const b = (await renderSong(p, 22050, { raw: true })).buffer
    let sig = 0, err = 0
    for (let c = 0; c < 2; c++) {
      const x = a.getChannelData(c), y = b.getChannelData(c)
      for (let i = 0; i < x.length; i++) (sig += x[i] ** 2), (err += (x[i] - y[i]) ** 2)
    }
    const snr = 10 * Math.log10(sig / Math.max(err, 1e-30))
    assert.ok(snr > 55, `${st}: SNR ${snr.toFixed(1)} dB`)
  }
})

console.log(failed ? `\n${failed} test(s) failed` : '\nall tests passed')
process.exit(failed ? 1 : 0)
