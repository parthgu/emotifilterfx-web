import type { NormalizedLandmark } from '@mediapipe/tasks-vision'

export interface Point {
  x: number
  y: number
}

/** Pixel-space anchor points the filters attach to. */
export interface FaceGeometry {
  /** Distance between the outer eye corners; the unit every filter scales by. */
  eyeDistance: number
  /** Unit vector pointing from the forehead towards the chin. */
  down: Point
  /** Unit vector along the eye line, from the first eye towards the second. */
  across: Point
  /** Middle of the face, halfway between the top of the forehead and the chin. */
  centre: Point
  /** Outer eye corners, in the same order as `lowerLids`. */
  eyeCorners: [Point, Point]
  /** Edges of the face beside the ears, in the same order as `lowerLids`. */
  ears: [Point, Point]
  /** Inner edge of the upper lip, from one mouth corner to the other. */
  upperLip: Point[]
  mouthWidth: number
  /** Lower eyelid outlines, one per eye, each from outer to inner corner. */
  lowerLids: [Point[], Point[]]
}

// Indices into MediaPipe's 478-point face mesh.
const EYE_OUTER_A = 33
const EYE_OUTER_B = 263
const UPPER_LIP_INNER = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308]
const LOWER_LID_A = [33, 7, 163, 144, 145, 153, 154, 155, 133]
const LOWER_LID_B = [263, 249, 390, 373, 374, 380, 381, 382, 362]

const MOUTH_CORNER_A = 61
const MOUTH_CORNER_B = 291
const LIP_CENTRE_UPPER = 13
const LIP_CENTRE_LOWER = 14
const FOREHEAD = 10
const CHIN = 152
const EAR_A = 234
const EAR_B = 454
const LIP_TOP = 0
const LIP_BOTTOM = 17

/**
 * How far the mouth corners sit below the centre of the lips, as a fraction of
 * mouth width. Negative for a smile, around zero at rest, positive for a frown.
 *
 * Measured in 3D along the face's own up-down axis, so tilting the head
 * forwards or back does not read as a change of expression.
 */
export function mouthDroop(
  landmarks: NormalizedLandmark[],
  width: number,
  height: number,
): number {
  // Written out with plain numbers rather than small arrays, as it runs for
  // every face on every frame. Depth (z) is on the same scale as x, so both
  // are scaled by the frame width.
  const x = (i: number) => landmarks[i].x * width
  const y = (i: number) => landmarks[i].y * height
  const z = (i: number) => landmarks[i].z * width

  // Face axes: "right" along the eye line, "down" from forehead to chin with
  // any sideways component removed.
  let rx = x(EYE_OUTER_B) - x(EYE_OUTER_A)
  let ry = y(EYE_OUTER_B) - y(EYE_OUTER_A)
  let rz = z(EYE_OUTER_B) - z(EYE_OUTER_A)
  const rightLength = Math.hypot(rx, ry, rz) || 1
  rx /= rightLength
  ry /= rightLength
  rz /= rightLength

  const cx = x(CHIN) - x(FOREHEAD)
  const cy = y(CHIN) - y(FOREHEAD)
  const cz = z(CHIN) - z(FOREHEAD)
  const sideways = cx * rx + cy * ry + cz * rz
  let dx = cx - sideways * rx
  let dy = cy - sideways * ry
  let dz = cz - sideways * rz
  const downLength = Math.hypot(dx, dy, dz) || 1
  dx /= downLength
  dy /= downLength
  dz /= downLength

  // From the centre of the lips to the midpoint of the mouth corners.
  const ox = (x(MOUTH_CORNER_A) + x(MOUTH_CORNER_B)) / 2 - (x(LIP_CENTRE_UPPER) + x(LIP_CENTRE_LOWER)) / 2
  const oy = (y(MOUTH_CORNER_A) + y(MOUTH_CORNER_B)) / 2 - (y(LIP_CENTRE_UPPER) + y(LIP_CENTRE_LOWER)) / 2
  const oz = (z(MOUTH_CORNER_A) + z(MOUTH_CORNER_B)) / 2 - (z(LIP_CENTRE_UPPER) + z(LIP_CENTRE_LOWER)) / 2
  const mouthLength =
    Math.hypot(
      x(MOUTH_CORNER_B) - x(MOUTH_CORNER_A),
      y(MOUTH_CORNER_B) - y(MOUTH_CORNER_A),
      z(MOUTH_CORNER_B) - z(MOUTH_CORNER_A),
    ) || 1
  return (ox * dx + oy * dy + oz * dz) / mouthLength
}

