import './style.css'
import { drawLogo } from './blob-faces.ts'
import { setupCalibration } from './calibration-ui.ts'
import { setupCapture } from './capture.ts'
import { setupDebug } from './debug.ts'
import { EmotionTracker, readScores } from './emotion.ts'
import type { Emotion, ExpressionScores } from './emotion.ts'
import { drawFilters } from './filters/index.ts'
import { faceGeometry } from './geometry.ts'
import { setupHeroBlobs } from './hero-blobs.ts'
import { MediaFileError, onFileChosen, openMedia } from './media.ts'
import type { FrameSource } from './media.ts'
import { setupPeek } from './peek.ts'
import { setupPicker } from './picker.ts'
import type { Choice } from './picker.ts'
import { cameraLayout, cameraRatio, facesInView, shapeCamera, viewOf } from './portrait.ts'
import type { CameraShape } from './portrait.ts'
import { setupStartButton } from './start-button.ts'
import { createTracker, MAX_FACES } from './tracker.ts'
import type { Tracker } from './tracker.ts'

const video = document.querySelector<HTMLVideoElement>('#camera')!
const canvas = document.querySelector<HTMLCanvasElement>('#view')!
// Every pixel is covered by the picture, so the canvas needs no see-through
// layer, which saves the browser some work putting it on the page.
const ctx = canvas.getContext('2d', { alpha: false })!
const hero = document.querySelector<HTMLElement>('#hero')!
const stage = document.querySelector<HTMLElement>('#stage')!
const startButton = document.querySelector<HTMLButtonElement>('#start')!
const startCamera = setupStartButton(startButton)
const fileButton = document.querySelector<HTMLButtonElement>('#choose-file')!
const stopButton = document.querySelector<HTMLButtonElement>('#stop')!
const githubLink = document.querySelector<HTMLAnchorElement>('#github')!
const status = document.querySelector<HTMLElement>('#status')!
const capsuleLabel = document.querySelector<HTMLElement>('#capsule-label')!
const hint = document.querySelector<HTMLElement>('#hint')!
const captureControls = document.querySelector<HTMLElement>('#capture')!
const capture = setupCapture(canvas)
// While the calibration step is up there are no filters to capture, so a
// recording ends and the shutter waits. Expressions are read from scratch on
// both sides of it: nothing carries over from before the resting face changed.
const calibration = setupCalibration(canvas, (active) => {
  if (active) capture.stop()
  captureControls.inert = active
  emotions = Array.from({ length: MAX_FACES }, () => new EmotionTracker())
})

// URL options for development: ?debug=1 starts with the debug view on (the
// Debug button and the D key toggle it), and ?force= with an expression name
// (happy, sad, surprised, angry, wink or kiss) or "off" starts with that item
// chosen in the filter picker.
const params = new URLSearchParams(location.search)
const picker = setupPicker(canvas, params.get('force'))
const debug = setupDebug(canvas, params.get('debug'))
drawLogo(document.querySelector<HTMLElement>('#logo')!)
setupHeroBlobs()
// The blob of whichever expression is read peeks out from behind the picture.
const peek = setupPeek(document.querySelector<HTMLElement>('.frame')!)

// Start downloading the tracker straight away so it is usually ready by the
// time the visitor has pressed Start and allowed the camera.
const trackerReady = createTracker()
trackerReady.catch(() => {
  // Reported when Start is pressed.
})

// Where the picture comes from: the camera, or a photo or video file.
let source: FrameSource | null = null
// The shape of the camera's picture: vertical on a phone-sized window held
// upright. Null while the camera is off. See portrait.ts.
let cameraShape: CameraShape | null = null
let running = false
// True from pressing Start or choosing a file until the picture is showing.
let starting = false

/**
 * Says what is starting, or null for nothing. The Start camera button shows
 * the wait for the camera in itself; while a file opens it is only out of use.
 */
function setStarting(what: 'camera' | 'file' | null): void {
  starting = what !== null
  startCamera.setBusy(what === 'camera')
  startButton.disabled = what === 'file'
  fileButton.disabled = starting
}

