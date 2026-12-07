import type { FaceGeometry, Point } from '../geometry.ts'

/** Stable pseudo-random number in [0, 1) for a given seed. */
export function hash(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

/**
 * The point `across` eye-distances along the eye line and `down` eye-distances
 * towards the chin from `origin`, so that shapes placed with it follow head tilt.
 */
export function offset(face: FaceGeometry, origin: Point, across: number, down: number): Point {
  const unit = face.eyeDistance
  return {
    x: origin.x + (face.across.x * across + face.down.x * down) * unit,
    y: origin.y + (face.across.y * across + face.down.y * down) * unit,
  }
}

/** Eases from 0 to 1, overshooting a little before settling: a "pop". */
export function pop(progress: number): number {
  const t = Math.min(1, Math.max(0, progress)) - 1
  return 1 + 2.7 * t ** 3 + 1.7 * t ** 2
}

/** Traces and fills a four-pointed star centred on (x, y). */
export function drawSparkle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  rotation = 0,
): void {
  const waist = size * 0.22
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rotation)
  ctx.beginPath()
  ctx.moveTo(0, -size)
  ctx.quadraticCurveTo(waist, -waist, size, 0)
  ctx.quadraticCurveTo(waist, waist, 0, size)
  ctx.quadraticCurveTo(-waist, waist, -size, 0)
  ctx.quadraticCurveTo(-waist, -waist, 0, -size)
  ctx.restore()
  ctx.fill()
}
