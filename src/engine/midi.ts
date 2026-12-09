// Standard MIDI File (type 1) export of composed scores: a conductor track
// (tempo, time and key signatures, song markers) plus one track per part with
// General MIDI programs; drums on channel 10 with GM drum notes. Works for a
// single song or a whole mix (tempo / key / program changes at each song).
import { compose, type DrumKind, type NoteEv, type Score } from './composer'
import type { SongPlan } from './types'

const PPQ = 480

/** GM programs (0-based) for lofigen instruments; the closest GM sound */
const GM_PROGRAM: Record<string, number> = {
  // keys
  rhodes: 4, wurli: 4, piano: 0, guitar: 24, vibes: 11, musicbox: 10, synthkeys: 89, distguitar: 30, organ: 16,
  clav: 7, stab: 62, pluck: 45, chip: 80, harp: 46, marimba: 12, epiano: 5, cleangtr: 27, koto: 107, mutegtr: 28, horns: 61,
  // leads
  flute: 73, bell: 14, softsaw: 81, whistle: 78, distlead: 30, supersaw: 81, brass: 61, melodica: 22, chiplead: 80,
  kalimba: 108, sax: 65, vox: 54, shakuhachi: 77,
  // bass
  round: 33, upright: 32, '808': 38, synth: 38, acid: 38, reese: 39, pick: 34, slap: 36, chipbass: 38, dxbass: 39, logdrum: 38,
  // pads
  'pad:warm': 89, 'pad:strings': 48, 'pad:choir': 52, 'pad:none': 89,
}

/** GM drum notes; risers (noise sweeps) have no GM equivalent and are left out */
const GM_DRUM: Record<Exclude<DrumKind, 'riser'>, number> = {
  kick: 36, snare: 38, rim: 37, hat: 42, ohat: 46, phat: 44, shaker: 70, ride: 51, brush: 38, perc: 63, crash: 49, clap: 39, tom: 45, bell: 53,
}
const TOMS = [41, 43, 45, 47, 48, 50]

type Part = 'keys' | 'keys2' | 'pad' | 'lead' | 'extra' | 'bass'
const PARTS: { part: Part; name: string; ch: number; pan: number }[] = [
  { part: 'keys', name: 'Keys', ch: 0, pan: 0 },
  { part: 'keys2', name: 'Keys 2', ch: 1, pan: 0 },
  { part: 'pad', name: 'Pad', ch: 2, pan: 0 },
  { part: 'lead', name: 'Lead', ch: 3, pan: 0.15 },
  { part: 'extra', name: 'Extras', ch: 4, pan: -0.35 },
  { part: 'bass', name: 'Bass', ch: 5, pan: 0 },
]
const DRUM_CH = 9

const instOf = (p: SongPlan, sc: Score, part: Part): string | null =>
  part === 'keys' ? p.keys : part === 'keys2' ? p.keys2 : part === 'pad' ? `pad:${p.pad}` : part === 'lead' ? p.lead : part === 'extra' ? sc.extraInst : p.bass

/** key signature (sharps > 0, flats < 0; minor flag) for a song's key and mode */
export function keySignature(key: number, mode: string): { sf: number; minor: boolean } {
  // the major scale whose notes the mode uses (hirajoshi: natural minor, yo: major)
  const majorOffset: Record<string, number> = { major: 0, yo: 0, mixolydian: 5, lydian: 7, minor: 3, hirajoshi: 3, dorian: 10, phrygian: 8 }
  const minor = mode === 'minor' || mode === 'dorian' || mode === 'phrygian' || mode === 'hirajoshi'
  const major = (((key + (majorOffset[mode] ?? 0)) % 12) + 12) % 12
  // circle of fifths, flats preferred for D♭ E♭ G♭ A♭ B♭ (lofigen spells keys with flats)
  const SF = [0, -5, 2, -3, 4, -1, -6, 1, -4, 3, -2, 5]
  return { sf: SF[major], minor }
}

interface Ev {
  tick: number
  /** order at equal ticks: meta 0, program/cc 1, note off 2, note on 3 */
  pri: number
  bytes: number[]
}

const vlq = (n: number): number[] => {
  const out = [n & 0x7f]
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80)
  return out
}
const text = (s: string) => [...new TextEncoder().encode(s)]
const meta = (type: number, data: number[]) => [0xff, type, ...vlq(data.length), ...data]

function trackChunk(evs: Ev[]): number[] {
  evs.sort((a, b) => a.tick - b.tick || a.pri - b.pri)
  const body: number[] = []
  let last = 0
  for (const e of evs) {
    body.push(...vlq(e.tick - last), ...e.bytes)
    last = e.tick
  }
  body.push(...vlq(0), ...meta(0x2f, []))
  const n = body.length
  return [0x4d, 0x54, 0x72, 0x6b, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff, ...body]
}

/** seconds -> ticks through a piecewise-constant tempo map */
function tempoMap(changes: { t: number; beat: number }[]) {
  const segs: { t: number; tick: number; beat: number }[] = []
  let tick = 0
  for (let i = 0; i < changes.length; i++) {
    if (i) tick += ((changes[i].t - changes[i - 1].t) / changes[i - 1].beat) * PPQ
    segs.push({ ...changes[i], tick })
  }
  return (sec: number) => {
    let s = segs[0]
    for (const x of segs) if (x.t <= sec + 1e-9) s = x
    return Math.max(0, Math.round(s.tick + ((sec - s.t) / s.beat) * PPQ))
  }
}

