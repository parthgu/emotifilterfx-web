import './capture.css'

/** Longest video, in seconds. Recording stops by itself when it gets there. */
const MAX_SECONDS = 15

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
type Kind = 'Photo' | 'Video'

interface Recording {
  recorder: MediaRecorder
  startedAt: number
  ticker: number
  progress: Animation
}

export interface Capture {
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

/**
 * Wires up the photo and video controls under the frame. Both save what the
 * canvas shows, so the result is the mirrored picture with its filters.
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

  const videoType = pickVideoType(canvas)
  let mode: Mode = 'photo'
  let recording: Recording | null = null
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
   * A button over the picture that opens the share sheet. Browsers only open
   * the sheet in response to a tap or click, so this is how a video that
   * stopped at the time limit gets shared.
   */
  function offerShare(file: File, kind: Kind): void {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = `Share ${kind.toLowerCase()}`
    button.addEventListener('click', () => {
      navigator.share({ files: [file] }).then(clearNote, (error: unknown) => {
        if (isCancel(error)) return
        download(file)
        say(`${kind} saved`)
      })
    })
    showNote(button)
    announce(`${kind} ready to share`)
  }

  /** Hands a finished photo or video to the visitor: share sheet, or a download. */
  async function deliver(file: File, kind: Kind): Promise<void> {
    const onScreen = frame.getClientRects().length > 0
    if (!canShare(file)) {
      download(file)
      if (onScreen) say(`${kind} saved`)
      return
    }
    try {
      await navigator.share({ files: [file] })
    } catch (error) {
      if (isCancel(error)) return
      if (onScreen) offerShare(file, kind)
      else download(file)
    }
  }

  function takePhoto(): void {
    if (takingPhoto) return
    takingPhoto = true
    clearNote()

    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    flash.animate([{ opacity: reduceMotion ? 0.35 : 0.85 }, { opacity: 0 }], {
      duration: 420,
      easing: 'ease-out',
    })

    // toBlob copies the canvas as it is now and encodes it at full resolution.
    canvas.toBlob((blob) => {
      takingPhoto = false
      if (!blob) {
        say('Could not take the photo')
        return
      }
      announce('Photo taken')
      void deliver(new File([blob], fileName('png'), { type: 'image/png' }), 'Photo')
    }, 'image/png')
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
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    })
    recorder.addEventListener('error', () => {
      failed = true
      stopRecording()
    })
    recorder.addEventListener('stop', () => {
      endStream()
      const type = videoType.split(';')[0]
      const file = new File(chunks, fileName(type === 'video/mp4' ? 'mp4' : 'webm'), { type })
      if (failed || file.size === 0) {
        if (frame.getClientRects().length > 0) say('Recording failed')
        return
      }
      void deliver(file, 'Video')
    })

    try {
      recorder.start()
    } catch (error) {
      console.error(error)
      endStream()
      say('Could not start recording')
      return
    }

    const startedAt = performance.now()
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

  /** Ends the recording; the file is delivered when the recorder has finished writing it. */
  function stopRecording(): void {
    if (!recording) return
    const { recorder, ticker, progress } = recording
    recording = null
    clearInterval(ticker)
    progress.cancel()
    if (recorder.state !== 'inactive') recorder.stop()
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
    stop() {
      stopRecording()
      clearNote()
    },
  }
}
