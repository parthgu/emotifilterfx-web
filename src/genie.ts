/**
 * The genie effect: the way a macOS window pours into the Dock. The picture's
 * two sides bend along S-shaped curves that end at the target, its bottom edge
 * is pulled down into the narrow end first, and the rest follows it down.
 *
 * That warp only ever moves a pixel sideways within its row, and moves rows up
 * or down as a whole. So drawing the picture one device-pixel row at a time,
 * each row stretched between the two curves, is the warp itself and not an
 * approximation of it. CSS transforms cannot do this; a canvas can.
 */

export interface Flight {
  /** The picture to send off. It is not changed. */
  image: HTMLCanvasElement
  /** Where the picture is on screen now, and how round its corners are there. */
  from: DOMRect
  fromRadius: number
  /** Where it lands, and how round the corners are there. */
  to: DOMRect
  toRadius: number
  /** Milliseconds from start to landing. */
  duration?: number
  /**
   * How much white to lay over the picture, from 0 to 1, asked for on every
   * frame. A photo leaves while the shutter flash over it is still fading,
   * and this lets the departing copy carry the rest of that flash with it.
   */
  veil?: () => number
}

const DURATION = 460

// How the time is shared out, as fractions of the whole flight. The sides
// finish bending first, the bottom edge reaches the target next, and the top
// edge sets off a little late and arrives last.
const BEND_END = 0.4
const PULL_END = 0.6
const SLIDE_START = 0.08

// No more rows than this are drawn per frame. A taller picture is drawn in
// rows two or more device pixels high.
const MAX_ROWS = 1100

/** Device pixels per CSS pixel to draw at. More than 2 costs time and shows nothing. */
const MAX_DENSITY = 2

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
const lerp = (from: number, to: number, amount: number) => from + (to - from) * amount
const easeInOut = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * t)
const easeIn = (t: number) => t * t
// Under way from the first frame, so the picture is seen to move as soon as
// the shutter is pressed.
const easeOut = (t: number) => 1 - (1 - t) * (1 - t)

/**
 * True when the target is far enough below the top of the picture for the
 * effect to have somewhere to pour to. The stack sits in the bottom corner of
 * the window, so this only fails in a very short window.
 */
export function canFly(from: DOMRect, to: DOMRect): boolean {
  return from.width > 8 && from.height > 8 && to.width > 0 && to.height > 0 && to.top - from.top > 48
}

/**
 * Half-size copies of the picture, each made from the one before. A row that
 * is being squeezed into a few pixels is drawn from a copy near that size,
 * which keeps the picture from sparkling as it shrinks.
 */