/** Says `message` to a screen reader through the status line, without showing it. */
function announce(message: string): void {
  const spoken = document.createElement('span')
  spoken.className = 'visually-hidden'
  spoken.textContent = message
  status.replaceChildren(spoken)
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
  // The button can still be pressed while it shows the wait.
  if (starting) return

  if (!navigator.mediaDevices?.getUserMedia) {
    status.textContent =
      'This browser cannot use the camera here. Open the page over https or on localhost. ' +
      FILE_OFFER
    return
  }

  // The button says the camera is starting, so the status line under it only
  // says so to a screen reader. It stays free for an error.
  setStarting('camera')
  announce('Starting camera…')
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    })
  } catch (error) {
    status.textContent = `${cameraErrorMessage(error)} ${FILE_OFFER}`
    setStarting(null)
    return
  }

  video.srcObject = stream
  await video.play()
  cameraShape = await shapeCamera(stream, video)
  await show(cameraSource(stream))
}

/** Opens a photo or video file in place of the camera. */
async function startFile(file: File): Promise<void> {
  if (starting) return
  setStarting('file')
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
  // The camera's wait is shown in the Start camera button, tracker included.
  if (next.kind !== 'camera') status.textContent = 'Loading face tracking…'
  let tracker: Tracker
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
  status.textContent = ''
  hero.hidden = true
  // After the opening screen is hidden, so the Start camera button goes back
  // to its resting label unseen.
  setStarting(null)
  stage.hidden = false
  // "Stop" for the camera, with a fuller name for a screen reader. A file is
  // not running, so it is closed.
  if (next.kind === 'camera') {
    stopButton.textContent = 'Stop'
    stopButton.setAttribute('aria-label', 'Stop camera')
  } else {
    stopButton.textContent = 'Close'
    stopButton.removeAttribute('aria-label')
  }
  stopButton.hidden = false
  githubLink.hidden = true
  calibration.setLive(next.kind === 'camera')
  document.body.dataset.mode = 'camera'
  debug.setShowing(true)
  showReadout('none')

  running = true
  runLoop(tracker, next)
}

function stop(): void {
  capture.stop()
  peek.clear()
  calibration.setLive(false)
  debug.setShowing(false)
  running = false
  source?.release()
  source = null
  cameraShape = null
  delete document.body.dataset.picture
  emotions = Array.from({ length: MAX_FACES }, () => new EmotionTracker())

  stage.hidden = true
  stopButton.hidden = true
  githubLink.hidden = false
  hero.hidden = false
  setStarting(null)
  document.body.dataset.mode = 'hero'
  delete document.body.dataset.emotion
}

