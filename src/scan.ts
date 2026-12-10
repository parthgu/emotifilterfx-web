import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import { meshContours, POINTS, SIDE_A, SIDE_B } from './face-mesh.ts'

export interface Scan {
  /**
   * Call once per drawn frame. `progress` runs from 0 to 1 while the resting
   * face is being measured, and is null when it is not; `face` is the face
   * being measured, as fractions of the picture.
   */
  frame(face: NormalizedLandmark[] | null, mirrored: boolean, progress: number | null, dt: number): void
  /** Lights the whole mesh once and fades it out: the face has been measured. */
  finish(): void
  /** Takes everything off at once, as when the camera stops. */
  clear(): void
}

// Seconds for the mesh to fade in and out as measuring starts and stops.
const FADE_SECONDS = 0.25
// Seconds for the wave to cross the face once; it goes down and comes back up.
const PASS_SECONDS = 1.1
// Seconds the finished mesh takes to flash and fade.
const FINISH_SECONDS = 0.7

// How far the wave's lit front reaches ahead of it, and how long the trail it
// leaves behind is, as fractions of the face's height.
const FRONT = 0.05
const TRAIL = 0.22

// The scan's green, and the paler green of a dot the wave is on.
const GREEN = '#30d158'
const LIT = '#c9ffd6'

const smoothstep = (t: number) => t * t * (3 - 2 * t)

/**
 * The look of calibration: the debug view's dots on the face, in green, lit
 * by a wave that runs down the face and back up while the resting face is
 * measured. The dots grow brighter as measuring goes on, so the face reads as
 * being scanned, and when it is done they all light up and fade away.
 *
 * Like the debug marks it has a canvas of its own laid over the picture, so it
 * never appears in a photo or video.
 */
