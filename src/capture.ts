import './capture.css'
import { copyPicture, setupGallery } from './gallery.ts'
import type { Kind } from './gallery.ts'
import { preparePng, writePng } from './png.ts'

/** Longest video, in seconds. Recording stops by itself when it gets there. */
const MAX_SECONDS = 15

/** How long the shutter flash lasts, in milliseconds. */
const FLASH_MS = 420
/**
 * How long a photo stays put under the flash before it leaves for the stack.
 * Long enough for the flash to be seen as a flash, short enough not to feel
 * like a wait.
 */
const FLASH_HOLD_MS = 140

/**
 * Video formats to try, in order. MP4 with H.264 plays almost everywhere, so
 * it comes first; WebM is the fallback for browsers that cannot record MP4.
 */
const VIDEO_TYPES = [
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
]

type Mode = 'photo' | 'video'

interface Recording {
  recorder: MediaRecorder
  startedAt: number
  ticker: number
  progress: Animation
}

export interface Capture {
  /**
   * True from the start of a video recording until its file is complete. The
   * canvas must keep its size for that long: a recording that changes size
   * partway is a broken file in most players.
   */
  readonly recording: boolean
  /** Call when the camera is turned off: ends any recording and clears messages. */
  stop(): void
}

function pickVideoType(canvas: HTMLCanvasElement): string | null {
  if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
    return null
  }
  return VIDEO_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null
}

