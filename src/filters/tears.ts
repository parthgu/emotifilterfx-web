import type { FaceGeometry, Point } from '../geometry.ts'

const DROPS_PER_EYE = 3
const CYCLE_SECONDS = 1.9

/**
 * Draws tears welling along both lower eyelids and running down the cheeks.
 * `level` (0 to 1) fades them in and out.
 */
export function drawTears(
  ctx: CanvasRenderingContext2D,
  face: FaceGeometry,
  level: number,
  timeSeconds: number,
): void {
  if (level <= 0) return

  const unit = face.eyeDistance
  const angle = Math.atan2(face.down.y, face.down.x) - Math.PI / 2

  ctx.save()
  face.lowerLids.forEach((lid, eyeIndex) => {
    const start = lid[Math.floor(lid.length / 2)]

    // Wet line along the lower eyelid.
    ctx.globalAlpha = level * 0.55
    ctx.strokeStyle = '#d9efff'
    ctx.lineWidth = unit * 0.016
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    lid.slice(2, -2).forEach((p, i) => {
      const x = p.x + face.down.x * unit * 0.015
      const y = p.y + face.down.y * unit * 0.015
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    })
    ctx.stroke()

    for (let i = 0; i < DROPS_PER_EYE; i++) {
      const progress =
        (timeSeconds / CYCLE_SECONDS + i / DROPS_PER_EYE + eyeIndex * 0.17) % 1
      // Drops start slowly and speed up, like a real tear.
      const travelled = unit * (0.07 + 1.35 * progress ** 1.7)
      const centre: Point = {
        x: start.x + face.down.x * travelled,
        y: start.y + face.down.y * travelled,
      }
      const swell = Math.min(1, progress * 5)
      const fade = progress > 0.75 ? (1 - progress) / 0.25 : 1
      const radius = unit * 0.05 * (0.45 + 0.55 * swell)

      // Thin wet trail from the eyelid down to the drop.
      const trail = ctx.createLinearGradient(start.x, start.y, centre.x, centre.y)
      trail.addColorStop(0, 'rgba(190, 228, 255, 0)')
      trail.addColorStop(1, 'rgba(205, 233, 255, 0.4)')
      ctx.globalAlpha = level * fade
      ctx.strokeStyle = trail
      ctx.lineWidth = radius * 0.45
      ctx.beginPath()
      ctx.moveTo(start.x, start.y)
      ctx.lineTo(centre.x, centre.y)
      ctx.stroke()

      drawDrop(ctx, centre, radius, angle, level * fade)
    }
  })
  ctx.restore()
}

/** A glossy teardrop whose round end sits at `centre` and whose tip trails behind. */
function drawDrop(
  ctx: CanvasRenderingContext2D,
  centre: Point,
  radius: number,
  angle: number,
  alpha: number,
): void {
  ctx.save()
  ctx.translate(centre.x, centre.y)
  ctx.rotate(angle)
  ctx.globalAlpha = alpha

  const body = ctx.createRadialGradient(
    -radius * 0.3, -radius * 0.1, radius * 0.1,
    0, 0, radius * 1.5,
  )
  body.addColorStop(0, '#e9f7ff')
  body.addColorStop(0.45, '#63b8ff')
  body.addColorStop(1, '#1d6fe0')

  ctx.beginPath()
  ctx.moveTo(0, -radius * 2.1)
  ctx.bezierCurveTo(radius * 0.35, -radius * 1.2, radius, -radius * 0.7, radius, 0)
  ctx.arc(0, 0, radius, 0, Math.PI)
  ctx.bezierCurveTo(-radius, -radius * 0.7, -radius * 0.35, -radius * 1.2, 0, -radius * 2.1)
  ctx.closePath()
  ctx.fillStyle = body
  ctx.fill()

  // Highlight.
  ctx.globalAlpha = alpha * 0.85
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.ellipse(-radius * 0.35, -radius * 0.25, radius * 0.18, radius * 0.38, 0.35, 0, Math.PI * 2)
  ctx.fill()

  ctx.restore()
}
