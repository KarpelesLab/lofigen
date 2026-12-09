// Engine tests (Node). usage: npm test   (FULL=1 for the slow exhaustive sweep)
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as wa from 'node-web-audio-api'
Object.assign(globalThis, { OfflineAudioContext: wa.OfflineAudioContext })
const { planMix, planSong, nextStart, driftBias, MIX_BARS, TAIL } = await import('../src/engine/planner')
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
  ['steered', { ...DEFAULT_GEN, styles: allStyles, taste: { styles: { house: 3, sleepy: -2 }, instruments: { acid: 2 }, tempo: 0.4, energy: -0.2 }, drift: 23 }],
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

await test('playlist motifs come back outside the lead, without rubbing against it', () => {
  let quoted = 0, noLead = 0, noLeadMotif = 0
  for (let seed = 1; seed <= (FULL ? 12 : 4); seed++)
    for (const p of planMix(seed, gens[1][1], 3600).songs) {
      const sc = compose(p)
      if (p.lead === 'none') {
        noLead++
        if (sc.motif) noLeadMotif++
      }
      for (const q of sc.motif?.quoted ?? []) {
        quoted++
        assert.ok(q.m >= 55 && q.m <= 96, `${p.style}/${p.seed}: quote note out of range ${q.m}`)
        for (const n of sc.lead)
          if (n.t < q.t + q.d && q.t < n.t + n.d) {
            const gap = Math.abs(n.m - q.m)
            assert.ok(gap > 2 && gap % 12 !== 1, `${p.style}/${p.seed}: quote rubs the lead (${q.m} vs ${n.m})`)
          }
      }
    }
  assert.ok(quoted > 0, 'no motif was ever quoted outside the lead')
  assert.ok(!noLead || noLeadMotif > 0, 'songs without a lead never carry a playlist motif')
})

await test('"more like this" keeps the instruments, changes the music', () => {
  const base = planSong(7, 3, DEFAULT_GEN)
  const v = planSong(7, 4, DEFAULT_GEN, { template: base })
  for (const k of ['keys', 'lead', 'bass', 'pad', 'kit', 'style'] as const) assert.equal(v[k], base[k], k)
  assert.equal(v.likeOf, base.title)
  assert.notEqual(v.seed, base.seed)
})

await test('no taste / no drift plans exactly the same songs as before steering existed', () => {
  // fingerprint of the planner's choices recorded before taste/drift were added
  const fp = (gen: Gen) => {
    const h = createHash('sha1')
    for (let seed = 1; seed <= 6; seed++) {
      for (const p of planMix(seed, gen, 1800).songs)
        h.update([p.style, p.theme, p.key, p.bpm.toFixed(6), p.keys, p.lead, p.bass, p.pad, p.energy.toFixed(6)].join(','))
      let prev
      for (let i = 0; i < 20; i++) {
        const p = planSong(seed, i, gen, { prev })
        prev = p
        h.update([p.style, p.key, p.bpm, p.keys, p.lead, p.bass].join(','))
      }
    }
    return h.digest('hex').slice(0, 16)
  }
  // the 15 styles that existed when the fingerprint was recorded
  const orig = ['chillhop', 'jazz', 'sleepy', 'boombap', 'bossa', 'dusk', 'rainy', 'indie', 'techno', 'house', 'dnb', 'outrun', 'funk', 'dub', 'chip'] as typeof allStyles
  const wide = { ...DEFAULT_GEN, styles: orig, variety: 0.6 }
  assert.equal(fp(DEFAULT_GEN), '032aacc5fb37787e')
  assert.equal(fp(wide), 'c110d5c918ae0ac6')
  // empty / neutral taste is the same as none
  assert.equal(fp({ ...wide, taste: {} }), 'c110d5c918ae0ac6')
  assert.equal(fp({ ...wide, taste: { styles: { jazz: 0 }, instruments: {}, tempo: 0, energy: 0 } }), 'c110d5c918ae0ac6')
})

