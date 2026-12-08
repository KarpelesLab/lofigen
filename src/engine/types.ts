import type { Chord, ModeId, ProgFlavor } from './theory'

export type KeysInst = 'rhodes' | 'wurli' | 'piano' | 'guitar' | 'vibes' | 'musicbox' | 'synthkeys'
export type LeadInst = 'flute' | 'bell' | 'softsaw' | 'whistle' | 'vibes' | 'musicbox' | 'guitar' | 'none'
export type BassInst = 'round' | 'upright' | '808' | 'synth'
export type PadInst = 'warm' | 'strings' | 'choir' | 'none'
export type DrumFeel = 'boombap' | 'chillhop' | 'jazz' | 'bossa' | 'halftime' | 'ambient' | 'none'
export type KitId = 'dusty' | 'soft' | 'jazz' | '808' | 'tight'
export type CompStyle = 'stabs' | 'sustain' | 'push' | 'arp' | 'strum' | 'bossa'
export type BassLine = 'root' | 'walk' | 'bossa' | 'long' | 'syncop'
export type SectionType = 'intro' | 'A' | 'B' | 'break' | 'bridge' | 'outro'
export type Ending = 'ring' | 'fade' | 'tapestop'

export type StyleId = 'chillhop' | 'jazz' | 'sleepy' | 'boombap' | 'bossa' | 'dusk' | 'rainy'

export interface StyleDef {
  id: StyleId
  name: string
  blurb: string
  bpm: [number, number]
  swing: [number, number]
  modes: [ModeId, number][]
  flavors: ProgFlavor[]
  keys: [KeysInst, number][]
  leads: [LeadInst, number][]
  bass: [BassInst, number][]
  pads: [PadInst, number][]
  drums: [DrumFeel, number][]
  kits: [KitId, number][]
  comps: [CompStyle, number][]
  basslines: [BassLine, number][]
  reverb: number
  crushChance: number
  tapeStopChance: number
  hue: number
}

export interface Layers {
  drums: boolean
  bass: boolean
  keys: boolean
  lead: boolean
  pad: boolean
  extras: boolean
}

export interface GenSettings {
  styles: StyleId[]
  /** 0..1 drum density, ghost notes, tempo bias */
  energy: number
  /** 0..1 chord extensions, melody density, fills */
  complexity: number
  /** -1..1 shift inside the style's tempo range */
  tempo: number
  /** 0 straight .. 0.5 style default .. 1 heavy swing */
  swing: number
  /** average song length in seconds */
  songLength: number
  /** 0..1 sidechain pumping */
  pump: number
  layers: Layers
}

export interface FxSettings {
  volume: number
  muffle: number
  wobble: number
  saturation: number
  crush: number
  space: number
  echo: number
  width: number
  vinyl: number
  rain: number
  fire: number
  waves: number
}

export interface Section {
  type: SectionType
  bars: number
  startBar: number
}

export interface SongPlan {
  index: number
  seed: number
  title: string
  style: StyleId
  styleName: string
  hue: number
  key: number
  mode: ModeId
  bpm: number
  swing: number
  beat: number
  bar: number
  sections: Section[]
  totalBars: number
  /** seconds of music (bars) */
  musicLen: number
  /** ring-out seconds rendered after the last bar */
  tail: number
  progA: Chord[]
  progB: Chord[]
  progBridge: Chord[]
  chordBars: number
  keys: KeysInst
  lead: LeadInst
  bass: BassInst
  pad: PadInst
  drums: DrumFeel
  kit: KitId
  comp: CompStyle
  bassline: BassLine
  energy: number
  complexity: number
  pump: number
  layers: Layers
  reverb: number
  crush: number
  introFilter: boolean
  breakFilter: boolean
  ending: Ending
  /** semitones to modulate the final B section (0 = none) */
  liftLast: number
}

export const DEFAULT_GEN: GenSettings = {
  styles: ['chillhop', 'jazz', 'boombap', 'rainy', 'dusk'],
  energy: 0.5,
  complexity: 0.55,
  tempo: 0,
  swing: 0.5,
  songLength: 150,
  pump: 0.35,
  layers: { drums: true, bass: true, keys: true, lead: true, pad: true, extras: true },
}

export const DEFAULT_FX: FxSettings = {
  volume: 0.8,
  muffle: 0.15,
  wobble: 0.3,
  saturation: 0.3,
  crush: 0,
  space: 0.25,
  echo: 0.1,
  width: 0.6,
  vinyl: 0.35,
  rain: 0,
  fire: 0,
  waves: 0,
}
