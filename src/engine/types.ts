import type { Chord, ModeId, ProgFlavor } from './theory'

export type KeysInst =
  | 'rhodes' | 'wurli' | 'piano' | 'guitar' | 'vibes' | 'musicbox' | 'synthkeys'
  | 'distguitar' | 'organ' | 'clav' | 'stab' | 'pluck' | 'chip' | 'harp' | 'marimba'
  | 'epiano' | 'cleangtr' | 'koto' | 'mutegtr' | 'horns'
export type LeadInst =
  | 'flute' | 'bell' | 'softsaw' | 'whistle' | 'vibes' | 'musicbox' | 'guitar' | 'none'
  | 'distlead' | 'supersaw' | 'brass' | 'pluck' | 'melodica' | 'chiplead' | 'marimba' | 'kalimba' | 'sax' | 'vox'
  | 'shakuhachi' | 'koto'
export type BassInst = 'round' | 'upright' | '808' | 'synth' | 'acid' | 'reese' | 'pick' | 'slap' | 'chipbass' | 'dxbass' | 'logdrum'
export type PadInst = 'warm' | 'strings' | 'choir' | 'none'
export type DrumFeel =
  | 'boombap' | 'chillhop' | 'jazz' | 'bossa' | 'halftime' | 'ambient' | 'none'
  | 'rock' | 'fourfloor' | 'house' | 'breakbeat' | 'funk' | 'disco' | 'onedrop' | 'outrun'
  | 'citypop' | 'zen' | 'amapiano' | 'afrobeat'
export type KitId = 'dusty' | 'soft' | 'jazz' | '808' | 'tight' | 'rock' | '909' | 'break' | 'chip' | 'linn' | 'wood' | 'deep' | 'afro'
export type CompStyle = 'stabs' | 'sustain' | 'push' | 'arp' | 'strum' | 'bossa' | 'power' | 'offbeat' | 'stab16' | 'scratch' | 'arp16' | 'citypop' | 'koto' | 'amapiano' | 'afrobeat'
export type BassLine = 'root' | 'walk' | 'bossa' | 'long' | 'syncop' | 'eighths' | 'octave' | 'offbeat' | 'acid' | 'reese' | 'funk' | 'dub' | 'citypop' | 'koto' | 'logdrum' | 'afrobeat'
export type SectionType = 'intro' | 'A' | 'B' | 'break' | 'bridge' | 'build' | 'outro'
export type Ending = 'ring' | 'fade' | 'tapestop' | 'mix'

export type StyleId =
  | 'chillhop' | 'jazz' | 'sleepy' | 'boombap' | 'bossa' | 'dusk' | 'rainy'
  | 'indie' | 'techno' | 'house' | 'dnb' | 'outrun' | 'funk' | 'dub' | 'chip'
  | 'citypop' | 'koto' | 'amapiano' | 'afrobeat'

export type SongForm = 'song' | 'club'

/** per-song sound design knobs, each 0..1 */
export interface Timbre {
  bright: number
  decay: number
  detune: number
  character: number
  /** picks a model/recipe of the instrument (e.g. grand / upright / felt piano); absent in old plans */
  variant?: number
}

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
  group: 'chill' | 'groove'
  form?: SongForm
  /** echo send on the chord instrument */
  keysEcho?: number
  /** second chord instrument candidates (weights) */
  doubles?: [KeysInst, number][]
  /** chance that a song gets the second chord instrument (default 0.35) */
  doubleChance?: number
  extras?: LeadInst[]
  /** styles that make a good neighbour in a themed playlist */
  neighbors: StyleId[]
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
  /** 0 = stick to one theme, 1 = anything enabled can follow anything */
  variety: number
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
  sweep: number
  chorus: number
  vinyl: number
  rain: number
  fire: number
  waves: number
  night: number
  cafe: number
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
  form: SongForm
  keysEcho: number
  /** chord doubling instrument */
  keys2: KeysInst | null
  extras: LeadInst[]
  /** theme (anchor style) of the playlist block this song belongs to */
  theme: StyleId
  tone: { keys: Timbre; lead: Timbre; bass: Timbre; pad: Timbre; drums: Timbre }
  /** beat-matched into the previous track (overlapping its outro) */
  mixIn: boolean
  /** the next track is beat-matched over this one's outro */
  mixOut: boolean
  /** title of the song this is a variation of ("more like this") */
  likeOf?: string
  /** playlist seed: songs of a playlist share a small library of melodic motifs */
  playlistSeed?: number
}

export const DEFAULT_GEN: GenSettings = {
  styles: ['chillhop', 'jazz', 'boombap', 'rainy', 'dusk'],
  energy: 0.5,
  complexity: 0.55,
  tempo: 0,
  swing: 0.5,
  songLength: 150,
  pump: 0.35,
  variety: 0.35,
  layers: { drums: true, bass: true, keys: true, lead: true, pad: true, extras: true },
  imperfection: 0.35,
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
  sweep: 0,
  chorus: 0,
  vinyl: 0.35,
  rain: 0,
  fire: 0,
  waves: 0,
  night: 0,
  cafe: 0,
}

/**
 * Listener taste learned from 👍/👎 ratings (live radio only). Scores are
 * log-weights: 0 = neutral, positive = more often, negative = less often.
 */
export interface Taste {
  styles?: Partial<Record<StyleId, number>>
  /** keyed by instrument id (keys, lead, bass and pad share one namespace) */
  instruments?: Record<string, number>
  /** -1..1 nudge added to the tempo setting */
  tempo?: number
  /** -1..1 nudge added to the energy setting */
  energy?: number
}

export interface GenSettings {
  /** live radio only: learned style / instrument / tempo / energy preferences */
  taste?: Taste
  /** live radio only: local hour of day (0..24) for time-of-day drift */
  drift?: number
}

/** set arc: an energy / tempo / style shape across a whole mix (default flat) */
export type SetArc = 'flat' | 'warmup' | 'build' | 'winddown'

export interface GenSettings {
  /** 0..1 rate of tasteful "human" mistakes (late stabs, fluffed notes, rushed fills, tape wobble); 0 or absent = none */
  imperfection?: number
  /** energy / tempo / style shape across the set (absent or 'flat': none) */
  arc?: SetArc
  /** seconds the arc spans (planMix: the mix length; live radio default: an hour) */
  arcLength?: number
}

export interface GenSettings {
  /** live radio only: the song index the set arc starts from (default 0) */
  arcStart?: number
}

export interface SongPlan {
  /** 0..1 rate of human mistakes the composer writes in (absent: none) */
  imperfection?: number
  /** set arc: where in the arc this song sits (0..1) and the arc's level there (-1..1) */
  arcAt?: { pos: number; level: number }
}