await test('taste weights steer styles, instruments and tempo', () => {
  const count = (gen: Gen, f: (p: ReturnType<typeof planSong>) => boolean) => {
    let n = 0
    for (let seed = 1; seed <= 40; seed++) for (let i = 0; i < 20; i++) n += f(planSong(seed, i, gen)) ? 1 : 0
    return n / 800
  }
  const base = { ...DEFAULT_GEN, variety: 0.5 }
  const jazz0 = count(base, (p) => p.style === 'jazz')
  const jazzUp = count({ ...base, taste: { styles: { jazz: 3 } } }, (p) => p.style === 'jazz')
  const jazzDown = count({ ...base, taste: { styles: { jazz: -3 } } }, (p) => p.style === 'jazz')
  console.log(`      jazz share: neutral ${(jazz0 * 100).toFixed(0)}%, liked ${(jazzUp * 100).toFixed(0)}%, disliked ${(jazzDown * 100).toFixed(0)}%`)
  assert.ok(jazzUp > jazz0 * 1.8 && jazzDown < jazz0 * 0.5)
  const rh0 = count(base, (p) => p.keys === 'rhodes')
  const rhUp = count({ ...base, taste: { instruments: { rhodes: 3 } } }, (p) => p.keys === 'rhodes')
  assert.ok(rhUp > rh0 * 1.3, `rhodes ${rh0} -> ${rhUp}`)
  const bpm = (gen: Gen) => planMix(3, gen, 3600).songs.reduce((a, p) => a + p.bpm, 0)
  assert.ok(bpm({ ...base, styles: ['chillhop'], taste: { tempo: 0.5 } }) > bpm({ ...base, styles: ['chillhop'] }))
})

await test('time-of-day drift: upbeat mornings, sleepy nights, deterministic per hour', () => {
  assert.ok(driftBias(8).tempo > 0 && driftBias(2).tempo < 0 && driftBias(8).energy > driftBias(20).energy)
  assert.ok(driftBias(2).styles.sleepy > 1.5 && driftBias(8).styles.sleepy < 0.5 && driftBias(20).styles.dusk > 1.3)
  const wide = { ...DEFAULT_GEN, styles: allStyles, variety: 0.5 }
  const share = (h: number, ids: string[]) => {
    let n = 0
    for (let seed = 1; seed <= 30; seed++) for (let i = 0; i < 20; i++) n += ids.includes(planSong(seed, i, { ...wide, drift: h }).style) ? 1 : 0
    return n / 600
  }
  const sleepy = ['sleepy', 'rainy', 'dusk']
  assert.ok(share(2, sleepy) > share(9, sleepy) * 1.8, `${share(2, sleepy)} vs ${share(9, sleepy)}`)
  assert.equal(JSON.stringify(planMix(5, { ...wide, drift: 21 }, 1800)), JSON.stringify(planMix(5, { ...wide, drift: 21 }, 1800)))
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

await test('jam hold fallback: automation value tracks ramps, targets and curves', async () => {
  const { automationValue } = await import('../src/engine/fx')
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)), `${a} vs ${b}`)
  // exponential sweep 20 kHz -> 200 Hz over 0.1..1.5 s: geometric midpoint at 0.8 s
  near(automationValue(1, [{ k: 'set', t: 0.1, v: 20000 }, { k: 'exp', t: 1.5, v: 200 }], 0.8), 2000)
  near(automationValue(1, [{ k: 'set', t: 0.1, v: 0 }, { k: 'lin', t: 1.1, v: 1 }], 0.35), 0.25)
  near(automationValue(0, [{ k: 'lin', t: 1, v: 1 }], 0.5), 0.5)
  near(automationValue(5, [{ k: 'target', t: 0.2, v: 0, tau: 0.3 }], 0.5), 5 * Math.exp(-1))
  near(automationValue(5, [{ k: 'target', t: 0.2, v: 0, tau: 0.3 }, { k: 'set', t: 0.6, v: 2 }], 0.7), 2)
  const c = { k: 'curve' as const, t: 0.2, d: 1, c: Float32Array.from([0, 1, 4, 9]) }
  near(automationValue(0, [c], 0.2 + 0.5 / 3), 0.5)
  near(automationValue(0, [c], 2), 9)
  near(automationValue(7, [c], 0.1), 7)
})

