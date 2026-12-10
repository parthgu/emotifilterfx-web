import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import { POINTS, SIDE_A, SIDE_B } from './face-mesh.ts'

export interface Scan {
  /**
   * Call once per drawn frame. `progress` runs from 0 to 1 while the resting
   * face is being measured, and is null when it is not; `face` is the face
   * being measured, as fractions of the picture.
   */
  frame(face: NormalizedLandmark[] | null, mirrored: boolean, progress: number | null, dt: number): void
  /**
   * The face has been measured: a pulse of light spreads from the middle of
   * the face to its edges, and the mesh fades away behind it.
   */
  finish(): void
  /** Takes everything off at once, as when the camera stops. */
  clear(): void
}

// Seconds for the mesh to fade in as measuring starts, and out as it stops.
const FADE_IN_SECONDS = 0.5
const FADE_OUT_SECONDS = 0.7
// Seconds for the wave to cross the face once; it goes down and comes back up.
const PASS_SECONDS = 1.1

// The finishing pulse: seconds for its ring to spread from the middle of the
// face to the edge, how wide the ring is as a fraction of that distance, and
// seconds for the whole of it, the fade at the end included. Dots the ring
// has passed stay lit at AFTERGLOW while the mesh fades.
const PULSE_SECONDS = 0.8
const PULSE_WIDTH = 0.2
const FINISH_SECONDS = 1.3
const AFTERGLOW = 0.5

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
const easeOut = (t: number) => 1 - (1 - t) ** 3
const clamp01 = (t: number) => Math.min(1, Math.max(0, t))

/**
 * The look of calibration: the face's mesh as fine green dots, lit by a wave
 * that runs down the face and back up while the resting face is measured.
 * The first pass draws the mesh in as it goes; after that the wave only
 * brightens the dots it passes, leaving a soft trail. The mesh grows a little
 * brighter as measuring goes on. When the face has been measured a pulse of
 * light spreads out from the middle of the face and the mesh fades behind it;
 * if measuring stops for any other reason the mesh just eases away.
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
  /** Seconds since the finishing pulse started, or -1 when there is none. */
  let finished = -1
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
    let middleX = 0
    let middleY = 0
    for (let i = 0; i < count; i++) {
      xs[i] = (mirrored ? 1 - face[i].x : face[i].x) * width
      ys[i] = face[i].y * height
      if (ys[i] < top) top = ys[i]
      if (ys[i] > bottom) bottom = ys[i]
      middleX += xs[i]
      middleY += ys[i]
    }
    const tall = Math.max(1, bottom - top)
    middleX /= count
    middleY /= count

    // Small dots whose size follows the face, within limits.
    const faceWidth = Math.hypot(xs[SIDE_B] - xs[SIDE_A], ys[SIDE_B] - ys[SIDE_A])
    const radius = Math.min(1.7 * unit, Math.max(0.9 * unit, faceWidth / 220))

    const moving = !reduceMotion.matches
    const phase = (sweep / PASS_SECONDS) % 2
    const down = phase < 1
    // From a little above the face to a little below it, so the wave enters
    // and leaves rather than starting on the forehead.
    const front = -FRONT + (1 + 2 * FRONT) * smoothstep(down ? phase : 2 - phase)
    // The first pass down draws the mesh in: dots below the wave are not
    // there yet.
    const drawingIn = moving && sweep < PASS_SECONDS

    // The finish: the wave hands over to the pulse, a ring of light that
    // spreads from the middle of the face to its edge, and the mesh fades
    // out as the ring reaches the edge.
    const finishing = finished >= 0
    const waveWeight = finishing ? 1 - smoothstep(clamp01(finished / 0.25)) : 1
    const spread = easeOut(clamp01(finished / PULSE_SECONDS))
    const ring = -PULSE_WIDTH + (1 + 2 * PULSE_WIDTH) * spread
    let reach = 1
    if (finishing) {
      for (let i = 0; i < count; i++) {
        reach = Math.max(reach, Math.hypot(xs[i] - middleX, ys[i] - middleY))
      }
    }

    const fadeFrom = PULSE_SECONDS * 0.7
    const fade = finishing
      ? 1 - smoothstep(clamp01((finished - fadeFrom) / (FINISH_SECONDS - fadeFrom)))
      : smoothstep(shown)
    const base = 0.7 + 0.2 * lastProgress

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
        glow *= waveWeight
        if (finishing) {
          const out = Math.hypot(xs[i] - middleX, ys[i] - middleY) / reach
          const lit = Math.exp(-(((out - ring) / PULSE_WIDTH) ** 2))
          const pulse = out > ring ? lit : Math.max(AFTERGLOW, lit)
          glow = Math.max(glow, pulse)
        }
      }
      glows[i] = glow
      alphas[i] = fade * there * (base + (1 - base) * glow)
    }

    // A dark edge under the dots, in one go, so they show on light skin too.
    ctx.globalAlpha = fade * 0.4
    ctx.fillStyle = '#000000'
    ctx.beginPath()
    for (let i = 0; i < count; i++) {
      if (alphas[i] < 0.1) continue
      const r = radius * (1 + 0.6 * glows[i]) + 0.6 * unit
      ctx.moveTo(xs[i] + r, ys[i])
      ctx.arc(xs[i], ys[i], r, 0, Math.PI * 2)
    }
    ctx.fill()

    for (let i = 0; i < count; i++) {
      if (alphas[i] < 0.02) continue
      ctx.globalAlpha = alphas[i]
      ctx.fillStyle = COLOURS[Math.round(glows[i] * SHADES)]
      ctx.beginPath()
      ctx.arc(xs[i], ys[i], radius * (1 + 0.6 * glows[i]), 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }

  return {
    frame(face, mirrored, progress, dt) {
      if (finished >= 0) {
        finished += dt
        sweep += dt
        if (finished < FINISH_SECONDS && face) {
          overlay.hidden = false
          draw(face, mirrored)
          return
        }
        finished = -1
        shown = 0
      }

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

    finish() {
      // Nothing to pulse if the mesh is not showing.
      if (shown > 0) finished = 0
      lastProgress = 1
    },

    clear() {
      finished = -1
      shown = 0
      wipe()
      overlay.hidden = true
    },
  }
}
