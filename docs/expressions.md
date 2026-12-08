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

## Why the tracker's frown score is not used

MediaPipe gives a frown score, but it stays near zero even for an exaggerated frown. So
sad is read from the landmarks instead: how far the mouth corners sit below the centre of
the lips, as a fraction of the mouth's width.

The droop is measured in 3D along the face's own up-down axis, so tilting the head
forwards or back does not read as a change of expression. The measure is `mouthDroop` in
`src/geometry.ts`.

## When two emotions qualify at once

The order of priority is wink, surprised, angry, happy, sad. An earlier one takes over
from a later one. A wink usually comes with a smile, so it has to outrank happy.

## Keeping filters steady

- Scores are smoothed over about 0.15 seconds.
- Each filter has one threshold to switch on and a lower one to switch off, so it does
  not flicker when a score hovers around a single line.
- Angry and wink also have to hold for a moment before they switch on, which keeps a
  passing squint or a blink from counting.
- A wink's filter stays on for at least 0.9 seconds, so a quick wink still shows.
- Filters fade in and out over 0.3 seconds.

## Known misreadings

The thresholds for every emotion except happy were set from test photos and have not
been tuned on live faces yet. On those photos:

- A bared-teeth snarl scores as a smile.
- Shouting with raised brows scores as surprise.

A relaxed face can also read as sad when it is judged without a resting face to compare
with. [Calibration](calibration.md) is the fix for that.
