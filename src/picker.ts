import './picker.css'
import { isExpression } from './emotion.ts'
import type { Emotion, EmotionTracker, Expression } from './emotion.ts'

/** What the picker is set to: follow the expression, show one filter, or show none. */
export type Choice = 'auto' | Expression | 'off'

/** Each filter's name, in the order the picker lists them. */
const FILTERS: Record<Expression, string> = {
  happy: 'Rainbow',
  sad: 'Tears',
  surprised: 'Surprise lines',
  angry: 'Steam',
  wink: 'Sparkles',
  kiss: 'Hearts',
}
const LISTED = Object.keys(FILTERS) as Expression[]

function isChoice(value: unknown): value is Choice {
  return value === 'auto' || value === 'off' || isExpression(value)
}

export interface Picker {
  readonly choice: Choice
  /** What to hand `EmotionTracker.update`: null lets the expression decide. */
  forced(): Emotion | null
  /**
   * The status label and hint while a filter is chosen by hand, given what is
   * showing on the first face. Null when the usual wording still fits.
   */
  readout(showing: Emotion | 'none'): { label: string; hint: string } | null
  /** Moves the meters to one face's smoothed scores, or to empty without a face. */
  showLevels(tracker: EmotionTracker | null): void
}

// The meters are redrawn a few times a second and only when a score has
// really moved, then glide to the new level in CSS. That keeps them still on
// a still face.
const METER_INTERVAL_MS = 100
const METER_STEP = 0.04
// With reduced motion they move in a few plain steps instead of gliding. A
// score has to go most of the way to the next step before the meter follows,
// so one sitting between two steps does not flip back and forth.
const REDUCED_QUANTUM = 0.25
const REDUCED_STEP = 0.17
// Scrolled-to items stop this far from the strip's edge, clear of the fade.
const EDGE_ROOM = 28

/**
 * Builds the filter picker over the bottom edge of the picture: Auto, each
 * filter, and Off, with a small level under each filter showing how strongly
 * its expression is being read. It sits beside the canvas, not on it, so it
 * never appears in a photo or video. `initial` is the `?force=` URL option.
 */
export function setupPicker(canvas: HTMLCanvasElement, initial: string | null): Picker {
  let choice: Choice = isChoice(initial) ? initial : 'auto'
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')

  const root = document.createElement('div')
  root.className = 'picker'
  const strip = document.createElement('div')
  strip.className = 'picker-strip'
  strip.setAttribute('role', 'radiogroup')
  strip.setAttribute('aria-label', 'Filter')
  root.append(strip)

  const items = new Map<Choice, HTMLLabelElement>()
  const fills = new Map<Expression, HTMLElement>()

  function addItem(value: Choice, name: string): void {
    const item = document.createElement('label')
    item.className = 'picker-item'
    item.dataset.choice = value

    const input = document.createElement('input')
    input.type = 'radio'
    input.name = 'filter'
    input.value = value
    input.checked = value === choice
    input.addEventListener('change', () => {
      if (!input.checked) return
      choice = value
      reveal(item, true)
    })

    const face = document.createElement('span')
    face.className = 'picker-face'
    const label = document.createElement('span')
    label.className = 'picker-name'
    label.textContent = name
    face.append(label)

    if (isExpression(value)) {
      // Decoration only: the status label already tells screen readers which
      // expression is being read, and a moving level would only be noise.
      const meter = document.createElement('span')
      meter.className = 'picker-meter'
      meter.setAttribute('aria-hidden', 'true')
      const fill = document.createElement('i')
      meter.append(fill)
      face.append(meter)
      fills.set(value, fill)
    }

    item.append(input, face)
    strip.append(item)
    items.set(value, item)
  }

  addItem('auto', 'Auto')
  for (const expression of LISTED) addItem(expression, FILTERS[expression])
  addItem('off', 'Off')
  canvas.after(root)

  /** Fades whichever end of the strip has more to scroll to. */
  function markEnds(): void {
    const room = strip.scrollWidth - strip.clientWidth
    strip.toggleAttribute('data-more-before', strip.scrollLeft > 1)
    strip.toggleAttribute('data-more-after', strip.scrollLeft < room - 1)
  }

  /** Scrolls the strip so that `item` is in view. */
  function reveal(item: HTMLElement, smoothly: boolean): void {
    const start = item.offsetLeft - EDGE_ROOM
    const end = item.offsetLeft + item.offsetWidth + EDGE_ROOM
    let left: number
    if (start < strip.scrollLeft) left = start
    else if (end > strip.scrollLeft + strip.clientWidth) left = end - strip.clientWidth
    else return
    strip.scrollTo({ left, behavior: smoothly && !reduceMotion.matches ? 'smooth' : 'instant' })
  }

  strip.addEventListener('scroll', markEnds, { passive: true })
  // Runs when the strip first appears and whenever the picture changes size.
  new ResizeObserver(() => {
    reveal(items.get(choice)!, false)
    markEnds()
  }).observe(strip)

  const shown = Object.fromEntries(LISTED.map((e) => [e, 0])) as Record<Expression, number>
  let lastMeterTime = -Infinity
  let lit: Expression | null = null

  return {
    get choice() {
      return choice
    },

    forced() {
      if (choice === 'auto') return null
      return choice === 'off' ? 'neutral' : choice
    },

    readout(showing) {
      if (choice === 'auto') return null
      if (choice === 'off') {
        return { label: 'Filters off', hint: 'No filters shown. Choose Auto to follow expressions.' }
      }
      // Without a face there is nothing to put the filter on; say so as usual.
      if (showing === 'none') return null
      const name = FILTERS[choice]
      return { label: name, hint: `${name} on for every face. Choose Auto to follow expressions.` }
    },

    showLevels(tracker) {
      const now = performance.now()
      if (now - lastMeterTime < METER_INTERVAL_MS) return
      lastMeterTime = now

      const reduced = reduceMotion.matches
      for (const expression of LISTED) {
        const score = Math.min(1, Math.max(0, tracker?.scores[expression] ?? 0))
        // Nearly empty and nearly full are drawn as exactly that.
        let level = score < 0.03 ? 0 : score > 0.97 ? 1 : score
        if (reduced) level = Math.round(level / REDUCED_QUANTUM) * REDUCED_QUANTUM
        const before = shown[expression]
        if (level === before) continue
        const settled = level === 0 || level === 1
        if (!settled && Math.abs(score - before) < (reduced ? REDUCED_STEP : METER_STEP)) continue
        shown[expression] = level
        fills.get(expression)!.style.transform = `scaleX(${level.toFixed(3)})`
      }

      // In Auto, the meter of the filter that has switched on takes its colour.
      const next = choice === 'auto' && tracker && isExpression(tracker.emotion) ? tracker.emotion : null
      if (next !== lit) {
        if (lit) delete items.get(lit)!.dataset.on
        if (next) items.get(next)!.dataset.on = ''
        lit = next
      }
    },
  }
}
