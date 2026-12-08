import type { ExpressionScores } from './emotion.ts'
import { readStored } from './storage.ts'

/**
 * Calibration: a person's resting face, and judging expressions against it.
 *
 * Resting faces differ. Some mouths turn down at rest, some brows sit low,
 * and the tracker scores a faint habitual smile as a clear one. A baseline is
 * the average of every expression measurement while the person holds a
 * relaxed face. With one stored, each measurement is replaced by its change
 * from that resting value before the rules in emotion.ts see it.
 *
 * There is one baseline per browser, used for every face in the picture.
 */

type Measure = Exclude<keyof ExpressionScores, 'fromRest'>

/** The resting value of every expression measurement. */
export type Baseline = Readonly<Record<Measure, number>>

// How each measurement is compared with its resting value. A 'score' runs
// from 0 to 1 and is rescaled so that rest reads 0 and the top still reads 1.
// An 'offset' is a signed distance and the resting value is taken off.
const KINDS: Record<Measure, 'score' | 'offset'> = {
  smile: 'score',
  browInnerUp: 'score',
  browOuterUp: 'score',
  browDown: 'score',
  eyeWide: 'score',
  eyeBlinkLeft: 'score',
  eyeBlinkRight: 'score',
  jawOpen: 'score',
  lowerLipPush: 'score',
  mouthPress: 'score',
  mouthDroop: 'offset',
  mouthPucker: 'score',
  mouthFunnel: 'score',
  mouthWidth: 'offset',
  lipFullness: 'offset',
}

const MEASURES = Object.keys(KINDS) as Measure[]

// A score that rests near the top of its range has little room left to rise.
// The room is never taken to be smaller than this, so that tracker jitter on
// such a score is not stretched into a full expression.
const MIN_HEADROOM = 0.25

/**
 * The same measurements as changes from a resting face.
 *
 * A score is rescaled rather than just reduced: someone whose brows rest at
 * 0.35 and reach 0.8 in a scowl goes from 0 to 0.69, not 0 to 0.45, so the
 * thresholds in emotion.ts stay within reach. Values at or below rest read 0.
 */
export function fromRest(scores: ExpressionScores, rest: Baseline): ExpressionScores {
  const result = { ...scores, fromRest: true as const }
  for (const measure of MEASURES) {
    const change = scores[measure] - rest[measure]
    result[measure] =
      KINDS[measure] === 'offset'
        ? change
        : Math.min(1, Math.max(0, change / Math.max(MIN_HEADROOM, 1 - rest[measure])))
  }
  return result
}

/** Seconds after starting before measuring begins, to let the face settle. */
export const SETTLE_SECONDS = 0.5
/** Seconds the resting face is averaged over. */
export const MEASURE_SECONDS = 2

/** Averages the measurements of a face held still, to make a baseline. */
export class BaselineSampler {
  private elapsed = 0
  private measured = 0
  private readonly sums = Object.fromEntries(MEASURES.map((m) => [m, 0])) as Record<
    Measure,
    number
  >

  /** Adds what the tracker saw for the last `dtSeconds`. */
  add(scores: ExpressionScores, dtSeconds: number): void {
    this.elapsed += dtSeconds
    // Each reading counts for the time it was on screen.
    const counted = Math.min(dtSeconds, this.elapsed - SETTLE_SECONDS, MEASURE_SECONDS - this.measured)
    if (counted <= 0) return
    this.measured += counted
    for (const measure of MEASURES) this.sums[measure] += scores[measure] * counted
  }

  /** How far along it is, 0 to 1, settling time included. */
  get progress(): number {
    return Math.min(1, this.elapsed / (SETTLE_SECONDS + MEASURE_SECONDS))
  }

  get done(): boolean {
    return this.measured >= MEASURE_SECONDS
  }

  /** The average so far. Only meaningful once `done`. */
  baseline(): Baseline {
    const time = this.measured || 1
    return Object.fromEntries(MEASURES.map((m) => [m, this.sums[m] / time])) as Record<
      Measure,
      number
    >
  }
}

const STORAGE_KEY = 'facey.baseline'
// Version 2 added the measurements behind kiss. A version 1
// baseline has no resting values for them. It is not patched up with guesses,
// because rules given a mix of measured and assumed rest would be wrong with
// nothing to show for it. It is treated as no baseline, so the camera asks
// for a new one; see `baselineOutdated`.
const STORAGE_VERSION = 2

function isBaseline(value: unknown): value is Baseline {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return MEASURES.every((measure) => {
    const number = record[measure]
    if (typeof number !== 'number' || !Number.isFinite(number)) return false
    return KINDS[measure] === 'offset' ? Math.abs(number) <= 1 : number >= 0 && number <= 1
  })
}

/**
 * The baseline remembered in this browser, or null if there is none, it
 * cannot be read, or it is not in a form this version understands.
 */
export function loadBaseline(): Baseline | null {
  try {
    const stored = JSON.parse(readStored(STORAGE_KEY) ?? 'null') as unknown
    if (typeof stored !== 'object' || stored === null) return null
    const { version, rest } = stored as { version?: unknown; rest?: unknown }
    return version === STORAGE_VERSION && isBaseline(rest) ? rest : null
  } catch {
    // Storage is blocked or holds something else. Carry on without a baseline.
    return null
  }
}

/**
 * True when this browser holds a baseline that `loadBaseline` turns down: one
 * measured before the app read all of today's measurements. The person has
 * calibrated before and needs to do it once more.
 */
export function baselineOutdated(): boolean {
  try {
    const stored = JSON.parse(readStored(STORAGE_KEY) ?? 'null') as unknown
    if (typeof stored !== 'object' || stored === null) return false
    const { version, rest } = stored as { version?: unknown; rest?: unknown }
    if (typeof rest !== 'object' || rest === null) return false
    return !(version === STORAGE_VERSION && isBaseline(rest))
  } catch {
    return false
  }
}

/** Remembers the baseline in this browser. Returns false if it could not be stored. */
export function saveBaseline(rest: Baseline): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, rest }))
    return true
  } catch {
    return false
  }
}

/** Forgets the remembered baseline. */
export function clearBaseline(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Nothing was stored if storage is unavailable.
  }
}
