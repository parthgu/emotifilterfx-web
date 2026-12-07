import './style.css'
import { setupCapture } from './capture.ts'
import type { FaceLandmarker, FaceLandmarkerResult } from '@mediapipe/tasks-vision'
import { EmotionTracker, readScores } from './emotion.ts'
import type { Emotion, ExpressionScores } from './emotion.ts'
import { drawFilters } from './filters/index.ts'
import { faceGeometry } from './geometry.ts'
import { MediaFileError, onFileChosen, openMedia } from './media.ts'
import type { FrameSource } from './media.ts'
import { setupPicker } from './picker.ts'
import type { Choice } from './picker.ts'
import { createTracker, MAX_FACES } from './tracker.ts'

const video = document.querySelector<HTMLVideoElement>('#camera')!
const canvas = document.querySelector<HTMLCanvasElement>('#view')!
const ctx = canvas.getContext('2d')!
const hero = document.querySelector<HTMLElement>('#hero')!
const stage = document.querySelector<HTMLElement>('#stage')!
const startButton = document.querySelector<HTMLButtonElement>('#start')!
const fileButton = document.querySelector<HTMLButtonElement>('#choose-file')!
const stopButton = document.querySelector<HTMLButtonElement>('#stop')!
const status = document.querySelector<HTMLElement>('#status')!
const capsuleLabel = document.querySelector<HTMLElement>('#capsule-label')!
const hint = document.querySelector<HTMLElement>('#hint')!
const debugPanel = document.querySelector<HTMLElement>('#debug-panel')!
const capture = setupCapture(canvas)

// URL options for development: ?debug=1 opens the debug view (the D key
// toggles it), and ?force= with an expression name (happy, sad, surprised,
// angry or wink) or "off" starts with that item chosen in the filter picker.
const params = new URLSearchParams(location.search)
const picker = setupPicker(canvas, params.get('force'))
let debug = params.get('debug') === '1'

// Start downloading the tracker straight away so it is usually ready by the
// time the visitor has pressed Start and allowed the camera.
const trackerReady = createTracker()
trackerReady.catch(() => {
  // Reported when Start is pressed.
})

// Where the picture comes from: the camera, or a photo or video file.
let source: FrameSource | null = null
let running = false
// True from pressing Start or choosing a file until the picture is showing.
let starting = false

function setStarting(value: boolean): void {
  starting = value
  startButton.disabled = value
  fileButton.disabled = value
}

let emotions = Array.from({ length: MAX_FACES }, () => new EmotionTracker())

function cameraErrorMessage(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError') {
    return "Camera access was blocked. Allow it in your browser's site settings, then try again."
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No camera was found on this device.'
  }
  if (name === 'NotReadableError') {
    return 'The camera is in use by another app. Close it there, then try again.'
  }
  return 'Could not start the camera. Reload the page and try again.'
}

// Added to every camera error, next to the "Use a photo or video" button.
const FILE_OFFER = 'You can use a photo or video instead.'

function cameraSource(stream: MediaStream): FrameSource {
  return {
    kind: 'camera',
    image: video,
    mirrored: true,
    size: () =>
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
        ? null
        : { width: video.videoWidth, height: video.videoHeight },
    frameKey: () => video.currentTime,
    release() {
      stream.getTracks().forEach((track) => track.stop())
      video.srcObject = null
    },
  }
}

async function start(): Promise<void> {
  setStarting(true)

  if (!navigator.mediaDevices?.getUserMedia) {
    status.textContent =
      'This browser cannot use the camera here. Open the page over https or on localhost. ' +
      FILE_OFFER
    setStarting(false)
    return
  }

  status.textContent = 'Starting camera…'
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    })
  } catch (error) {
    status.textContent = `${cameraErrorMessage(error)} ${FILE_OFFER}`
    setStarting(false)
    return
  }

  video.srcObject = stream
  await video.play()
  await show(cameraSource(stream))
}

/** Opens a photo or video file in place of the camera. */
async function startFile(file: File): Promise<void> {
  if (starting) return
  setStarting(true)
  if (!running) status.textContent = 'Opening…'

  let next: FrameSource
  try {
    next = await openMedia(file)
  } catch (error) {
    // The message belongs on the opening screen, so go back to it.
    stop()
    status.textContent =
      error instanceof MediaFileError ? error.message : 'Could not open that file.'
    return
  }

  // A file dropped while something is already showing replaces it.
  if (running) stop()
  await show(next)
}

/** Waits for the face tracker, then shows the picture from `next` with filters. */
async function show(next: FrameSource): Promise<void> {
  status.textContent = 'Loading face tracking…'
  let tracker: FaceLandmarker
  try {
    tracker = await trackerReady
  } catch (error) {
    console.error(error)
    next.release()
    stop()
    status.textContent = 'Face tracking failed to load. Reload the page to try again.'
    return
  }

  source = next
  starting = false
  status.textContent = ''
  hero.hidden = true
  stage.hidden = false
  stopButton.textContent = next.kind === 'camera' ? 'Turn off camera' : 'Close'
  stopButton.hidden = false
  document.body.dataset.mode = 'camera'
  debugPanel.hidden = !debug
  showReadout('none')

  running = true
  runLoop(tracker, next)
}

function stop(): void {
  capture.stop()
  running = false
  source?.release()
  source = null
  emotions = Array.from({ length: MAX_FACES }, () => new EmotionTracker())

  stage.hidden = true
  stopButton.hidden = true
  hero.hidden = false
  setStarting(false)
  document.body.dataset.mode = 'hero'
  delete document.body.dataset.emotion
}

