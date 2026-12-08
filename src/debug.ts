import './debug.css'
import { FaceLandmarker } from '@mediapipe/tasks-vision'
import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import { fromRest } from './calibration.ts'
import type { Baseline } from './calibration.ts'
import { EXPRESSIONS, RULES } from './emotion.ts'
import type { EmotionTracker, Expression, ExpressionScores } from './emotion.ts'
import { readStored } from './storage.ts'

/** What the debug view is told about each frame the render loop draws. */
export interface DebugFrame {
  /** Landmarks of every face in view, as fractions of the picture. */
  faces: NormalizedLandmark[][]
  /** The tracker for each face, by the same index as `faces`. */
  trackers: EmotionTracker[]
  /** True when the picture is drawn flipped left to right, like the camera's. */
  mirrored: boolean
  /** The first face's measurements as the tracker gave them, or null without a face. */
  scores: ExpressionScores | null
  /** The calibration baseline in use, or null without one. */
  rest: Baseline | null
  /** True while a filter is chosen by hand in the picker, so expressions do not switch it. */
  byHand: boolean
  /** Size of the picture, in its own pixels. */
  width: number
  height: number
}

export interface DebugView {
  /** True while the view is switched on and the picture is showing. */
  readonly on: boolean
  /** Call when the picture appears and when it goes away; the toggle is offered in between. */
  setShowing(showing: boolean): void
  /** Call with how long the face tracker took over one picture, in milliseconds. */
  tracked(milliseconds: number): void
  /** Call once per drawn frame while `on`. */
  frame(frame: DebugFrame): void
}

type Measure = Exclude<keyof ExpressionScores, 'fromRest'>

/**
 * The measurements the panel lists: name, and what the value is multiplied by
 * for its bar and number. Mouth droop is a small signed distance, about 0.03
 * for a clear frown, so it is shown ten times over to be readable beside the
 * scores, which run from 0 to 1. Mouth width and lip fullness are sizes,
 * about 0.5 and 0.3 on a resting face; see `mouthWidth` and `lipFullness`.
 */
const MEASURES: [measure: Measure, name: string, times: number][] = [
  ['smile', 'smile', 1],
  ['mouthDroop', 'droop ×10', 10],
  ['browInnerUp', 'inner brow', 1],
  ['lowerLipPush', 'lip push', 1],
  ['jawOpen', 'jaw open', 1],
  ['browOuterUp', 'outer brow', 1],
  ['eyeWide', 'eye wide', 1],
  ['browDown', 'brow down', 1],
  ['mouthPress', 'lip press', 1],
  ['eyeBlinkLeft', 'blink left', 1],
  ['eyeBlinkRight', 'blink right', 1],
  ['mouthPucker', 'pucker', 1],
  ['mouthFunnel', 'funnel', 1],
  ['mouthWidth', 'mouth width', 1],
  ['lipFullness', 'lip fullness', 1],
]

// Indices into the face mesh: the middle of each iris followed by four points
// on its edge, the two sides of the face, and the top of the forehead.
const IRISES = [
  [468, 469, 470, 471, 472],
  [473, 474, 475, 476, 477],
]
const SIDE_A = 234
const SIDE_B = 454
const FOREHEAD = 10
const POINTS = 478

const STORAGE_KEY = 'facey.debug'

// Numbers are rewritten a few times a second so they can be read; the bars
// and the marks on the face move every frame.
const TEXT_INTERVAL_MS = 100
const STATS_INTERVAL_MS = 500

// A picture smaller than this, in CSS pixels, gets the compact panel.
const COMPACT_WIDTH = 560
const COMPACT_HEIGHT = 400

const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
const NO_VALUE = '–'

