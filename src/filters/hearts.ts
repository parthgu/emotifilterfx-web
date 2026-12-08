import type { FaceGeometry, Point } from '../geometry.ts'
import { hash, offset, pop } from './shared.ts'

const HEARTS = 6
const CYCLE_SECONDS = 2.4

/**
 * Draws hearts floating up from the lips: each leaves the mouth small, swells
 * as it rises, and curves out past the cheek so that it does not cross the
 * eyes, then thins out beside the forehead. The first one leaves when the
 * kiss starts (`ageSeconds` counts from then) and they keep coming while it
 * is held. `level` (0 to 1) fades them in and out.
 */
export function drawHearts(
  ctx: CanvasRenderingContext2D,
  face: FaceGeometry,
  level: number,
  ageSeconds: number,
): void {
  if (level <= 0) return

  const unit = face.eyeDistance
  const lips = face.upperLip[Math.floor(face.upperLip.length / 2)]
  const upright = Math.atan2(face.down.y, face.down.x) - Math.PI / 2

  ctx.save()
  ctx.lineJoin = 'round'
  // Oldest first, so each fresh heart is drawn over the fading ones.
  for (let step = HEARTS - 1; step >= 0; step--) {
    const turn = ageSeconds / CYCLE_SECONDS - step / HEARTS
    if (turn < 0) continue
    const progress = turn % 1
    // Which heart this is, counted since the start, so its path stays put as it rises.
    const seed = Math.floor(turn) * HEARTS + step

    // Hearts take turns to go left and right, swinging wide early on.
    const side = seed % 2 === 0 ? 1 : -1
    const lean = side * (0.55 + 0.35 * hash(seed)) * (1 - (1 - progress) ** 2.2)
    const sway = 0.06 * Math.sin(progress * 7 + seed * 1.7) * Math.min(1, progress * 3)
    const rise = 0.02 + (1.35 + 0.35 * hash(seed + 30)) * progress ** 1.25
    const centre = offset(face, lips, lean + sway, -rise)

    const size =
      unit * (0.1 + 0.2 * progress ** 0.7) * (0.85 + 0.3 * hash(seed + 60)) * pop(progress * 7)
    const fadeOut = progress > 0.65 ? (1 - progress) / 0.35 : 1
    const tilt = upright + side * (0.1 + 0.2 * Math.sin(progress * 5 + seed))
    drawHeart(ctx, centre, size, tilt, level * fadeOut)
  }
  ctx.restore()
}

/** A glossy heart `size` across, centred on `centre`. */
function drawHeart(
  ctx: CanvasRenderingContext2D,
  centre: Point,
  size: number,
  rotation: number,
  alpha: number,
): void {
  if (size <= 0 || alpha <= 0) return

  const r = size / 2
  ctx.save()
  ctx.translate(centre.x, centre.y)
  ctx.rotate(rotation)
  ctx.globalAlpha = alpha

  const body = ctx.createRadialGradient(-r * 0.35, -r * 0.45, r * 0.1, 0, 0, r * 1.5)
  body.addColorStop(0, '#ffc2d8')
  body.addColorStop(0.4, '#ff5c93')
  body.addColorStop(1, '#e3245f')

  // From the notch at the top, round the right lobe to the point, and back up the left.
  ctx.beginPath()
  ctx.moveTo(0, -r * 0.5)
  ctx.bezierCurveTo(r * 0.3, -r * 1.15, r * 1.15, -r * 0.95, r * 1.05, -r * 0.2)
  ctx.bezierCurveTo(r * 0.98, r * 0.35, r * 0.4, r * 0.7, 0, r * 1.02)
  ctx.bezierCurveTo(-r * 0.4, r * 0.7, -r * 0.98, r * 0.35, -r * 1.05, -r * 0.2)
  ctx.bezierCurveTo(-r * 1.15, -r * 0.95, -r * 0.3, -r * 1.15, 0, -r * 0.5)
  ctx.closePath()
  ctx.fillStyle = body
  ctx.fill()
  ctx.strokeStyle = 'rgba(168, 16, 70, 0.5)'
  ctx.lineWidth = Math.max(1, size * 0.045)
  ctx.stroke()

  // Highlight on the upper left lobe.
  ctx.globalAlpha = alpha * 0.8
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.ellipse(-r * 0.5, -r * 0.42, r * 0.13, r * 0.24, 0.7, 0, Math.PI * 2)
  ctx.fill()

  ctx.restore()
}
