// Runs the face tracker off the page's own thread, so a slow device keeps
// drawing smoothly while the tracker works. src/tracker.ts starts it and
// describes the messages that pass between the two.
//
// This is a classic worker, written as plain JavaScript and served as it is,
// because MediaPipe loads its runtime with importScripts, which only a
// classic worker has. The build tool would turn a worker written in
// TypeScript into a module worker while developing.

// MediaPipe as a classic script, copied here by scripts/copy-wasm.mjs. It
// defines the global `Vision`.
importScripts('wasm/vision_bundle.js')

/** @type {import('@mediapipe/tasks-vision').FaceLandmarker | null} */
let landmarker = null
// The blendshape names go to the page once; after that only their scores do.
let namesSent = false

async function start({ wasm, model, maxFaces }) {
  const create = async (delegate) =>
    Vision.FaceLandmarker.createFromOptions(await Vision.FilesetResolver.forVisionTasks(wasm), {
      baseOptions: { modelAssetPath: model, delegate },
      runningMode: 'VIDEO',
      numFaces: maxFaces,
      outputFaceBlendshapes: true,
    })
  try {
    try {
      landmarker = await create('GPU')
    } catch (gpuError) {
      console.warn('GPU face tracking unavailable, using CPU instead.', gpuError)
      landmarker = await create('CPU')
    }
    self.postMessage({ type: 'ready' })
  } catch (error) {
    self.postMessage({ type: 'failed', message: String(error) })
  }
}

/**
 * Packs a result into two flat arrays, which cross to the page whole rather
 * than as hundreds of small objects: x, y and z of every landmark, then
 * every blendshape score, face after face.
 */
function send(result, milliseconds) {
  const faces = Math.min(result.faceLandmarks.length, result.faceBlendshapes.length)
  const pointCount = faces > 0 ? result.faceLandmarks[0].length : 0
  const scoreCount = faces > 0 ? result.faceBlendshapes[0].categories.length : 0
  const points = new Float32Array(faces * pointCount * 3)
  const scores = new Float32Array(faces * scoreCount)
  for (let f = 0; f < faces; f++) {
    const landmarks = result.faceLandmarks[f]
    for (let i = 0; i < pointCount; i++) {
      const at = (f * pointCount + i) * 3
      points[at] = landmarks[i].x
      points[at + 1] = landmarks[i].y
      points[at + 2] = landmarks[i].z
    }
    const categories = result.faceBlendshapes[f].categories
    for (let i = 0; i < scoreCount; i++) scores[f * scoreCount + i] = categories[i].score
  }
  let names
  if (!namesSent && faces > 0) {
    names = result.faceBlendshapes[0].categories.map((category) => category.categoryName)
    namesSent = true
  }
  self.postMessage(
    { type: 'tracked', faces, pointCount, points, scores, names, milliseconds },
    [points.buffer, scores.buffer],
  )
}

self.addEventListener('message', (event) => {
  const message = event.data
  if (message.type === 'start') {
    void start(message)
    return
  }
  const { bitmap, timestamp } = message
  const before = performance.now()
  let result = null
  try {
    result = landmarker ? landmarker.detectForVideo(bitmap, timestamp) : null
  } catch (error) {
    console.error(error)
  }
  bitmap.close()
  // Always answered, even with nothing, because the page waits for each
  // picture to be done before sending the next.
  if (result) {
    send(result, performance.now() - before)
  } else {
    const empty = new Float32Array(0)
    self.postMessage({ type: 'tracked', faces: 0, pointCount: 0, points: empty, scores: empty, milliseconds: 0 })
  }
})
