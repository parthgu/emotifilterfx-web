# How expressions are read

The app turns what the face tracker measures into one emotion per face, or neutral. The
rules are in `src/emotion.ts`, and the numbers quoted here come from there.

## The emotions and their filters

| Emotion | Filter | What counts as it |
| --- | --- | --- |
| Happy | Rainbow from the mouth | The tracker's smile score. |
| Sad | Tears | Mouth corners drooping below the centre of the lips. Raised inner brows and a pushed-up lower lip add to it. A smile, an open jaw or lowered brows count against it. |
| Surprised | Surprise lines around the head | Raised brows together with a dropped jaw. Either one alone does not count, so listening with raised brows or talking does not set it off. |
| Angry | Steam from the ears | The tracker's brow-down score, with pressed lips adding to it. That score also climbs when smiling, so a smile cancels it. |
| Wink | Sparkles beside the eye | One eyelid well down and clearly further down than the other, held for about a quarter of a second so that a blink does not count. The sparkles appear beside whichever eye closed. |
| Kiss | Hearts floating up from the lips | Lips pushed out, in either of two shapes: a rounded pucker, which draws the mouth in, or a duck face, which leaves it wide and makes the lips stand tall. Held for a third of a second so that a rounded vowel in speech does not count. An open jaw, a pushed-up lower lip or a smile count against it. |

## Why the tracker's frown score is not used

MediaPipe gives a frown score, but it stays near zero even for an exaggerated frown. So
sad is read from the landmarks instead: how far the mouth corners sit below the centre of
the lips, as a fraction of the mouth's width.

The droop is measured in 3D along the face's own up-down axis, so tilting the head
forwards or back does not read as a change of expression. The measure is `mouthDroop` in
`src/geometry.ts`.

## How a kiss is read

The tracker's pucker score is not enough by itself: it runs high on plenty of relaxed
faces. So a kiss needs the shape of the mouth as well, measured from the landmarks in
`src/geometry.ts`.

- **A rounded pucker** draws the mouth in. `mouthWidth` is the distance between the mouth
  corners as a fraction of the distance between the outer eye corners: about 0.5 at rest
  and 0.35 to 0.44 puckered. It counts together with a high pucker score.
- **A duck face** pushes the lips out and leaves the mouth as wide as at rest. What
  changes is `lipFullness`, how tall the lips stand against their width: 0.57 to 0.95 on
  test photos, where a resting mouth is 0.2 to 0.45. It counts together with a high
  pucker score or, where the lips part, the funnel score.

## When two emotions qualify at once

The order of priority is wink, surprised, angry, kiss, happy, sad. An earlier one takes
over from a later one.

- A wink usually comes with a smile, so it has to outrank happy.
- A kiss is behind angry, since a scowl often comes with pursed lips, and ahead of sad,
  since puckered lips turn the mouth corners down.

## Keeping filters steady

- Scores are smoothed over about 0.15 seconds.
- Each filter has one threshold to switch on and a lower one to switch off, so it does
  not flicker when a score hovers around a single line.
- Angry, wink and kiss also have to hold for a moment before they switch on, which keeps
  a passing squint, a blink or a spoken word from counting.
- The filters for a wink and a kiss stay on for at least 0.9 seconds, so a quick one
  still shows.
- Filters fade in and out over 0.3 seconds.

## Known misreadings

The thresholds for every emotion except happy were set from test photos and have not
been tuned on live faces yet. On those photos:

- A bared-teeth snarl scores as a smile.
- Shouting with raised brows scores as surprise.
- A mild duck face, with the lips only a little pushed out, is not read as a kiss, and
  neither is one where the lower lip is pushed up hard, which reads as a sulk.
- A child's tightly pursed sulk is read as a kiss.

A relaxed face can also read as sad when it is judged without a resting face to compare
with. [Calibration](calibration.md) is the fix for that.
