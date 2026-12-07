import type { Classifications, NormalizedLandmark } from '@mediapipe/tasks-vision'
import { mouthDroop } from './geometry.ts'

export type Emotion = 'happy' | 'sad' | 'neutral'

/** Expression measurements for one face. Scores run from 0 to 1. */
export interface ExpressionScores {
  smile: number
  browInnerUp: number
  lowerLipPush: number
  jawOpen: number
  /** Mouth-corner droop; see `mouthDroop`. Roughly -0.1 (smile) to 0.08 (frown). */
  mouthDroop: number
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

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
  return {
    smile: (get('mouthSmileLeft') + get('mouthSmileRight')) / 2,
    browInnerUp: get('browInnerUp'),
    lowerLipPush: get('mouthShrugLower'),
    jawOpen: get('jawOpen'),
    mouthDroop: mouthDroop(landmarks, width, height),
  }
}

/** How happy the expression looks, 0 to 1. */
export function happyScore(s: ExpressionScores): number {
  return clamp01(s.smile)
}

// Mouth droop at which a face starts to count as sad, and the extra droop
// that takes the score from 0 to 1. Set from a handful of test photos; a
// per-person calibration step would replace these.
const DROOP_START = 0.012
const DROOP_RANGE = 0.045

/**
 * How sad the expression looks, 0 to 1.
 *
 * The tracker's own frown scores stay near zero even for an exaggerated
 * frown, so the main signal is mouth-corner droop measured from the
 * landmarks. Raised inner brows and a pushed-up lower lip add to it; a smile
 * or an open jaw (surprise, talking) counts against it.
 */
export function sadScore(s: ExpressionScores): number {
  const droop = clamp01((s.mouthDroop - DROOP_START) / DROOP_RANGE)
  const signs = droop + 0.35 * s.browInnerUp + 0.3 * s.lowerLipPush
  return clamp01(signs - 1.5 * s.smile - 0.5 * s.jawOpen)
}

// A filter switches on above ON and stays on until the score drops below OFF,
// which stops it flickering when a score hovers around one threshold.
const HAPPY_ON = 0.5
const HAPPY_OFF = 0.35
const SAD_ON = 0.45
const SAD_OFF = 0.3

const SMOOTHING_SECONDS = 0.15
const FADE_SECONDS = 0.3

/** Tracks one face's emotion over time, with smoothing and fade levels. */
export class EmotionTracker {
  /** Smoothed scores, 0 to 1. */
  happy = 0
  sad = 0
  /** Fade levels the filters draw with, 0 (hidden) to 1 (fully shown). */
  happyLevel = 0
  sadLevel = 0
  emotion: Emotion = 'neutral'

  update(scores: ExpressionScores, dtSeconds: number, forced: Emotion | null): void {
    const blend = 1 - Math.exp(-dtSeconds / SMOOTHING_SECONDS)
    this.happy += (happyScore(scores) - this.happy) * blend
    this.sad += (sadScore(scores) - this.sad) * blend

    if (forced) {
      this.emotion = forced
    } else if (this.emotion === 'happy') {
      if (this.happy < HAPPY_OFF) this.emotion = 'neutral'
    } else if (this.emotion === 'sad') {
      if (this.sad < SAD_OFF) this.emotion = 'neutral'
    }
    if (!forced && this.emotion === 'neutral') {
      if (this.happy > HAPPY_ON) this.emotion = 'happy'
      else if (this.sad > SAD_ON) this.emotion = 'sad'
    }

    const step = dtSeconds / FADE_SECONDS
    this.happyLevel = clamp01(this.happyLevel + (this.emotion === 'happy' ? step : -step))
    this.sadLevel = clamp01(this.sadLevel + (this.emotion === 'sad' ? step : -step))
  }
}
