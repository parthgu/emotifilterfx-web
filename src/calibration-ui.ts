import './calibration.css'
import { BaselineSampler, fromRest, loadBaseline, saveBaseline } from './calibration.ts'
import type { Baseline } from './calibration.ts'
import type { ExpressionScores } from './emotion.ts'

export interface Calibration {
  /** The resting face in use: null without one, and always null for a photo or video file. */
  readonly baseline: Baseline | null
  /**
   * True while the calibration step is up. The caller reads no expression and
   * draws no filter meanwhile.
   */
  readonly active: boolean
  /**
   * Tells calibration whether the live camera is showing. Turning it on
   * without a resting face on record opens the calibration step. It does
   * nothing for files.
   */
  setLive(live: boolean): void
  /** The measurements as the expression rules should see them. */
  adjust(scores: ExpressionScores): ExpressionScores
  /**
   * Call once per drawn frame with the first face's raw measurements (null
   * when no face is in view) and the number of faces in view. Returns true
   * while calibration is using the status capsule and the hint line, which
   * the caller should then leave alone.
   */
  frame(scores: ExpressionScores | null, faceCount: number, dtSeconds: number): boolean
}

/** What the step is doing: measuring, or why it is waiting. */
type Showing = 'measuring' | 'no-face' | 'lost' | 'crowd'

interface Step {
  sampler: BaselineSampler
  showing: Showing
  /** Seconds since exactly one face was last in view. */
  awaySeconds: number
}

const WORDING: Record<Showing, { title: string; body: string }> = {
  measuring: {
    title: 'Relax your face',
    body: 'Look at the camera and hold still. No need to smile.',
  },
  'no-face': {
    title: 'Looking for your face',
    body: 'Move into frame so the camera can see you.',
  },
  lost: {
    title: 'Looking for your face',
    body: 'Move back into frame and measuring starts again.',
  },
  crowd: {
    title: 'One face at a time',
    body: 'Ask anyone else to step out of view for a moment.',
  },
}

// Under the picture, where it also explains the dimmed shutter. On a small
// picture the card shows only its title, so the instruction is repeated here.
const STEP_HINT =
  'Hold a relaxed face for a couple of seconds. Filters and the shutter switch on when it is measured.'

// Below this height the card would cover too much of the picture, the face
// included, so it shrinks to a single line.
const COMPACT_BELOW_PX = 300

// The tracker can lose a face, or see a second one, for a frame or two
// without anything having changed in front of the camera.
const MISSING_SECONDS = 0.3

const SVG = 'http://www.w3.org/2000/svg'

function svg(name: string, attributes: Record<string, string>): SVGElement {
  const element = document.createElementNS(SVG, name)
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value)
  return element
}

function html<K extends keyof HTMLElementTagNameMap>(
  name: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(name)
  element.className = className
  return element
}

/**
 * The calibration step: a card over the picture that asks for a relaxed face
 * and measures it. It opens by itself when the camera starts without a
 * resting face on record, and from the action in the navigation bar. Its
 * outcome is shown in the status capsule and the hint line.
 *
 * `onActiveChange` is called whenever the step opens or closes.
 */