/** Distance between two landmarks in 3D, in pixels. Depth is on the same scale as x. */
function span(
  landmarks: NormalizedLandmark[],
  from: number,
  to: number,
  width: number,
  height: number,
): number {
  const a = landmarks[from]
  const b = landmarks[to]
  return Math.hypot((a.x - b.x) * width, (a.y - b.y) * height, (a.z - b.z) * width)
}

/**
 * How wide the mouth is, corner to corner, as a fraction of the distance
 * between the outer eye corners. About 0.5 at rest, though faces differ, up
 * to 0.65 in a broad smile and down to 0.35 for puckered lips.
 *
 * Both distances are measured in 3D, so turning the head a little does not
 * read as the mouth narrowing.
 */
export function mouthWidth(landmarks: NormalizedLandmark[], width: number, height: number): number {
  const eyes = span(landmarks, EYE_OUTER_A, EYE_OUTER_B, width, height) || 1
  return span(landmarks, MOUTH_CORNER_A, MOUTH_CORNER_B, width, height) / eyes
}

/**
 * How tall the lips stand against their width: from the top edge of the upper
 * lip to the bottom edge of the lower one, as a fraction of the distance
 * between the mouth corners. About 0.3 on a closed mouth at rest, though
 * mouths differ, and 0.6 and over for lips pushed out in a duck face, which
 * rolls them outwards without drawing the corners in. An open mouth reads
 * high too, so this is only for a closed one.
 */
export function lipFullness(
  landmarks: NormalizedLandmark[],
  width: number,
  height: number,
): number {
  const corners = span(landmarks, MOUTH_CORNER_A, MOUTH_CORNER_B, width, height) || 1
  return span(landmarks, LIP_TOP, LIP_BOTTOM, width, height) / corners
}

export function faceGeometry(
  landmarks: NormalizedLandmark[],
  width: number,
  height: number,
): FaceGeometry {
  const at = (index: number): Point => ({
    x: landmarks[index].x * width,
    y: landmarks[index].y * height,
  })

  const eyeA = at(EYE_OUTER_A)
  const eyeB = at(EYE_OUTER_B)
  const ex = eyeB.x - eyeA.x
  const ey = eyeB.y - eyeA.y
  const eyeDistance = Math.hypot(ex, ey) || 1

  // Perpendicular to the eye line. Of the two perpendiculars, pick the one
  // that points at the mouth, so it is right for either mirroring.
  const upperLip = UPPER_LIP_INNER.map(at)
  const lipCentre = upperLip[5]
  let down: Point = { x: -ey / eyeDistance, y: ex / eyeDistance }
  const toMouth = (lipCentre.x - eyeA.x) * down.x + (lipCentre.y - eyeA.y) * down.y
  if (toMouth < 0) down = { x: -down.x, y: -down.y }

  const first = upperLip[0]
  const last = upperLip[upperLip.length - 1]
  const forehead = at(FOREHEAD)
  const chin = at(CHIN)

  return {
    eyeDistance,
    down,
    across: { x: ex / eyeDistance, y: ey / eyeDistance },
    centre: { x: (forehead.x + chin.x) / 2, y: (forehead.y + chin.y) / 2 },
    eyeCorners: [eyeA, eyeB],
    ears: [at(EAR_A), at(EAR_B)],
    upperLip,
    mouthWidth: Math.hypot(last.x - first.x, last.y - first.y),
    lowerLids: [LOWER_LID_A.map(at), LOWER_LID_B.map(at)],
  }
}
