// Per-layer RMS for each style (Node). usage: npx tsx scripts/stems.ts [styles] [seed]
import * as wa from 'node-web-audio-api'
Object.assign(globalThis, { OfflineAudioContext: wa.OfflineAudioContext })
const { renderSong } = await import('../src/engine/render')
const { planSong } = await import('../src/engine/planner')
const { STYLES } = await import('../src/engine/styles')
const { DEFAULT_GEN } = await import('../src/engine/types')
const styles = (process.argv[2] ?? STYLES.map((s) => s.id).join(',')).split(',')
const seed = +(process.argv[3] ?? 3)
for (const st of styles) {
  const gen = { ...DEFAULT_GEN, styles: [st as never], variety: 0, songLength: 50 }
  const base = planSong(seed, 0, gen)
  const none = { drums: false, bass: false, keys: false, lead: false, pad: false, extras: false }
  const row: string[] = []
  for (const l of Object.keys(none)) {
    const plan = { ...base, layers: { ...none, [l]: true } }
    const { buffer } = await renderSong(plan, 22050, { raw: true })
    const L = buffer.getChannelData(0), R = buffer.getChannelData(1)
    let s = 0
    for (let i = 0; i < L.length; i++) s += ((L[i] + R[i]) / 2) ** 2
    const db = 10 * Math.log10(s / L.length + 1e-12)
    row.push(`${l} ${db < -100 ? '  -  ' : db.toFixed(1).padStart(5)}`)
  }
  console.log(`${st.padEnd(9)} ${row.join('  ')}   [${base.keys}${base.keys2 ? '+' + base.keys2 : ''}/${base.lead}/${base.bass}/${base.pad}/${base.kit}]`)
}
