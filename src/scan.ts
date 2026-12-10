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
// Seconds for the line to cross the face once; it goes down and comes back up.
const PASS_SECONDS = 1.1
// Seconds the finished mesh takes to flash and fade.
const FINISH_SECONDS = 0.7

const smoothstep = (t: number) => t * t * (3 - 2 * t)

/**
 * The look of calibration: the debug view's dots on the face, and a line that
 * sweeps up and down across it while the resting face is measured. Dots light
 * up as the line passes and the mesh grows brighter as measuring goes on, so
 * the face reads as being scanned. When measuring is done the mesh flashes and
 * fades away.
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

  /** How much of the scan is showing, 0 to 1. */
  let shown = 0
  /** Seconds the line has been moving. */
  let sweep = 0
  /** How far measuring had got, for the mesh's brightness as it fades out. */
  let lastProgress = 0
  /** Seconds left of the finishing flash; 0 when there is none. */
  let finishing = 0
  let accent = '#0a84ff'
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
    let left = Infinity
    let right = -Infinity
    for (let i = 0; i < count; i++) {
      const x = (mirrored ? 1 - face[i].x : face[i].x) * width
      const y = face[i].y * height
      xs[i] = x
      ys[i] = y
      if (y < top) top = y
      if (y > bottom) bottom = y
      if (x < left) left = x
      if (x > right) right = x
    }

    // Sizes follow the face, within limits, as in the debug view.
    const faceWidth = Math.hypot(xs[SIDE_B] - xs[SIDE_A], ys[SIDE_B] - ys[SIDE_A])
    const dot = Math.min(2.2 * unit, Math.max(0.8 * unit, faceWidth / 130))
    const line = Math.min(1.6 * unit, Math.max(unit, faceWidth / 220))
    const edge = 0.5 * unit
    const pad = (bottom - top) * 0.08

    // The finish lights every dot and fades the lot; before it the line
    // lights the dots it passes.
    const done = finishing > 0 ? 1 - finishing / FINISH_SECONDS : -1
    const moving = done < 0 && !reduceMotion.matches
    let lineY = 0
    if (moving) {
      const phase = (sweep / PASS_SECONDS) % 2
      const along = smoothstep(phase < 1 ? phase : 2 - phase)
      lineY = top - pad + (bottom - top + 2 * pad) * along
    }
    const band = (bottom - top) * 0.09
    const base = done >= 0 ? 1 - done : shown * (0.35 + 0.4 * lastProgress)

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
    ctx.globalAlpha = base * 0.55
    ctx.lineWidth = line + 2 * edge
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.3)'
    ctx.stroke()
    ctx.lineWidth = line
    ctx.strokeStyle = '#ffffff'
    ctx.stroke()

    // The dots, dark then light to show on any picture. One near the line is
    // brighter and larger; at the finish they all swell a little as they fade.
    const swell =
      done >= 0 && !reduceMotion.matches ? 1 + 0.6 * Math.sin(Math.PI * Math.min(1, done * 2)) : 1
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)'
    ctx.globalAlpha = Math.min(1, base * 1.4)
    ctx.beginPath()
    for (let i = 0; i < count; i++) {
      const size = dot * swell + 2 * edge
      ctx.rect(xs[i] - size / 2, ys[i] - size / 2, size, size)
    }
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    for (let i = 0; i < count; i++) {
      const glow = moving ? Math.exp(-(((ys[i] - lineY) / band) ** 2)) : 0
      ctx.globalAlpha = Math.min(1, base + shown * glow * 0.85)
      const size = dot * swell * (1 + glow * 0.7)
      ctx.fillRect(xs[i] - size / 2, ys[i] - size / 2, size, size)
    }

    // The line: a soft band in the accent colour across the face, with a
    // bright thread down its middle, both fading towards the sides.
    if (moving) {
      const x0 = left - pad
      const x1 = right + pad
      const glowBand = ctx.createLinearGradient(0, lineY - band, 0, lineY + band)
      glowBand.addColorStop(0, 'rgba(0, 0, 0, 0)')
      glowBand.addColorStop(0.5, accent)
      glowBand.addColorStop(1, 'rgba(0, 0, 0, 0)')
      ctx.globalAlpha = shown * 0.28
      ctx.fillStyle = glowBand
      ctx.fillRect(x0, lineY - band, x1 - x0, 2 * band)
      const thread = ctx.createLinearGradient(x0, 0, x1, 0)
      thread.addColorStop(0, 'rgba(255, 255, 255, 0)')
      thread.addColorStop(0.2, '#ffffff')
      thread.addColorStop(0.8, '#ffffff')
      thread.addColorStop(1, 'rgba(255, 255, 255, 0)')
      ctx.globalAlpha = shown * 0.9
      ctx.fillStyle = thread
      ctx.fillRect(x0, lineY - unit, x1 - x0, 2 * unit)
    }

    // Corner marks framing the face, as on a viewfinder.
    const x0 = left - pad
    const x1 = right + pad
    const y0 = top - pad
    const y1 = bottom + pad
    const arm = Math.min(x1 - x0, y1 - y0) * 0.14
    ctx.beginPath()
    for (const [x, y, dx, dy] of [
      [x0, y0, 1, 1],
      [x1, y0, -1, 1],
      [x0, y1, 1, -1],
      [x1, y1, -1, -1],
    ]) {
      ctx.moveTo(x + dx * arm, y)
      ctx.lineTo(x, y)
      ctx.lineTo(x, y + dy * arm)
    }
    ctx.globalAlpha = done >= 0 ? 1 - done : shown * 0.85
    ctx.lineWidth = 2.5 * unit
    ctx.strokeStyle = '#ffffff'
    ctx.stroke()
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
      if (measuring && shown === 0) {
        sweep = 0
        accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || accent
      }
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
