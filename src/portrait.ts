import './portrait.css'
import type { NormalizedLandmark } from '@mediapipe/tasks-vision'

/**
 * The camera's picture on a phone-sized window. Held upright, the picture is
 * vertical, 9:16, and so is every photo and video taken from it. On its side
 * the picture is the camera's own wide one. Either way the page is laid out
 * like a phone's camera, with the picture filling the window and the
 * controls over it; portrait.css does that.
 *
 * A photo or video file that is opened keeps its own shape and the ordinary
 * layout on every screen.
 */

export interface Size {
  width: number
  height: number
}

/**
 * Width to height of the vertical picture. 9:16 is what a phone camera held
 * upright gives (720 by 1280), so nothing is cut from it there, and it is
 * the shape phones show video in.
 */
const TALL_RATIO = 9 / 16

/**
 * "The size of a phone", held upright: a window no wider than 600 pixels and
 * taller than it is wide. That is a phone, and a desktop window narrowed to
 * the same size. The camera's picture is the vertical one here.
 */
const PHONE_SIZED = matchMedia('(max-width: 600px) and (orientation: portrait)')

/**
 * A phone on its side: a window no taller than 500 pixels and wider than it
 * is tall. The camera's picture stays the wide one, as the camera gives it.
 */
const ON_ITS_SIDE = matchMedia('(max-height: 500px) and (orientation: landscape)')

/**
 * The shape to cut upright frames to on a phone on its side. A phone that
 * has just been turned sends a few more upright frames before its wide ones
 * arrive, and showing those whole would make the page jump.
 */
const WIDE_RATIO = 16 / 9

/**
 * The shape to cut the camera's `frame` to, as width over height, or null to
 * show it whole. `tall` is what `CameraShape.follow` returned for this frame.
 */
export function cameraRatio(tall: boolean, frame: Size): number | null {
  if (tall) return TALL_RATIO
  return ON_ITS_SIDE.matches && frame.height > frame.width ? WIDE_RATIO : null
}

/** How portrait.css lays the page out: around a vertical picture, or a wide one on a short window. */
export type CameraLayout = 'tall' | 'side'

/**
 * The camera layout for the picture as it is now, or null for the ordinary
 * layout. `tall` is what `CameraShape.follow` returned for this frame, so a
 * picture held in its shape by a recording keeps the layout that suits it.
 */
export function cameraLayout(tall: boolean, picture: Size): CameraLayout | null {
  if (tall) return 'tall'
  return ON_ITS_SIDE.matches && picture.width > picture.height ? 'side' : null
}

/** The part of a camera frame that is shown, and the size it is drawn at. */
export interface View {
  /** The part shown, in the frame's own pixels. */
  x: number
  y: number
  w: number
  h: number
  /** Size of the picture drawn from that part: the canvas, and so every photo and video. */
  width: number
  height: number
  /** True when the part is the whole frame at its own size, so nothing has to be moved. */
  whole: boolean
}

// Video encoders want even sizes, and 9:16 of 720 is 405.
const even = (value: number) => Math.max(2, Math.round(value / 2) * 2)

/**
 * The view of a frame at a width-to-height `ratio`: the largest part of that
 * shape from the middle of the frame, at the frame's own scale. It is cut,
 * never stretched. With no ratio the view is the whole frame.
 *
 * `fixed` is the size the picture has to keep, whatever the frame does: the
 * size of a video that is being recorded. The frame is then cut to that
 * shape and drawn at that size.
 */
export function viewOf(frame: Size, ratio: number | null, fixed: Size | null): View {
  const shape = fixed ? fixed.width / fixed.height : ratio
  let w = frame.width
  let h = frame.height
  if (shape !== null) {
    if (w / h > shape) w = fixed ? h * shape : Math.min(w, even(h * shape))
    else h = fixed ? w / shape : Math.min(h, even(w / shape))
  }
  const width = fixed ? fixed.width : w
  const height = fixed ? fixed.height : h
  const whole =
    Math.abs(w - frame.width) < 0.5 &&
    Math.abs(h - frame.height) < 0.5 &&
    width === frame.width &&
    height === frame.height
  const x = (frame.width - w) / 2
  const y = (frame.height - h) / 2
  return { x: fixed ? x : Math.round(x), y: fixed ? y : Math.round(y), w, h, width, height, whole }
}

// A point near the middle of the face in MediaPipe's face mesh: the tip of the nose.
const NOSE_TIP = 1

// The moved landmarks are written here and reused on the next frame, so that
// a few hundred points are not made and thrown away sixty times a second.
const moved: NormalizedLandmark[][] = []

export interface FacesInView {
  /** Landmarks as fractions of the view, in place of fractions of the whole frame. */
  faces: NormalizedLandmark[][]
  /** For each face in `faces`, its index among the faces the tracker found. */
  from: number[]
}

/**
 * The tracker looks at the whole camera frame and gives landmarks as
 * fractions of it. This gives them as fractions of the `view`, which is what
 * the filters and the debug marks are drawn over, so both still sit on the
 * face. A face whose middle is outside the view is left out: it is not in
 * the picture, so it gets no filter and is not counted.
 *
 * The result is only good until the next call.
 */