export function setupScan(canvas: HTMLCanvasElement): Scan {
  const overlay = document.createElement('canvas')
  overlay.className = 'scan-overlay'
  overlay.setAttribute('aria-hidden', 'true')
  overlay.hidden = true
  canvas.after(overlay)
  const ctx = overlay.getContext('2d')!

  /** Canvas pixels per CSS pixel. */
  let unit = 1
  new ResizeObserver(([entry]) => {
    unit = window.devicePixelRatio || 1
    overlay.width = Math.max(1, Math.round(entry.contentRect.width * unit))
    overlay.height = Math.max(1, Math.round(entry.contentRect.height * unit))
  }).observe(overlay)

  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const xs = new Float32Array(POINTS)
  const ys = new Float32Array(POINTS)
  /** How lit each dot is by the wave, 0 to 1. */
  const glows = new Float32Array(POINTS)

  /** How much of the scan is showing, 0 to 1. */
  let shown = 0
  /** Seconds the wave has been moving. */
  let sweep = 0
  /** How far measuring had got, for the mesh's brightness as it fades out. */
  let lastProgress = 0
  /** Seconds left of the finishing flash; 0 when there is none. */
  let finishing = 0
  let drawn = false

  function wipe(): void {
    if (drawn) ctx.clearRect(0, 0, overlay.width, overlay.height)
    drawn = false
  }

  function draw(face: NormalizedLandmark[], mirrored: boolean): void {
    const { width, height } = overlay
    const count = Math.min(face.length, POINTS)
    if (count <= SIDE_B) return
    let top = Infinity
    let bottom = -Infinity
    for (let i = 0; i < count; i++) {
      xs[i] = (mirrored ? 1 - face[i].x : face[i].x) * width
      ys[i] = face[i].y * height
      if (ys[i] < top) top = ys[i]
      if (ys[i] > bottom) bottom = ys[i]
    }
    const tall = Math.max(1, bottom - top)

    // Sizes follow the face, within limits: a little larger than the debug
    // view's dots, so the scan is easy to see.
    const faceWidth = Math.hypot(xs[SIDE_B] - xs[SIDE_A], ys[SIDE_B] - ys[SIDE_A])
    const dot = Math.min(3 * unit, Math.max(1.2 * unit, faceWidth / 100))
    const line = Math.min(1.4 * unit, Math.max(0.8 * unit, faceWidth / 260))
    const edge = 0.5 * unit

    // While measuring, the wave lights the dots it is on and leaves a fading
    // trail behind it. At the finish every dot lights up and the lot fades.
    const done = finishing > 0 ? 1 - finishing / FINISH_SECONDS : -1
    if (done >= 0) {
      glows.fill(reduceMotion.matches ? 0 : 1 - done, 0, count)
    } else if (reduceMotion.matches) {
      glows.fill(0, 0, count)
    } else {
      const phase = (sweep / PASS_SECONDS) % 2
      const down = phase < 1
      // From a little above the face to a little below it, so the wave
      // enters and leaves rather than starting on the forehead.
      const front = -FRONT + (1 + 2 * FRONT) * smoothstep(down ? phase : 2 - phase)
      for (let i = 0; i < count; i++) {
        const along = (ys[i] - top) / tall
        const ahead = down ? along - front : front - along
        glows[i] = ahead > 0 ? Math.exp(-((ahead / FRONT) ** 2)) : Math.exp(ahead / TRAIL)
      }
    }
    const base = done >= 0 ? 1 - done : shown * (0.5 + 0.35 * lastProgress)
    const lit = done >= 0 ? 1 - done : shown

    ctx.clearRect(0, 0, width, height)
    drawn = true

    // The outlines, faint, under the dots.
    ctx.beginPath()
    for (const { start, end } of meshContours()) {
      if (start >= count || end >= count) continue
      ctx.moveTo(xs[start], ys[start])
      ctx.lineTo(xs[end], ys[end])
    }
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.globalAlpha = base * 0.4
    ctx.lineWidth = line
    ctx.strokeStyle = GREEN
    ctx.stroke()

    // A dark edge under every dot, so they show on any picture.
    ctx.globalAlpha = base * 0.5
    ctx.fillStyle = '#000000'
    ctx.beginPath()
    for (let i = 0; i < count; i++) {
      const size = dot * (1 + glows[i] * 0.6) + 2 * edge
      ctx.rect(xs[i] - size / 2, ys[i] - size / 2, size, size)
    }
    ctx.fill()

    // A soft halo round the dots the wave is on.
    ctx.fillStyle = GREEN
    for (let i = 0; i < count; i++) {
      if (glows[i] < 0.2) continue
      ctx.globalAlpha = lit * glows[i] * 0.22
      ctx.beginPath()
      ctx.arc(xs[i], ys[i], dot * 2.2, 0, Math.PI * 2)
      ctx.fill()
    }

    // The dots: green, growing and turning pale as the wave lights them.
    for (let i = 0; i < count; i++) {
      const glow = glows[i]
      const size = dot * (1 + glow * 0.6)
      ctx.globalAlpha = Math.min(1, base + lit * glow)
      ctx.fillStyle = glow > 0.55 ? LIT : GREEN
      ctx.fillRect(xs[i] - size / 2, ys[i] - size / 2, size, size)
    }
    ctx.globalAlpha = 1
  }

  return {
    frame(face, mirrored, progress, dt) {
      if (finishing > 0) {
        finishing = Math.max(0, finishing - dt)
        if (finishing > 0 && face) {
          overlay.hidden = false
          draw(face, mirrored)
          return
        }
        finishing = 0
        shown = 0
      }

      const measuring = progress !== null && face !== null
      if (measuring && shown === 0) sweep = 0
      if (measuring) {
        lastProgress = progress
        sweep += dt
      }
      shown = Math.min(1, Math.max(0, shown + (measuring ? dt : -dt) / FADE_SECONDS))

      if (shown === 0 || !face) {
        wipe()
        overlay.hidden = true
        return
      }
      overlay.hidden = false
      draw(face, mirrored)
    },

    finish() {
      finishing = FINISH_SECONDS
      lastProgress = 1
    },

    clear() {
      finishing = 0
      shown = 0
      wipe()
      overlay.hidden = true
    },
  }
}