function shrunkCopies(image: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement[] {
  const copies: HTMLCanvasElement[] = []
  let source: HTMLCanvasElement = image
  for (let level = 0; level < 5; level++) {
    const copy = document.createElement('canvas')
    copy.width = Math.max(1, Math.round(width / 2 ** level))
    copy.height = Math.max(1, Math.round(height / 2 ** level))
    copy.getContext('2d')!.drawImage(source, 0, 0, copy.width, copy.height)
    copies.push(copy)
    source = copy
    if (Math.min(copy.width, copy.height) < 48) break
  }
  return copies
}

/**
 * Sends `image` from one place on screen to another with the genie effect,
 * drawn on a canvas laid over the page. Resolves when it has landed and the
 * canvas is gone. Check `canFly` first.
 */
export function fly(flight: Flight): Promise<void> {
  const { from, to } = flight
  const duration = flight.duration ?? DURATION
  const density = Math.min(MAX_DENSITY, window.devicePixelRatio || 1)

  // The canvas covers only the part of the window the picture passes through.
  const boxLeft = Math.floor(Math.min(from.left, to.left)) - 2
  const boxTop = Math.floor(Math.min(from.top, to.top)) - 2
  const boxRight = Math.ceil(Math.max(from.right, to.right)) + 2
  const boxBottom = Math.ceil(Math.max(from.bottom, to.bottom)) + 2

  const canvas = document.createElement('canvas')
  canvas.className = 'genie'
  canvas.width = Math.round((boxRight - boxLeft) * density)
  canvas.height = Math.round((boxBottom - boxTop) * density)
  canvas.style.left = `${boxLeft}px`
  canvas.style.top = `${boxTop}px`
  canvas.style.width = `${boxRight - boxLeft}px`
  canvas.style.height = `${boxBottom - boxTop}px`
  canvas.setAttribute('aria-hidden', 'true')
  const ctx = canvas.getContext('2d')!

  // The picture, no sharper than it is shown, and smaller copies of it.
  const scale = Math.min(1, (from.width * density) / flight.image.width)
  const width = Math.max(1, Math.round(flight.image.width * scale))
  const height = Math.max(1, Math.round(flight.image.height * scale))
  const copies = shrunkCopies(flight.image, width, height)

  // The target is usually a different shape from the picture. By the end only
  // the middle of the picture is drawn, cut to the target's shape, so that it
  // lands looking like the thumbnail that takes its place.
  const targetRatio = to.width / to.height
  const cutX = Math.max(0, (width - height * targetRatio) / 2)
  const cutY = Math.max(0, (height - width / targetRatio) / 2)

  // The sides run straight down the picture at first and bend towards the
  // target as `bend` goes from 0 to 1. `sway` is 0 at the picture's top edge
  // and 1 from the target's top edge down.
  const curveSpan = to.top - from.top
  const sway = (y: number) => easeInOut(clamp01((y - from.top) / curveSpan))

  function draw(t: number): void {
    const bend = easeOut(clamp01(t / BEND_END))
    const pull = easeInOut(clamp01(t / PULL_END))
    const slide = easeIn(clamp01((t - SLIDE_START) / (1 - SLIDE_START)))
    const cut = easeInOut(clamp01((t - 0.35) / 0.65))

    const top = lerp(from.top, to.top, slide)
    const bottom = lerp(from.bottom, to.bottom, pull)
    const tall = bottom - top
    const leftAt = (amount: number) => lerp(from.left, to.left, amount * bend)
    const rightAt = (amount: number) => lerp(from.right, to.right, amount * bend)

    // The part of the picture being drawn, in its own pixels.
    const partX = cutX * cut
    const partY = cutY * cut
    const partWidth = width - 2 * partX
    const partHeight = height - 2 * partY

    ctx.setTransform(density, 0, 0, density, -boxLeft * density, -boxTop * density)
    ctx.clearRect(boxLeft, boxTop, boxRight - boxLeft, boxBottom - boxTop)
    if (tall <= 0) return

    // The outline: a rectangle with round corners, bent the same way as the
    // picture. Drawing inside it gives smooth edges and corners; the rows by
    // themselves would leave small steps where the curve runs nearly flat.
    const point = (u: number, v: number) => {
      const y = top + v * tall
      const amount = sway(y)
      const left = leftAt(amount)
      ctx.lineTo(left + u * (rightAt(amount) - left), y)
    }
    const radius = lerp(flight.fromRadius, flight.toRadius, t)
    const topWidth = rightAt(sway(top)) - leftAt(sway(top))
    const bottomWidth = rightAt(sway(bottom)) - leftAt(sway(bottom))
    const cornerV = Math.min(0.5, radius / tall)
    const topU = Math.min(0.5, radius / Math.max(1, topWidth))
    const bottomU = Math.min(0.5, radius / Math.max(1, bottomWidth))
    const sideSteps = Math.max(2, Math.ceil(tall / 3))
    const ARC = 8

    ctx.save()
    ctx.beginPath()
    for (let i = 0; i <= ARC; i++) {
      const angle = (i / ARC) * (Math.PI / 2)
      point(1 - topU + topU * Math.sin(angle), cornerV - cornerV * Math.cos(angle))
    }
    for (let i = 1; i < sideSteps; i++) point(1, lerp(cornerV, 1 - cornerV, i / sideSteps))
    for (let i = 0; i <= ARC; i++) {
      const angle = (i / ARC) * (Math.PI / 2)
      point(1 - bottomU + bottomU * Math.cos(angle), 1 - cornerV + cornerV * Math.sin(angle))
    }
    for (let i = 0; i <= ARC; i++) {
      const angle = (i / ARC) * (Math.PI / 2)
      point(bottomU - bottomU * Math.sin(angle), 1 - cornerV + cornerV * Math.cos(angle))
    }
    for (let i = 1; i < sideSteps; i++) point(0, lerp(1 - cornerV, cornerV, i / sideSteps))
    for (let i = 0; i <= ARC; i++) {
      const angle = (i / ARC) * (Math.PI / 2)
      point(topU - topU * Math.cos(angle), cornerV - cornerV * Math.sin(angle))
    }
    ctx.closePath()
    ctx.clip()

    // The picture, row by row. Rows sit on whole device pixels so that no
    // gaps open between them.
    const firstRow = Math.floor(top * density)
    const lastRow = Math.ceil(bottom * density)
    const step = Math.max(1, Math.ceil((lastRow - firstRow) / MAX_ROWS))
    const rowsPerPixel = partHeight / (tall * density)

    let y = firstRow / density
    let amount = sway(y)
    for (let row = firstRow; row < lastRow; row += step) {
      const nextY = Math.min(lastRow, row + step) / density
      const nextAmount = sway(nextY)
      const v = clamp01((y - top) / tall)
      const nextV = clamp01((nextY - top) / tall)
      // Wide enough to reach the outline at both the top and bottom of the row.
      const left = Math.min(leftAt(amount), leftAt(nextAmount)) - 0.5
      const right = Math.max(rightAt(amount), rightAt(nextAmount)) + 0.5

      if (nextV > v && right > left) {
        // How much this row is being shrunk decides which copy it is drawn from.
        const squeeze = Math.sqrt((partWidth / ((right - left) * density)) * rowsPerPixel)
        const level = Math.min(copies.length - 1, Math.max(0, Math.floor(Math.log2(squeeze))))
        const copy = copies[level]
        const kx = copy.width / width
        const ky = copy.height / height
        ctx.drawImage(
          copy,
          partX * kx,
          (partY + v * partHeight) * ky,
          partWidth * kx,
          (nextV - v) * partHeight * ky,
          left,
          y,
          right - left,
          nextY - y,
        )
      }
      y = nextY
      amount = nextAmount
    }

    const white = flight.veil ? clamp01(flight.veil()) : 0
    if (white > 0.004) {
      // Still inside the outline, so only the picture is whitened.
      ctx.fillStyle = `rgba(255, 255, 255, ${white})`
      ctx.fillRect(boxLeft, boxTop, boxRight - boxLeft, boxBottom - boxTop)
    }
    ctx.restore()
  }

  return new Promise((resolve) => {
    draw(0)
    document.body.append(canvas)
    const startedAt = performance.now()

    const frame = (now: number) => {
      const t = clamp01((now - startedAt) / duration)
      draw(t)
      if (t < 1) {
        requestAnimationFrame(frame)
        return
      }
      canvas.remove()
      // Frees the pixels now rather than whenever the canvases are collected.
      for (const copy of copies) copy.width = copy.height = 0
      canvas.width = canvas.height = 0
      resolve()
    }
    requestAnimationFrame(frame)
  })
}
