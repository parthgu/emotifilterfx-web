import './gallery.css'
import { canFly, fly } from './genie.ts'
import { entry, zip } from './zip.ts'
import type { Entry } from './zip.ts'

export type Kind = 'Photo' | 'Video'

export interface NewCapture {
  /**
   * The finished file, or a promise of one that is still being written.
   * A promise of null means it could not be written.
   */
  file: File | Promise<File | null>
  kind: Kind
  /** The picture as it was when captured; `copyPicture` makes one. */
  picture: HTMLCanvasElement
  /** How long a video is. */
  seconds?: number
  /**
   * Where the picture is on screen and how round its corners are there, for
   * the flight to the stack. Null when the picture is not showing.
   */
  from: { rect: DOMRect; radius: number } | null
  /** White to lay over the picture as it flies, 0 to 1, asked for each frame. See `Flight.veil`. */
  veil?: () => number
}

export interface Gallery {
  /**
   * Sends a photo or video to the stack and keeps it. The flight starts at
   * once and does not wait for the file. Resolves, once the capture is on
   * the stack, with how many are kept now, or with null if there was no file.
   */
  add(capture: NewCapture): Promise<number | null>
  /** Tells screen readers something while the camera screen, and its own status line, is hidden. */
  announce(text: string): void
}

interface Item {
  id: number
  kind: Kind
  file: File
  /** Address of the file for the larger view. Released when the capture is deleted. */
  url: string
  /** A small JPEG of the picture, as a data address, for the stack and the grid. */
  thumb: string
  width: number
  height: number
  takenAt: Date
  seconds: number | null
  /** Saved or shared at least once, so losing this copy would lose nothing. */
  kept: boolean
}

/** How many thumbnails the stack shows, newest on top. */
const PILE = 3
/** Short side of a thumbnail in pixels: twice the size of the largest tile. */
const THUMB_SIDE = 320
/** How long a press on a capture has to last to start selecting. */
const HOLD_MS = 500
/** A press that travels further than this, in pixels, is a scroll or a drag and not a hold. */
const HOLD_SLOP = 10

const SVG = 'http://www.w3.org/2000/svg'

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

function button(className: string, text: string): HTMLButtonElement {
  const node = el('button', className, text)
  node.type = 'button'
  return node
}

function canShare(file: File): boolean {
  try {
    return typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) === true
  } catch {
    return false
  }
}

