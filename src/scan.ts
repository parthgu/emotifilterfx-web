import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import { POINTS, SIDE_A, SIDE_B } from './face-mesh.ts'

export interface Scan {
  /**
   * Call once per drawn frame. `progress` runs from 0 to 1 while the resting
   * face is being measured, and is null when it is not; `face` is the face
   * being measured, as fractions of the picture.
   */
  frame(face: NormalizedLandmark[] | null, mirrored: boolean, progress: number | null, dt: number): void
  /** Takes everything off at once, as when the camera stops. */
  clear(): void
}

// Seconds for the mesh to fade in as measuring starts, and out as it stops.
const FADE_IN_SECONDS = 0.5
const FADE_OUT_SECONDS = 0.7
// Seconds for the wave to cross the face once; it goes down and comes back up.
const PASS_SECONDS = 1.1

// How far the wave's lit front reaches ahead of it, and how long the trail it
// leaves behind is, as fractions of the face's height.
const FRONT = 0.06
const TRAIL = 0.2

// The system's green, and the pale green of a dot the wave is on. A dot's
// colour is picked from SHADES steps between the two.
const GREEN = [48, 209, 88]
const LIT = [222, 255, 230]
const SHADES = 12
const COLOURS = Array.from({ length: SHADES + 1 }, (_, step) => {
  const t = step / SHADES
  const [r, g, b] = GREEN.map((c, i) => Math.round(c + (LIT[i] - c) * t))
  return `rgb(${r}, ${g}, ${b})`
})

const smoothstep = (t: number) => t * t * (3 - 2 * t)

/**
 * The look of calibration: the face's mesh as fine green dots, lit by a wave
 * that runs down the face and back up while the resting face is measured.
 * The first pass draws the mesh in as it goes; after that the wave only
 * brightens the dots it passes, leaving a soft trail. The mesh grows a little
 * brighter as measuring goes on, and eases away when it stops.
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
  const glows = new Float32Array(POINTS)
  const alphas = new Float32Array(POINTS)

  /** How far the scan has faded in, 0 to 1; eased when drawn. */
  let shown = 0
  /** Seconds the wave has been moving. */
  let sweep = 0
  /** How far measuring has got, for the mesh's brightness. */
  let lastProgress = 0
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

    // Fine dots whose size follows the face, within limits.
    const faceWidth = Math.hypot(xs[SIDE_B] - xs[SIDE_A], ys[SIDE_B] - ys[SIDE_A])
    const radius = Math.min(1.3 * unit, Math.max(0.6 * unit, faceWidth / 300))

    const moving = !reduceMotion.matches
    const phase = (sweep / PASS_SECONDS) % 2
    const down = phase < 1
    // From a little above the face to a little below it, so the wave enters
    // and leaves rather than starting on the forehead.
    const front = -FRONT + (1 + 2 * FRONT) * smoothstep(down ? phase : 2 - phase)
    // The first pass down draws the mesh in: dots below the wave are not
    // there yet.
    const drawingIn = moving && sweep < PASS_SECONDS

    const fade = smoothstep(shown)
    const base = 0.45 + 0.25 * lastProgress

    ctx.clearRect(0, 0, width, height)
    drawn = true

    // Each dot's brightness, and how far the wave lights it.
    for (let i = 0; i < count; i++) {
      let glow = 0
      let there = 1
      if (moving) {
        const along = (ys[i] - top) / tall
        const ahead = down ? along - front : front - along
        glow = ahead > 0 ? Math.exp(-((ahead / FRONT) ** 2)) : Math.exp(ahead / TRAIL)
        if (drawingIn && ahead > 0) there = glow
      }
      glows[i] = glow
      alphas[i] = fade * there * (base + (1 - base) * glow)
    }

    // A faint dark edge under the dots, in one go, so they show on light
    // skin too.
    ctx.globalAlpha = fade * 0.3
    ctx.fillStyle = '#000000'
    ctx.beginPath()
    for (let i = 0; i < count; i++) {
      if (alphas[i] < 0.1) continue
      const r = radius * (1 + 0.5 * glows[i]) + 0.5 * unit
      ctx.moveTo(xs[i] + r, ys[i])
      ctx.arc(xs[i], ys[i], r, 0, Math.PI * 2)
    }
    ctx.fill()

    for (let i = 0; i < count; i++) {
      if (alphas[i] < 0.02) continue
      ctx.globalAlpha = alphas[i]
      ctx.fillStyle = COLOURS[Math.round(glows[i] * SHADES)]
      ctx.beginPath()
      ctx.arc(xs[i], ys[i], radius * (1 + 0.5 * glows[i]), 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }

  return {
    frame(face, mirrored, progress, dt) {
      const measuring = progress !== null && face !== null
      if (measuring && shown === 0) sweep = 0
      if (measuring) lastProgress = progress
      // The wave keeps moving while the mesh fades out, so it eases away
      // rather than freezing.
      sweep += dt
      shown = Math.min(
        1,
        Math.max(0, shown + (measuring ? dt / FADE_IN_SECONDS : -dt / FADE_OUT_SECONDS)),
      )

      if (shown === 0 || !face) {
        wipe()
        overlay.hidden = true
        return
      }
      overlay.hidden = false
      draw(face, mirrored)
    },

    clear() {
      shown = 0
      wipe()
      overlay.hidden = true
    },
  }
}
