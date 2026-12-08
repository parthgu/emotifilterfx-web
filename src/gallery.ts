import './gallery.css'
import { canFly, fly } from './genie.ts'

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
/** Pause between files when saving several, which browsers need to keep them all. */
const SAVE_GAP_MS = 350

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

/**
 * Keeps this visit's photos and videos: a small stack of thumbnails in the
 * bottom right corner, a gallery of all of them that the stack opens, and a
 * larger view of one with the things to do with it.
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
  const galleryTitle = el('h2', 'gallery-title', 'Captures')
  galleryTitle.id = 'gallery-title'
  // These two use the page's ordinary text button, as the navigation bar does.
  const saveAll = button('text-button', 'Save all')
  const galleryDone = button('text-button', 'Done')
  galleryBar.append(galleryTitle, saveAll, galleryDone)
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

    const saved = document.createElementNS(SVG, 'svg')
    saved.setAttribute('class', 'gallery-saved')
    saved.setAttribute('viewBox', '0 0 18 18')
    saved.setAttribute('aria-hidden', 'true')
    const disc = document.createElementNS(SVG, 'circle')
    disc.setAttribute('cx', '9')
    disc.setAttribute('cy', '9')
    disc.setAttribute('r', '9')
    const tick = document.createElementNS(SVG, 'path')
    tick.setAttribute('d', 'M5 9.4 7.8 12.2 13 6.2')
    saved.append(disc, tick)
    open.append(saved)

    open.addEventListener('click', () => openViewer(item))
    root.append(open)
    return { root, open }
  }

  /** Brings the grid, its summary line and Save all up to date. `news` is said first. */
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
      const seconds =
        item.seconds === null ? '' : `, ${counted(Math.max(1, Math.round(item.seconds)), 'second')}`
      tile.open.setAttribute(
        'aria-label',
        `${item.kind}${seconds}, ${clock(item.takenAt)}, ${item.kept ? 'saved' : 'not saved'}`,
      )
    }

    const waiting = items.filter((item) => !item.kept).length
    const state =
      waiting === 0
        ? 'All saved. These copies stay here until the tab is closed.'
        : `${waiting} not saved. Captures are kept in this tab only, and are gone when it closes.`
    summary.textContent = news ? `${news} ${state}` : state

    if (waiting === 0 && document.activeElement === saveAll) galleryDone.focus()
    saveAll.disabled = waiting === 0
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
  galleryDone.addEventListener('click', () => gallery.close())
  gallery.addEventListener('click', (event) => {
    // A click on the dialog itself is a click on the dimmed page around it.
    if (event.target === gallery) gallery.close()
  })
  gallery.addEventListener('close', () => {
    // Closing puts the focus back on the stack. With nothing left the stack
    // is hidden, and the focus would be lost.
    if (items.length > 0) return
    focusPage()
    // Said now, because nothing outside an open dialog is read out.
    announcer.textContent = parting
  })

  let savingAll = false
  saveAll.addEventListener('click', () => {
    if (savingAll) return
    const waiting = items.filter((item) => !item.kept).reverse()
    if (waiting.length === 0) return
    savingAll = true
    void (async () => {
      for (const item of waiting) {
        // Deleted while the ones before it were being saved.
        if (!items.includes(item)) continue
        download(item.file)
        item.kept = true
        await new Promise((resolve) => setTimeout(resolve, SAVE_GAP_MS))
      }
      savingAll = false
      sync()
      renderGallery(`${counted(waiting.length, 'capture')} saved.`)
    })()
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

  function remove(item: Item): void {
    const index = items.indexOf(item)
    if (index < 0) return
    items.splice(index, 1)
    // The larger view is the only thing that used the address.
    if (viewing === item) clearViewer()
    URL.revokeObjectURL(item.url)
    sync()
    renderStack()
    const news = `${item.kind} deleted.`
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
    remove(viewing)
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
