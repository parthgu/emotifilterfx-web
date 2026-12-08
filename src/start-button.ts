import './start-button.css'

export interface StartButton {
  /** Shows the wait for the camera in the button, or puts "Start camera" back. */
  setBusy(busy: boolean): void
}

// How long the button takes to reach the width of its new label, and the
// curve it follows: --ease-out in style.css.
const RESIZE_MS = 420
const RESIZE_EASING = 'cubic-bezier(0.16, 1, 0.3, 1)'

/**
 * The Start camera button, which is its own progress indicator. While busy it
 * shows a spinner and "Starting camera" in place of "Start camera"; the two
 * labels are in index.html and start-button.css shows the one in use.
 *
 * A busy button stays focusable, so the keyboard focus that pressed it is not
 * lost. It is marked `aria-disabled`, and whoever handles its click ignores
 * one while busy.
 */
export function setupStartButton(button: HTMLButtonElement): StartButton {
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')
  let resize: Animation | null = null

  return {
    setBusy(busy) {
      if (busy === (button.getAttribute('aria-busy') === 'true')) return

      // CSS cannot ease a width that follows its content, so measure the
      // button before and after the labels swap and ease between the two.
      // Measuring first means a swap part-way through the last one carries on
      // from where the button has got to.
      const from = button.getBoundingClientRect().width
      resize?.cancel()
      resize = null
      if (busy) {
        button.setAttribute('aria-busy', 'true')
        button.setAttribute('aria-disabled', 'true')
      } else {
        button.removeAttribute('aria-busy')
        button.removeAttribute('aria-disabled')
      }
      const to = button.getBoundingClientRect().width

      // No width at all means the opening screen is hidden.
      if (from === 0 || Math.abs(to - from) < 0.5 || reduceMotion.matches) return
      resize = button.animate(
        { width: [`${from}px`, `${to}px`] },
        { duration: RESIZE_MS, easing: RESIZE_EASING },
      )
    },
  }
}
