// Tuning knobs: named multipliers on a few sound-design levels that were set by
// numbers, not by ear (breath noise, key clicks, damper thumps, vibrato depth…).
// Every knob is 1.0 by default and is read as `level * TUNE.x`, so with the
// defaults the output is bit-identical to the plain constants. Only the A/B
// listening page (#tune) changes them, while auditioning; production playback,
// exports and the CLI never do. Preferred values found by ear get baked into
// the constants in code, not persisted here.

export const TUNE_DEFAULTS = {
  /** steady breath / air noise of sax, flute, whistle, shakuhachi and vox */
  breath: 1,
  /** tongued-onset burst: flute and whistle chiff, sax rasp, shakuhachi gust */
  chiff: 1,
  /** pick attack: pick bass edge, overdriven guitar and lead pick bend */
  pick: 1,
  /** key-off / finger thumps: Rhodes and Wurli damper, clavinet damper, upright finger knock */
  thump: 1,
  /** Rhodes / Wurli tine (reed) strike ping */
  tine: 1,
  /** organ key-contact click */
  keyClick: 1,
  /** slap bass fret click */
  fretClick: 1,
  /** pitch vibrato depth of the leads */
  vibrato: 1,
  /** kick drum beater click */
  kickClick: 1,
  /** closed and open hat brightness (filter corners) */
  hatBright: 1,
  /** snare wire (buzz) level against the shell */
  snareWires: 1,
  /** vinyl ticks / pops and fireplace crackles against their hiss and roar */
  crackle: 1,
  /** ocean bed: foam wash rushing up the sand */
  waveWash: 1,
}

export type TuneKey = keyof typeof TUNE_DEFAULTS

/** live knob values (read by the voices / kits / beds at render time) */
export const TUNE: Record<TuneKey, number> = { ...TUNE_DEFAULTS }

export const TUNE_KEYS = Object.keys(TUNE_DEFAULTS) as TuneKey[]

/** set some knobs (others back to default); auditioning only */
export function applyTuning(p: Partial<Record<TuneKey, number>> = {}) {
  for (const k of TUNE_KEYS) TUNE[k] = p[k] ?? TUNE_DEFAULTS[k]
}

/** cache-key suffix for generated buffers that depend on `keys`; '' when all are default */
export function tuneSig(keys: readonly TuneKey[]): string {
  let s = ''
  for (const k of keys) if (TUNE[k] !== TUNE_DEFAULTS[k]) s += `${k}=${TUNE[k]};`
  return s
}
