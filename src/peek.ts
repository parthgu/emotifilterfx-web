import './peek.css'
import { drawMood, fitBlob } from './blob-faces.ts'

export interface Peek {
  /**
   * Call with the expression the picture is showing, or 'neutral' or 'none'.
   * While one of the six is held, its blob peeks out now and then from
   * around the picture; any other one goes back.
   */
  show(expression: string): void
  /** Sends every blob back at once, as when the picture closes. */
  clear(): void
}

/** A place around the picture a blob can peek from. */
type Spot =
  /** Up from behind the top edge; `at` is the blob's middle as a fraction of the width. */
  | { edge: 'top'; at: number }
  /** Out from behind a side; `at` is the blob's middle as a fraction of the height. */
  | { edge: 'left' | 'right'; at: number }

// The places a blob can peek from, spread around the picture. None are on
// the bottom, where the shutter and the filter picker are, and the side ones
// stay clear of the top of the picture, where the status label is.
const SPOTS: Spot[] = [
  { edge: 'top', at: 0.2 },
  { edge: 'top', at: 0.5 },
  { edge: 'top', at: 0.8 },
  { edge: 'left', at: 0.32 },
  { edge: 'left', at: 0.6 },
  { edge: 'right', at: 0.32 },
  { edge: 'right', at: 0.6 },
]

const MOODS = new Set(['happy', 'sad', 'surprised', 'angry', 'wink', 'kiss'])

// Timing, in milliseconds. An expression has to be held for a moment before
// its blob first comes out, so it answers the face rather than flinching
// with it.
const FIRST_DELAY_MS = [450, 900]

// While the expression is held the blob comes and goes, and each time it is
// a different kind of peek, kept out for a different length of time and
// followed by a different wait, all picked at random by weight, so that it
// never settles into a rhythm. The waits are all longer than the blob takes
// to go back.
const PEEKS = [
  { weight: 2, stay: [350, 700], glance: true }, // a quick look
  { weight: 4, stay: [1000, 2600], glance: false },
  { weight: 2, stay: [2800, 5000], glance: false }, // a long look
]
const WAITS = [
  { weight: 2, wait: [450, 1000] },
  { weight: 4, wait: [1200, 3000] },
  { weight: 2, wait: [3500, 7000] },
]
// Some peeks are shy: the blob comes out less far, and more slowly.
const SHY_CHANCE = 0.3
// After a quick look the blob sometimes comes straight back out in the same
// place, for a second look.
const DOUBLE_TAKE_CHANCE = 0.4
const DOUBLE_TAKE_WAIT_MS = [350, 550]

// An expression has to be gone this long before its blob goes back, so a
// flicker between frames does not send it back and forth.
const LINGER_MS = 250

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
// How far a blob peeking up leans, in degrees, at the ends of the top edge:
// away from the middle.
const UP_LEAN = 9
// Room needed beside the picture, beyond the part of the blob that shows,
// for it to peek out from behind the picture rather than in over it.
const MARGIN = 10

const between = ([low, high]: number[]) => low + Math.random() * (high - low)

/** One of `options`, picked at random in proportion to its weight. */
function pick<T extends { weight: number }>(options: T[]): T {
  let left = Math.random() * options.reduce((sum, option) => sum + option.weight, 0)
  for (const option of options) {
    left -= option.weight
    if (left < 0) return option
  }
  return options[options.length - 1]
}

/** Where a blob's window goes, and which side of it the blob comes out of. */
interface Placing {
  left: number
  top: number
  width: number
  height: number
  size: number
  from: 'left' | 'right' | 'bottom'
  lean: number | null
}

interface Blob {
  /** A window against the picture's edge that the blob slides through. */
  pane: HTMLElement
  svg: SVGSVGElement
  fitted: boolean
  out: boolean
  /** Where it is peeking from, while it is out. */
  spot: Spot | null
}

/**
 * The opening screen's creatures, on the camera page. When an expression is
 * read and held, the blob of that mood peeks out from behind the picture,
 * stays a while, goes back, and peeks out again somewhere else, for as long
 * as the expression lasts. How long it stays, how long it hides, how far it
 * comes out and where are all left to chance, with now and then a quick look
 * or a second look in the same place, so it seems to have a mind of its own. When it ends the blob goes back behind the
 * picture.
 *
 * It peeks up from behind the top edge or out from behind a side, sliding
 * through a window clipped at the picture's edge so that it reads as coming
 * from behind it. A place on the top edge is only used where there is room
 * above the picture that is clear of the navigation bar's buttons. Where the
 * picture fills the width, as on a phone, a blob on a side peeks in over the
 * picture from that edge instead. The blobs are outside the picture's canvas
 * and never appear in a photo or video.
 */
