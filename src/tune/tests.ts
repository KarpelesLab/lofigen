// What the listening page tests: tuning knobs (an adaptive staircase on a
// multiplier) and instrument flavors (a small round-robin between the
// per-song models picked by Timbre.variant). Each test lists the musical
// "subjects" it is heard on; trials rotate through them.
import type { AmbienceId } from '../engine/ambience'
import type { TuneKey } from '../engine/tuning'
import type { BassInst, DrumFeel, KeysInst, KitId, LeadInst, Layers, PadInst, StyleId } from '../engine/types'

export type Part = 'keys' | 'lead' | 'bass' | 'drums'

export interface Subject {
  /** shown to the listener ("tenor sax · Jazz Café" is derived from it) */
  name: string
  style: StyleId
  set?: { keys?: KeysInst; lead?: LeadInst; bass?: BassInst; pad?: PadInst; kit?: KitId; drums?: DrumFeel }
  /** layers that play (everything else is muted) */
  layers: (keyof Layers)[]
  /** the part whose busiest bars are picked for the excerpt */
  focus: Part | 'pad'
  /** an ambience bed mixed in (crackle / wash knobs) */
  amb?: AmbienceId
}

export interface KnobTest {
  kind: 'knob'
  id: TuneKey
  label: string
  /** what to listen for */
  hint: string
  /** multiplier range and first step, in octaves (log2 of the multiplier) */
  min: number
  max: number
  step0: number
  subjects: Subject[]
}

export interface FlavorTest {
  kind: 'flavor'
  id: string
  label: string
  hint: string
  part: Part
  /** flavor names, in Timbre.variant order */
  names: string[]
  subjects: Subject[]
}

export type Test = KnobTest | FlavorTest

const lead = (name: string, inst: LeadInst, style: StyleId): Subject => ({ name, style, set: { lead: inst }, layers: ['lead', 'keys', 'drums'], focus: 'lead' })
const keys = (name: string, inst: KeysInst, style: StyleId): Subject => ({ name, style, set: { keys: inst }, layers: ['keys', 'drums'], focus: 'keys' })
const bass = (name: string, inst: BassInst, style: StyleId): Subject => ({ name, style, set: { bass: inst }, layers: ['bass', 'keys', 'drums'], focus: 'bass' })
const kit = (name: string, k: KitId, drums: DrumFeel, style: StyleId): Subject => ({ name, style, set: { kit: k, drums }, layers: ['drums', 'bass'], focus: 'drums' })
const bed = (name: string, amb: AmbienceId, style: StyleId, k: KeysInst): Subject => ({ name, style, set: { keys: k, pad: 'warm' }, layers: ['keys', 'pad'], focus: 'keys', amb })

const LEVEL = { min: -2, max: 2, step0: 0.75 }

