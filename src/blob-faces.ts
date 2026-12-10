// The opening screen's floating faces: live blobatars (https://blobatar.dev/).
// One creature in each of the app's moods: a body in that mood's colour and
// its own shape, and two eyes that hold its expression, blink, and turn
// towards the pointer. hero-blobs.ts places them and moves them about.
//
// The package's own drawing is used as it is. Its framework adapters build an
// animated blobatar from `_parts()` and put it in an <svg>; this does the same
// by hand, since the app has no framework. `blobatar/internal` is the entry
// point meant for those adapters, which is why package.json pins the version.

import { happy, idle, love, mad, sad, surprised, wink } from 'blobatar/expression'
import { gaze } from 'blobatar/gaze'
import type { Gaze } from 'blobatar/gaze'
import { _parts } from 'blobatar/internal'
import type { Expression } from 'blobatar/internal'
// Breathing, bobbing and blinking; then the eyes' turn towards the pointer.
import 'blobatar/motion.css'
import 'blobatar/gaze.css'

// Left to the name, a blobatar's eyes come out small and uneven and the poses
// barely read. These make them large, level and matching, so the expression
// is what differs. The body is left to each mood's shape.
const EYES = {
  'eye.rx': 1,
  'eye.ratio': 1,
  'eye.gap': 0.8,
  'eye.scale': 0.478,
  'eye.stretch': 0.4545,
  'eye.dy': 0.5,
  'eye.lean': 0.5,
  'eye.lean2': 0.5,
  'gaze.x': 0.5,
  'gaze.y': 0.714,
}

// How far the eyes turn, in units of the 100 the drawing is wide. An eye
// narrows as it nears the edge of the body, as if on a ball. blobatar.dev's
// own round blobatar uses 12; at that, the eyes of the narrower shapes here
// (the triangle, the droplet) shrink to dots whenever the pointer is off to
// one side, and the expression is lost. 7 is the most that keeps every mood
// readable.
const EYE_TRAVEL = 7

const INK = '#1d1d1f'
const WHITE = '#ffffff'

interface Mood {
  name: string
  pose: Expression
  /** The `shape` trait: which of blobatar's silhouettes the body takes. */
  shape: number
  body: string
  /** White or ink, whichever stands out more from the body. */
  eyes: string
}

// The mascot: the app's accent blue, resting, as on the app icon. It stands
// beside the wordmark (drawLogo) and is kept out of the floating six, so it
// is never seen twice on the opening screen.
const MASCOT: Mood = { name: 'idle', pose: idle, shape: 0.11, body: '#0071e3', eyes: WHITE } // round

// The app's six expressions, in the order hero-blobs.css places them, in
// their colours from style.css. Kiss has one of the two smallest places: no
// mood is the star. Each blobatar is seeded with `emotifilterfx-` and its name.
const MOODS: Mood[] = [
  { name: 'kiss', pose: love, shape: 0.82, body: '#ff7eb6', eyes: INK }, // cloud
  { name: 'angry', pose: mad, shape: 0.99, body: '#ff453a', eyes: INK }, // triangle
  { name: 'happy', pose: happy, shape: 0.965, body: '#ffd60a', eyes: INK }, // sun
  { name: 'surprised', pose: surprised, shape: 0.93, body: '#ff9f0a', eyes: INK }, // hexagon
  { name: 'sad', pose: sad, shape: 0.89, body: '#64b5ff', eyes: INK }, // droplet
  { name: 'wink', pose: wink, shape: 0.745, body: '#bf5af2', eyes: INK }, // nub
]

const SVG = 'http://www.w3.org/2000/svg'