await test('imperfection 0 writes exactly the music from before the imperfection layer; more writes more mistakes', () => {
  // fingerprint of the composer's output recorded before the imperfection layer existed
  const fp = (imp: number | undefined) => {
    const h = createHash('sha1')
    for (const gen of [{ ...DEFAULT_GEN, imperfection: imp }, { ...DEFAULT_GEN, imperfection: imp, styles: allStyles, variety: 1 }])
      for (let seed = 1; seed <= 3; seed++)
        for (const p of planMix(seed, gen, 1800).songs) {
          const sc = compose(p)
          assert.equal(sc.flaws, undefined)
          h.update(JSON.stringify([sc.keys, sc.keys2, sc.lead, sc.bass, sc.pad, sc.extra, sc.extraInst, sc.drums, sc.kicks, sc.filter, sc.gain, sc.tapeStopAt, sc.motif]))
        }
    return h.digest('hex').slice(0, 16)
  }
  assert.equal(fp(0), 'a9c409d5399f5390')
  assert.equal(fp(undefined), 'a9c409d5399f5390')
  const count = (imp: number) => {
    let n = 0
    for (let seed = 1; seed <= 4; seed++)
      for (const p of planMix(seed, { ...DEFAULT_GEN, styles: allStyles, variety: 1, imperfection: imp }, 1800).songs) {
        const sc = compose(p)
        for (const e of [...sc.keys, ...sc.keys2, ...sc.lead]) assert.ok(e.t >= 0 && e.d > 0 && e.t < p.musicLen + 0.5 && e.m >= 20 && e.m <= 108, `${p.style}: bad note ${JSON.stringify(e)}`)
        for (const e of sc.drums) assert.ok(e.t >= 0 && e.t < p.musicLen + 0.5, `${p.style}: bad hit ${JSON.stringify(e)}`)
        n += Object.values(sc.flaws ?? {}).reduce((a, b) => a + b, 0)
      }
    return n
  }
  const [lo, mid, hi] = [count(0.1), count(0.35), count(0.8)]
  console.log(`      mistakes in 4 half-hour mixes: ${lo} at 0.1, ${mid} at 0.35, ${hi} at 0.8`)
  assert.ok(lo > 0 && mid > lo * 2 && hi > mid * 1.8)
  const p = planSong(9, 2, { ...DEFAULT_GEN, imperfection: 0.8 })
  assert.equal(JSON.stringify(compose(p)), JSON.stringify(compose(p)))
})

