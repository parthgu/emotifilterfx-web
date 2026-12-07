import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'

export const MAX_FACES = 2

/**
 * Loads the face tracker. Tries the GPU first and falls back to the CPU,
 * because some browsers and devices cannot create the GPU backend.
 */
export async function createTracker(): Promise<FaceLandmarker> {
  const wasmDir = new URL('wasm', document.baseURI).href
  const modelUrl = new URL('models/face_landmarker.task', document.baseURI).href
  const fileset = await FilesetResolver.forVisionTasks(wasmDir)

  const create = (delegate: 'GPU' | 'CPU') =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelUrl, delegate },
      runningMode: 'VIDEO',
      numFaces: MAX_FACES,
      outputFaceBlendshapes: true,
    })

  try {
    return await create('GPU')
  } catch (gpuError) {
    console.warn('GPU face tracking unavailable, using CPU instead.', gpuError)
    return await create('CPU')
  }
}
