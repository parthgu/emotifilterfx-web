import type { FaceGeometry } from '../geometry.ts'
import { hash, offset, pop } from './shared.ts'

const MARKS = 9
/** Half the arc the marks cover, measured from straight above the head. */
const ARC = 1.95
// The ring the marks sit on, in eye-distances from the middle of the face:
// just clear of the ears at the sides and of the hair on top.
const RING_ACROSS = 1.18
const RING_UP = 1.62
const POP_SECONDS = 0.3

/**
 * Draws short marks radiating around the head, like the lines a cartoonist
 * puts round a startled face. They shoot out with a pop when the expression
 * starts (`ageSeconds` counts from then) and keep twitching while it lasts.
 * `level` (0 to 1) fades them in and out.
 */
export function drawBurst(
  ctx: CanvasRenderingContext2D,
  face: FaceGeometry,
  level: number,
  ageSeconds: number,
): void {
  if (level <= 0) return

  const unit = face.eyeDistance
  const middle = offset(face, face.centre, 0, -0.08)

  ctx.save()
  ctx.globalAlpha = Math.min(1, level * 1.5)
  ctx.lineJoin = 'round'
  ctx.lineWidth = unit * 0.014
  ctx.strokeStyle = 'rgba(190, 92, 0, 0.6)'

  for (let i = 0; i < MARKS; i++) {
    const spread = (i / (MARKS - 1)) * 2 - 1
    const angle = spread * ARC + (hash(i) - 0.5) * 0.12
    const long = i % 2 === 0

    // The top marks leave first and the pop ripples down both sides.
    const entrance = pop((ageSeconds - Math.abs(spread) * 0.07) / POP_SECONDS)
    if (entrance <= 0) continue
    // Afterwards long and short marks take turns to jump outwards.
    const beat = (ageSeconds * 1.5 + (long ? 0 : 0.5)) % 1
    const kick = ageSeconds > POP_SECONDS ? (1 - beat) ** 2 : 0

    const base = offset(
      face,
      middle,
      Math.sin(angle) * RING_ACROSS,
      -Math.cos(angle) * RING_UP,
    )
    const dx = base.x - middle.x
    const dy = base.y - middle.y
    const reach = Math.hypot(dx, dy) || 1
    const push = unit * ((entrance - 1) * 0.35 + kick * 0.07)
    const length =
      unit * (long ? 0.44 : 0.27) * (0.9 + 0.2 * hash(i + 20)) * entrance * (1 + 0.15 * kick)
    const halfWidth = unit * (long ? 0.044 : 0.036) * (0.6 + 0.4 * level)

    ctx.save()
    ctx.translate(base.x + (dx / reach) * push, base.y + (dy / reach) * push)
    ctx.rotate(Math.atan2(dy, dx))
    drawMark(ctx, length, Math.min(halfWidth, length / 2))
    ctx.restore()
  }
  ctx.restore()
}

/**
 * One mark along the x axis: a point at the origin, nearest the head,
 * widening to a round end `length` away.
 */
function drawMark(ctx: CanvasRenderingContext2D, length: number, halfWidth: number): void {
  const fill = ctx.createLinearGradient(0, 0, length, 0)
  fill.addColorStop(0, '#fff7c9')
  fill.addColorStop(0.5, '#ffd60a')
  fill.addColorStop(1, '#ff9f0a')

  const cap = length - halfWidth
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.bezierCurveTo(length * 0.3, -halfWidth * 0.25, length * 0.55, -halfWidth, cap, -halfWidth)
  ctx.arc(cap, 0, halfWidth, -Math.PI / 2, Math.PI / 2)
  ctx.bezierCurveTo(length * 0.55, halfWidth, length * 0.3, halfWidth * 0.25, 0, 0)
  ctx.closePath()
  ctx.stroke()
  ctx.fillStyle = fill
  ctx.fill()
}