export function facesInView(
  tracked: NormalizedLandmark[][],
  view: View,
  frame: Size,
): FacesInView {
  const scaleX = frame.width / view.w
  const scaleY = frame.height / view.h
  const leftEdge = view.x / view.w
  const topEdge = view.y / view.h
  const faces: NormalizedLandmark[][] = []
  const from: number[] = []

  tracked.forEach((points, index) => {
    const middle = points[NOSE_TIP]
    if (!middle) return
    const x = middle.x * scaleX - leftEdge
    const y = middle.y * scaleY - topEdge
    if (x < 0 || x > 1 || y < 0 || y > 1) return

    const face = (moved[faces.length] ??= [])
    face.length = points.length
    for (let i = 0; i < points.length; i++) {
      const point = (face[i] ??= { x: 0, y: 0, z: 0, visibility: 0 })
      point.x = points[i].x * scaleX - leftEdge
      point.y = points[i].y * scaleY - topEdge
      // Depth is on the same scale as x.
      point.z = points[i].z * scaleX
      point.visibility = points[i].visibility
    }
    faces.push(face)
    from.push(index)
  })
  return { faces, from }
}

// What the camera is asked for. A phone held upright answers the wide
// request with upright frames of 720 by 1280: phones read the numbers
// against the camera as it is built, on its side, and turn the frames to
// match the way the phone is held. Asking a phone for the tall numbers gets a
// worse picture, not a better one. A laptop camera answers the wide request
// with wide frames, and some can answer the tall one from more of the sensor
// than the wide frame uses.
const WIDE_REQUEST = { width: { ideal: 1280 }, height: { ideal: 720 } }
const TALL_REQUEST = { width: { ideal: 720 }, height: { ideal: 1280 } }

// How long the window has to have been phone-sized before the camera is asked
// for tall frames. A phone that has just been turned upright sends a few more
// wide frames before its upright ones arrive, and those must not be mistaken
// for a camera that only has wide ones.
const SETTLE_MS = 500

// How long to wait for the first frame of a new size after asking for one.
const NEW_SIZE_MS = 1000

export interface CameraShape {
  /**
   * Call once per frame with whether a video is being recorded. Returns true
   * while the camera's picture is the vertical one.
   *
   * The picture follows the window: turn a phone on its side, or widen a
   * desktop window past phone size, and it becomes the wide picture again.
   * It never changes during a recording, which would break the file; the
   * change waits for the recording to end.
   */
  follow(recording: boolean): boolean
}

/**
 * Decides the shape of the camera's picture, and asks the camera for frames
 * that suit it. Resolves when the camera is giving the best frames it has
 * for the shape the window wants now.
 */
export async function shapeCamera(
  stream: MediaStream,
  video: HTMLVideoElement,
): Promise<CameraShape> {
  const track = stream.getVideoTracks()[0] as MediaStreamTrack | undefined
  let tall = PHONE_SIZED.matches
  let asked: 'wide' | 'tall' = 'wide'
  /** True while the camera is changing over to another size of frame. */
  let busy = false
  /** When to see whether the camera has better frames for the vertical picture; 0 for never. */
  let sharpenAt = 0

  const frameSize = (): Size => ({ width: video.videoWidth, height: video.videoHeight })
  const sameSize = (a: Size, b: Size) => a.width === b.width && a.height === b.height

  /** How many pixels the vertical picture gets from a frame of this size. */
  const tallPixels = (frame: Size): number => {
    if (frame.width === 0 || frame.height === 0) return 0
    const view = viewOf(frame, TALL_RATIO, null)
    return view.w * view.h
  }

  /** Asks the camera for another size of frame and waits for the first one to arrive. */
  async function ask(request: 'wide' | 'tall'): Promise<void> {
    asked = request
    if (!track || track.readyState !== 'live') return
    const before = frameSize()
    try {
      await track.applyConstraints(request === 'tall' ? TALL_REQUEST : WIDE_REQUEST)
    } catch {
      // The camera keeps the frames it had.
      return
    }
    const settings = track.getSettings()
    if (settings.width === before.width && settings.height === before.height) return
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        video.removeEventListener('resize', done)
        resolve()
      }
      const timer = window.setTimeout(done, NEW_SIZE_MS)
      video.addEventListener('resize', done)
      if (!sameSize(frameSize(), before)) done()
    })
  }

  /**
   * Where the camera's frames are wide, asks it for tall ones, and keeps
   * them only if the vertical picture gets more pixels than it does by
   * cutting the middle out of the wide frames.
   */
  async function sharpen(): Promise<void> {
    const before = frameSize()
    // Upright frames already: a phone.
    if (before.height >= before.width) return
    await ask('tall')
    if (tallPixels(frameSize()) <= tallPixels(before)) await ask('wide')
  }

  if (tall) await sharpen()

  return {
    follow(recording) {
      if (busy || recording) return tall
      const wanted = PHONE_SIZED.matches

      if (wanted && !tall) {
        // The middle of the frames is cut out from now on; better frames are
        // asked for once the window has stayed this way for a moment.
        tall = true
        sharpenAt = performance.now() + SETTLE_MS
      } else if (!wanted && tall) {
        sharpenAt = 0
        if (asked === 'tall') {
          // The picture stays vertical until the wide frames are back, so a
          // tall frame is never shown whole in the wide layout.
          busy = true
          void ask('wide').finally(() => (busy = false))
        } else {
          tall = false
        }
      } else if (tall && sharpenAt > 0 && performance.now() >= sharpenAt) {
        sharpenAt = 0
        busy = true
        void sharpen().finally(() => (busy = false))
      }
      return tall
    },
  }
}
