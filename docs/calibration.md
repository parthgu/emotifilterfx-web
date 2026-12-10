# Calibration

Resting faces differ. Some mouths turn down at rest, some brows sit low, and the tracker
scores a faint habitual smile as a clear one. Judged by fixed thresholds, a relaxed face
can read as sad. So the camera starts by measuring your resting face, and judges
expressions against it.

The code is in `src/calibration.ts` (measuring, applying and storing) and
`src/calibration-ui.ts` (the step on screen), with the scan over the face in
`src/scan.ts`.

## What happens

1. The first time the camera opens, a popup in the middle of the picture says what
   calibration is for and waits. Nothing is measured until you press
   **Start calibration**.
2. A card at the top of the picture asks you to relax your face and look at the camera.
   After half a second to settle, every measurement is averaged for two seconds while a
   ring on the card fills. Meanwhile the face is scanned: its mesh appears as small green
   dots, drawn in by a wave that runs down the face, and the wave keeps running down and
   back up, lighting the dots it passes and leaving a soft trail. The dots grow a little
   brighter as measuring goes on. When it is done a pulse of light spreads from the middle
   of the face to its edges and the mesh fades away; if the step ends any other way the
   mesh just fades. Like the debug marks, the
   scan is on its own layer and never appears in a photo or video. With reduced motion
   there is no wave.
3. The label over the picture says **Calibrated** and the filters start.

Until the step is done no expression is read and no filter is drawn, a filter chosen by
hand included. The filter picker is hidden, and the shutter and the Photo / Video switch
are dimmed and do nothing.

Hold a relaxed face, not a pleasant one. Whatever you hold becomes Neutral, so
calibrating on a slight smile can make a relaxed face read as sad afterwards.

## While it measures

It measures one face.

| In view | What it does |
| --- | --- |
| Nobody | Waits, and says it is looking for a face. |
| Two faces | Waits, and asks for one at a time. |
| The face leaves partway | Throws away what was measured and starts again when the face is back. |

Turning the camera off or opening a file partway through saves nothing. The step starts
again the next time the camera opens.

## Skipping

**Skip for now** on the popup, or **Skip** on the card, goes on without a resting face.

- Expressions are judged by the fixed thresholds.
- The label says **Not calibrated**, and **Calibrate** stays in the top bar.
- If tears switch on, the hint under the picture points to **Calibrate**.
- Skipping lasts until the page is reloaded.

## What it changes

With a resting face stored, each measurement is replaced by its change from the resting
value, so the resting face reads Neutral.

- A score is rescaled so that rest reads 0 and the top still reads 1.
- Mouth droop, mouth width and lip fullness have their resting values taken off.
- The rules, priorities, smoothing and thresholds are the same ones as without a
  resting face.

Sad is the one rule that gets more sensitive. With the resting droop known, tears switch
on at a droop of about 0.018 of the mouth's width beyond rest, against 0.032 in all
without a resting face. These two numbers have not been tuned on live faces.

A kiss is judged differently with a resting face too. It is then a mouth about 0.1 of
the eye distance narrower than at rest, or lips standing about 0.2 taller against their
width, where without one the mouth has to be under about 0.45 across or the lips over
about 0.55 tall, which some mouths never reach and others rest at. These numbers have
not been tuned on live faces either.

## Recalibrating

**Recalibrate**, in the top bar while the camera is on, measures again straight away,
without the popup. The stored resting face is replaced when the new one is measured, and
**Cancel** keeps the old one. A video being recorded ends, and is kept, when the step
opens.

## Where it is kept

The resting face is kept in this browser, in `localStorage` under the key
`facey.baseline`. On later visits the camera opens straight to the filters. It
is not sent anywhere.

Where the browser blocks storage it lasts until the page is closed, and the step comes
back on the next visit.

A resting face stored before kiss was added has no resting values for the measurements
it uses. It is not used. The first time the camera opens after that, the popup says it
is time to calibrate again and why, and the new resting face replaces the old one.

## Limits

- **One resting face per browser.** It is applied to every face in the picture. A second
  person in view, or the next person to use the browser, is judged against the first
  person's resting face until someone recalibrates.
- **Live camera only.** There is no step and no action for a photo or video file, and a
  stored resting face is not applied to files.
