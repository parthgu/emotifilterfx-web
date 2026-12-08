import type { Classifications, NormalizedLandmark } from '@mediapipe/tasks-vision'
import { mouthDroop } from './geometry.ts'

/**
 * The expressions that have a filter, in priority order. When two qualify at
 * once the earlier one wins, and it can take over from a later one: a wink
 * usually comes with a smile, and a gasp often has a trace of one.
 */
export const EXPRESSIONS = ['wink', 'surprised', 'angry', 'happy', 'sad'] as const
export type Expression = (typeof EXPRESSIONS)[number]
export type Emotion = Expression | 'neutral'

export function isExpression(value: unknown): value is Expression {
  return (EXPRESSIONS as readonly unknown[]).includes(value)
}

/**
 * Expression measurements for one face. Scores run from 0 to 1. Where the
 * tracker gives one score per side, the two are averaged, except for the
 * eyelids, which a wink needs separately.
 */
export interface ExpressionScores {
  smile: number
  browInnerUp: number
  browOuterUp: number
  browDown: number
  eyeWide: number
  /** Eyelid closure. Left and right are the subject's own, not the picture's. */
  eyeBlinkLeft: number
  eyeBlinkRight: number
  jawOpen: number
  lowerLipPush: number
  mouthPress: number
  /** Mouth-corner droop; see `mouthDroop`. Roughly -0.1 (smile) to 0.08 (frown). */
  mouthDroop: number
  /**
   * Set when the values are changes from the person's own resting face rather
   * than raw measurements; see `fromRest` in calibration.ts.
   */
  fromRest?: true
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

/** 0 at or below `from`, 1 at or above `to`, and a straight line in between. */
const ramp = (value: number, from: number, to: number) => clamp01((value - from) / (to - from))

export function readScores(
  blendshapes: Classifications,
  landmarks: NormalizedLandmark[],
  width: number,
  height: number,
): ExpressionScores {
  const byName = new Map<string, number>()
  for (const category of blendshapes.categories) {
    byName.set(category.categoryName, category.score)
  }
  const get = (name: string) => byName.get(name) ?? 0
  const both = (name: string) => (get(`${name}Left`) + get(`${name}Right`)) / 2
  return {
    smile: both('mouthSmile'),
    browInnerUp: get('browInnerUp'),
    browOuterUp: both('browOuterUp'),
    browDown: both('browDown'),
    eyeWide: both('eyeWide'),
    eyeBlinkLeft: get('eyeBlinkLeft'),
    eyeBlinkRight: get('eyeBlinkRight'),
    jawOpen: get('jawOpen'),
    lowerLipPush: get('mouthShrugLower'),
    mouthPress: both('mouthPress'),
    mouthDroop: mouthDroop(landmarks, width, height),
  }
}

/** How happy the expression looks, 0 to 1. */
export function happyScore(s: ExpressionScores): number {
  return clamp01(s.smile)
}

// Brow-down scores between which a face goes from not scowling to scowling.
const BROW_DOWN_START = 0.3
const BROW_DOWN_FULL = 0.65

// The same two numbers for the angry rule when brow-down is measured from a
// person's own resting face. With the resting value taken off and what is
// left rescaled by `fromRest`, a clear scowl reads 0.2 to 0.6, so the numbers
// above, which switch steam on at 0.475, leave most scowls short of it or
// only just over. These switch it on at 0.35. That is as low as it goes
// before the passing frowns of ordinary talking set it off: on clips of
// sixteen people talking to a camera, two got steam at 0.35 and six at 0.3.
const BROW_DOWN_START_FROM_REST = 0.15
const BROW_DOWN_FULL_FROM_REST = 0.55

// Mouth droop at which a face starts to count as sad, and the extra droop
// that takes the score from 0 to 1. Set from a handful of test photos. The
// start has to sit above most people's resting droop, which costs sensitivity.
const DROOP_START = 0.012
const DROOP_RANGE = 0.045

// The same two numbers for droop measured from a person's own resting face.
// Their resting droop is already taken off, so the start only has to clear
// the tracker's jitter, and less droop is needed to count as sad: 0.018 over
// rest switches tears on, against 0.032 in all without a baseline.
const DROOP_START_FROM_REST = 0.004
const DROOP_RANGE_FROM_REST = 0.03

/**
 * How sad the expression looks, 0 to 1.
 *
 * The tracker's own frown scores stay near zero even for an exaggerated
 * frown, so the main signal is mouth-corner droop measured from the
 * landmarks. Raised inner brows and a pushed-up lower lip add to it; a smile
 * or an open jaw (surprise, talking) counts against it, and so do lowered
 * brows, which turn a downturned mouth into a scowl.
 */
export function sadScore(s: ExpressionScores): number {
  const droop = s.fromRest
    ? ramp(s.mouthDroop, DROOP_START_FROM_REST, DROOP_START_FROM_REST + DROOP_RANGE_FROM_REST)
    : clamp01((s.mouthDroop - DROOP_START) / DROOP_RANGE)
  const signs = droop + 0.35 * s.browInnerUp + 0.3 * s.lowerLipPush
  const against = 1.5 * s.smile + 0.5 * s.jawOpen + ramp(s.browDown, BROW_DOWN_START, BROW_DOWN_FULL)
  return clamp01(signs - against)
}

/**
 * How surprised the expression looks, 0 to 1: raised brows together with a
 * dropped jaw. Either one alone is not enough, because people raise their
 * brows while listening and open their mouths while talking or laughing.
 * Wide eyes add a little; the tracker's eye-wide scores are too small to
 * lean on. A smile counts against it so that a laugh stays happy.
 */
export function surprisedScore(s: ExpressionScores): number {
  const brows = ramp(0.4 * s.browInnerUp + 0.6 * s.browOuterUp, 0.15, 0.45)
  const jaw = ramp(s.jawOpen, 0.15, 0.4)
  return clamp01(Math.min(brows, jaw) * (1 + 0.5 * s.eyeWide) * (1 - 0.4 * s.smile))
}

/**
 * How much the face is winking, 0 to 1: one eyelid well down and clearly
 * further down than the other. A blink, a squint or the narrowed eyes of a
 * big smile move both lids together and do not count. On test photos a
 * winking eye read 0.4 to 0.7 and the open one 0.05 to 0.35.
 */
export function winkScore(s: ExpressionScores): number {
  const closed = Math.max(s.eyeBlinkLeft, s.eyeBlinkRight)
  const difference = Math.abs(s.eyeBlinkLeft - s.eyeBlinkRight)
  return Math.min(ramp(closed, 0.25, 0.45), ramp(difference, 0.15, 0.35))
}

/**
 * How angry the expression looks, 0 to 1: lowered brows, helped along by
 * pressed lips.
 *
 * The tracker's brow-down score also climbs when smiling (about 0.8 on a big
 * smile), so a smile cancels it, and so does a wink, which pulls a brow down
 * on its way. Its nose-sneer scores read zero on every test photo, snarls
 * included, and are not used.
 *
 * Brow-down is the only reading that follows a scowl. Distances between the
 * brow, eye and nose landmarks were tried as a second one, and ordinary head
 * movement set them off many times more often than it does brow-down. On
 * some faces brow-down stays flat through a clear scowl, and for those this
 * rule has nothing to go on.
 */
export function angryScore(s: ExpressionScores): number {
  const lowered = s.fromRest
    ? ramp(s.browDown, BROW_DOWN_START_FROM_REST, BROW_DOWN_FULL_FROM_REST)
    : ramp(s.browDown, BROW_DOWN_START, BROW_DOWN_FULL)
  const brows = lowered + 0.4 * s.mouthPress
  const noSmile = 1 - ramp(s.smile, 0.15, 0.4)
  return clamp01(brows * noSmile - winkScore(s))
}

export interface Rule {
  score: (s: ExpressionScores) => number
  // A filter switches on above `on` and stays on until the score drops below
  // `off`, which stops it flickering when a score hovers around one threshold.
  on: number
  off: number
  /** Seconds the score has to stay above `on` before the filter switches on. */
  hold: number
  /** Shortest time the filter stays on, so a brief expression still reads. */
  minSeconds: number
}

// Thresholds for the three newer expressions were set from a few dozen test
// photos and have not been tuned on live faces.
export const RULES: Readonly<Record<Expression, Rule>> = {
  happy: { score: happyScore, on: 0.5, off: 0.35, hold: 0, minSeconds: 0 },
  sad: { score: sadScore, on: 0.45, off: 0.3, hold: 0, minSeconds: 0 },
  surprised: { score: surprisedScore, on: 0.5, off: 0.3, hold: 0, minSeconds: 0 },
  // The short hold keeps a passing squint from counting.
  angry: { score: angryScore, on: 0.5, off: 0.3, hold: 0.1, minSeconds: 0 },
  // With the smoothing below, the hold means an eye has to stay shut for
  // about a quarter of a second, longer than an uneven blink lasts.
  wink: { score: winkScore, on: 0.5, off: 0.3, hold: 0.12, minSeconds: 0.9 },
}

const SMOOTHING_SECONDS = 0.15
const FADE_SECONDS = 0.3

const perExpression = (value: number): Record<Expression, number> => ({
  wink: value,
  surprised: value,
  angry: value,
  happy: value,
  sad: value,
})

/** Tracks one face's emotion over time, with smoothing and fade levels. */
export class EmotionTracker {
  /** Smoothed scores, 0 to 1. */
  readonly scores = perExpression(0)
  /** Fade levels the filters draw with, 0 (hidden) to 1 (fully shown). */
  readonly levels = perExpression(0)
  /** Seconds since each expression last switched on; filters time their entrance from it. */
  readonly ages = perExpression(0)
  emotion: Emotion = 'neutral'
  /** The eye the latest wink closed, as an index into `FaceGeometry.eyeCorners`. */
  winkEye: 0 | 1 = 1