function draw(mood: Mood): SVGSVGElement {
  const parts = _parts(`emotifilterfx-${mood.name}`, {
    traits: { ...EYES, shape: mood.shape },
    palette: { head: mood.body, eye: mood.eyes },
    expression: mood.pose,
    animate: 'always',
  })
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 100 100')
  for (const [property, value] of Object.entries(parts.vars ?? {})) {
    svg.style.setProperty(property, value)
  }
  // The mad and love poses tint the colours they are given; these put the
  // exact ones back.
  svg.style.setProperty('--mo-head', mood.body)
  svg.style.setProperty('--mo-eye', mood.eyes)
  // Registered as 0, so nothing turns without it.
  svg.style.setProperty('--mo-track-travel', `${EYE_TRAVEL}px`)
  svg.innerHTML = `<g class="${parts.cls ?? ''}">${parts.inner}</g>`
  return svg
}

/**
 * Sizes a drawing to its box. The shapes are drawn at different sizes (a sun
 * or a droplet smaller than a round one), so the drawing is scaled until its
 * body is as wide or as tall as the box, and centred there. It has to be in
 * the page for its body to be measured.
 */
function fitFace(svg: SVGSVGElement): void {
  // The body is everything drawn before the eyes.
  const body = svg.querySelector('.mo-eyes')?.previousElementSibling
  if (!(body instanceof SVGGraphicsElement)) return
  const box = body.getBBox()
  const size = Math.max(box.width, box.height)
  if (size === 0) return
  const scale = 100 / size
  const x = (50 - (box.x + box.width / 2)) * scale
  const y = (50 - (box.y + box.height / 2)) * scale
  svg.style.scale = scale.toFixed(4)
  // A percentage of the drawing's own box, which is 100 units wide.
  svg.style.translate = `${x.toFixed(2)}% ${y.toFixed(2)}%`
}

/**
 * Puts the resting blue blob, the app icon, into `place`, beside the
 * wordmark. It breathes and blinks as the floating ones do, but its eyes do
 * not follow the pointer: no gaze driver is started for it.
 */
export function drawLogo(place: HTMLElement): void {
  const svg = draw(MASCOT)
  place.append(svg)
  fitFace(svg)
}

/**
 * Draws the blob for one mood, the same creature as on the opening screen,
 * or returns null for a name that is not one of the six. Call `fitBlob` on it
 * once it is in the page and showing.
 */
export function drawMood(name: string): SVGSVGElement | null {
  const mood = MOODS.find((m) => m.name === name)
  return mood ? draw(mood) : null
}

/** Sizes a drawing from `drawMood` to its box; see fitFace(). */
export function fitBlob(svg: SVGSVGElement): void {
  fitFace(svg)
}

export interface Blobs {
  /** One drawing for each of the six places. */
  readonly faces: SVGSVGElement[]
  /** Sizes each blob to its place: see fitFace(). Call it once the faces are in the page. */
  fit(): void
  /** Starts or stops the eyes following the pointer. */
  watch(on: boolean): void
  /** Call when a blob has moved, so its eyes aim from where it is now. */
  moved(): void
}

/** Makes the six blobs. */
export function makeBlobs(): Blobs {
  const faces = MOODS.map(draw)
  let watching: Gaze[] = []
  // Set while the eyes wait for the pointer's first move.
  let waiting: AbortController | null = null

  return {
    faces,
    fit() {
      for (const svg of faces) fitFace(svg)
    },
    watch(on) {
      if (on === watching.length > 0) return
      if (!on) {
        waiting?.abort()
        waiting = null
        for (const driver of watching) driver.stop()
        watching = []
        return
      }
      // The driver looks after itself: it holds still with reduced motion or
      // without a mouse, and asks for no frames while the pointer is still.
      watching = faces.map((svg) => gaze(svg))
      // It only learns where the pointer is when the pointer next moves.
      // Aimed at it before then, every blob would stare at the page's corner,
      // so until then they glance about on their own.
      waiting = new AbortController()
      addEventListener(
        'pointermove',
        () => {
          for (const driver of watching) driver.lookAt('pointer')
        },
        { once: true, passive: true, signal: waiting.signal },
      )
    },
    moved() {
      for (const driver of watching) driver.remeasure()
    },
  }
}
