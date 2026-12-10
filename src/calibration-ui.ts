import './calibration.css'
import type { NormalizedLandmark } from '@mediapipe/tasks-vision'
import {
  BaselineSampler,
  baselineOutdated,
  fromRest,
  loadBaseline,
  saveBaseline,
} from './calibration.ts'
import type { Baseline } from './calibration.ts'
import type { ExpressionScores } from './emotion.ts'
import { setupScan } from './scan.ts'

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
   * without a resting face on record opens the calibration step, starting
   * with its introduction. It does nothing for files.
   */
  setLive(live: boolean): void
  /** The measurements as the expression rules should see them. */
  adjust(scores: ExpressionScores): ExpressionScores
  /**
   * Call once per drawn frame. Returns true while calibration is using the
   * status capsule and the hint line, which the caller should then leave alone.
   */
  frame(frame: CalibrationFrame): boolean
}

export interface CalibrationFrame {
  /** The first face's raw measurements, or null when no face is in view. */
  scores: ExpressionScores | null
  /** The first face's landmarks as fractions of the picture, or null without a face. */
  landmarks: NormalizedLandmark[] | null
  /** The number of faces in view. */
  faceCount: number
  /** True when the picture is drawn flipped left to right. */
  mirrored: boolean
  dtSeconds: number
}

/** What the step is doing: measuring, or why it is waiting. */
type Showing = 'measuring' | 'no-face' | 'lost' | 'crowd'

interface Step {
  /** True while the introduction is up and measuring has not been asked for yet. */
  intro: boolean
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
const INTRO_HINT = 'Calibration comes first. Filters and the shutter switch on when it is done.'
const STEP_HINT =
  'Hold a relaxed face for a couple of seconds. Filters and the shutter switch on when it is measured.'

// Below this height the card would cover too much of the picture, the face
// included, so it shrinks to a single line and the introduction tightens up.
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
 * resting face on record, behind an introduction that says what is about to
 * happen and waits to be told to start. The action in the navigation bar
 * opens it without the introduction. Its outcome is shown in the status
 * capsule and the hint line.
 *
 * `onActiveChange` is called whenever the step opens or closes.
 */
export function setupCalibration(
  canvas: HTMLCanvasElement,
  onActiveChange: (active: boolean) => void,
): Calibration {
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
  card.tabIndex = -1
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

  // The introduction: a panel in the middle of the picture, shown before the
  // card the first time. Measuring waits for its button, so nobody is
  // measured while still settling in front of the camera.
  const intro = html('div', 'calibration-intro')
  intro.hidden = true
  const panel = html('div', 'calibration-intro-panel')
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-labelledby', 'calibration-intro-title')
  panel.setAttribute('aria-describedby', 'calibration-intro-body')
  const introTitle = html('h2', 'calibration-intro-title')
  introTitle.id = 'calibration-intro-title'
  const introBody = html('p', 'calibration-intro-body')
  introBody.id = 'calibration-intro-body'
  // A resting face measured before the app read as many expressions as it
  // does now cannot be used. Whoever calibrated then is asked once more, and
  // told why, instead of being walked through it as if for the first time.
  if (baselineOutdated()) {
    introTitle.textContent = 'Time to calibrate again'
    introBody.textContent =
      'The app reads a kiss now, and that takes a few more measurements of your ' +
      'resting face. Hold a neutral face for two seconds, as before.'
  } else {
    introTitle.textContent = 'First, a quick calibration'
    introBody.textContent =
      'Resting faces differ, and a relaxed one can be mistaken for a sad one. ' +
      'Hold a neutral face for two seconds and your expressions are judged against it.'
  }
  const begin = html('button', 'calibration-begin')
  begin.type = 'button'
  begin.textContent = 'Start calibration'
  const decline = html('button', 'calibration-decline')
  decline.type = 'button'
  decline.textContent = 'Skip for now'
  panel.append(introTitle, introBody, begin, decline)
  intro.append(panel)

  frame.append(card, intro)
  const scan = setupScan(canvas)
  new ResizeObserver(() => {
    const compact = frame.clientHeight < COMPACT_BELOW_PX
    card.toggleAttribute('data-compact', compact)
    intro.toggleAttribute('data-compact', compact)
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

  /** Brings up the card and measures from the beginning. */
  function measure(): void {
    if (!step) return
    step.intro = false
    step.sampler = new BaselineSampler()
    step.awaySeconds = 0
    show('measuring')
    hint.textContent = STEP_HINT
    intro.hidden = true
    card.hidden = false
  }

  function open(withIntro: boolean): void {
    release()
    step = { intro: withIntro, sampler: new BaselineSampler(), showing: 'measuring', awaySeconds: 0 }
    // Without a resting face there is nothing to go back to, only on to.
    leave.textContent = stored ? 'Cancel' : 'Skip'
    if (withIntro) {
      hint.textContent = INTRO_HINT
      card.hidden = true
      intro.hidden = false
    } else {
      measure()
    }
    frame.dataset.calibrating = ''
    showAction()
    onActiveChange(true)
  }

  function close(): void {
    if (!step) return
    // Hiding the step would drop keyboard focus if something in it had it.
    const hadFocus = card.contains(document.activeElement) || intro.contains(document.activeElement)
    step = null
    card.hidden = true
    intro.hidden = true
    delete frame.dataset.calibrating
    showAction()
    if (hadFocus && !button.hidden) button.focus({ preventScroll: true })
    onActiveChange(false)
  }

  /** Skip or Cancel: ends the step without measuring anything. */
  function leaveStep(): void {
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
  }

  function finish(rest: Baseline): void {
    stored = rest
    close()
    scan.finish()
    say(
      'done',
      'Calibrated',
      saveBaseline(rest)
        ? 'Done. Expressions are now judged against your resting face.'
        : 'Done for now. This browser could not save it, so it lasts until you leave the page.',
      2.5,
    )
  }

  // Pressing the action is already a request to start, so no introduction.
  button.addEventListener('click', () => {
    if (!live || step) return
    open(false)
    // The action hides while the step is up; its way out takes the focus.
    leave.focus({ preventScroll: true })
  })

  begin.addEventListener('click', () => {
    if (!step?.intro) return
    measure()
    // Focus goes to the card itself, not to Skip: a second press of the key
    // that started calibration should not end it.
    card.focus({ preventScroll: true })
  })

  leave.addEventListener('click', leaveStep)
  decline.addEventListener('click', leaveStep)

  /** Moves the step on by one frame; see `frame`. */
  function advance(scores: ExpressionScores | null, faceCount: number, dtSeconds: number): boolean {
    if (step) {
      // The caller writes the hint when the picture first shows.
      const guidance = step.intro ? INTRO_HINT : STEP_HINT
      if (hint.textContent !== guidance) hint.textContent = guidance
      // Nothing is measured until the introduction's button is pressed.
      if (step.intro) return true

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
  }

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
      scan.clear()
      if (live && !stored && !skipped) {
        open(true)
        // The button that turned the camera on is gone; this is the next one.
        begin.focus({ preventScroll: true })
      }
      showAction()
    },

    adjust(scores) {
      return live && stored ? fromRest(scores, stored) : scores
    },

    frame({ scores, landmarks, faceCount, mirrored, dtSeconds }) {
      if (!live) return false
      const busy = advance(scores, faceCount, dtSeconds)
      // The scan runs while the card's ring fills, on the face being measured.
      const progress =
        step && !step.intro && step.showing === 'measuring' && scores && faceCount === 1
          ? step.sampler.progress
          : null
      scan.frame(landmarks, mirrored, progress, dtSeconds)
      return busy
    },
  }
}