function download(file: File): void {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  // The browser needs the address for a moment after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** For example `facey-2026-12-07-153012.zip`, in local time, like the captures in it. */
function zipName(): string {
  const now = new Date()
  const two = (value: number) => String(value).padStart(2, '0')
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
  const time = `${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
  return `facey-${day}-${time}.zip`
}

function isCancel(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

function scaledCopy(source: HTMLCanvasElement, scale: number): HTMLCanvasElement {
  const copy = document.createElement('canvas')
  copy.width = Math.max(1, Math.round(source.width * scale))
  copy.height = Math.max(1, Math.round(source.height * scale))
  copy.getContext('2d')!.drawImage(source, 0, 0, copy.width, copy.height)
  return copy
}

/**
 * Copies what a canvas shows right now, at its full size. The copy is what
 * flies to the stack and what the thumbnail is made from, and a photo's file
 * is written from it, so take it at the moment of capture.
 */
export function copyPicture(canvas: HTMLCanvasElement): HTMLCanvasElement {
  return scaledCopy(canvas, 1)
}

function makeThumb(picture: HTMLCanvasElement): string {
  const small = scaledCopy(
    picture,
    Math.min(1, THUMB_SIDE / Math.max(1, Math.min(picture.width, picture.height))),
  )
  const address = small.toDataURL('image/jpeg', 0.82)
  small.width = small.height = 0
  return address
}

function clock(date: Date): string {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** For example `0:08`. */
function length(seconds: number): string {
  const whole = Math.max(1, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

function counted(count: number, one: string): string {
  return `${count} ${one}${count === 1 ? '' : 's'}`
}

function svg(className: string, viewBox: string, ...shapes: SVGElement[]): SVGSVGElement {
  const node = document.createElementNS(SVG, 'svg')
  node.setAttribute('class', className)
  node.setAttribute('viewBox', viewBox)
  node.setAttribute('aria-hidden', 'true')
  node.append(...shapes)
  return node
}

function shape(tag: 'circle' | 'path', attributes: Record<string, string>): SVGElement {
  const node = document.createElementNS(SVG, tag)
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value)
  return node
}

/**
 * Keeps this visit's photos and videos: a small stack of thumbnails in the
 * bottom right corner, a gallery of all of them that the stack opens, and a
 * larger view of one with the things to do with it. Pressing and holding a
 * capture in the gallery starts selecting, to save or delete several at once.
 *
 * Captures are held in memory and nowhere else. They are gone when the tab
 * closes, so the browser is asked to warn before leaving while any has not
 * been saved or shared.
 */
export function setupGallery(): Gallery {
  const items: Item[] = []
  let nextId = 1
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')

  // ---------- The stack ----------

  const stack = button('capture-stack', '')
  stack.hidden = true
  stack.setAttribute('aria-haspopup', 'dialog')
  const pileBox = el('span', 'capture-stack-pile')
  const countBadge = el('span', 'capture-stack-count')
  countBadge.setAttribute('aria-hidden', 'true')
  stack.append(pileBox, countBadge)

  // Heard anywhere on the page. The camera screen has its own status line,
  // but that is hidden with the camera.
  const announcer = el('p', 'visually-hidden')
  announcer.setAttribute('role', 'status')

  /** Captures on their way to the stack: flying, or waiting for their file. */
  let arriving = 0
  /** What to tell screen readers once the gallery has closed with nothing left in it. */
  let parting = ''

  const pile = new Map<number, HTMLImageElement>()

  function renderStack(arrived?: Item, arrival?: 'landed' | 'appeared'): void {
    stack.hidden = items.length === 0 && arriving === 0
    // Laid out but not shown while the first capture is still on its way, so
    // that it has somewhere to fly to.
    stack.toggleAttribute('data-empty', items.length === 0)
    countBadge.textContent = String(items.length)
    stack.setAttribute('aria-label', `${counted(items.length, 'capture')}. Open gallery`)

    const shown = items.slice(0, PILE)
    for (const [id, image] of pile) {
      if (shown.some((item) => item.id === id)) continue
      image.remove()
      pile.delete(id)
    }
    shown.forEach((item, depth) => {
      let image = pile.get(item.id)
      if (!image) {
        image = el('img', 'capture-stack-thumb')
        image.src = item.thumb
        image.alt = ''
        image.draggable = false
        if (item === arrived && arrival) image.dataset.arrival = arrival
        pile.set(item.id, image)
        pileBox.append(image)
      }
      image.dataset.depth = String(depth)
    })
  }

  // ---------- The gallery ----------

  const gallery = el('dialog', 'gallery')
  gallery.setAttribute('aria-labelledby', 'gallery-title')
  const galleryBar = el('header', 'gallery-bar')
  // Names the dialog all the time, and is seen except while selecting.
  const galleryTitle = el('h2', 'gallery-title', 'Captures')
  galleryTitle.id = 'gallery-title'
  // The text buttons are the page's ordinary one, as in the navigation bar.
  const browseActions = el('div', 'gallery-actions')
  // Pressing and holding a capture does the same. This is the way in from
  // the keyboard and for screen readers, which have no press and hold.
  const selectButton = button('text-button', 'Select')
  const saveAll = button('text-button', 'Save all')
  const galleryClose = button('gallery-close', '')
  galleryClose.setAttribute('aria-label', 'Close')
  galleryClose.append(svg('', '0 0 28 28', shape('path', { d: 'M9.5 9.5 18.5 18.5M18.5 9.5 9.5 18.5' })))
  browseActions.append(selectButton, saveAll, galleryClose)

  // While selecting, the title gives way to the number selected and the
  // actions to the ones for the selection.
  const selectedCount = el('p', 'gallery-title')
  const selectActions = el('div', 'gallery-actions')
  const saveSelected = button('text-button', 'Save')
  const deleteSelected = button('text-button gallery-danger', 'Delete')
  const cancelSelect = button('text-button', 'Cancel')
  selectActions.append(saveSelected, deleteSelected, cancelSelect)

  // And both give way to this while a delete waits to be confirmed.
  const galleryConfirm = el('div', 'gallery-confirm')
  galleryConfirm.setAttribute('role', 'group')
  const galleryQuestion = el('p', 'gallery-question')
  galleryQuestion.id = 'gallery-question'
  galleryConfirm.setAttribute('aria-labelledby', 'gallery-question')
  const confirmActions = el('div', 'gallery-actions')
  const keepSelected = button('text-button', 'Cancel')
  const confirmDeleteSelected = button('text-button gallery-danger', 'Delete')
  confirmActions.append(keepSelected, confirmDeleteSelected)
  galleryConfirm.append(galleryQuestion, confirmActions)

  galleryBar.append(galleryTitle, browseActions, selectedCount, selectActions, galleryConfirm)
  const summary = el('p', 'gallery-summary')
  summary.setAttribute('role', 'status')
  const grid = el('ul', 'gallery-grid')
  grid.setAttribute('role', 'list')
  gallery.append(galleryBar, summary, grid)

  interface Tile {
    root: HTMLLIElement
    open: HTMLButtonElement
  }
  const tiles = new Map<number, Tile>()

  /** Choosing captures to save or delete together, in place of opening them. */
  let selecting = false
  const selected = new Set<Item>()
  /** Waiting for a yes or no to deleting the selected captures. */
  let askingAboutSelected = false
  /** Captures are being read into a zip, from Save all or from the selection. */
  let saving = false

  /** A press on a tile that may turn out to be a hold. */
  let press: { item: Item; pointer: number; x: number; y: number; timer: number } | null = null
  /** The press under way has counted as a hold, so the click that ends it must not count too. */
  let held = false
  /** The last press was a finger or a pen, whose long press brings up the browser's menu. */
  let byTouch = false

  function forgetPress(): void {
    if (!press) return
    clearTimeout(press.timer)
    press = null
  }

  function hold(): void {
    if (!press) return
    const { item } = press
    forgetPress()
    held = true
    if (selecting) toggle(item)
    else startSelecting(item)
  }

  function describe(item: Item): string {
    const parts: string[] = [item.kind]
    if (item.seconds !== null) parts.push(length(item.seconds))
    parts.push(clock(item.takenAt))
    return parts.join(' · ')
  }

  function makeTile(item: Item): Tile {
    const root = el('li')
    const open = button('gallery-tile', '')
    const image = el('img')
    image.src = item.thumb
    image.alt = ''
    image.draggable = false
    open.append(image)
    if (item.seconds !== null) open.append(el('span', 'gallery-length', length(item.seconds)))

    open.append(
      svg(
        'gallery-saved',
        '0 0 18 18',
        shape('circle', { cx: '9', cy: '9', r: '9' }),
        shape('path', { d: 'M5 9.4 7.8 12.2 13 6.2' }),
      ),
      // Seen only while selecting: an empty ring, filled and ticked once chosen.
      svg(
        'gallery-tick',
        '0 0 22 22',
        shape('circle', { cx: '11', cy: '11', r: '10.25' }),
        shape('path', { d: 'M7 11.4 9.8 14.2 15 8.2' }),
      ),
    )

    open.addEventListener('pointerdown', (event) => {
      forgetPress()
      held = false
      byTouch = event.pointerType !== 'mouse'
      // The main button or a finger only. Control and a click is a right click on a Mac.
      if (!event.isPrimary || event.button !== 0 || event.ctrlKey) return
      press = {
        item,
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        timer: window.setTimeout(hold, HOLD_MS),
      }
    })
    open.addEventListener('pointermove', (event) => {
      if (!press || event.pointerId !== press.pointer) return
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > HOLD_SLOP) forgetPress()
    })
    // The browser cancels the press when it takes the finger for a scroll.
    for (const end of ['pointerup', 'pointercancel', 'pointerleave'] as const) {
      open.addEventListener(end, forgetPress)
    }
    open.addEventListener('contextmenu', (event) => {
      // A right click keeps its menu.
      if (!byTouch) {
        forgetPress()
        return
      }
      // A long press with a finger would bring up the browser's menu for the
      // picture. Android sends this a little before HOLD_MS is up and sends no
      // click afterwards, so it is taken as the hold.
      event.preventDefault()
      hold()
    })
    open.addEventListener('click', () => {
      if (held) {
        held = false
        return
      }
      if (selecting) toggle(item)
      else openViewer(item)
    })
    root.append(open)
    return { root, open }
  }

  /** `3 photos`, `1 video`, or `2 captures` for a mix. */
  function several(list: Item[]): string {
    const alike = list.every((item) => item.kind === list[0].kind)
    return counted(list.length, alike && list[0] ? list[0].kind.toLowerCase() : 'capture')
  }

  function selection(): Item[] {
    return items.filter((item) => selected.has(item))
  }

  /** Brings the grid, the bar and the summary line up to date. `news` is said first. */
  function renderGallery(news = ''): void {
    for (const [id, tile] of tiles) {
      if (items.some((item) => item.id === id)) continue
      tile.root.remove()
      tiles.delete(id)
    }
    // Oldest first, so that each new tile goes in front of the ones before
    // it. Tiles already in the grid are left where they are, which keeps the
    // keyboard focus on them.
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index]
      let tile = tiles.get(item.id)
      if (!tile) {
        tile = makeTile(item)
        tiles.set(item.id, tile)
        grid.prepend(tile.root)
      }
      tile.open.toggleAttribute('data-kept', item.kept)
      // While selecting, a tile is a switch: pressed is selected.
      if (selecting) tile.open.setAttribute('aria-pressed', String(selected.has(item)))
      else tile.open.removeAttribute('aria-pressed')
      const seconds =
        item.seconds === null ? '' : `, ${counted(Math.max(1, Math.round(item.seconds)), 'second')}`
      tile.open.setAttribute(
        'aria-label',
        `${item.kind}${seconds}, ${clock(item.takenAt)}, ${item.kept ? 'saved' : 'not saved'}`,
      )
    }

    grid.toggleAttribute('data-selecting', selecting)

    galleryTitle.hidden = selecting
    browseActions.hidden = selecting
    selectedCount.hidden = selectActions.hidden = !selecting || askingAboutSelected
    galleryConfirm.hidden = !askingAboutSelected
    selectedCount.textContent = selected.size === 0 ? 'Select' : `${selected.size} selected`
    const noneToSave = selected.size === 0 || saving
    const noneToDelete = selected.size === 0
    // A button that is switched off drops the keyboard focus, so move it first.
    const focused = document.activeElement
    if ((noneToSave && focused === saveSelected) || (noneToDelete && focused === deleteSelected)) {
      cancelSelect.focus()
    }
    saveSelected.disabled = noneToSave
    deleteSelected.disabled = noneToDelete

    const waiting = items.filter((item) => !item.kept).length
    // The same line while selecting. A different one could take more or fewer
    // rows, and move the grid under the finger that is holding a tile.
    const state =
      waiting === 0
        ? 'All saved. These copies stay here until the tab is closed.'
        : `${waiting} not saved. Captures are kept in this tab only, and are gone when it closes.`
    const line = news ? `${news} ${state}` : state
    // Written only when it changes, so that it is not read out again.
    if (summary.textContent !== line) summary.textContent = line

    const nothingToSave = waiting === 0 || saving
    if (nothingToSave && document.activeElement === saveAll) galleryClose.focus()
    saveAll.disabled = nothingToSave
  }

  /** Starts selecting, with the capture that was held, if one was. */
  function startSelecting(first?: Item): void {
    selecting = true
    selected.clear()
    if (first) selected.add(first)
    const fromButton = document.activeElement === selectButton
    renderGallery()
    // The button has gone, and the tiles are what there is to press now.
    if (fromButton) focusTile(0)
  }

  /** Back to pressing a capture to open it. Every capture is kept. `news` is said. */
  function stopSelecting(news = ''): void {
    const lostFocus =
      selectActions.contains(document.activeElement) ||
      galleryConfirm.contains(document.activeElement)
    selecting = false
    askingAboutSelected = false
    selected.clear()
    forgetPress()
    renderGallery(news)
    if (lostFocus && gallery.open) selectButton.focus()
  }

  function toggle(item: Item): void {
    if (askingAboutSelected) return
    if (!selected.delete(item)) selected.add(item)
    renderGallery()
  }

  function askAboutSelected(asking: boolean): void {
    askingAboutSelected = asking
    renderGallery()
    if (asking) keepSelected.focus()
    else deleteSelected.focus()
  }

  /**
   * Undoes one step: out of the question about deleting, then out of
   * selecting. False when there was nothing to undo, and the gallery can close.
   */
  function stepBack(): boolean {
    if (askingAboutSelected) askAboutSelected(false)
    else if (selecting) stopSelecting()
    else return false
    return true
  }

  function focusTile(index: number): void {
    const item = items[Math.min(index, items.length - 1)]
    if (item) tiles.get(item.id)?.open.focus()
  }

  function openGallery(): void {
    if (items.length === 0 || gallery.open) return
    renderGallery()
    gallery.showModal()
    focusTile(0)
    grid.scrollTop = 0
  }

  /** Somewhere sensible for the keyboard focus when the stack it came from is gone. */
  function focusPage(): void {
    for (const selector of ['#shutter', '#start']) {
      const target = document.querySelector<HTMLElement>(selector)
      if (target && target.getClientRects().length > 0) {
        target.focus()
        return
      }
    }
  }

  stack.addEventListener('click', openGallery)
  galleryClose.addEventListener('click', () => gallery.close())
  // A click on the dialog itself is a click on the dimmed page around it.
  // The browser reports one there too when a press begins on a tile or a
  // button and ends somewhere else in the gallery, as a hold that wanders
  // does. That one must not close it, so the press has to begin outside too.
  let pressedOutside = false
  gallery.addEventListener('pointerdown', (event) => {
    pressedOutside = event.target === gallery
  })
  gallery.addEventListener('click', (event) => {
    if (event.target === gallery && pressedOutside) gallery.close()
  })
  // Escape leaves selecting before it closes the gallery. Stopping the key
  // stops the browser closing the dialog; `cancel` is for the ways of closing
  // that have no key, such as the back gesture on Android.
  gallery.addEventListener('keydown', (event) => {
    // A click made from the keyboard is never the end of a hold.
    held = false
    byTouch = false
    if (event.key === 'Escape' && stepBack()) event.preventDefault()
  })
  gallery.addEventListener('cancel', (event) => {
    if (event.cancelable && stepBack()) event.preventDefault()
  })
  // A wheel or the keyboard can scroll the grid under a press that is not moving.
  grid.addEventListener('scroll', forgetPress, { passive: true })
  // Nothing in the grid is for dragging, least of all by a long press.
  grid.addEventListener('dragstart', (event) => event.preventDefault())

  selectButton.addEventListener('click', () => startSelecting())
  cancelSelect.addEventListener('click', () => stopSelecting())

  gallery.addEventListener('close', () => {
    // It opens next time ready to open captures, not part way through selecting.
    if (selecting) stopSelecting()
    // Closing puts the focus back on the stack. With nothing left the stack
    // is hidden, and the focus would be lost.
    if (items.length > 0) return
    focusPage()
    // Said now, because nothing outside an open dialog is read out.
    announcer.textContent = parting
  })

  /**
   * Downloads these and marks them saved: one as its own file, and several as
   * one zip, oldest first, which browsers take more readily than a burst of
   * downloads. Resolves with the ones that were saved, or with null if the
   * zip could not be made.
   */
  async function saveSeveral(list: Item[]): Promise<Item[] | null> {
    saving = true
    renderGallery()
    const oldestFirst = [...list].reverse()
    const read = new Map<Item, Entry>()
    let done: Item[] | null = null
    try {
      if (oldestFirst.length > 1) {
        for (const item of oldestFirst) {
          // Deleted while the ones before it were being read.
          if (items.includes(item)) read.set(item, await entry(item.file))
        }
      }
      // One deleted while it was being read is left out, as if never chosen.
      const left = oldestFirst.filter((item) => items.includes(item))
      if (left.length === 1) download(left[0].file)
      else if (left.length > 1) download(zip(left.map((item) => read.get(item)!), zipName()))
      for (const item of left) item.kept = true
      done = left
    } catch {
      // Too large for a zip, or the browser ran out of memory reading the files.
    }
    saving = false
    sync()
    return done
  }

  /** Said when `saveSeveral` could not make the zip. */
  const zipFailed = 'Could not save them together. Try fewer at a time.'

  /** How the captures went out, after what was saved. */
  function howSaved(done: Item[]): string {
    return done.length > 1 ? ', in one zip' : ''
  }

  saveAll.addEventListener('click', () => {
    const waiting = items.filter((item) => !item.kept)
    if (saving || waiting.length === 0) return
    void saveSeveral(waiting).then((done) => {
      renderGallery(done ? `${counted(done.length, 'capture')} saved${howSaved(done)}.` : zipFailed)
    })
  })

  saveSelected.addEventListener('click', () => {
    const chosen = selection()
    if (saving || chosen.length === 0) return
    void saveSeveral(chosen).then((done) => {
      // Still selecting, so that fewer can be chosen and saved.
      if (!done) {
        renderGallery(zipFailed)
        return
      }
      const news = `${several(done)} saved${howSaved(done)}.`
      // Still selecting what was saved: say so and go back to the gallery.
      // If not, Cancel or Escape got there first and only the news is left.
      if (selecting && chosen.every((item) => selected.has(item))) stopSelecting(news)
      else renderGallery(news)
    })
  })

  deleteSelected.addEventListener('click', () => {
    const chosen = selection()
    if (chosen.length === 0) return
    const unsaved = chosen.filter((item) => !item.kept).length
    const question =
      chosen.length === 1
        ? `Delete this ${chosen[0].kind.toLowerCase()}?`
        : `Delete ${several(chosen)}?`
    const warning =
      unsaved === 0
        ? ''
        : chosen.length === 1
          ? ' It has not been saved.'
          : unsaved === chosen.length
            ? ' They have not been saved.'
            : unsaved === 1
              ? ' 1 has not been saved.'
              : ` ${unsaved} have not been saved.`
    galleryQuestion.textContent = question + warning
    askAboutSelected(true)
  })

  keepSelected.addEventListener('click', () => askAboutSelected(false))

  confirmDeleteSelected.addEventListener('click', () => {
    const chosen = selection()
    // Where the first of them was, for the focus afterwards.
    const index = chosen.length > 0 ? items.indexOf(chosen[0]) : 0
    stopSelecting()
    remove(chosen)
    if (items.length === 0) gallery.close()
    else focusTile(index)
  })

  // ---------- The larger view ----------

  const viewer = el('dialog', 'viewer')
  const viewerTop = el('header', 'viewer-top')
  const viewerDone = button('viewer-button', 'Done')
  const viewerTitle = el('h2', 'viewer-title')
  viewerTitle.id = 'viewer-title'
  viewer.setAttribute('aria-labelledby', 'viewer-title')
  viewerTop.append(viewerDone, viewerTitle)
  const stageBox = el('div', 'viewer-media')
  const viewerBar = el('footer', 'viewer-bar')
  const viewerStatus = el('p', 'viewer-status')
  viewerStatus.setAttribute('role', 'status')

  const actions = el('div', 'viewer-actions')
  const saveButton = button('viewer-button', 'Save')
  const shareButton = button('viewer-button', 'Share')
  const deleteButton = button('viewer-button viewer-danger', 'Delete')
  actions.append(saveButton, shareButton, deleteButton)

  // Takes the place of the actions while a delete waits to be confirmed.
  const confirm = el('div', 'viewer-actions viewer-confirm')
  confirm.hidden = true
  confirm.setAttribute('role', 'group')
  const confirmText = el('span', 'viewer-question')
  confirmText.id = 'viewer-question'
  confirm.setAttribute('aria-labelledby', 'viewer-question')
  const confirmCancel = button('viewer-button', 'Cancel')
  const confirmDelete = button('viewer-button viewer-danger', 'Delete')
  confirm.append(confirmText, confirmCancel, confirmDelete)

  viewerBar.append(viewerStatus, actions, confirm)
  viewer.append(viewerTop, stageBox, viewerBar)

  let viewing: Item | null = null
  /** Where the capture in the larger view sits in the grid, for the focus if it is deleted. */
  let viewingIndex = 0

  function askToDelete(asking: boolean): void {
    actions.hidden = asking
    confirm.hidden = !asking
  }

  function openViewer(item: Item): void {
    viewing = item
    viewingIndex = items.indexOf(item)
    viewerTitle.textContent = describe(item)
    viewerStatus.textContent = ''
    shareButton.hidden = !canShare(item.file)
    askToDelete(false)

    if (item.kind === 'Photo') {
      const image = el('img')
      image.width = item.width
      image.height = item.height
      image.alt = `Photo taken at ${clock(item.takenAt)}`
      image.src = item.url
      stageBox.replaceChildren(image)
    } else {
      const video = el('video')
      video.width = item.width
      video.height = item.height
      video.controls = true
      video.loop = true
      video.muted = true
      video.playsInline = true
      video.autoplay = !reduceMotion.matches
      video.setAttribute('aria-label', `Video recorded at ${clock(item.takenAt)}`)
      video.src = item.url
      stageBox.replaceChildren(video)
    }
    viewer.showModal()
  }

  function clearViewer(): void {
    const video = stageBox.querySelector('video')
    if (video) {
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
    stageBox.replaceChildren()
  }

  function remove(list: Item[]): void {
    const gone = list.filter((item) => items.includes(item))
    if (gone.length === 0) return
    for (const item of gone) {
      items.splice(items.indexOf(item), 1)
      selected.delete(item)
      // The larger view is the only thing that used the address.
      if (viewing === item) clearViewer()
      URL.revokeObjectURL(item.url)
    }
    sync()
    renderStack()
    const news = gone.length === 1 ? `${gone[0].kind} deleted.` : `${several(gone)} deleted.`
    if (items.length === 0) parting = `${news} No captures left.`
    renderGallery(news)
  }

  viewerDone.addEventListener('click', () => viewer.close())
  viewer.addEventListener('click', (event) => {
    // The dark space around the picture closes the view, like the page around the gallery.
    if (event.target === viewer || event.target === stageBox) viewer.close()
  })
  viewer.addEventListener('close', () => {
    const viewed = viewing
    clearViewer()
    viewing = null
    if (items.length === 0) gallery.close()
    // Back to the tile it was opened from, or to its neighbour if it was deleted.
    else focusTile(viewed && items.includes(viewed) ? items.indexOf(viewed) : viewingIndex)
  })

  saveButton.addEventListener('click', () => {
    if (!viewing) return
    download(viewing.file)
    viewing.kept = true
    viewerStatus.textContent = `${viewing.kind} saved`
    sync()
    renderGallery()
  })

  shareButton.addEventListener('click', () => {
    const item = viewing
    if (!item) return
    navigator.share({ files: [item.file] }).then(
      () => {
        item.kept = true
        if (viewing === item) viewerStatus.textContent = `${item.kind} shared`
        sync()
        renderGallery()
      },
      (error: unknown) => {
        if (isCancel(error) || viewing !== item) return
        viewerStatus.textContent = 'Could not share it. Save it instead.'
      },
    )
  })

  deleteButton.addEventListener('click', () => {
    if (!viewing) return
    const what = viewing.kind.toLowerCase()
    confirmText.textContent = viewing.kept
      ? `Delete this ${what}?`
      : `Delete this ${what}? It has not been saved.`
    askToDelete(true)
    confirmCancel.focus()
  })

  confirmCancel.addEventListener('click', () => {
    askToDelete(false)
    deleteButton.focus()
  })

  confirmDelete.addEventListener('click', () => {
    if (!viewing) return
    remove([viewing])
    viewer.close()
  })

  // ---------- Leaving with captures that were never saved ----------

  function warnBeforeLeaving(event: BeforeUnloadEvent): void {
    event.preventDefault()
    // Older browsers ask only when this is set.
    event.returnValue = ''
  }

  /** Call after captures are added, deleted, saved or shared. */
  function sync(): void {
    document.body.toggleAttribute('data-captures', items.length > 0)
    // Listening only while there is something to lose leaves the browser free
    // to keep the page ready for the back button the rest of the time.
    if (items.some((item) => !item.kept)) window.addEventListener('beforeunload', warnBeforeLeaving)
    else window.removeEventListener('beforeunload', warnBeforeLeaving)
  }

  document.body.append(stack, announcer, gallery, viewer)

  return {
    async add(capture) {
      const { picture } = capture
      const takenAt = new Date()
      const thumb = makeThumb(picture)
      const { width, height } = picture

      arriving++
      renderStack()
      // A recording can end by itself while the gallery is open, and then
      // there is nothing to see fly.
      const to = stack.getBoundingClientRect()
      const flies =
        capture.from !== null &&
        !gallery.open &&
        !viewer.open &&
        !document.hidden &&
        !reduceMotion.matches &&
        canFly(capture.from.rect, to)
      // The flight starts now. A photo's file is still being written, and
      // waiting for it would leave the picture sitting there after the shutter.
      const flight = flies
        ? fly({
            image: picture,
            from: capture.from!.rect,
            fromRadius: capture.from!.radius,
            to,
            toRadius: parseFloat(getComputedStyle(stack).borderTopLeftRadius) || 0,
            veil: capture.veil,
          })
        : null

      const [file] = await Promise.all([capture.file, flight])
      picture.width = picture.height = 0
      arriving--
      if (!file) {
        renderStack()
        return null
      }

      const item: Item = {
        id: nextId++,
        kind: capture.kind,
        file,
        url: URL.createObjectURL(file),
        thumb,
        width,
        height,
        takenAt,
        seconds: capture.seconds ?? null,
        kept: false,
      }
      items.unshift(item)
      sync()
      // One that flew arrives at full size and settles. With reduced motion,
      // and whenever there was nowhere to fly from, it fades in.
      renderStack(item, flies ? 'landed' : 'appeared')
      if (gallery.open) renderGallery(`${item.kind} added.`)
      return items.length
    },

    announce(text) {
      announcer.textContent = text
    },
  }
}
