import type { FaceGeometry } from '../geometry.ts'

const STRIPES = ['#ff3b3b', '#ff9a1f', '#ffe433', '#3ddc5a', '#27c4f5', '#3d6bff', '#9b4dff']
const SPARKLES = 9

/** Stable pseudo-random number in [0, 1) for a given seed. */
function hash(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

/**
 * Draws a rainbow pouring out of the mouth and down the frame.
 * `level` (0 to 1) fades it in and makes it grow downwards.
 */
export function drawRainbow(
  ctx: CanvasRenderingContext2D,
  face: FaceGeometry,
  level: number,
  timeSeconds: number,
  frameHeight: number,
): void {
  if (level <= 0) return

  const lip = face.upperLip
  const left = lip[0]
  const right = lip[lip.length - 1]
  const unit = face.eyeDistance
  const top = Math.min(...lip.map((p) => p.y))
  const centreX = (left.x + right.x) / 2
  const fullLength = frameHeight - top
  const grown = 1 - (1 - level) ** 3
  const bottom = top + fullLength * grown

  // Horizontal sway of the stream at height y; it starts still at the lips.
  const sway = (y: number) => {
    const depth = y - top
    const amplitude = Math.min(1, depth / (unit * 1.2)) * unit * 0.05
    return amplitude * Math.sin(depth / (unit * 0.3) - timeSeconds * 5)
  }
  const widthAt = (y: number) => {
    const depth = Math.min(1, (y - top) / (unit * 2))
    return face.mouthWidth * (0.92 + 0.2 * depth)
  }

  ctx.save()
  ctx.globalAlpha = Math.min(1, level * 1.5)

  // Clip to "inside the mouth and everything below it", so the stream follows
  // the lip line at the top and hides behind the mouth corners.
  const spread = unit * 0.3
  ctx.beginPath()
  ctx.moveTo(left.x, left.y)
  for (const p of lip) ctx.lineTo(p.x, p.y)
  ctx.lineTo(right.x + spread, bottom)
  ctx.lineTo(left.x - spread, bottom)
  ctx.closePath()
  ctx.clip()

  const stepY = Math.max(4, unit * 0.06)
  for (let i = 0; i < STRIPES.length; i++) {
    const from = i / STRIPES.length - 0.5
    const to = (i + 1) / STRIPES.length - 0.5
    ctx.beginPath()
    for (let y = top; y <= bottom + stepY; y += stepY) {
      const x = centreX + sway(y) + from * widthAt(y)
      if (y === top) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    for (let y = bottom + stepY; y >= top; y -= stepY) {
      // Half a pixel of overlap hides seams between neighbouring stripes.
      ctx.lineTo(centreX + sway(y) + to * widthAt(y) + 0.5, y)
    }
    ctx.closePath()
    ctx.fillStyle = STRIPES[i]
    ctx.fill()
  }

  // Sparkles drifting down with the flow.
  ctx.fillStyle = '#ffffff'
  for (let i = 0; i < SPARKLES; i++) {
    const progress = (timeSeconds * (0.25 + 0.2 * hash(i)) + hash(i + 50)) % 1
    const y = top + unit * 0.2 + progress * fullLength
    if (y > bottom) continue
    const x = centreX + sway(y) + (hash(i + 100) - 0.5) * widthAt(y) * 0.8
    const twinkle = 0.5 + 0.5 * Math.sin(timeSeconds * 7 + i * 2.1)
    const size = unit * (0.035 + 0.045 * hash(i + 150)) * (0.5 + 0.5 * twinkle)
    ctx.globalAlpha = Math.min(1, level * 1.5) * (0.4 + 0.6 * twinkle)
    drawSparkle(ctx, x, y, size)
  }

  ctx.restore()
}

/** A four-pointed star centred on (x, y). */
function drawSparkle(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  const waist = size * 0.22
  ctx.beginPath()
  ctx.moveTo(x, y - size)
  ctx.quadraticCurveTo(x + waist, y - waist, x + size, y)
  ctx.quadraticCurveTo(x + waist, y + waist, x, y + size)
  ctx.quadraticCurveTo(x - waist, y + waist, x - size, y)
  ctx.quadraticCurveTo(x - waist, y - waist, x, y - size)
  ctx.fill()
}
