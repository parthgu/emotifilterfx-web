import type { EmotionTracker } from '../emotion.ts'
import type { FaceGeometry } from '../geometry.ts'
import { drawBurst } from './burst.ts'
import { drawHearts } from './hearts.ts'
import { drawRainbow } from './rainbow.ts'
import { drawSteam } from './steam.ts'
import { drawTears } from './tears.ts'
import { drawTwinkle } from './twinkle.ts'

/** Draws every filter for one face, each at its own fade level. */
export function drawFilters(
  ctx: CanvasRenderingContext2D,
  face: FaceGeometry,
  tracker: EmotionTracker,
  timeSeconds: number,
  frameHeight: number,
): void {
  const { levels, ages } = tracker
  drawRainbow(ctx, face, levels.happy, timeSeconds, frameHeight)
  drawTears(ctx, face, levels.sad, timeSeconds)
  drawSteam(ctx, face, levels.angry, timeSeconds)
  drawBurst(ctx, face, levels.surprised, ages.surprised)
  drawTwinkle(ctx, face, levels.wink, ages.wink, tracker.winkEye)
  drawHearts(ctx, face, levels.kiss, ages.kiss)
}