function loadChoice(): boolean {
  try {
    return readStored(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function saveChoice(value: boolean): void {
  try {
    if (value) localStorage.setItem(STORAGE_KEY, '1')
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage is blocked; the choice lasts until the page is closed.
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = '',
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  element.className = className
  if (text) element.textContent = text
  return element
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

/** A bar that only touches the page when its level has visibly moved. */
class Bar {
  readonly root = el('span', 'debug-bar')
  private readonly fill = document.createElement('i')
  private shown = 0

  constructor() {
    this.root.setAttribute('aria-hidden', 'true')
    this.root.append(this.fill)
  }

  /** Adds a tick across the bar and returns it; `at` runs from 0 to 1. */
  mark(className: string, at = 0): HTMLElement {
    const tick = el('b', className)
    tick.style.left = `${clamp01(at) * 100}%`
    this.root.append(tick)
    return tick
  }

  set(level: number): void {
    const next = clamp01(level)
    if (Math.abs(next - this.shown) < 0.002) return
    this.shown = next
    this.fill.style.transform = `scaleX(${next.toFixed(3)})`
  }
}

/** A piece of text that is only rewritten when it changes. */
class Label {
  readonly root: HTMLElement
  private shown = ''

  constructor(root: HTMLElement) {
    this.root = root
  }

  set(text: string): void {
    if (text === this.shown) return
    this.shown = text
    this.root.textContent = text
  }
}

interface ExpressionRow {
  root: HTMLElement
  bar: Bar
  value: Label
  state: string
}

interface MeasureRow {
  bar: Bar
  restMark: HTMLElement
  raw: Label
  rest: Label
  used: Label
}

/**
 * The debug view: the Debug button in the navigation bar (or the D key),
 * marks drawn on every tracked face, and a panel of live readings.
 *
 * The marks go on a canvas of their own, laid over the picture, so they never
 * appear in a saved photo or video. Nothing is built, measured or drawn until
 * the view is first switched on. `initial` is the `?debug=` URL option: `1`
 * starts with the view on and `0` with it off, whatever was chosen last time.
 */
export function setupDebug(canvas: HTMLCanvasElement, initial: string | null): DebugView {
  const button = document.querySelector<HTMLButtonElement>('#debug')!
  const panel = document.querySelector<HTMLElement>('#debug-panel')!

  let chosen = initial === '1' ? true : initial === '0' ? false : loadChoice()
  let showing = false

  // Everything below is made the first time the view is switched on.
  let built: ReturnType<typeof build> | null = null

  function build() {
    const overlay = el('canvas', 'debug-overlay')
    overlay.setAttribute('aria-hidden', 'true')
    overlay.hidden = true
    // Straight after the picture, so it sits under everything else laid over it.
    canvas.after(overlay)
    const ctx = overlay.getContext('2d')!

    // The colours of the status dot, for marking which expression is on.
    const style = getComputedStyle(document.documentElement)
    const tones = Object.fromEntries(
      EXPRESSIONS.map((e) => [e, style.getPropertyValue(`--${e}`).trim() || '#ffffff']),
    ) as Record<Expression, string>

    const stats = {
      fps: new Label(el('span', 'debug-fps')),
      faces: new Label(el('span', '')),
      size: new Label(el('span', '')),
      tracking: new Label(el('span', '')),
    }
    const statsRow = el('p', 'debug-stats')
    statsRow.append(stats.fps.root, stats.faces.root, stats.size.root, stats.tracking.root)

    // The expressions, in the order they take priority over one another.
    const expressionList = el('div', 'debug-rows debug-expressions')
    const expressions = {} as Record<Expression, ExpressionRow>
    for (const expression of EXPRESSIONS) {
      const root = el('div', 'debug-row')
      root.dataset.expression = expression
      const bar = new Bar()
      bar.mark('off', RULES[expression].off)
      bar.mark('on', RULES[expression].on)
      const value = new Label(el('span', 'debug-value', NO_VALUE))
      root.append(el('span', 'debug-name', expression), bar.root, value.root)
      expressionList.append(root)
      expressions[expression] = { root, bar, value, state: '' }
    }

    const byHand = el('p', 'debug-note', 'Picker is not on Auto.')
    byHand.hidden = true

    const more = el('button', 'debug-more', 'Measurements')
    more.type = 'button'
    more.setAttribute('aria-controls', 'debug-measures')

    const measureList = el('div', 'debug-rows debug-measures')
    measureList.id = 'debug-measures'
    const columns = el('div', 'debug-row debug-columns')
    columns.append(
      el('span', ''),
      el('span', ''),
      el('span', 'debug-value', 'raw'),
      el('span', 'debug-value debug-rest', 'rest'),
      el('span', 'debug-value debug-used', 'used'),
    )
    columns.children[2].setAttribute('title', 'What the tracker reads')
    columns.children[3].setAttribute('title', 'Your resting value, from calibration')
    columns.children[4].setAttribute('title', 'What the expression rules are given: the change from rest')
    measureList.append(columns)

    const measures = {} as Record<Measure, MeasureRow>
    for (const [measure, name] of MEASURES) {
      const root = el('div', 'debug-row')
      const bar = new Bar()
      const restMark = bar.mark('rest')
      const raw = new Label(el('span', 'debug-value', NO_VALUE))
      const rest = new Label(el('span', 'debug-value debug-rest', NO_VALUE))
      const used = new Label(el('span', 'debug-value debug-used', NO_VALUE))
      root.append(el('span', 'debug-name', name), bar.root, raw.root, rest.root, used.root)
      measureList.append(root)
      measures[measure] = { bar, restMark, raw, rest, used }
    }

    panel.append(statsRow, expressionList, byHand, more, measureList)
    return { overlay, ctx, tones, stats, expressions, byHand, more, measureList, measures }
  }

  // ---------- The panel's size ----------

  let compact = false
  /** Whether the measurements are listed: null until chosen, which follows the picture's size. */
  let measuresChosen: boolean | null = null
  let measuresOpen = false
  let shownByHand = false
  /** Canvas pixels per CSS pixel on the overlay. */
  let unit = 1

  function showMeasures(): void {
    if (!built) return
    measuresOpen = measuresChosen ?? !compact
    built.more.setAttribute('aria-expanded', String(measuresOpen))
    built.measureList.hidden = !measuresOpen
  }

  // Keeps the overlay as sharp as the screen, and picks the panel to fit the
  // picture. Only watching while the view is on.
  const sizer = new ResizeObserver(([entry]) => {
    if (!built) return
    const { width, height } = entry.contentRect
    unit = window.devicePixelRatio || 1
    built.overlay.width = Math.max(1, Math.round(width * unit))
    built.overlay.height = Math.max(1, Math.round(height * unit))
    compact = width < COMPACT_WIDTH || height < COMPACT_HEIGHT
    panel.toggleAttribute('data-compact', compact)
    showMeasures()
  })

  // ---------- Switching on and off ----------

  const isOn = () => chosen && showing

  let statsSince = 0
  let frames = 0
  let trackedCount = 0
  let trackedMs = 0
  let textAt = -Infinity

  function apply(): void {
    button.hidden = !showing
    button.setAttribute('aria-pressed', String(chosen))
    const on = isOn()
    if (on && !built) {
      built = build()
      built.more.addEventListener('click', () => {
        measuresChosen = !measuresOpen
        showMeasures()
      })
    }
    panel.hidden = !on
    if (!built) return
    built.overlay.hidden = !on
    sizer.disconnect()
    if (on) {
      sizer.observe(built.overlay)
      statsSince = performance.now()
      frames = trackedCount = trackedMs = 0
      textAt = -Infinity
    } else {
      built.ctx.clearRect(0, 0, built.overlay.width, built.overlay.height)
    }
  }

  function choose(value: boolean): void {
    chosen = value
    saveChoice(value)
    apply()
  }

  button.addEventListener('click', () => choose(!chosen))
  window.addEventListener('keydown', (event) => {
    if (!showing || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key.toLowerCase() === 'd') choose(!chosen)
  })
  apply()

  // ---------- Marks on the face ----------

  const xs = new Float32Array(POINTS)
  const ys = new Float32Array(POINTS)

  /**
   * Draws one face: a dot on every landmark, and lines along the tracker's
   * contours (face outline, eyes, brows, lips) with a ring on each iris. The
   * lines take the colour of the expression that is on for that face. `tag`
   * numbers the face when there is more than one.
   */
  function drawFace(
    { overlay, ctx, tones }: NonNullable<typeof built>,
    points: NormalizedLandmark[],
    tracker: EmotionTracker,
    mirrored: boolean,
    tag: string,
  ): void {
    const { width, height } = overlay
    const count = Math.min(points.length, POINTS)
    for (let i = 0; i < count; i++) {
      xs[i] = (mirrored ? 1 - points[i].x : points[i].x) * width
      ys[i] = points[i].y * height
    }
    if (count <= SIDE_B) return

    // Sizes follow the face, within limits, so a distant face is not a blob.
    const faceWidth = Math.hypot(xs[SIDE_B] - xs[SIDE_A], ys[SIDE_B] - ys[SIDE_A])
    const dot = Math.min(2.2 * unit, Math.max(0.8 * unit, faceWidth / 130))
    const line = Math.min(1.6 * unit, Math.max(unit, faceWidth / 220))

    // Everything is drawn twice, dark then light, to show on any picture.
    const edge = 0.5 * unit
    ctx.beginPath()
    for (let i = 0; i < count; i++) {
      ctx.rect(xs[i] - dot / 2 - edge, ys[i] - dot / 2 - edge, dot + 2 * edge, dot + 2 * edge)
    }
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)'
    ctx.fill()
    ctx.beginPath()
    for (let i = 0; i < count; i++) ctx.rect(xs[i] - dot / 2, ys[i] - dot / 2, dot, dot)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
    ctx.fill()

    ctx.beginPath()
    for (const { start, end } of FaceLandmarker.FACE_LANDMARKS_CONTOURS) {
      if (start >= count || end >= count) continue
      ctx.moveTo(xs[start], ys[start])
      ctx.lineTo(xs[end], ys[end])
    }
    for (const [centre, ...rim] of IRISES) {
      if (rim[rim.length - 1] >= count) continue
      let radius = 0
      for (const i of rim) radius += Math.hypot(xs[i] - xs[centre], ys[i] - ys[centre])
      radius /= rim.length
      ctx.moveTo(xs[centre] + radius, ys[centre])
      ctx.arc(xs[centre], ys[centre], radius, 0, Math.PI * 2)
    }
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = line + 2 * edge
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.3)'
    ctx.stroke()
    ctx.lineWidth = line
    ctx.strokeStyle = tracker.emotion === 'neutral' ? 'rgba(255, 255, 255, 0.95)' : tones[tracker.emotion]
    ctx.stroke()

    if (!tag) return
    const size = 11 * unit
    const x = xs[FOREHEAD]
    const y = Math.max(size, ys[FOREHEAD] - faceWidth * 0.12)
    ctx.beginPath()
    ctx.arc(x, y, size * 0.85, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(28, 28, 30, 0.72)'
    ctx.fill()
    ctx.font = `600 ${size}px ${MONO}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#ffffff'
    ctx.fillText(tag, x, y + unit * 0.5)
  }

  // ---------- Readings ----------

  function showStats(view: NonNullable<typeof built>, frame: DebugFrame, now: number): void {
    const seconds = (now - statsSince) / 1000
    view.stats.fps.set(`${Math.round(frames / seconds)} fps`)
    // A photo is tracked for its first few frames and then left alone.
    if (trackedCount === 0) view.stats.tracking.set('tracking idle')
    else {
      const each = trackedMs / trackedCount
      view.stats.tracking.set(
        `tracking ${Math.round(trackedCount / seconds)}/s at ${each.toFixed(each < 10 ? 1 : 0)} ms`,
      )
    }
    const faces = frame.faces.length
    view.stats.faces.set(faces === 0 ? 'no face' : faces === 1 ? '1 face' : `face 1 of ${faces}`)
    view.stats.size.set(`${frame.width}×${frame.height}`)
    statsSince = now
    frames = trackedCount = trackedMs = 0
  }

  function showReadings(view: NonNullable<typeof built>, frame: DebugFrame, writeText: boolean): void {
    const raw = frame.scores
    const primary = raw ? frame.trackers[0] : null
    const { rest } = frame

    for (const expression of EXPRESSIONS) {
      const row = view.expressions[expression]
      const score = primary ? primary.scores[expression] : 0
      row.bar.set(score)
      // "on": its filter is showing. "over": past its threshold but waiting,
      // behind its hold time or an expression that ranks above it.
      const state = !primary
        ? ''
        : primary.emotion === expression
          ? 'on'
          : score > RULES[expression].on
            ? 'over'
            : ''
      if (state !== row.state) {
        row.state = state
        if (state) row.root.dataset.state = state
        else delete row.root.dataset.state
      }
      if (writeText) row.value.set(primary ? score.toFixed(2) : NO_VALUE)
    }

    if (frame.byHand !== shownByHand) {
      shownByHand = frame.byHand
      view.byHand.hidden = !frame.byHand
    }
    if (!measuresOpen) return

    const used = raw && rest ? fromRest(raw, rest) : null
    if (view.measureList.hasAttribute('data-rest') !== (rest !== null)) {
      view.measureList.toggleAttribute('data-rest', rest !== null)
    }
    for (const [measure, , times] of MEASURES) {
      const row = view.measures[measure]
      row.bar.set(raw ? raw[measure] * times : 0)
      if (!writeText) continue
      row.raw.set(raw ? (raw[measure] * times).toFixed(2) : NO_VALUE)
      if (!rest) continue
      row.restMark.style.left = `${clamp01(rest[measure] * times) * 100}%`
      row.rest.set((rest[measure] * times).toFixed(2))
      row.used.set(used ? (used[measure] * times).toFixed(2) : NO_VALUE)
    }
  }

  return {
    get on() {
      return isOn()
    },

    setShowing(value) {
      if (value === showing) return
      showing = value
      apply()
    },

    tracked(milliseconds) {
      trackedCount++
      trackedMs += milliseconds
    },

    frame(frame) {
      if (!built || !isOn()) return
      const now = performance.now()
      frames++

      const { overlay, ctx } = built
      ctx.clearRect(0, 0, overlay.width, overlay.height)
      const several = frame.faces.length > 1
      frame.faces.forEach((points, i) => {
        drawFace(built!, points, frame.trackers[i], frame.mirrored, several ? String(i + 1) : '')
      })

      const writeText = now - textAt >= TEXT_INTERVAL_MS
      if (writeText) textAt = now
      showReadings(built, frame, writeText)
      if (now - statsSince >= STATS_INTERVAL_MS) showStats(built, frame, now)
    },
  }
}
