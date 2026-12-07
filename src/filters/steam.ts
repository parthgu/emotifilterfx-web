import type { FaceGeometry, Point } from '../geometry.ts'
import { hash, offset } from './shared.ts'

const PUFFS_PER_SIDE = 5
const CYCLE_SECONDS = 1.8

// A puff is a cluster of overlapping circles: [x, y, radius], in puff radii.
const LOBES: [number, number, number][] = [
  [0, 0, 1],
  [-0.72, 0.18, 0.62],
  [0.66, 0.24, 0.66],
  [-0.3, -0.58, 0.64],
  [0.42, -0.5, 0.56],
]

/**
 * Draws steam blowing out of both ears: puffs shoot sideways, then slow,
 * swell and rise as they thin out. `level` (0 to 1) fades them in and out.
 */
export function drawSteam(
  ctx: CanvasRenderingContext2D,
  face: FaceGeometry,
  level: number,
  timeSeconds: number,
): void {
  if (level <= 0) return

  const unit = face.eyeDistance
  ctx.save()
  face.ears.forEach((ear, side) => {
    // Ear A is on the first eye's side, so "outwards" there is against the eye line.
    const outward = side === 0 ? -1 : 1
    const turn = timeSeconds / CYCLE_SECONDS + side * 0.13

    // Oldest first, so each fresh puff is drawn over the thinning ones.
    for (let step = PUFFS_PER_SIDE - 1; step >= 0; step--) {
      const progress = (((turn % 1) + step) / PUFFS_PER_SIDE) % 1
      // Which puff this is, counted since the start, so its shape stays put as it travels.
      const seed = Math.floor(turn) - step + side * 31

      const out = 0.12 + 0.9 * (1 - (1 - progress) ** 2.4)
      const rise = 0.04 + 0.85 * progress ** 2.2
      const drift = 0.04 * Math.sin(progress * 8 + seed)
      const centre = offset(face, ear, outward * (out + drift), -rise)
      const radius = unit * (0.055 + 0.2 * progress ** 0.8)
      const fadeIn = Math.min(1, progress * 9)
      const fadeOut = progress > 0.5 ? (1 - progress) / 0.5 : 1

      drawPuff(ctx, centre, radius, seed, level * fadeIn * fadeOut * 0.95)
    }
  })
  ctx.restore()
}

/** A soft cloud of steam centred on `centre`, lit from the upper left. */
function drawPuff(
  ctx: CanvasRenderingContext2D,
  centre: Point,
  radius: number,
  seed: number,
  alpha: number,
): void {
  if (alpha <= 0) return

  ctx.save()
  ctx.translate(centre.x, centre.y)
  ctx.rotate(hash(seed) * Math.PI * 2)
  ctx.globalAlpha = alpha

  const shade = ctx.createRadialGradient(
    -radius * 0.35, -radius * 0.4, radius * 0.15,
    0, 0, radius * 1.7,
  )
  shade.addColorStop(0, '#ffffff')
  shade.addColorStop(0.55, '#f1f4f8')
  shade.addColorStop(1, '#c2cddb')

  // One path for all the lobes, so their overlaps do not show.
  ctx.beginPath()
  LOBES.forEach(([x, y, size], i) => {
    const lobe = radius * size * (0.88 + 0.24 * hash(seed + i * 7.3))
    ctx.moveTo(x * radius + lobe, y * radius)
    ctx.arc(x * radius, y * radius, lobe, 0, Math.PI * 2)
  })
  ctx.fillStyle = shade
  ctx.fill()

  ctx.restore()
}
