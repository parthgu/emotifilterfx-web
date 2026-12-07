import type { FaceGeometry, Point } from '../geometry.ts'
import { drawSparkle, hash, offset, pop } from './shared.ts'

const SPARKS = 6
const CYCLE_SECONDS = 0.9

/**
 * Draws a burst of sparkles beside the winking eye: one star that pops and
 * pulses, and smaller ones that fly outwards and fade. The burst starts when
 * the wink does (`ageSeconds` counts from then) and repeats while it is held.
 * `eye` is an index into `face.eyeCorners`. `level` (0 to 1) fades it all.
 */
export function drawTwinkle(
  ctx: CanvasRenderingContext2D,
  face: FaceGeometry,
  level: number,
  ageSeconds: number,
  eye: 0 | 1,
): void {
  if (level <= 0) return

  const unit = face.eyeDistance
  // Away from the nose: against the eye line for the first eye, along it for the second.
  const outward = eye === 0 ? -1 : 1
  const origin = offset(face, face.eyeCorners[eye], outward * 0.46, -0.2)
  const tilt = Math.atan2(face.across.y, face.across.x)

  ctx.save()
  ctx.lineJoin = 'round'

  for (let i = 0; i < SPARKS; i++) {
    // Each spark sets off a moment after the one before it.
    const turn = ageSeconds / CYCLE_SECONDS - i * 0.06
    if (turn < 0) continue
    const progress = turn % 1
    const seed = i + Math.floor(turn) * 13

    // A fan that opens outwards and upwards from the eye.
    const angle = -1.35 + (2.1 * (i + hash(seed))) / SPARKS
    const distance = 0.2 + (0.45 + 0.25 * hash(seed + 40)) * (1 - (1 - progress) ** 2.4)
    const centre = offset(
      face,
      origin,
      outward * Math.cos(angle) * distance,
      Math.sin(angle) * distance,
    )
    const size = unit * (0.06 + 0.05 * hash(seed + 80)) * Math.sin(Math.PI * progress) ** 0.5
    const spin = tilt + (hash(seed + 120) - 0.5) * 1.2 + progress * 1.5
    drawStar(ctx, centre, size, spin, level * Math.min(1, (1 - progress) * 4))
  }

  // The main star, drawn last so the sparks seem to come from behind it.
  const pulse = 0.86 + 0.14 * Math.cos((ageSeconds / CYCLE_SECONDS) * Math.PI * 2)
  const size = unit * 0.19 * pop(ageSeconds / 0.28) * pulse
  drawStar(ctx, origin, size, tilt + 0.12 * Math.sin(ageSeconds * 5), level)

  ctx.restore()
}

/** A warm four-pointed star with a bright middle. */
function drawStar(
  ctx: CanvasRenderingContext2D,
  centre: Point,
  size: number,
  rotation: number,
  alpha: number,
): void {
  if (size <= 0 || alpha <= 0) return

  const glow = ctx.createRadialGradient(centre.x, centre.y, 0, centre.x, centre.y, size)
  glow.addColorStop(0, '#ffffff')
  glow.addColorStop(0.3, '#fff6c4')
  glow.addColorStop(1, '#ffc81f')

  ctx.globalAlpha = alpha
  ctx.fillStyle = glow
  drawSparkle(ctx, centre.x, centre.y, size, rotation)
  // The star's outline is still the current path.
  ctx.strokeStyle = 'rgba(204, 122, 0, 0.55)'
  ctx.lineWidth = Math.max(1, size * 0.07)
  ctx.stroke()
}
