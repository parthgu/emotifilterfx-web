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

/** A side of the picture a blob can peek from, and how far along it. */
interface SideSpot {
  side: 'left' | 'right'
  /** The middle of the blob, as a fraction of the picture's height. */
  down: number
}

/** Where a mood's blob peeks from. */
interface Spot {
  /**
   * Peeking up from behind the top edge: the middle of the blob, as a
   * fraction of the picture's width. Null for a blob on a side.
   */
  across: number | null
  /** How far it leans as it peeks up, in degrees; clockwise is positive. */
  lean: number
  /**
   * The side it peeks from, or for a blob on the top edge the side it uses
   * when there is no room above the picture, as on a phone.
   */
  side: SideSpot
}

// Each mood has its own spot, spread around the picture, so a change of
// expression is a different creature somewhere else rather than one swapping
// faces. Three peek up over the top edge and three from the sides; none
// from the bottom, where the shutter and the filter picker are. On the sides
// they stay clear of the top of the picture, where the status label is.
const SPOTS: Record<string, Spot> = {
  happy: { across: 0.2, lean: -8, side: { side: 'left', down: 0.3 } },
  kiss: { across: 0.5, lean: 0, side: { side: 'right', down: 0.3 } },
  surprised: { across: 0.8, lean: 8, side: { side: 'right', down: 0.55 } },
  sad: { across: null, lean: 0, side: { side: 'left', down: 0.5 } },
  angry: { across: null, lean: 0, side: { side: 'right', down: 0.42 } },
  wink: { across: null, lean: 0, side: { side: 'right', down: 0.68 } },
}

// The blob's size: this fraction of the picture's height, within limits, in
// CSS pixels. Over the picture it is smaller, to cover less of it.
const SIZE = 0.16
const MIN_SIZE = 52
const MAX_SIZE = 96
const INSIDE_SIZE = 0.11
const INSIDE_MIN_SIZE = 44
const INSIDE_MAX_SIZE = 72
// How much of the blob shows when it has peeked out: from a side, and up
// over the top edge, where it shows down to just under its eyes.
const SHOWN = 0.8
const SHOWN_UP = 0.66
// The smallest a blob peeking up is made to fit the room above the picture.
const MIN_UP_SIZE = 40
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
 * Three of them peek up from behind the picture's top edge and three out
 * from behind its left or right edge. A blob for the top edge goes to a side
 * when there is no room above the picture, and where the picture fills the
 * width, as on a phone, a blob on a side peeks in over the picture from
 * that edge instead. Either way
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

  /**
   * Puts a blob's window above the picture's top edge, if there is room for
   * it there without covering anything in the navigation bar. Returns false
   * when there is not.
   */
  function placeUp(blob: Blob, rect: DOMRect, across: number, lean: number): boolean {
    // As large as a blob on a side, but no larger than the room above the
    // picture allows.
    const wanted = Math.min(MAX_SIZE, Math.max(MIN_SIZE, rect.height * SIZE))
    const size = Math.round(Math.min(wanted, (rect.top - 4) / SHOWN_UP))
    if (size < MIN_UP_SIZE) return false
    // Wider than the blob, so its lean is not cut off; as tall as the blob,
    // or as the room above the picture.
    const width = Math.round(size * 1.5)
    const height = Math.round(Math.min(size, rect.top))
    const middle = rect.left + rect.width * across
    const left = Math.max(rect.left, Math.min(rect.right - width, middle - width / 2))
    // The part that shows must not cover the wordmark or the buttons.
    const showsLeft = left + (width - size) / 2
    const showsTop = rect.top - size * SHOWN_UP
    for (const item of document.querySelectorAll<HTMLElement>('.nav > *')) {
      if (item.hidden) continue
      const box = item.getBoundingClientRect()
      if (box.width === 0) continue
      const apart =
        box.right + 6 < showsLeft ||
        box.left - 6 > showsLeft + size ||
        box.bottom + 4 < showsTop
      if (!apart) return false
    }
    const style = blob.pane.style
    style.left = `${Math.round(left + window.scrollX)}px`
    style.top = `${Math.round(rect.top - height + window.scrollY)}px`
    style.width = `${width}px`
    style.height = `${height}px`
    style.setProperty('--size', `${size}px`)
    style.setProperty('--lean', `${lean}deg`)
    blob.pane.dataset.from = 'bottom'
    return true
  }

  /** Puts a blob's window against the picture's edge. */
  function place(blob: Blob): void {
    const rect = frame.getBoundingClientRect()
    if (rect.width === 0) return
    const { across, lean, side: spot } = SPOTS[blob.name]
    if (across !== null && placeUp(blob, rect, across, lean)) return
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
    style.removeProperty('--lean')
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