await test('set arcs shape energy, tempo and style over a mix; flat plans what no arc plans; mixes still fit exactly', async () => {
  const { STYLE_MAP } = await import('../src/engine/styles')
  for (const [, gen] of gens) {
    assert.equal(JSON.stringify(planMix(11, { ...gen, arc: 'flat' }, 3600)), JSON.stringify(planMix(11, gen, 3600)))
    assert.equal(JSON.stringify(planSong(11, 5, { ...gen, arc: 'flat' })), JSON.stringify(planSong(11, 5, gen)))
  }
  // thirds of a one-hour mix, averaged over seeds: energy, bpm (chill styles), groove share (all styles)
  const thirds = (arc: Gen['arc'], styles: Gen['styles'], f: (p: ReturnType<typeof planSong>) => number) => {
    const sum = [0, 0, 0], n = [0, 0, 0]
    for (let seed = 1; seed <= 12; seed++) {
      const { songs, starts } = planMix(seed, { ...DEFAULT_GEN, styles, variety: 0.6, arc }, 3600)
      songs.forEach((p, i) => {
        const k = Math.min(2, Math.floor(((starts[i] + p.musicLen / 2) / 3600) * 3))
        sum[k] += f(p)
        n[k]++
      })
    }
    return sum.map((s, k) => s / n[k])
  }
  const fx = (a: number[], d = 2) => a.map((x) => x.toFixed(d)).join(' / ')
  for (const arc of ['flat', 'warmup', 'build', 'winddown'] as const) {
    const en = thirds(arc, DEFAULT_GEN.styles, (p) => p.energy)
    const bpm = thirds(arc, DEFAULT_GEN.styles, (p) => p.bpm)
    const grv = thirds(arc, allStyles, (p) => (STYLE_MAP[p.style].group === 'groove' ? 1 : 0))
    console.log(`      ${arc.padEnd(8)} energy ${fx(en)}   bpm ${fx(bpm, 0)}   groove share ${fx(grv)}`)
    if (arc === 'warmup') for (const c of [en, bpm, grv]) assert.ok(c[1] > c[0] && c[1] > c[2], `${arc}: ${fx(c)}`)
    if (arc === 'build') for (const c of [en, bpm, grv]) assert.ok(c[2] > c[1] && c[1] > c[0], `${arc}: ${fx(c)}`)
    if (arc === 'winddown') for (const c of [en, bpm, grv]) assert.ok(c[0] > c[1] && c[1] > c[2], `${arc}: ${fx(c)}`)
  }
  for (const arc of ['warmup', 'build', 'winddown'] as const)
    for (const [name, gen] of gens)
      for (const d of [60, 600, 3600])
        for (let seed = 1; seed <= 4; seed++) {
          const { songs, starts } = planMix(seed, { ...gen, arc }, d)
          const last = songs.length - 1
          assert.ok(Math.abs(starts[last] + songs[last].musicLen + TAIL - d) < 1e-6, `${arc}/${name} d=${d}: wrong length`)
          for (let i = 1; i < songs.length; i++) {
            assert.equal(starts[i], nextStart(starts[i - 1], songs[i - 1], songs[i]))
            if (songs[i].mixIn) assert.ok(songs[i - 1].mixOut && Math.abs(songs[i].bpm - songs[i - 1].bpm) < 1e-9, `${arc}/${name}: bad mix`)
          }
        }
})

await test('ambience beds: levelled, same sound as before, quick to make', async () => {
  const { getAmbience } = await import('../src/engine/ambience')
  const sr = 22050
  // per bed: target LUFS, then per channel the level (dB RMS) and a brightness (the
  // frequency of a sine with the same first-difference to signal energy ratio, Hz)
  const want = {
    vinyl: [-28, -33.01, 3472, -32.9, 3598],
    rain: [-20, -25.34, 3082, -25.55, 3183],
    fire: [-20, -22.63, 1383, -22.59, 1402],
    waves: [-20, -28.91, 4563, -28.89, 4406],
    night: [-23, -29.92, 4363, -28.44, 3523],
    cafe: [-22, -24.04, 914, -25.49, 1102],
  } as const
  const times: string[] = []
  for (const [id, [lufs, ...prints]] of Object.entries(want) as [keyof typeof want, readonly number[]][]) {
    const t0 = performance.now()
    const [L, R] = getAmbience(id, sr)
    const ms = performance.now() - t0
    times.push(`${id} ${ms.toFixed(0)}`)
    // generous: about 20x what it takes on a desktop, so only a gross slowdown trips it
    assert.ok(ms < 2000, `${id}: ${ms.toFixed(0)} ms to make at ${sr} Hz`)
    const got = integratedLoudness([L, R], sr)
    assert.ok(Math.abs(got - lufs) < 0.3, `${id}: ${got.toFixed(2)} LUFS, want ${lufs}`)
    ;[L, R].forEach((ch, c) => {
      let e = 0
      let d = 0
      for (let i = 0; i < ch.length; i++) {
        assert.ok(Number.isFinite(ch[i]) && Math.abs(ch[i]) < 1, `${id} sample ${i}: ${ch[i]}`)
        e += ch[i] * ch[i]
        if (i) d += (ch[i] - ch[i - 1]) ** 2
      }
      const db = 10 * Math.log10(e / ch.length)
      const hz = (Math.acos(1 - d / (2 * e)) / (2 * Math.PI)) * sr
      const [wdb, whz] = prints.slice(2 * c)
      assert.ok(Math.abs(db - wdb) < 0.5 && Math.abs(hz / whz - 1) < 0.05, `${id}/${c ? 'R' : 'L'}: ${db.toFixed(2)} dB ${hz.toFixed(0)} Hz, was ${wdb} dB ${whz} Hz`)
    })
  }
  console.log(`      ms at ${sr} Hz: ${times.join(', ')}`)
})

