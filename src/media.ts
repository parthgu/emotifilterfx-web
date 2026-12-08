import './media.css'
import type { Emotion } from './emotion.ts'

/** Something the render loop can track and draw: the camera, or a photo or video file. */
export interface FrameSource {
  readonly kind: 'camera' | 'photo' | 'video'
  /** What the tracker reads and the canvas draws. */
  readonly image: HTMLVideoElement | HTMLCanvasElement
  /** Flipped left to right like a selfie camera. Files are shown the right way round. */
  readonly mirrored: boolean
  /** Guidance shown under the frame, where it differs from the camera's. */
  readonly hints?: Record<Emotion | 'none', string>
  /** Size to draw at in pixels, or null while there is no picture to draw yet. */
  size(): { width: number; height: number } | null
  /** Changes whenever there is a new picture for the tracker to look at. */
  frameKey(): number
  /** Stops playback and lets go of the camera or file. */
  release(): void
}

/** A file that cannot be shown. The message is written for the visitor. */
export class MediaFileError extends Error {}

// Large photos and videos are drawn no bigger than this on their long side,
// which keeps redrawing every frame cheap.
const MAX_SIDE = 1920

// The tracker runs in video mode and refines its landmarks from one pass to
// the next, so a photo is tracked for a few frames and then left alone.
const PHOTO_PASSES = 20

const PHOTO_HINTS = {
  none: 'No face found in this photo.',
  neutral: 'Photos with a clear smile, frown, gasp, scowl, wink or kiss work best.',
  happy: 'A smile. Rainbow on.',
  sad: 'A frown. Tears on.',
  surprised: 'A gasp. Surprise lines on.',
  angry: 'A scowl. Steam on.',
  wink: 'A wink. Sparkles on.',
  kiss: 'A kiss. Hearts on.',
}

const VIDEO_HINTS = {
  none: 'No face in view.',
  neutral: 'The filters appear when someone smiles, frowns, gasps, scowls, winks or puckers up.',
  happy: 'Rainbow on.',
  sad: 'Tears on.',
  surprised: 'Surprise lines on.',
  angry: 'Steam on.',
  wink: 'Sparkles on.',
  kiss: 'Hearts on.',
}

const IMAGE_NAME = /\.(jpe?g|png|webp|gif|avif|bmp|heic|heif)$/i
const VIDEO_NAME = /\.(mp4|m4v|mov|webm|ogv)$/i

function fileKind(file: File): 'photo' | 'video' | null {
  if (file.type.startsWith('image/')) return 'photo'
  if (file.type.startsWith('video/')) return 'video'
  // Some systems leave the type blank for formats they do not know.
  if (file.type === '') {
    if (IMAGE_NAME.test(file.name)) return 'photo'
    if (VIDEO_NAME.test(file.name)) return 'video'
  }
  return null
}

function drawSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/**
 * Opens a photo or video file for the render loop. The file is read on this
 * device through an object URL and never sent anywhere.
 */
export function openMedia(file: File): Promise<FrameSource> {
  const kind = fileKind(file)
  if (kind === 'photo') return openPhoto(file)
  if (kind === 'video') return openVideo(file)
  return Promise.reject(new MediaFileError('That file is not a photo or video.'))
}

async function openPhoto(file: File): Promise<FrameSource> {
  // The photo is copied to a canvas once, at a sensible size, and the file is
  // let go of straight away.
  const canvas = document.createElement('canvas')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const size = drawSize(image.naturalWidth, image.naturalHeight)
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, size.width, size.height)
  } catch {
    throw new MediaFileError('This browser cannot open that photo. Try a JPEG or PNG.')
  } finally {
    URL.revokeObjectURL(url)
  }

  let passes = 0
  return {
    kind: 'photo',
    image: canvas,
    mirrored: false,
    hints: PHOTO_HINTS,
    size: () => (canvas.width > 0 ? { width: canvas.width, height: canvas.height } : null),
    frameKey: () => (passes < PHOTO_PASSES ? ++passes : passes),
    release() {
      // Frees the pixels now rather than whenever the canvas is collected.
      canvas.width = 0
      canvas.height = 0
    },
  }
}

async function openVideo(file: File): Promise<FrameSource> {
  const url = URL.createObjectURL(file)
  // Like the camera's video element, this one only feeds the canvas. It sits
  // in the page, out of sight, because some browsers will not play a video
  // that is not in the document.
  const video = document.createElement('video')
  video.className = 'file-video'
  video.muted = true
  video.loop = true
  video.playsInline = true
  video.preload = 'auto'
  video.src = url
  document.body.append(video)

  const release = () => {
    video.pause()
    video.removeAttribute('src')
    video.load()
    video.remove()
    URL.revokeObjectURL(url)
  }

  try {
    await new Promise<void>((resolve, reject) => {
      video.addEventListener('loadedmetadata', () => resolve(), { once: true })
      video.addEventListener('error', () => reject(video.error), { once: true })
    })
    // A file with sound but no picture, or a picture this browser cannot decode.
    if (video.videoWidth === 0 || video.videoHeight === 0) throw new Error('No picture')
    await video.play()
  } catch {
    release()
    throw new MediaFileError('This browser cannot play that video. Try an MP4 or WebM file.')
  }

  return {
    kind: 'video',
    image: video,
    mirrored: false,
    hints: VIDEO_HINTS,
    size: () =>
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
        ? null
        : drawSize(video.videoWidth, video.videoHeight),
    frameKey: () => video.currentTime,
    release,
  }
}

/**
 * Calls `handler` with a file the visitor picks with the "Use a photo or
 * video" button, or drops anywhere on the page.
 */
export function onFileChosen(handler: (file: File) => void): void {
  const button = document.querySelector<HTMLButtonElement>('#choose-file')!
  const input = document.querySelector<HTMLInputElement>('#file-input')!

  button.addEventListener('click', () => input.click())
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    // Cleared so that choosing the same file again still counts as a change.
    input.value = ''
    if (file) handler(file)
  })

  const overlay = document.createElement('div')
  overlay.className = 'drop-overlay'
  overlay.hidden = true
  const label = document.createElement('p')
  label.textContent = 'Drop a photo or video'
  overlay.append(label)
  document.body.append(overlay)

  const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false
  // dragenter and dragleave fire for every element the pointer crosses, so
  // the overlay stays up until the leaves catch up with the enters.
  let depth = 0

  window.addEventListener('dragenter', (event) => {
    if (!carriesFiles(event)) return
    event.preventDefault()
    depth++
    overlay.hidden = false
  })
  window.addEventListener('dragover', (event) => {
    if (!carriesFiles(event)) return
    // Without this the browser would navigate to the dropped file.
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  })
  window.addEventListener('dragleave', (event) => {
    if (!carriesFiles(event)) return
    depth = Math.max(0, depth - 1)
    if (depth === 0) overlay.hidden = true
  })
  window.addEventListener('drop', (event) => {
    if (!carriesFiles(event)) return
    event.preventDefault()
    depth = 0
    overlay.hidden = true
    const file = event.dataTransfer?.files[0]
    if (file) handler(file)
  })
}