export const TESTS: Test[] = [
  {
    kind: 'knob', id: 'breath', label: 'Breath', ...LEVEL,
    hint: 'The steady air under wind voices. More is breathier and closer, less is cleaner and more synthetic.',
    subjects: [lead('alto sax', 'sax', 'jazz'), lead('flute', 'flute', 'chillhop'), lead('shakuhachi', 'shakuhachi', 'koto'), lead('whistle', 'whistle', 'rainy'), lead('wordless vox', 'vox', 'dusk')],
  },
  {
    kind: 'knob', id: 'chiff', label: 'Chiff / tonguing', ...LEVEL,
    hint: 'The burst of air at the start of tongued notes. Listen to the note onsets, not the sustain.',
    subjects: [lead('flute', 'flute', 'chillhop'), lead('tin whistle', 'whistle', 'bossa'), lead('sax', 'sax', 'jazz'), lead('shakuhachi', 'shakuhachi', 'koto')],
  },
  {
    kind: 'knob', id: 'thump', label: 'Key-off & finger thumps', ...LEVEL,
    hint: 'The soft knock of a damper landing at key-up (Rhodes, Wurli, clavinet) and the fingertip knock of the upright bass.',
    subjects: [keys('Rhodes', 'rhodes', 'jazz'), bass('upright bass', 'upright', 'jazz'), keys('Wurlitzer', 'wurli', 'chillhop'), keys('clavinet', 'clav', 'funk')],
  },
  {
    kind: 'knob', id: 'tine', label: 'Tine ping', ...LEVEL,
    hint: 'The bell-like "ding" when an electric piano key is struck. More is glassier, less is rounder.',
    subjects: [keys('Rhodes', 'rhodes', 'jazz'), keys('Wurlitzer', 'wurli', 'chillhop'), keys('Rhodes', 'rhodes', 'dusk')],
  },
  {
    kind: 'knob', id: 'vibrato', label: 'Vibrato depth', min: -2, max: 1.3, step0: 0.6,
    hint: 'How wide the pitch wobble of held lead notes is. Too much sounds seasick, too little sounds like a synth.',
    subjects: [lead('sax', 'sax', 'jazz'), lead('flute', 'flute', 'chillhop'), lead('trumpet', 'brass', 'funk'), lead('vox', 'vox', 'dusk'), lead('shakuhachi', 'shakuhachi', 'koto'), lead('soft saw', 'softsaw', 'sleepy')],
  },
  {
    kind: 'knob', id: 'keyClick', label: 'Organ key click', ...LEVEL,
    hint: 'The tick of the organ key contacts at each chord. Part of the tonewheel sound, but easily too much.',
    subjects: [keys('organ', 'organ', 'dub'), keys('organ', 'organ', 'funk'), keys('organ', 'organ', 'afrobeat')],
  },
  {
    kind: 'knob', id: 'pick', label: 'Pick attack', ...LEVEL,
    hint: 'The bright edge of a pick on the string: pick bass attack, overdriven guitar and lead pick bend.',
    subjects: [bass('pick bass', 'pick', 'indie'), keys('overdriven guitar', 'distguitar', 'indie'), lead('distorted lead', 'distlead', 'outrun')],
  },
  {
    kind: 'knob', id: 'fretClick', label: 'Slap fret click', ...LEVEL,
    hint: 'The click of the string hitting the frets on slapped and popped bass notes.',
    subjects: [bass('slap bass', 'slap', 'funk'), bass('slap bass', 'slap', 'citypop')],
  },
  {
    kind: 'knob', id: 'kickClick', label: 'Kick beater click', ...LEVEL,
    hint: 'The click of the beater on the kick head: more punch and definition, or a rounder, softer kick.',
    subjects: [kit('dusty kit', 'dusty', 'boombap', 'boombap'), kit('909', '909', 'fourfloor', 'techno'), kit('rock kit', 'rock', 'rock', 'indie'), kit('deep house kit', 'deep', 'house', 'house')],
  },
  {
    kind: 'knob', id: 'snareWires', label: 'Snare wires', ...LEVEL,
    hint: 'The buzz of the snare wires against the drum shell: crisp and sizzly, or more of a tom-like body.',
    subjects: [kit('dusty kit', 'dusty', 'boombap', 'boombap'), kit('rock kit', 'rock', 'rock', 'indie'), kit('tight kit', 'tight', 'funk', 'funk'), kit('Linn', 'linn', 'citypop', 'citypop')],
  },
  {
    kind: 'knob', id: 'hatBright', label: 'Hi-hat brightness', min: -0.7, max: 0.7, step0: 0.35,
    hint: 'How high and thin the hats are. Brighter cuts through, darker sits back and sounds dustier.',
    subjects: [kit('dusty kit', 'dusty', 'chillhop', 'chillhop'), kit('909', '909', 'fourfloor', 'techno'), kit('tight kit', 'tight', 'funk', 'funk'), kit('Linn', 'linn', 'citypop', 'citypop')],
  },
  {
    kind: 'knob', id: 'crackle', label: 'Crackle', ...LEVEL,
    hint: 'Vinyl ticks and pops, and fireplace crackles, against their hiss and roar (the bed loudness stays the same).',
    subjects: [bed('vinyl', 'vinyl', 'rainy', 'piano'), bed('fireplace', 'fire', 'jazz', 'rhodes'), bed('vinyl', 'vinyl', 'chillhop', 'rhodes')],
  },
  {
    kind: 'knob', id: 'waveWash', label: 'Ocean foam wash', ...LEVEL,
    hint: 'The "shhh" of foam rushing up the sand after each wave, against the low surf.',
    subjects: [bed('ocean', 'waves', 'bossa', 'guitar'), bed('ocean', 'waves', 'sleepy', 'rhodes')],
  },
  // ---- flavors (Timbre.variant)
  { kind: 'flavor', id: 'sax', label: 'Sax model', part: 'lead', names: ['breathy subtone', 'alto', 'tenor with growl'], hint: 'Which saxophone sounds best?', subjects: [lead('sax', 'sax', 'jazz'), lead('sax', 'sax', 'chillhop')] },
  { kind: 'flavor', id: 'flute', label: 'Flute model', part: 'lead', names: ['alto flute', 'concert flute', 'pan flute'], hint: 'Which flute sounds best?', subjects: [lead('flute', 'flute', 'chillhop'), lead('flute', 'flute', 'bossa')] },
  { kind: 'flavor', id: 'brass', label: 'Trumpet model', part: 'lead', names: ['harmon-muted trumpet', 'trumpet', 'flugelhorn'], hint: 'Which horn sounds best?', subjects: [lead('trumpet', 'brass', 'jazz'), lead('trumpet', 'brass', 'funk')] },
  { kind: 'flavor', id: 'shakuhachi', label: 'Shakuhachi model', part: 'lead', names: ['breathy', 'shakuhachi', 'clean bamboo'], hint: 'Which shakuhachi sounds best?', subjects: [lead('shakuhachi', 'shakuhachi', 'koto')] },
  { kind: 'flavor', id: 'rhodes', label: 'Rhodes model', part: 'keys', names: ['stage', 'suitcase', 'bright DX-ish'], hint: 'Which electric piano sounds best?', subjects: [keys('Rhodes', 'rhodes', 'jazz'), keys('Rhodes', 'rhodes', 'chillhop')] },
  { kind: 'flavor', id: 'piano', label: 'Piano model', part: 'keys', names: ['grand', 'upright', 'felt', 'tack'], hint: 'Which piano sounds best?', subjects: [keys('piano', 'piano', 'rainy'), keys('piano', 'piano', 'sleepy')] },
  { kind: 'flavor', id: 'organ', label: 'Organ registration', part: 'keys', names: ['jazz trio', 'soft ballad', 'gospel', 'rock', 'reggae bubble'], hint: 'Which organ registration sounds best?', subjects: [keys('organ', 'organ', 'dub'), keys('organ', 'organ', 'funk')] },
  { kind: 'flavor', id: 'upright', label: 'Upright bass model', part: 'bass', names: ['gut strings', 'upright', 'steel strings'], hint: 'Which upright bass sounds best?', subjects: [bass('upright bass', 'upright', 'jazz')] },
  { kind: 'flavor', id: '808', label: '808 model', part: 'bass', names: ['clean long sub', 'punchy', 'saturated glides'], hint: 'Which 808 sounds best?', subjects: [bass('808', '808', 'boombap'), bass('808', '808', 'chillhop')] },
  { kind: 'flavor', id: 'slap', label: 'Slap bass model', part: 'bass', names: ['warm', 'classic', 'bright 80s'], hint: 'Which slap bass sounds best?', subjects: [bass('slap bass', 'slap', 'funk'), bass('slap bass', 'slap', 'citypop')] },
]
