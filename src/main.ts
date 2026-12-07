import './style.css'
import { setupCapture } from './capture.ts'
import type { FaceLandmarker, FaceLandmarkerResult } from '@mediapipe/tasks-vision'
import { EmotionTracker, readScores } from './emotion.ts'
import type { Emotion, ExpressionScores } from './emotion.ts'
import { drawRainbow } from './filters/rainbow.ts'
import { drawTears } from './filters/tears.ts'
import { faceGeometry } from './geometry.ts'
import { createTracker, MAX_FACES } from './tracker.ts'

const video = document.querySelector<HTMLVideoElement>('#camera')!
const canvas = document.querySelector<HTMLCanvasElement>('#view')!
const ctx = canvas.getContext('2d')!
const hero = document.querySelector<HTMLElement>('#hero')!
const stage = document.querySelector<HTMLElement>('#stage')!
const startButton = document.querySelector<HTMLButtonElement>('#start')!
const stopButton = document.querySelector<HTMLButtonElement>('#stop')!
const status = document.querySelector<HTMLElement>('#status')!
const capsuleLabel = document.querySelector<HTMLElement>('#capsule-label')!
const hint = document.querySelector<HTMLElement>('#hint')!
const debugPanel = document.querySelector<HTMLElement>('#debug-panel')!
const capture = setupCapture(canvas)

// URL options for development: ?debug=1 opens the debug view (the D key
// toggles it), and ?force=happy or ?force=sad shows a filter regardless of
// expression.
const params = new URLSearchParams(location.search)
const forceParam = params.get('force')
const forced: Emotion | null =
  forceParam === 'happy' || forceParam === 'sad' ? forceParam : null
let debug = params.get('debug') === '1'

// Start downloading the tracker straight away so it is usually ready by the
// time the visitor has pressed Start and allowed the camera.
const trackerReady = createTracker()
trackerReady.catch(() => {
  // Reported when Start is pressed.
})

let stream: MediaStream | null = null
let running = false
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

async function start(): Promise<void> {
  startButton.disabled = true

  if (!navigator.mediaDevices?.getUserMedia) {
    status.textContent =
      'This browser cannot use the camera here. Open the page over https or on localhost.'
    startButton.disabled = false
    return
  }

  status.textContent = 'Starting camera…'
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    })
  } catch (error) {
    status.textContent = cameraErrorMessage(error)
    startButton.disabled = false
    return
  }

  status.textContent = 'Loading face tracking…'
  let tracker: FaceLandmarker
  try {
    tracker = await trackerReady
  } catch (error) {
    console.error(error)
    stop()
    status.textContent = 'Face tracking failed to load. Reload the page to try again.'
    return
  }

  video.srcObject = stream
  await video.play()

  status.textContent = ''
  hero.hidden = true
  stage.hidden = false
  stopButton.hidden = false
  document.body.dataset.mode = 'camera'
  debugPanel.hidden = !debug
  showReadout('none')

  running = true
  runLoop(tracker)
}

function stop(): void {
  capture.stop()
  running = false
  stream?.getTracks().forEach((track) => track.stop())
  stream = null
  video.srcObject = null
  emotions = Array.from({ length: MAX_FACES }, () => new EmotionTracker())

  stage.hidden = true
  stopButton.hidden = true
  hero.hidden = false
  startButton.disabled = false
  document.body.dataset.mode = 'hero'
  delete document.body.dataset.emotion
}

function runLoop(tracker: FaceLandmarker): void {
  let result: FaceLandmarkerResult | null = null
  let lastVideoTime = -1
  let lastFrame = performance.now()

  const frame = (now: number) => {
    if (!running) return
    requestAnimationFrame(frame)
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return

    const width = video.videoWidth
    const height = video.videoHeight
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      stage.style.setProperty('--ratio', String(width / height))
    }

    if (video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime
      result = tracker.detectForVideo(video, now)
    }

    const dt = Math.min(0.1, (now - lastFrame) / 1000)
    lastFrame = now
    const seconds = now / 1000

    // Everything is drawn mirrored, like a selfie camera.
    ctx.setTransform(-1, 0, 0, 1, width, 0)
    ctx.drawImage(video, 0, 0, width, height)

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
      emotions[i].update(scores, dt, forced)

      const geometry = faceGeometry(landmarks, width, height)
      drawRainbow(ctx, geometry, emotions[i].happyLevel, seconds, height)
      drawTears(ctx, geometry, emotions[i].sadLevel, seconds)

      if (debug) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.75)'
        const dot = Math.max(1, width / 640)
        for (const point of landmarks) {
          ctx.fillRect(point.x * width - dot / 2, point.y * height - dot / 2, dot, dot)
        }
      }
    }

    showReadout(faces.length > 0 ? emotions[0].emotion : 'none')
    if (debug) showDebug(faces.length > 0 ? emotions[0] : null, firstScores)
  }
  requestAnimationFrame(frame)
}

type Readout = Emotion | 'none'

/** Status label over the video, and the line of guidance under it. */
const READOUT: Record<Readout, { label: string; hint: string }> = {
  none: { label: 'No face', hint: 'Move into frame so the camera can see you.' },
  neutral: { label: 'Neutral', hint: 'Try a big smile, or your best frown.' },
  happy: { label: 'Happy', hint: 'Rainbow on. Keep smiling.' },
  sad: { label: 'Sad', hint: 'Tears on. Smile to stop them.' },
}

let shownReadout: Readout | null = null

function showReadout(readout: Readout): void {
  if (readout === shownReadout && document.body.dataset.emotion === readout) return
  shownReadout = readout
  document.body.dataset.emotion = readout
  capsuleLabel.textContent = READOUT[readout].label
  hint.textContent = READOUT[readout].hint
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
          ['→ happy', primary.happy],
          ['→ sad', primary.sad],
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
window.addEventListener('keydown', (event) => {
  if (event.key.toLowerCase() === 'd' && running) {
    debug = !debug
    debugPanel.hidden = !debug
  }
})