export function setupPeek(frame: HTMLElement): Peek {
  const layer = document.createElement('div')
  layer.className = 'peek'
  layer.setAttribute('aria-hidden', 'true')
  document.body.append(layer)

  const blobs = new Map<string, Blob>()
  /** The expression last given to `show`. */
  let current = 'none'
  /** The mood whose blob is peeking now and then, or null. */
  let active: string | null = null
  let lastSpot: Spot | null = null
  let cycle: ReturnType<typeof setTimeout> | null = null
  let lingering: ReturnType<typeof setTimeout> | null = null

  function blobFor(name: string): Blob | null {
    const made = blobs.get(name)
    if (made) return made
    const svg = drawMood(name)
    if (!svg) return null
    const pane = document.createElement('div')
    pane.className = 'peek-pane'
    pane.hidden = true
    const body = document.createElement('div')
    body.className = 'peek-blob'
    body.append(svg)
    pane.append(body)
    const blob: Blob = { pane, svg, fitted: false, out: false, spot: null }
    // Hidden once it is back behind the picture, so its breathing and
    // blinking stop costing anything.
    pane.addEventListener('transitionend', (event) => {
      if (event.target === body && !blob.out) pane.hidden = true
    })
    layer.append(pane)
    blobs.set(name, blob)
    return blob
  }

  /** Above the top edge, or null when there is no room there clear of the navigation bar. */
  function placeUp(rect: DOMRect, at: number): Placing | null {
    // As large as a blob on a side, but no larger than the room above the
    // picture allows.
    const wanted = Math.min(MAX_SIZE, Math.max(MIN_SIZE, rect.height * SIZE))
    const size = Math.round(Math.min(wanted, (rect.top - 4) / SHOWN_UP))
    if (size < MIN_UP_SIZE) return null
    // Wider than the blob, so its lean is not cut off; as tall as the blob,
    // or as the room above the picture.
    const width = Math.round(size * 1.5)
    const height = Math.round(Math.min(size, rect.top))
    const middle = rect.left + rect.width * at
    const left = Math.max(rect.left, Math.min(rect.right - width, middle - width / 2))
    // The part that shows must not cover the wordmark or the buttons.
    const showsLeft = left + (width - size) / 2
    const showsTop = rect.top - size * SHOWN_UP
    for (const item of document.querySelectorAll<HTMLElement>('.nav > *')) {
      if (item.hidden) continue
      const box = item.getBoundingClientRect()
      if (box.width === 0) continue
      const apart =
        box.right + 6 < showsLeft || box.left - 6 > showsLeft + size || box.bottom + 4 < showsTop
      if (!apart) return null
    }
    const lean = Math.round((at - 0.5) * 2 * UP_LEAN)
    return { left, top: rect.top - height, width, height, size, from: 'bottom', lean }
  }

  /** Beside a side edge, or over the picture at that edge; null where it would be in the way. */
  function placeSide(rect: DOMRect, side: 'left' | 'right', at: number): Placing | null {
    const outsideSize = Math.round(Math.min(MAX_SIZE, Math.max(MIN_SIZE, rect.height * SIZE)))
    const room = side === 'left' ? rect.left : document.documentElement.clientWidth - rect.right
    const inside = room < outsideSize * SHOWN + MARGIN
    // On a phone on its side the shutter is on the right of the picture.
    if (inside && side === 'right' && document.body.dataset.picture === 'side') return null
    const size = inside
      ? Math.round(Math.min(INSIDE_MAX_SIZE, Math.max(INSIDE_MIN_SIZE, rect.height * INSIDE_SIZE)))
      : outsideSize
    // The window is as wide as the blob, so its bounce out has room, but no
    // wider than the room beside the picture; and taller than the blob, so
    // its lean is not cut off.
    const width = inside ? size : Math.round(Math.min(size, room))
    const height = Math.round(size * 1.5)
    const middle = rect.top + rect.height * at
    const top = Math.max(rect.top, Math.min(rect.bottom - height, middle - height / 2))
    const edge = side === 'left' ? rect.left : rect.right
    // Outside the picture it sits beyond the edge; inside, within it.
    const left = (side === 'left') !== inside ? edge - width : edge
    // The blob comes out of the side of the window on the picture's edge.
    const from = inside ? side : side === 'left' ? 'right' : 'left'
    return { left, top, width, height, size, from, lean: null }
  }

  function placing(spot: Spot): Placing | null {
    const rect = frame.getBoundingClientRect()
    if (rect.width === 0) return null
    return spot.edge === 'top' ? placeUp(rect, spot.at) : placeSide(rect, spot.edge, spot.at)
  }

  function apply(blob: Blob, where: Placing): void {
    const style = blob.pane.style
    style.left = `${Math.round(where.left + window.scrollX)}px`
    style.top = `${Math.round(where.top + window.scrollY)}px`
    style.width = `${where.width}px`
    style.height = `${where.height}px`
    style.setProperty('--size', `${where.size}px`)
    if (where.lean === null) style.removeProperty('--lean')
    else style.setProperty('--lean', `${where.lean}deg`)
    blob.pane.dataset.from = where.from
  }

  /**
   * Picks somewhere to peek from at random: on a different edge from last
   * time when it can, and never the same place twice running.
   */
  function pickSpot(): [Spot, Placing] | null {
    const open: [Spot, Placing][] = []
    for (const spot of SPOTS) {
      const where = placing(spot)
      if (where) open.push([spot, where])
    }
    const elsewhere = open.filter(([spot]) => spot.edge !== lastSpot?.edge)
    const fresh = open.filter(([spot]) => spot !== lastSpot)
    const choices = elsewhere.length > 0 ? elsewhere : fresh.length > 0 ? fresh : open
    return choices.length > 0 ? choices[Math.floor(Math.random() * choices.length)] : null
  }

  /**
   * Brings a blob out at a random place, or at `again` for a second look.
   * Returns false when there is nowhere to put it.
   */
  function goOut(blob: Blob, shy: boolean, again: Spot | null = null): boolean {
    const there = again && placing(again)
    const picked: [Spot, Placing] | null = again && there ? [again, there] : pickSpot()
    if (!picked) return false
    const [spot, where] = picked
    lastSpot = spot
    blob.spot = spot
    apply(blob, where)
    blob.pane.toggleAttribute('data-shy', shy)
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
    return true
  }

  function goBack(blob: Blob): void {
    blob.out = false
    blob.spot = null
    delete blob.pane.dataset.out
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) blob.pane.hidden = true
  }

  /** Peeks out, goes back after a while, and waits to peek again, until stopped. */
  function peekOut(mood: string, again: Spot | null = null): void {
    const blob = blobFor(mood)
    if (!blob || active !== mood) return
    const peek = pick(PEEKS)
    if (!goOut(blob, Math.random() < SHY_CHANCE, again)) {
      // Nowhere to go just now, as while the window is being resized.
      cycle = setTimeout(() => peekOut(mood), between(WAITS[0].wait))
      return
    }
    const spot = blob.spot
    cycle = setTimeout(() => {
      goBack(blob)
      const doubleTake = peek.glance && !again && Math.random() < DOUBLE_TAKE_CHANCE
      cycle = doubleTake
        ? setTimeout(() => peekOut(mood, spot), between(DOUBLE_TAKE_WAIT_MS))
        : setTimeout(() => peekOut(mood), between(pick(WAITS).wait))
    }, between(peek.stay))
  }

  function stop(): void {
    if (cycle !== null) clearTimeout(cycle)
    cycle = null
    active = null
    for (const blob of blobs.values()) if (blob.out) goBack(blob)
  }

  function start(mood: string): void {
    stop()
    active = mood
    cycle = setTimeout(() => peekOut(mood), between(FIRST_DELAY_MS))
  }

  /** Keeps a blob that is out against the picture when the picture moves. */
  function follow(): void {
    for (const blob of blobs.values()) {
      if (!blob.out || !blob.spot) continue
      const where = placing(blob.spot)
      if (where) apply(blob, where)
      else goBack(blob)
    }
  }
  new ResizeObserver(follow).observe(frame)
  addEventListener('resize', follow)

  return {
    show(expression) {
      if (expression === current) return
      current = expression
      if (MOODS.has(expression)) {
        if (lingering !== null) clearTimeout(lingering)
        lingering = null
        // Back before the linger ran out: carry on as if it never left.
        if (active === expression) return
        start(expression)
        return
      }
      // No expression now. Wait a moment before going back, in case it was
      // a flicker and the same one returns.
      if (active !== null && lingering === null) {
        lingering = setTimeout(() => {
          lingering = null
          stop()
        }, LINGER_MS)
      }
    },

    clear() {
      current = 'none'
      if (lingering !== null) clearTimeout(lingering)
      lingering = null
      stop()
      for (const blob of blobs.values()) blob.pane.hidden = true
    },
  }
}
