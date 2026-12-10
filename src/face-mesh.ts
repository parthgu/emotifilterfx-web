/**
 * What the debug view and the calibration scan both need to draw the face
 * mesh: a few landmark indices and the lines of its outlines.
 */

/** Landmarks in a face mesh with irises. */
export const POINTS = 478
/** The two sides of the face, level with the eyes. */
export const SIDE_A = 234
export const SIDE_B = 454
/** The top of the forehead. */
export const FOREHEAD = 10
/** The middle of each iris followed by four points on its edge. */
export const IRISES = [
  [468, 469, 470, 471, 472],
  [473, 474, 475, 476, 477],
]

type Contour = { start: number; end: number }

let contours: readonly Contour[] = []
let loading = false

/**
 * The lines of the mesh's outlines: face, eyes, brows and lips. They come from
 * MediaPipe, which is only loaded on the first call so that the page's own
 * bundle does not carry it. Until it has loaded this returns no lines.
 */
export function meshContours(): readonly Contour[] {
  if (!loading) {
    loading = true
    void import('@mediapipe/tasks-vision').then((vision) => {
      contours = vision.FaceLandmarker.FACE_LANDMARKS_CONTOURS
    })
  }
  return contours
}