await test('live set arc starts where it was picked (arcStart); mixes ignore it', async () => {
  const { arcPos } = await import('../src/engine/planner')
  const g = { ...DEFAULT_GEN, arc: 'build' as const }
  // the shape picked at song 20 puts song 20 where song 0 would be
  assert.equal(arcPos({ ...g, arcStart: 20 }, 20), arcPos(g, 0))
  assert.equal(arcPos({ ...g, arcStart: 20 }, 5), 0)
  const a = planSong(4, 23, { ...g, arcStart: 20 }), b = planSong(4, 23, g)
  assert.ok(a.arcAt!.pos < b.arcAt!.pos)
  assert.equal(JSON.stringify(planMix(11, { ...g, arcStart: 9 }, 1800)), JSON.stringify(planMix(11, g, 1800)))
})

await test('café ambience: finite, levelled, seamless loop', async () => {
  const { getAmbience } = await import('../src/engine/ambience')
  const sr = 22050
  const [L, R] = getAmbience('cafe', sr)
  for (const ch of [L, R]) for (let i = 0; i < ch.length; i++) assert.ok(Number.isFinite(ch[i]) && Math.abs(ch[i]) <= 0.5, `sample ${i}: ${ch[i]}`)
  const lufs = integratedLoudness([L, R], sr)
  assert.ok(Math.abs(lufs + 22) < 0.5, `${lufs.toFixed(2)} LUFS`)
  // the wrap is no bigger a step than a typical sample-to-sample step
  let d = 0
  for (let i = 1; i < L.length; i++) d += Math.abs(L[i] - L[i - 1])
  d /= L.length - 1
  assert.ok(Math.abs(L[0] - L[L.length - 1]) < 8 * d, `seam ${Math.abs(L[0] - L[L.length - 1])} vs mean step ${d}`)
})

await test(`sound snapshot: per-layer level, centroid, crest and bands match scripts/sound-snapshot.json${FULL ? '' : ' (sampled)'}`, async () => {
  const { fingerprint, compare, loadSnapshot, LAYERS, TOL } = await import('./snapshot')
  const snap = loadSnapshot()
  const moved: string[] = []
  let n = 0
  for (const [i, id] of allStyles.entries()) {
    const want = snap.styles[id]
    if (!want) {
      moved.push(`${id}: not in the snapshot`)
      continue
    }
    // quick run: two layers per style, rotating so every layer is covered in several styles
    const layers = FULL ? LAYERS : [LAYERS[i % 6], LAYERS[(i + 3) % 6]]
    n += layers.length
    moved.push(...compare(id, want, await fingerprint(id, layers)))
  }
  console.log(`      ${n} layer renders, tolerances ±${TOL.rms} dB level, ±${TOL.centroid * 100}% centroid, ±${TOL.crest} dB crest, ±${TOL.bands} dB per band`)
  assert.ok(!moved.length, `the sound moved:\n  ${moved.join('\n  ')}\nif that was intended, regenerate the snapshot: npm run snapshot`)
})

console.log(failed ? `\n${failed} test(s) failed` : '\nall tests passed')
process.exit(failed ? 1 : 0)
