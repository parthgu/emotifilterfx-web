import './peek.css'
import { drawMood, fitBlob } from './blob-faces.ts'

export interface Peek {
  /**
   * Call with the expression the picture is showing, or 'neutral' or 'none'.
   * The blob for that expression peeks out; any other one goes back.
   */
  show(expression: string): void
  /** Sends every blob back at once, as when the picture closes. */
  clear(): void
}

/** Where a mood's blob peeks from: a side of the picture, and how far down it. */
interface Spot {
  side: 'left' | 'right'
  /** The middle of the blob, as a fraction of the picture's height. */
  down: number
}

// Each mood has its own spot, so a change of expression is a different
// creature somewhere else rather than one swapping faces. They stay clear of
// the top of the picture, where the status label is, and the bottom, where
// the filter picker is.
const SPOTS: Record<string, Spot> = {
  happy: { side: 'right', down: 0.32 },
  sad: { side: 'left', down: 0.4 },
  surprised: { side: 'right', down: 0.6 },
  angry: { side: 'left', down: 0.64 },
  wink: { side: 'right', down: 0.46 },
  kiss: { side: 'left', down: 0.5 },
}

// The blob's size: this fraction of the picture's height, within limits, in
// CSS pixels. Over the picture it is smaller, to cover less of it.
const SIZE = 0.16
const MIN_SIZE = 52
const MAX_SIZE = 96
const INSIDE_SIZE = 0.11
const INSIDE_MIN_SIZE = 44
const INSIDE_MAX_SIZE = 72
// How much of the blob shows when it has peeked out.
const SHOWN = 0.8
// Room needed beside the picture, beyond the part of the blob that shows,
// for it to peek out from behind the picture rather than in over it.
const MARGIN = 10
// An expression has to be gone this long before its blob goes back, so a
// flicker between frames does not send it back and forth.
const LINGER_MS = 250

interface Blob {
  name: string
  /** A window against the picture's edge that the blob slides through. */
  pane: HTMLElement
  svg: SVGSVGElement
  fitted: boolean
  out: boolean
}

/**
 * The opening screen's creatures, on the camera page: when an expression is
 * read, the blob of that mood peeks out from behind the picture, leaning out
 * past its edge, and goes back behind it when the expression ends.
 *
 * On a window with room beside the picture each blob peeks out from behind
 * the picture's left or right edge. Where the picture fills the width, as on
 * a phone, it peeks in over the picture from that edge instead. Either way
 * it slides through a window that clips it at the picture's edge, so it
 * reads as coming from behind it. The blobs are outside the picture's canvas
 * and never appear in a photo or video.
 */
export function setupPeek(frame: HTMLElement): Peek {
  const layer = document.createElement('div')
  layer.className = 'peek'
  layer.setAttribute('aria-hidden', 'true')
  document.body.append(layer)

  const blobs = new Map<string, Blob>()
  let current = 'none'
  let lingering: ReturnType<typeof setTimeout> | null = null

  function blobFor(name: string): Blob | null {
    const made = blobs.get(name)
    if (made) return made
    const svg = drawMood(name)
    if (!svg || !SPOTS[name]) return null
    const pane = document.createElement('div')
    pane.className = 'peek-pane'
    pane.hidden = true
    const body = document.createElement('div')
    body.className = 'peek-blob'
    body.append(svg)
    pane.append(body)
    const blob: Blob = { name, pane, svg, fitted: false, out: false }
    // Hidden once it is back behind the picture, so its breathing and
    // blinking stop costing anything.
    pane.addEventListener('transitionend', (event) => {
      if (event.target === body && !blob.out) pane.hidden = true
    })
    layer.append(pane)
    blobs.set(name, blob)
    return blob
  }

  /** Puts a blob's window against the picture's edge. */
  function place(blob: Blob): void {
    const rect = frame.getBoundingClientRect()
    if (rect.width === 0) return
    const spot = SPOTS[blob.name]
    const outsideSize = Math.round(Math.min(MAX_SIZE, Math.max(MIN_SIZE, rect.height * SIZE)))
    const room = spot.side === 'left' ? rect.left : document.documentElement.clientWidth - rect.right
    const inside = room < outsideSize * SHOWN + MARGIN
    const size = inside
      ? Math.round(Math.min(INSIDE_MAX_SIZE, Math.max(INSIDE_MIN_SIZE, rect.height * INSIDE_SIZE)))
      : outsideSize
    // On a phone on its side the shutter is on the right of the picture.
    const side = inside && document.body.dataset.picture === 'side' ? 'left' : spot.side
    // The window is as wide as the blob, so its bounce out has room, but no
    // wider than the room beside the picture; and taller than the blob, so
    // its lean is not cut off.
    const width = inside ? size : Math.round(Math.min(size, room))
    const height = Math.round(size * 1.5)
    const middle = rect.top + rect.height * spot.down
    const top = Math.max(rect.top, Math.min(rect.bottom - height, middle - height / 2))
    const edge = side === 'left' ? rect.left : rect.right
    // Outside the picture it sits beyond the edge; inside, within it.
    const left = (side === 'left') !== inside ? edge - width : edge
    const style = blob.pane.style
    style.left = `${Math.round(left + window.scrollX)}px`
    style.top = `${Math.round(top + window.scrollY)}px`
    style.width = `${width}px`
    style.height = `${height}px`
    style.setProperty('--size', `${size}px`)
    // The side of the window the blob comes out of: the one on the picture's
    // edge.
    blob.pane.dataset.from = inside ? side : side === 'left' ? 'right' : 'left'
  }

  function goOut(blob: Blob): void {
    place(blob)
    blob.out = true
    blob.pane.hidden = false
    if (!blob.fitted) {
      fitBlob(blob.svg)
      blob.fitted = true
    }
    // Starts from behind the picture: the hidden state has to be drawn once
    // before the change to out, or there is nothing to move from.
    void blob.pane.offsetWidth
    blob.pane.dataset.out = ''
  }

  function goBack(blob: Blob): void {
    blob.out = false
    delete blob.pane.dataset.out
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) blob.pane.hidden = true
  }

  function settle(name: string): void {
    for (const blob of blobs.values()) if (blob.out && blob.name !== name) goBack(blob)
    const blob = blobFor(name)
    if (blob && !blob.out) goOut(blob)
  }

  new ResizeObserver(() => {
    for (const blob of blobs.values()) if (blob.out) place(blob)
  }).observe(frame)
  addEventListener('resize', () => {
    for (const blob of blobs.values()) if (blob.out) place(blob)
  })

  return {
    show(expression) {
      if (expression === current) return
      current = expression
      if (lingering !== null) clearTimeout(lingering)
      lingering = null
      if (SPOTS[expression]) {
        settle(expression)
        return
      }
      // No expression now. Wait a moment before going back, in case it was
      // a flicker and the same one returns.
      lingering = setTimeout(() => {
        lingering = null
        settle(current)
      }, LINGER_MS)
    },

    clear() {
      current = 'none'
      if (lingering !== null) clearTimeout(lingering)
      lingering = null
      for (const blob of blobs.values()) {
        blob.out = false
        delete blob.pane.dataset.out
        blob.pane.hidden = true
      }
    },
  }
}