  /** Seconds each smoothed score has spent above its `on` threshold. */
  private readonly held = perExpression(0)

  update(scores: ExpressionScores, dtSeconds: number, forced: Emotion | null): void {
    const blend = 1 - Math.exp(-dtSeconds / SMOOTHING_SECONDS)
    for (const expression of EXPRESSIONS) {
      const rule = RULES[expression]
      this.scores[expression] += (rule.score(scores) - this.scores[expression]) * blend
      this.held[expression] =
        this.scores[expression] > rule.on ? this.held[expression] + dtSeconds : 0
    }

    let next: Emotion = this.emotion
    if (forced) {
      next = forced
    } else {
      if (next !== 'neutral') {
        const rule = RULES[next]
        if (this.scores[next] < rule.off && this.ages[next] >= rule.minSeconds) next = 'neutral'
      }
      // The first expression in priority order whose score is over its
      // threshold takes over once it has held long enough, unless the current
      // one ranks above it. Later ones wait behind it meanwhile, so tears do
      // not flash up while a wink is still being confirmed.
      const leading = EXPRESSIONS.find((e) => this.held[e] > 0)
      if (
        leading &&
        this.held[leading] >= RULES[leading].hold &&
        (next === 'neutral' || EXPRESSIONS.indexOf(leading) < EXPRESSIONS.indexOf(next))
      ) {
        next = leading
      }
    }

    if (next !== this.emotion) {
      if (next !== 'neutral') this.ages[next] = 0
      this.emotion = next
    }

    // The tracker's "left" eye is landmark eye B, index 1 in the geometry.
    const lidDifference = scores.eyeBlinkLeft - scores.eyeBlinkRight
    if (Math.abs(lidDifference) > 0.15) this.winkEye = lidDifference > 0 ? 1 : 0

    const step = dtSeconds / FADE_SECONDS
    for (const expression of EXPRESSIONS) {
      this.ages[expression] += dtSeconds
      this.levels[expression] = clamp01(
        this.levels[expression] + (this.emotion === expression ? step : -step),
      )
    }
  }
}
