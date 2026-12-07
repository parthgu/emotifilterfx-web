import './calibration.css'
import {
  BaselineSampler,
  clearBaseline,
  fromRest,
  loadBaseline,
  saveBaseline,
} from './calibration.ts'
import type { Baseline } from './calibration.ts'
import type { ExpressionScores } from './emotion.ts'

export interface Calibration {
  /** The resting face in use: null without one, and always null for a photo or video file. */
  readonly baseline: Baseline | null
  /** Tells calibration whether the live camera is showing. It does nothing for files. */
  setLive(live: boolean): void
  /** The measurements as the expression rules should see them. */
  adjust(scores: ExpressionScores): ExpressionScores
  /**
   * Call once per drawn frame with the first face's raw measurements, or null
   * when no face is in view. Returns true while calibration is using the
   * status capsule and the hint line, which the caller should then leave alone.
   */
  frame(scores: ExpressionScores | null, dtSeconds: number): boolean
}

type Notice = 'measuring' | 'done' | 'stopped' | 'reset'

// The tracker can lose a face for a frame or two without it having left.
const MISSING_SECONDS = 0.3

const SVG = 'http://www.w3.org/2000/svg'

function svg(name: string, attributes: Record<string, string>): SVGElement {
  const element = document.createElementNS(SVG, name)
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value)
  return element
}

/**
 * The "Calibrate" action in the navigation bar. Measuring progress and the
 * outcome are shown in the status capsule over the video and the hint line.
 */
export function setupCalibration(): Calibration {
  const button = document.querySelector<HTMLButtonElement>('#calibrate')!
  const capsule = document.querySelector<HTMLElement>('.capsule')!
  const capsuleLabel = document.querySelector<HTMLElement>('#capsule-label')!
  const hint = document.querySelector<HTMLElement>('#hint')!

  // Stands in for the capsule's status dot: a ring that fills while
  // measuring, then a tick.
  const mark = svg('svg', { class: 'calibration-mark', viewBox: '0 0 14 14', 'aria-hidden': 'true' })
  const ring = svg('circle', {
    class: 'progress',
    cx: '7',
    cy: '7',
    r: '5.5',
    pathLength: '1',
    transform: 'rotate(-90 7 7)',
  })
  mark.append(
    svg('circle', { class: 'track', cx: '7', cy: '7', r: '5.5' }),
    ring,
    svg('path', { class: 'tick', d: 'M3 7.5 5.9 10.3 11 4.2' }),
  )
  capsuleLabel.before(mark)

  let stored = loadBaseline()
  let live = false
  let sampler: BaselineSampler | null = null
  let missingSeconds = 0
  /** Seconds left to show the outcome of the last action; 0 when there is none. */
  let noticeSeconds = 0

  function showAction(): void {
    button.hidden = !live
    if (sampler) button.textContent = 'Cancel'
    else if (!stored) button.textContent = 'Calibrate'
    else {
      // The second word is hidden from view on a narrow screen, where the
      // navigation bar has no room for it.
      const rest = document.createElement('span')
      rest.className = 'wide'
      rest.textContent = ' calibration'
      button.replaceChildren('Reset', rest)
    }
  }

  function say(notice: Notice, label: string, guidance: string, seconds = 0): void {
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

  function begin(): void {
    sampler = new BaselineSampler()
    missingSeconds = 0
    ring.style.strokeDashoffset = '1'
    say('measuring', 'Hold still', 'Relax your face and look at the camera for two seconds.')
  }

  function finish(rest: Baseline): void {
    sampler = null
    stored = rest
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
    if (!live) return
    if (sampler) {
      sampler = null
      release()
    } else if (stored) {
      stored = null
      clearBaseline()
      say(
        'reset',
        'Calibration reset',
        'Calibration cleared. Expressions are judged the standard way again.',
        2.5,
      )
    } else {
      begin()
    }
    showAction()
  })

  showAction()

  return {
    get baseline() {
      return live ? stored : null
    },

    setLive(value) {
      live = value
      sampler = null
      release()
      showAction()
    },

    adjust(scores) {
      return live && stored ? fromRest(scores, stored) : scores
    },

    frame(scores, dtSeconds) {
      if (!live) return false

      if (sampler) {
        if (scores) {
          missingSeconds = 0
          sampler.add(scores, dtSeconds)
        } else {
          missingSeconds += dtSeconds
        }
        ring.style.strokeDashoffset = String(1 - sampler.progress)

        if (missingSeconds > MISSING_SECONDS) {
          sampler = null
          say(
            'stopped',
            'Stopped',
            'Calibration stopped because no face was in view. Stay in frame and try again.',
            3.5,
          )
          showAction()
        } else if (sampler.done) {
          finish(sampler.baseline())
          showAction()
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
