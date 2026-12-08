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
  type Vec = [number, number, number]
  // Depth (z) is on the same scale as x, so both are scaled by the frame width.
  const at = (i: number): Vec => [
    landmarks[i].x * width,
    landmarks[i].y * height,
    landmarks[i].z * width,
  ]
  const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const mid = (a: Vec, b: Vec): Vec => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
  const length = (a: Vec) => Math.hypot(a[0], a[1], a[2]) || 1
  const unit = (a: Vec): Vec => {
    const l = length(a)
    return [a[0] / l, a[1] / l, a[2] / l]
  }

  // Face axes: "right" along the eye line, "down" from forehead to chin with
  // any sideways component removed.
  const right = unit(sub(at(EYE_OUTER_B), at(EYE_OUTER_A)))
  const chinward = sub(at(CHIN), at(FOREHEAD))
  const sideways = dot(chinward, right)
  const down = unit([
    chinward[0] - sideways * right[0],
    chinward[1] - sideways * right[1],
    chinward[2] - sideways * right[2],
  ])

  const cornerA = at(MOUTH_CORNER_A)
  const cornerB = at(MOUTH_CORNER_B)
  const lipCentre = mid(at(LIP_CENTRE_UPPER), at(LIP_CENTRE_LOWER))
  return dot(sub(mid(cornerA, cornerB), lipCentre), down) / length(sub(cornerB, cornerA))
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