export function setupCalibration(onActiveChange: (active: boolean) => void): Calibration {
  const button = document.querySelector<HTMLButtonElement>('#calibrate')!
  const capsule = document.querySelector<HTMLElement>('.capsule')!
  const capsuleLabel = document.querySelector<HTMLElement>('#capsule-label')!
  const hint = document.querySelector<HTMLElement>('#hint')!
  const frame = capsule.parentElement!

  // Stands in for the capsule's status dot while it reports an outcome: a
  // tick when calibrated, an empty ring when skipped.
  const mark = svg('svg', { class: 'calibration-mark', viewBox: '0 0 14 14', 'aria-hidden': 'true' })
  mark.append(
    svg('circle', { class: 'track', cx: '7', cy: '7', r: '5.5' }),
    svg('path', { class: 'tick', d: 'M3 7.5 5.9 10.3 11 4.2' }),
  )
  capsuleLabel.before(mark)

  // The card takes the capsule's place at the top of the picture. Like the
  // capsule it sits beside the canvas, so it never appears in a photo or video.
  const card = html('div', 'calibration-card')
  card.hidden = true
  const dial = svg('svg', { class: 'calibration-dial', viewBox: '0 0 30 30', 'aria-hidden': 'true' })
  const ring = svg('circle', {
    class: 'progress',
    cx: '15',
    cy: '15',
    r: '12.5',
    pathLength: '1',
    transform: 'rotate(-90 15 15)',
  })
  dial.append(svg('circle', { class: 'track', cx: '15', cy: '15', r: '12.5' }), ring)
  const text = html('div', 'calibration-text')
  text.setAttribute('role', 'status')
  const title = html('p', 'calibration-title')
  const body = html('p', 'calibration-body')
  text.append(title, body)
  const leave = html('button', 'calibration-leave')
  leave.type = 'button'
  card.append(dial, text, leave)
  frame.append(card)
  new ResizeObserver(() => {
    card.toggleAttribute('data-compact', frame.clientHeight < COMPACT_BELOW_PX)
  }).observe(frame)

  let stored = loadBaseline()
  let live = false
  let step: Step | null = null
  /** Set by Skip. The step does not open by itself again until the page is reloaded. */
  let skipped = false
  /** Seconds left to show the outcome of the last action; 0 when there is none. */
  let noticeSeconds = 0

  function showAction(): void {
    button.hidden = !live || step !== null
    button.textContent = stored ? 'Recalibrate' : 'Calibrate'
  }

  function show(showing: Showing): void {
    if (!step) return
    step.showing = showing
    title.textContent = WORDING[showing].title
    body.textContent = WORDING[showing].body
    card.dataset.showing = showing
    if (showing !== 'measuring') ring.style.strokeDashoffset = '1'
  }

  function say(notice: 'done' | 'skipped', label: string, guidance: string, seconds: number): void {
    capsule.dataset.calibration = notice
    capsuleLabel.textContent = label
    hint.textContent = guidance
    noticeSeconds = seconds
  }

  /** Hands the capsule and hint back; the caller refills them on its next frame. */
  function release(): void {
    delete capsule.dataset.calibration
    noticeSeconds = 0
  }

  function open(): void {
    release()
    step = { sampler: new BaselineSampler(), showing: 'measuring', awaySeconds: 0 }
    // Without a resting face there is nothing to go back to, only on to.
    leave.textContent = stored ? 'Cancel' : 'Skip'
    show('measuring')
    hint.textContent = STEP_HINT
    card.hidden = false
    frame.dataset.calibrating = ''
    showAction()
    onActiveChange(true)
  }

  function close(): void {
    if (!step) return
    // Hiding the card would drop keyboard focus if its button had it.
    const hadFocus = document.activeElement === leave
    step = null
    card.hidden = true
    delete frame.dataset.calibrating
    showAction()
    if (hadFocus && !button.hidden) button.focus({ preventScroll: true })
    onActiveChange(false)
  }

  function finish(rest: Baseline): void {
    stored = rest
    close()
    say(
      'done',
      'Calibrated',
      saveBaseline(rest)
        ? 'Done. Expressions are now judged against your resting face.'
        : 'Done for now. This browser could not save it, so it lasts until you leave the page.',
      2.5,
    )
  }

  button.addEventListener('click', () => {
    if (!live || step) return
    open()
    // The action hides while the step is up; its way out takes the focus.
    leave.focus({ preventScroll: true })
  })

  leave.addEventListener('click', () => {
    if (!step) return
    close()
    // Cancelling a second go keeps the resting face already on record.
    if (stored) return
    skipped = true
    say(
      'skipped',
      'Not calibrated',
      'Skipped. A relaxed face can be read as an expression until you press Calibrate.',
      4,
    )
  })

  showAction()

  return {
    get baseline() {
      return live ? stored : null
    },

    get active() {
      return step !== null
    },

    setLive(value) {
      live = value
      close()
      release()
      if (live && !stored && !skipped) open()
      showAction()
    },

    adjust(scores) {
      return live && stored ? fromRest(scores, stored) : scores
    },

    frame(scores, faceCount, dtSeconds) {
      if (!live) return false

      if (step) {
        // The caller writes the hint when the picture first shows.
        if (hint.textContent !== STEP_HINT) hint.textContent = STEP_HINT

        if (scores && faceCount === 1) {
          step.awaySeconds = 0
          if (step.showing !== 'measuring') {
            step.sampler = new BaselineSampler()
            show('measuring')
          }
          step.sampler.add(scores, dtSeconds)
          ring.style.strokeDashoffset = String(1 - step.sampler.progress)
          if (step.sampler.done) finish(step.sampler.baseline())
          return true
        }

        // Nobody, or more than one person. Wait, say why, and start measuring
        // from the beginning when one face is back: what was measured so far
        // may not be the same face or the same expression.
        step.awaySeconds += dtSeconds
        if (step.showing !== 'measuring' || step.awaySeconds > MISSING_SECONDS) {
          const waiting: Showing =
            faceCount > 1
              ? 'crowd'
              : step.showing === 'lost' || step.sampler.progress > 0
                ? 'lost'
                : 'no-face'
          if (waiting !== step.showing) show(waiting)
        }
        return true
      }

      if (noticeSeconds > 0) {
        noticeSeconds -= dtSeconds
        if (noticeSeconds > 0) return true
        release()
      }
      return false
    },
  }
}