export interface MidiResult {
  bytes: Uint8Array<ArrayBuffer>
  /** notes written per track name (drums included), for checks */
  counts: Record<string, number>
}

/** Build a type-1 SMF from songs placed at `starts` (seconds). */
export function songsToMidi(songs: SongPlan[], starts: number[] = songs.map(() => 0)): MidiResult {
  const scores = songs.map((p) => compose(p))
  // tempo changes at each song start (a beat-matched song keeps its predecessor's tempo anyway)
  const changes: { t: number; beat: number }[] = []
  songs.forEach((p, i) => {
    const t = i === 0 ? 0 : starts[i]
    if (changes.length && Math.abs(changes[changes.length - 1].t - t) < 1e-6) changes.pop()
    changes.push({ t, beat: p.beat })
  })
  const tickOf = tempoMap(changes)

  const conductor: Ev[] = [
    { tick: 0, pri: 0, bytes: meta(0x03, text(songs.length > 1 ? 'lofigen mix' : songs[0].title)) },
    { tick: 0, pri: 0, bytes: meta(0x01, text('Generated by lofigen (procedural, royalty-free). https://github.com/KarpelesLab/lofigen')) },
  ]
  songs.forEach((p, i) => {
    const tick = tickOf(i === 0 ? 0 : starts[i])
    const us = Math.round(p.beat * 1e6)
    const ks = keySignature(p.key, p.mode)
    conductor.push(
      { tick, pri: 0, bytes: meta(0x51, [(us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff]) },
      { tick, pri: 0, bytes: meta(0x58, [4, 2, 24, 8]) },
      { tick, pri: 0, bytes: meta(0x59, [ks.sf & 0xff, ks.minor ? 1 : 0]) },
      { tick, pri: 0, bytes: meta(0x06, text(`${p.title} (${p.styleName})`)) },
    )
  })

  const tracks: number[][] = [trackChunk(conductor)]
  const counts: Record<string, number> = {}
  const vel = (v: number) => Math.max(1, Math.min(127, Math.round(v * 127)))

  for (const { part, name, ch, pan } of PARTS) {
    const evs: Ev[] = []
    let n = 0
    songs.forEach((p, i) => {
      const sc = scores[i]
      const notes: NoteEv[] = sc[part]
      const inst = instOf(p, sc, part)
      if (!notes.length || !inst) return
      const t0 = starts[i]
      const tick0 = tickOf(i === 0 ? 0 : t0)
      evs.push(
        { tick: tick0, pri: 1, bytes: [0xc0 | ch, GM_PROGRAM[inst] ?? 0] },
        { tick: tick0, pri: 1, bytes: [0xb0 | ch, 10, Math.round(64 + pan * 63)] },
      )
      // a re-struck pitch ends the previous one (no overlapping same-pitch notes)
      const sorted = [...notes].sort((a, b) => a.t - b.t)
      const nextOn = new Map<number, number>()
      const ends = new Array<number>(sorted.length)
      for (let k = sorted.length - 1; k >= 0; k--) {
        const e = sorted[k]
        ends[k] = Math.min(e.t + e.d, nextOn.get(e.m) ?? Infinity)
        nextOn.set(e.m, e.t)
      }
      sorted.forEach((e, k) => {
        const m = Math.round(e.m)
        if (m < 0 || m > 127) return
        const on = tickOf(t0 + e.t)
        const off = Math.max(on + 1, tickOf(t0 + ends[k]))
        evs.push({ tick: on, pri: 3, bytes: [0x90 | ch, m, vel(e.v)] }, { tick: off, pri: 2, bytes: [0x80 | ch, m, 0] })
        n++
      })
    })
    if (!n) continue
    counts[name] = n
    evs.push({ tick: 0, pri: 0, bytes: meta(0x03, text(name)) })
    tracks.push(trackChunk(evs))
  }

  // drums
  {
    const evs: Ev[] = [{ tick: 0, pri: 0, bytes: meta(0x03, text('Drums')) }]
    let n = 0
    songs.forEach((_, i) => {
      for (const e of scores[i].drums) {
        if (e.kind === 'riser') continue
        let m = GM_DRUM[e.kind]
        if (e.kind === 'tom' && e.rate) m = TOMS[Math.max(0, Math.min(TOMS.length - 1, Math.round(2 + (e.rate - 1) * 6)))]
        const on = tickOf(starts[i] + e.t)
        evs.push({ tick: on, pri: 3, bytes: [0x90 | DRUM_CH, m, vel(e.v)] }, { tick: on + PPQ / 8, pri: 2, bytes: [0x80 | DRUM_CH, m, 0] })
        n++
      }
    })
    if (n) {
      counts.Drums = n
      tracks.push(trackChunk(evs))
    }
  }

  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, (tracks.length >> 8) & 0xff, tracks.length & 0xff, (PPQ >> 8) & 0xff, PPQ & 0xff]
  const total = header.length + tracks.reduce((s, t) => s + t.length, 0)
  const bytes = new Uint8Array(total)
  let o = 0
  for (const chunk of [header, ...tracks]) {
    bytes.set(chunk, o)
    o += chunk.length
  }
  return { bytes, counts }
}

/** Standard MIDI File of one song (or a mix) as a Blob */
export function midiBlob(songs: SongPlan[], starts?: number[]): Blob {
  return new Blob([songsToMidi(songs, starts).bytes], { type: 'audio/midi' })
}
