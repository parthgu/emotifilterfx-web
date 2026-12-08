import './hero-blobs.css'
import { makeBlobs } from './blob-faces.ts'

// How far the blobs lean with the pointer at an edge of the opening screen:
// half of this many pixels, times the blob's --depth in hero-blobs.css.
const LEAN_X = 36
const LEAN_Y = 28
// A blob is left out when it would come this close to the top of the page or
// to the wordmark.
const CLEARANCE = 8

/** How far down the page an element starts, ignoring any transform on the way up. */
function pageTop(element: HTMLElement): number {
  let top = 0
  for (let node: Element | null = element; node instanceof HTMLElement; node = node.offsetParent) {
    top += node.offsetTop
  }
  return top
}

/**
 * Puts the floating blobs around the opening screen's headline: one creature
 * in each of the app's moods. They fly in when the opening screen shows, lean
 * towards the pointer while it is over that screen and watch it with their
 * eyes, and fly back out when the camera or a file is asked for. Nothing else
 * has to tell them: they watch `body[data-mode]` and the Start camera button
 * themselves.
 */
export function setupHeroBlobs(): void {
  const hero = document.querySelector<HTMLElement>('#hero')
  const headline = hero?.querySelector<HTMLElement>('h1')
  const button = hero?.querySelector<HTMLButtonElement>('#start')
  if (!hero || !headline || !button) return
  const wordmark = document.querySelector<HTMLElement>('.wordmark')
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const finePointer = matchMedia('(pointer: fine)')
  const blobs = makeBlobs()

  // The blobs live outside the opening screen's own layout, so that its rise
  // into place on load does not carry them with it. Each has two wrappers:
  // the mark holds its place and its lean, the flight its way in and out.
  const layer = document.createElement('div')
  layer.className = 'hero-blobs'
  layer.setAttribute('aria-hidden', 'true')
  const marks = blobs.faces.map((face) => {
    const mark = document.createElement('span')
    mark.className = 'hero-blob-mark'
    const flight = document.createElement('span')
    flight.className = 'hero-blob-flight'
    flight.append(face)
    mark.append(flight)
    return mark
  })
  layer.append(...marks)
  document.body.append(layer)

  /** Tells the stylesheet where the headline and the button are, and drops any blob with no room. */
  function place(): void {
    // Hidden, the opening screen has no layout; the blobs stay where they were.
    if (hero!.hidden) return
    const headlineTop = pageTop(headline!)
    const buttonTop = pageTop(button!)
    layer.style.setProperty('--headline', `${headlineTop}px`)
    layer.style.setProperty('--headline-end', `${headlineTop + headline!.offsetHeight}px`)
    layer.style.setProperty('--button', `${buttonTop}px`)
    layer.style.setProperty('--button-end', `${buttonTop + button!.offsetHeight}px`)

    // In a short window the headline sits near the top, and a blob above it
    // could be cut off by the window's edge or land on the wordmark. Then
    // every blob above the headline goes, so what is left stays even.
    const wordRight = wordmark ? wordmark.offsetLeft + wordmark.offsetWidth + CLEARANCE : 0
    const wordBottom = wordmark ? pageTop(wordmark) + wordmark.offsetHeight + CLEARANCE : 0
    const above = marks.filter((mark) => mark.offsetTop + mark.offsetHeight <= headlineTop)
    const crowded = above.some((mark) => {
      const cutOff = mark.offsetTop < CLEARANCE
      const onWordmark = mark.offsetLeft < wordRight && mark.offsetTop < wordBottom
      return cutOff || onWordmark
    })
    for (const mark of marks) mark.toggleAttribute('data-crowded', crowded && above.includes(mark))
  }

  // The headline moves when the window changes size and when the text under
  // it grows, a status message for one.
  const resized = new ResizeObserver(place)
  resized.observe(hero)
  if (headline.parentElement) resized.observe(headline.parentElement)

  let pointer: { x: number; y: number } | null = null
  let frame = 0

  function lean(): void {
    frame = 0
    if (!pointer) return
    const box = hero!.getBoundingClientRect()
    if (box.width === 0 || box.height === 0) return
    const x = ((pointer.x - box.left) / box.width - 0.5) * LEAN_X
    const y = ((pointer.y - box.top) / box.height - 0.5) * LEAN_Y
    layer.style.setProperty('--px', `${x.toFixed(1)}px`)
    layer.style.setProperty('--py', `${y.toFixed(1)}px`)
  }

  /** Back to where the blobs sit with no pointer; they ease there in CSS. */
  function rest(): void {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    pointer = null
    layer.style.setProperty('--px', '0px')
    layer.style.setProperty('--py', '0px')
  }

  // Set while the pointer is being followed; aborting it removes the listeners.
  let following: AbortController | null = null

  function sync(): void {
    // The blobs leave as soon as the camera or a file is asked for, so they
    // are usually gone by the time the picture shows. The Start camera button
    // says when: it is busy while the camera starts and disabled while a file
    // opens. If asking fails, the button comes back and so do they.
    const showing = document.body.dataset.mode === 'camera'
    const asked = button!.disabled || button!.getAttribute('aria-busy') === 'true'
    const home = !showing && !asked
    // Any still leaving when the picture shows go at once, as the rest of the
    // opening screen does: a blob is never drawn over the camera.
    if (showing) layer.hidden = true
    if (home && layer.hidden) {
      // Back from being put away. The blobs are laid out once more before
      // they are marked as showing, so they have somewhere to fly in from.
      layer.hidden = false
      void layer.offsetWidth
    }
    layer.toggleAttribute('data-home', home)
    // Their eyes follow the pointer only on the opening screen.
    blobs.watch(home)

    // The pointer is only listened to on the opening screen, with a mouse or
    // trackpad, and with motion allowed. Nothing runs while the camera is on.
    const follow = home && finePointer.matches && !reduceMotion.matches
    if (follow === (following !== null)) return
    if (following) {
      following.abort()
      following = null
      rest()
      return
    }
    following = new AbortController()
    const listening = { signal: following.signal, passive: true }
    hero!.addEventListener(
      'pointermove',
      (event) => {
        pointer = { x: event.clientX, y: event.clientY }
        // At most one update a frame, however fast the events arrive.
        frame ||= requestAnimationFrame(lean)
      },
      listening,
    )
    hero!.addEventListener('pointerleave', rest, listening)
  }

  // The blobs fly in from the style they have when the page first lays them
  // out, which fit() and place() make it do. With reduced motion they are
  // marked as showing before that, so they are simply there.
  if (reduceMotion.matches) sync()
  blobs.fit()
  place()
  sync()

  // A blob that has finished moving aims its eyes from where it is now. And
  // once the last one has left, the whole layer is put away, so their
  // breathing and blinking cost nothing while the camera is being waited for.
  let settling = 0
  layer.addEventListener('transitionend', (event) => {
    const away = !layer.hasAttribute('data-home')
    if (event.target === layer && event.propertyName === 'visibility' && away) {
      layer.hidden = true
      return
    }
    if (away) return
    settling ||= requestAnimationFrame(() => {
      settling = 0
      blobs.moved()
    })
  })

  new MutationObserver(sync).observe(document.body, {
    attributes: true,
    attributeFilter: ['data-mode'],
  })
  new MutationObserver(sync).observe(button, {
    attributes: true,
    attributeFilter: ['disabled', 'aria-busy'],
  })
  reduceMotion.addEventListener('change', sync)
  finePointer.addEventListener('change', sync)
}
