import type {
  Category,
  Classifications,
  FaceLandmarker,
  NormalizedLandmark,
} from '@mediapipe/tasks-vision'

export const MAX_FACES = 2

/** What the tracker found on one picture. */
export interface Tracked {
  /** 478 landmarks per face, as fractions of the picture. */
  faceLandmarks: NormalizedLandmark[][]
  /** The expression scores of each face, in the same order. */
  faceBlendshapes: Classifications[]
}

/** A picture the tracker can read: a video, or a canvas holding a photo. */
export type TrackerImage = HTMLVideoElement | HTMLCanvasElement

/**
 * The face tracker. It looks at one picture at a time; `result` keeps the
 * newest answer until the next arrives.
 *
 * The objects in `result` are reused from one answer to the next, so they
 * are only good until the page next gives way to the browser.
 */
export interface Tracker {
  /** True while a picture is being looked at. A new one waits until it is done. */
  readonly busy: boolean
  /** Starts looking at `image`. `timestamp` must grow from one call to the next. */
  track(image: TrackerImage, timestamp: number): void
  /** The newest answer, or null before the first. */
  readonly result: Tracked | null
  /** Goes up by one with each answer. */
  readonly answers: number
  /** How long the tracker took over the newest answer, in milliseconds. */
  readonly milliseconds: number
  /** Forgets the answer, and any on its way, so a new picture never shows the old one's faces. */
  reset(): void
}

/** Messages to the worker in public/tracker-worker.js. */
type FromPage =
  | { type: 'start'; wasm: string; model: string; maxFaces: number }
  | { type: 'track'; bitmap: ImageBitmap; timestamp: number }

/** Messages from the worker. */
type FromWorker =
  | { type: 'ready' }
  | { type: 'failed'; message: string }
  | {
      type: 'tracked'
      faces: number
      pointCount: number
      /** x, y and z of every landmark, face after face. */
      points: Float32Array
      /** Every blendshape score, face after face. */
      scores: Float32Array
      /** The blendshape names, sent with the first face only. */
      names?: string[]
      milliseconds: number
    }

const assetUrl = (path: string) => new URL(path, document.baseURI).href

/**
 * Loads the face tracker. It runs on a worker thread where the browser
 * allows, and on the page's own thread where it does not. Either way it tries
 * the GPU first and falls back to the CPU, because some browsers and devices
 * cannot create the GPU backend.
 */
export async function createTracker(): Promise<Tracker> {
  try {
    return await createWorkerTracker()
  } catch (error) {
    console.warn('Face tracking on a worker unavailable, using the page instead.', error)
    return await createPageTracker()
  }
}

function createWorkerTracker(): Promise<Tracker> {
  if (typeof Worker === 'undefined' || typeof createImageBitmap !== 'function') {
    return Promise.reject(new Error('No workers or ImageBitmap'))
  }
  // Plain JavaScript in public/, served as it is; the file says why.
  const worker = new Worker(assetUrl('tracker-worker.js'))

  let busy = false
  // Set by reset() while a picture is out, so its answer is thrown away.
  let stale = false
  let answers = 0
  let milliseconds = 0
  let result: Tracked | null = null
  let names: string[] = []
  // Reused from answer to answer, so hundreds of points are not made and
  // thrown away with every picture.
  const landmarks: NormalizedLandmark[][] = []
  const blendshapes: Classifications[] = []
  const current: Tracked = { faceLandmarks: [], faceBlendshapes: [] }

  function unpack(message: Extract<FromWorker, { type: 'tracked' }>): void {
    if (message.names) names = message.names
    const scoreCount = message.faces > 0 ? message.scores.length / message.faces : 0
    current.faceLandmarks.length = 0
    current.faceBlendshapes.length = 0
    for (let f = 0; f < message.faces; f++) {
      const face = (landmarks[f] ??= [])
      face.length = message.pointCount
      for (let i = 0; i < message.pointCount; i++) {
        const at = (f * message.pointCount + i) * 3
        const point = (face[i] ??= { x: 0, y: 0, z: 0, visibility: 0 })
        point.x = message.points[at]
        point.y = message.points[at + 1]
        point.z = message.points[at + 2]
      }
      const shapes = (blendshapes[f] ??= { categories: [], headIndex: 0, headName: '' })
      const categories: Category[] = shapes.categories
      categories.length = scoreCount
      for (let i = 0; i < scoreCount; i++) {
        const category = (categories[i] ??= { score: 0, index: i, categoryName: '', displayName: '' })
        category.score = message.scores[f * scoreCount + i]
        category.categoryName = names[i] ?? ''
      }
      current.faceLandmarks.push(face)
      current.faceBlendshapes.push(shapes)
    }
    result = current
  }

  return new Promise((resolve, reject) => {
    let started = false
    worker.addEventListener('message', (event: MessageEvent<FromWorker>) => {
      const message = event.data
      if (message.type === 'ready') {
        started = true
        resolve(tracker)
      } else if (message.type === 'failed') {
        worker.terminate()
        reject(new Error(message.message))
      } else {
        busy = false
        if (stale) {
          stale = false
          return
        }
        unpack(message)
        milliseconds = message.milliseconds
        answers++
      }
    })
    worker.addEventListener('error', (event) => {
      if (started) {
        console.error('Face tracking worker failed.', event.message)
        busy = false
        return
      }
      worker.terminate()
      reject(new Error(event.message || 'The worker could not load'))
    })

    const tracker: Tracker = {
      get busy() {
        return busy
      },
      get result() {
        return result
      },
      get answers() {
        return answers
      },
      get milliseconds() {
        return milliseconds
      },
      track(image, timestamp) {
        busy = true
        createImageBitmap(image).then(
          (bitmap) => {
            const message: FromPage = { type: 'track', bitmap, timestamp }
            worker.postMessage(message, [bitmap])
          },
          // No picture to read yet; the next frame tries again.
          () => {
            busy = false
            stale = false
          },
        )
      },
      reset() {
        result = null
        if (busy) stale = true
      },
    }

    const start: FromPage = {
      type: 'start',
      wasm: assetUrl('wasm'),
      model: assetUrl('models/face_landmarker.task'),
      maxFaces: MAX_FACES,
    }
    worker.postMessage(start)
  })
}

/** The tracker on the page's own thread, for browsers that cannot run it on a worker. */
async function createPageTracker(): Promise<Tracker> {
  // Loaded only here, so the page's own bundle does not carry MediaPipe for
  // the browsers that run it on the worker.
  const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision')
  const fileset = await FilesetResolver.forVisionTasks(assetUrl('wasm'))
  const create = (delegate: 'GPU' | 'CPU') =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: assetUrl('models/face_landmarker.task'), delegate },
      runningMode: 'VIDEO',
      numFaces: MAX_FACES,
      outputFaceBlendshapes: true,
    })

  let landmarker: FaceLandmarker
  try {
    landmarker = await create('GPU')
  } catch (gpuError) {
    console.warn('GPU face tracking unavailable, using CPU instead.', gpuError)
    landmarker = await create('CPU')
  }

  let result: Tracked | null = null
  let answers = 0
  let milliseconds = 0
  return {
    busy: false,
    get result() {
      return result
    },
    get answers() {
      return answers
    },
    get milliseconds() {
      return milliseconds
    },
    track(image, timestamp) {
      const before = performance.now()
      result = landmarker.detectForVideo(image, timestamp)
      milliseconds = performance.now() - before
      answers++
    },
    reset() {
      result = null
    },
  }
}