function runLoop(tracker: FaceLandmarker, from: FrameSource): void {
  let result: FaceLandmarkerResult | null = null
  let lastKey = -1
  let lastFrame = performance.now()

  const frame = (now: number) => {
    // Stops when the source is closed or replaced by another one.
    if (!running || source !== from) return
    requestAnimationFrame(frame)
    const size = from.size()
    if (!size) return

    const { width, height } = size
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      stage.style.setProperty('--ratio', String(width / height))
    }

    const key = from.frameKey()
    if (key !== lastKey) {
      lastKey = key
      result = tracker.detectForVideo(from.image, now)
    }

    const dt = Math.min(0.1, (now - lastFrame) / 1000)
    lastFrame = now
    const seconds = now / 1000

    // The camera is drawn mirrored, like a selfie camera; a file is drawn as
    // it is. The filters are drawn in the same space, so they follow either way.
    if (from.mirrored) ctx.setTransform(-1, 0, 0, 1, width, 0)
    else ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(from.image, 0, 0, width, height)

    const faces = result?.faceLandmarks ?? []
    let firstScores: ExpressionScores | null = null
    for (let i = 0; i < MAX_FACES; i++) {
      const landmarks = faces[i]
      const blendshapes = result?.faceBlendshapes?.[i]
      if (!landmarks || !blendshapes) {
        emotions[i] = new EmotionTracker()
        continue
      }
      const scores = readScores(blendshapes, landmarks, width, height)
      if (i === 0) firstScores = scores
      emotions[i].update(scores, dt, picker.forced())

      const geometry = faceGeometry(landmarks, width, height)
      drawFilters(ctx, geometry, emotions[i], seconds, height)

      if (debug) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.75)'
        const dot = Math.max(1, width / 640)
        for (const point of landmarks) {
          ctx.fillRect(point.x * width - dot / 2, point.y * height - dot / 2, dot, dot)
        }
      }
    }

    showReadout(faces.length > 0 ? emotions[0].emotion : 'none')
    picker.showLevels(faces.length > 0 ? emotions[0] : null)
    if (debug) showDebug(faces.length > 0 ? emotions[0] : null, firstScores)
  }
  requestAnimationFrame(frame)
}

type Readout = Emotion | 'none'

/** Status label over the video, and the line of guidance under it. */
const READOUT: Record<Readout, { label: string; hint: string }> = {
  none: { label: 'No face', hint: 'Move into frame so the camera can see you.' },
  neutral: { label: 'Neutral', hint: 'Try a smile, a frown, a gasp, a scowl or a wink.' },
  happy: { label: 'Happy', hint: 'Rainbow on. Keep smiling.' },
  sad: { label: 'Sad', hint: 'Tears on. Smile to stop them.' },
  surprised: { label: 'Surprised', hint: 'Surprise lines on. Relax your face to clear them.' },
  angry: { label: 'Angry', hint: 'Steam on. Relax your brow to cool off.' },
  wink: { label: 'Wink', hint: 'Sparkles on. Wink again for more.' },
}

let shownReadout: Readout | null = null
let shownChoice: Choice | null = null

function showReadout(readout: Readout): void {
  if (
    readout === shownReadout &&
    picker.choice === shownChoice &&
    document.body.dataset.emotion === readout
  ) {
    return
  }
  shownReadout = readout
  shownChoice = picker.choice
  document.body.dataset.emotion = readout
  // A filter chosen by hand has its own wording; in Auto it reads as before.
  const chosen = picker.readout(readout)
  capsuleLabel.textContent = chosen?.label ?? READOUT[readout].label
  hint.textContent = chosen?.hint ?? source?.hints?.[readout] ?? READOUT[readout].hint
}

function showDebug(primary: EmotionTracker | null, scores: ExpressionScores | null): void {
  const rows: [string, number][] =
    primary && scores
      ? [
          ['smile', scores.smile],
          ['droop ×10', scores.mouthDroop * 10],
          ['inner brow', scores.browInnerUp],
          ['lip push', scores.lowerLipPush],
          ['jaw open', scores.jawOpen],
          ['outer brow', scores.browOuterUp],
          ['eye wide', scores.eyeWide],
          ['brow down', scores.browDown],
          ['lip press', scores.mouthPress],
          ['blink left', scores.eyeBlinkLeft],
          ['blink right', scores.eyeBlinkRight],
          ['→ happy', primary.scores.happy],
          ['→ sad', primary.scores.sad],
          ['→ surprised', primary.scores.surprised],
          ['→ angry', primary.scores.angry],
          ['→ wink', primary.scores.wink],
        ]
      : []
  debugPanel.innerHTML = rows
    .map(([name, value]) => {
      const fill = Math.round(Math.min(1, Math.max(0, value)) * 100)
      return `<div><dt>${name}</dt><dd><span class="bar"><i style="width:${fill}%"></i></span><span class="value">${value.toFixed(2)}</span></dd></div>`
    })
    .join('')
}

startButton.addEventListener('click', () => void start())
stopButton.addEventListener('click', stop)
onFileChosen((file) => void startFile(file))
window.addEventListener('keydown', (event) => {
  if (event.key.toLowerCase() === 'd' && running) {
    debug = !debug
    debugPanel.hidden = !debug
  }
})