function runLoop(tracker: Tracker, from: FrameSource): void {
  tracker.reset()
  let lastKey = -1
  let answers = tracker.answers
  let lastFrame = performance.now()

  const frame = (now: number) => {
    // Stops when the source is closed or replaced by another one.
    if (!running || source !== from) return
    requestAnimationFrame(frame)
    const size = from.size()
    if (!size) return

    // On a phone-sized window held upright the camera's picture is vertical:
    // the middle of the frame, cut to 9:16. While a video is being recorded the picture
    // keeps the size the recording started with, whatever the window and the
    // camera do. A file is always shown whole.
    const recording = capture.recording
    const tall = from.kind === 'camera' && (cameraShape?.follow(recording) ?? false)
    const kept = recording && canvas.width > 0 ? { width: canvas.width, height: canvas.height } : null
    const view = viewOf(size, from.kind === 'camera' ? cameraRatio(tall, size) : null, kept)
    const { width, height } = view
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      stage.style.setProperty('--ratio', String(width / height))
      // The same number where the capture stack can read it; see portrait.css.
      document.body.style.setProperty('--picture-ratio', String(width / height))
    }
    // On a phone-sized window portrait.css lays the page out like a phone's
    // camera, around the camera's picture.
    const layout = from.kind === 'camera' ? cameraLayout(tall, view) : null
    if (document.body.dataset.picture !== (layout ?? undefined)) {
      if (layout) document.body.dataset.picture = layout
      else delete document.body.dataset.picture
    }

    // The tracker is given a new picture whenever it is free. On its worker
    // thread it answers later, so the faces below are usually from a frame
    // or so ago. The key is only read then, as a photo counts its passes by it.
    if (!tracker.busy) {
      const key = from.frameKey()
      if (key !== lastKey) {
        lastKey = key
        tracker.track(from.image, now)
      }
    }
    if (tracker.answers !== answers) {
      answers = tracker.answers
      if (debug.on) debug.tracked(tracker.milliseconds)
    }
    const result = tracker.result

    const dt = Math.min(0.1, (now - lastFrame) / 1000)
    lastFrame = now
    const seconds = now / 1000

    // The camera is drawn mirrored, like a selfie camera; a file is drawn as
    // it is. The filters are drawn in the same space, so they follow either way.
    if (from.mirrored) ctx.setTransform(-1, 0, 0, 1, width, 0)
    else ctx.setTransform(1, 0, 0, 1, 0, 0)
    if (view.whole) ctx.drawImage(from.image, 0, 0, width, height)
    else ctx.drawImage(from.image, view.x, view.y, view.w, view.h, 0, 0, width, height)

    // The tracker's landmarks are fractions of the whole frame. Where only
    // part of the frame is shown they are moved to be fractions of that
    // part, so everything below is placed on the picture as it is drawn.
    const tracked = result?.faceLandmarks ?? []
    const inView = view.whole ? null : facesInView(tracked, view, size)
    const faces = inView ? inView.faces : tracked
    const calibrating = calibration.active
    let firstScores: ExpressionScores | null = null
    for (let i = 0; i < MAX_FACES; i++) {
      const landmarks = faces[i]
      const blendshapes = result?.faceBlendshapes?.[inView ? inView.from[i] : i]
      if (!landmarks || !blendshapes) {
        // Starts afresh when the face comes back. Only replaced once, rather
        // than on every frame the face is away.
        if (emotions[i].used) emotions[i] = new EmotionTracker()
        continue
      }
      const scores = readScores(blendshapes, landmarks, width, height)
      if (i === 0) firstScores = scores
      // The calibration step comes before any expression is read or any
      // filter drawn, one chosen by hand included.
      if (!calibrating) {
        emotions[i].update(calibration.adjust(scores), dt, picker.forced())

        const geometry = faceGeometry(landmarks, width, height)
        drawFilters(ctx, geometry, emotions[i], seconds, height)
      }
    }

    // Calibration borrows the capsule and the hint while it measures and
    // reports; clearing `shownReadout` has them rewritten when it is done.
    const readout = faces.length > 0 && !calibrating ? emotions[0].emotion : 'none'
    peek.show(readout)
    const measured = {
      scores: firstScores,
      landmarks: firstScores ? faces[0] : null,
      faceCount: faces.length,
      mirrored: from.mirrored,
      dtSeconds: dt,
    }
    if (calibration.frame(measured)) {
      shownReadout = null
      document.body.dataset.emotion = readout
    } else {
      showReadout(readout)
    }
    picker.showLevels(faces.length > 0 ? emotions[0] : null)
    if (debug.on) {
      debug.frame({
        faces,
        trackers: emotions,
        mirrored: from.mirrored,
        scores: firstScores,
        rest: calibration.baseline,
        byHand: picker.choice !== 'auto',
        width,
        height,
      })
    }
  }
  requestAnimationFrame(frame)
}

type Readout = Emotion | 'none'

/** Status label over the video, and the line of guidance under it. */
const READOUT: Record<Readout, { label: string; hint: string }> = {
  none: { label: 'No face', hint: 'Move into frame so the camera can see you.' },
  neutral: {
    label: 'Neutral',
    hint: 'Try a smile, a frown, a gasp, a scowl, a wink or a kiss.',
  },
  happy: { label: 'Happy', hint: 'Rainbow on. Keep smiling.' },
  sad: { label: 'Sad', hint: 'Tears on. Smile to stop them.' },
  surprised: { label: 'Surprised', hint: 'Surprise lines on. Relax your face to clear them.' },
  angry: { label: 'Angry', hint: 'Steam on. Relax your brow to cool off.' },
  wink: { label: 'Wink', hint: 'Sparkles on. Wink again for more.' },
  kiss: { label: 'Kiss', hint: 'Hearts on. Relax your lips to stop them.' },
}

// Tears on a relaxed face are what calibration is for, so the camera's hint
// points there while it has no resting face to go by.
const UNCALIBRATED_SAD_HINT = 'Tears on. Not frowning? Press Calibrate in the top bar.'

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
  const uncalibratedSad = readout === 'sad' && source?.kind === 'camera' && !calibration.baseline
  hint.textContent =
    chosen?.hint ??
    source?.hints?.[readout] ??
    (uncalibratedSad ? UNCALIBRATED_SAD_HINT : READOUT[readout].hint)
}

startButton.addEventListener('click', () => void start())
stopButton.addEventListener('click', stop)
onFileChosen((file) => void startFile(file))