/** For example `emotifilterfx-2026-12-07-153012.png`, in local time. */
function fileName(extension: string): string {
  const now = new Date()
  const two = (value: number) => String(value).padStart(2, '0')
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
  const time = `${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
  return `emotifilterfx-${day}-${time}.${extension}`
}

/**
 * Wires up the photo and video controls under the frame. Both capture what
 * the canvas shows, so the result is the mirrored picture with its filters.
 * A finished photo or video goes to the gallery, which keeps it for the visit.
 */
export function setupCapture(canvas: HTMLCanvasElement): Capture {
  const root = document.querySelector<HTMLElement>('#capture')!
  const shutter = document.querySelector<HTMLButtonElement>('#shutter')!
  const modeSwitch = document.querySelector<HTMLElement>('#capture-mode')!
  const modeInputs = [...modeSwitch.querySelectorAll<HTMLInputElement>('input')]
  const timeRow = document.querySelector<HTMLElement>('#capture-time')!
  const elapsed = document.querySelector<HTMLElement>('#capture-elapsed')!
  const announcer = document.querySelector<HTMLElement>('#capture-status')!
  const progressRing = shutter.querySelector<SVGCircleElement>('.progress')!
  const frame = canvas.parentElement!

  // Two small layers over the picture: the white flash when a photo is taken,
  // and a capsule for short messages. Neither is part of the canvas, so they
  // never appear in a photo or video.
  const flash = document.createElement('div')
  flash.className = 'capture-flash'
  const note = document.createElement('div')
  note.className = 'capture-note'
  note.hidden = true
  frame.append(flash, note)

  const gallery = setupGallery()
  preparePng()
  const videoType = pickVideoType(canvas)
  let mode: Mode = 'photo'
  let recording: Recording | null = null
  /** True while a recorder that has been stopped is still writing its file. */
  let finishing = false
  let takingPhoto = false
  let noteTimer = 0

  if (videoType) {
    mode = modeInputs.find((input) => input.checked)?.value === 'video' ? 'video' : 'photo'
  } else {
    // No way to record here, so there is nothing to switch between.
    modeSwitch.hidden = true
    root.dataset.video = 'off'
  }

  function render(): void {
    root.dataset.mode = mode
    root.dataset.state = recording ? 'recording' : 'idle'
    modeSwitch.hidden = !videoType || recording !== null
    timeRow.hidden = recording === null
    shutter.setAttribute(
      'aria-label',
      recording ? 'Stop recording' : mode === 'video' ? 'Start recording' : 'Take photo',
    )
  }

  function announce(text: string): void {
    announcer.textContent = text
  }

  function clearNote(): void {
    clearTimeout(noteTimer)
    note.hidden = true
    note.replaceChildren()
  }

  function showNote(content: HTMLElement): void {
    clearTimeout(noteTimer)
    note.replaceChildren(content)
    note.hidden = false
    note.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' })
  }

  /** A short message over the picture that goes away by itself. */
  function say(text: string): void {
    const label = document.createElement('span')
    label.textContent = text
    showNote(label)
    announce(text)
    noteTimer = window.setTimeout(clearNote, 2400)
  }

  /**
   * Hands a photo or video to the gallery. `picture` is a copy of the canvas
   * from the moment of capture. While the picture is on screen the copy flies
   * from it to the stack in the corner of the window, starting at once: a
   * photo's `file` is a promise, because the file is still being written.
   */
  function keep(
    file: File | Promise<File | null>,
    kind: Kind,
    picture: HTMLCanvasElement,
    seconds?: number,
    veil?: () => number,
  ): void {
    const showing = () => frame.getClientRects().length > 0
    void gallery
      .add({
        file,
        kind,
        picture,
        seconds,
        veil,
        from: showing()
          ? {
              rect: frame.getBoundingClientRect(),
              radius: parseFloat(getComputedStyle(frame).borderTopLeftRadius) || 0,
            }
          : null,
      })
      .then((count) => {
        if (count === null) {
          if (showing()) say('Could not take the photo')
          return
        }
        const text = `${kind} added to your captures. ${count} in total.`
        // The status line here is hidden along with the camera screen.
        if (showing()) announce(text)
        else gallery.announce(text)
      })
  }

  function takePhoto(): void {
    if (takingPhoto) return
    takingPhoto = true
    clearNote()

    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    flash.animate([{ opacity: reduceMotion ? 0.35 : 0.85 }, { opacity: 0 }], {
      duration: FLASH_MS,
      easing: 'ease-out',
    })

    // The canvas is copied as it is now, and the file is written from the
    // copy at full resolution while the flash plays.
    const picture = copyPicture(canvas)
    const name = fileName('png')
    const file = writePng(picture).then((blob) => {
      takingPhoto = false
      return blob ? new File([blob], name, { type: 'image/png' }) : null
    })

    // First the flash, like a shutter, then the copy leaves for the stack.
    // The flash is still fading when it goes, so the copy is whitened by
    // whatever is left of it and the two fade together. With reduced motion
    // nothing flies, so there is nothing to hold back.
    const flashNow = () => Number(getComputedStyle(flash).opacity) || 0
    if (reduceMotion) keep(file, 'Photo', picture)
    else window.setTimeout(() => keep(file, 'Photo', picture, undefined, flashNow), FLASH_HOLD_MS)
  }

  function showElapsed(seconds: number): void {
    const whole = Math.min(MAX_SECONDS, Math.floor(seconds))
    elapsed.textContent = `0:${String(whole).padStart(2, '0')}`
  }

  function startRecording(): void {
    if (!videoType || recording) return
    clearNote()

    const stream = canvas.captureStream(30)
    const endStream = () => stream.getTracks().forEach((track) => track.stop())
    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream, {
        mimeType: videoType,
        // About 4.6 Mbit/s at 1280x720; never less than the browser default.
        videoBitsPerSecond: Math.max(2_500_000, canvas.width * canvas.height * 5),
      })
    } catch (error) {
      console.error(error)
      endStream()
      say('Could not start recording')
      return
    }

    const chunks: Blob[] = []
    let failed = false
    let startedAt = 0
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    })
    recorder.addEventListener('error', () => {
      failed = true
      stopRecording()
    })
    recorder.addEventListener('stop', () => {
      finishing = false
      endStream()
      const type = videoType.split(';')[0]
      const file = new File(chunks, fileName(type === 'video/mp4' ? 'mp4' : 'webm'), { type })
      if (failed || file.size === 0) {
        if (frame.getClientRects().length > 0) say('Recording failed')
        return
      }
      const seconds = Math.min(MAX_SECONDS, (performance.now() - startedAt) / 1000)
      keep(file, 'Video', copyPicture(canvas), seconds)
    })

    try {
      recorder.start()
    } catch (error) {
      console.error(error)
      endStream()
      say('Could not start recording')
      return
    }

    startedAt = performance.now()
    recording = {
      recorder,
      startedAt,
      ticker: window.setInterval(() => {
        const seconds = (performance.now() - startedAt) / 1000
        showElapsed(seconds)
        if (seconds >= MAX_SECONDS) stopRecording()
      }, 200),
      // The ring around the shutter fills as the time limit approaches.
      progress: progressRing.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
        duration: MAX_SECONDS * 1000,
        fill: 'forwards',
      }),
    }
    showElapsed(0)
    render()
    announce('Recording')
  }

  /** Ends the recording; the file goes to the gallery when the recorder has finished writing it. */
  function stopRecording(): void {
    if (!recording) return
    const { recorder, ticker, progress } = recording
    recording = null
    clearInterval(ticker)
    progress.cancel()
    if (recorder.state !== 'inactive') {
      // The file is complete when the recorder's `stop` event arrives.
      finishing = true
      recorder.stop()
    }
    render()
    announce('Recording stopped')
  }

  shutter.addEventListener('click', () => {
    if (recording) stopRecording()
    else if (mode === 'video') startRecording()
    else takePhoto()
  })

  for (const input of modeInputs) {
    input.addEventListener('change', () => {
      if (!input.checked || recording) return
      mode = input.value === 'video' && videoType ? 'video' : 'photo'
      render()
    })
  }

  // A hidden tab stops drawing, so a recording would only hold a frozen picture.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopRecording()
  })

  render()

  return {
    get recording() {
      return recording !== null || finishing
    },
    stop() {
      stopRecording()
      clearNote()
    },
  }
}
