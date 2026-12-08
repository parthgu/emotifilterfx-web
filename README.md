# EmotifilterFX (web)

Live camera filters that follow your expression: smile for a rainbow, frown for tears,
gasp for surprise lines, scowl for steam, wink for sparkles. Or pick a filter yourself.
No camera? Use a photo or video file instead.

This is a browser rebuild of [EmotifilterFX](https://github.com/parthgu/EmotifilterFX), a
2023 computer vision class project written in C++ with OpenCV. Everything runs in the
browser tab; photos and video are never uploaded.

## Run it

Needs Node 20 or newer.

```sh
npm install
npm run dev
```

Open the address it prints (usually http://localhost:5173) and press **Start camera**.
Browsers only allow camera access on `localhost` or over https.

Without a camera, press **Use a photo or video**, or drop a file anywhere on the page.
The file is read on the device and shown the right way round (the camera picture is
mirrored like a selfie; files are not). A video plays muted on a loop. **Close** lets go
of the file and returns to the opening screen. Which formats open depends on the browser:
JPEG, PNG, WebP, MP4 and WebM work almost everywhere.
The shutter under the picture works on a file too and captures it as shown, not mirrored.

`npm run build` writes a static site to `dist/` that can be hosted anywhere.

## How it works

- **Tracking** — [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker)
  finds 478 points on each face plus a set of expression scores, up to two faces at once.
- **Happy** — the tracker's smile score.
- **Sad** — how far the mouth corners droop below the centre of the lips, measured in 3D
  from the landmarks so that tilting the head does not count. The tracker's own frown
  score is not used because it stays near zero even for a clear frown.
- **Surprised** — raised brows together with a dropped jaw. Either one alone does not
  count, so listening with raised brows or talking does not set it off.
- **Angry** — the tracker's brow-down score, with pressed lips adding to it. That score
  also climbs when smiling, so a smile cancels it.
- **Wink** — one eyelid well down and clearly further down than the other, held for about
  a quarter of a second so that a blink does not count. The sparkles appear beside
  whichever eye closed.
- **Priority** — when two expressions qualify at once the order is wink, surprised, angry,
  happy, sad, and an earlier one takes over from a later one. A wink usually comes with a
  smile, so it has to outrank happy.
- **Filters** — drawn on a canvas each frame and anchored to the landmarks. Scores are
  smoothed, and each filter has separate on and off thresholds so it does not flicker.

The thresholds in `src/emotion.ts` for every expression except happy were set from test
photos and have not been tuned on live faces yet. Known misses on those photos: a
bared-teeth snarl scores as a smile, and shouting with raised brows scores as surprise.

## Calibration

Resting faces differ. Some mouths turn down at rest, some brows sit low, and the tracker
scores a faint habitual smile as a clear one. Judged by fixed thresholds, a relaxed face
can read as sad, so the camera starts by measuring yours and judges expressions against it.

- The first time the camera opens, a popup in the middle of the picture says what
  calibration is for and waits. Nothing is measured until **Start calibration** is pressed;
  **Skip for now** goes on without it.
- Then a card at the top of the picture asks you to relax your face and look at the camera.
  After half a second to settle, every expression measurement is averaged for two seconds
  while a ring on the card fills. Then the label over the picture says **Calibrated** and
  the filters start.
- Until it is done no expression is read and no filter is drawn, a filter chosen by hand
  included. The filter picker is hidden, and the shutter and the Photo / Video switch are
  dimmed and do nothing.
- It measures one face. With nobody in view it waits and says it is looking for a face.
  With two faces in view it waits and asks for one at a time. If the face leaves partway,
  what was measured is thrown away and measuring starts again when the face is back.
- **Skip**, on the popup or the card, goes on without a resting face. Expressions are then judged by the
  fixed thresholds, the label says **Not calibrated**, **Calibrate** stays in the top bar,
  and if tears switch on the hint under the picture points there. Skipping lasts until the
  page is reloaded.
- Turning the camera off, or opening a file, partway through saves nothing. The step
  starts again the next time the camera opens.
- With a resting face stored, each measurement is its change from that resting value, so
  the resting face reads Neutral. A score is rescaled so that rest reads 0 and the top
  still reads 1; mouth droop has its resting value taken off. The rules, priorities,
  smoothing and thresholds are the same ones as without a baseline.
- Sad is the one rule that gets more sensitive. With the resting droop known, tears switch
  on at a droop of about 0.018 of the mouth's width beyond rest, against 0.032 in all
  without a baseline. These two numbers have not been tuned on live faces either.
- Hold a relaxed face, not a pleasant one. Whatever is held becomes Neutral, so
  calibrating on a slight smile can make a relaxed face read as sad afterwards.
- The baseline is kept in this browser (`localStorage`, key `emotifilterfx.baseline`), so
  on later visits the camera opens straight to the filters. It is not sent anywhere. Where
  the browser blocks storage it lasts until the page is closed, and the step comes back on
  the next visit.
- **Recalibrate**, in the top bar while the camera is on, measures again straight away,
  without the popup. The stored resting face is replaced when the new one is measured;
  **Cancel** keeps the old one. A video being recorded ends, and is saved, when the step
  opens.
- There is one baseline per browser, and it is applied to every face in the picture. A
  second person in view, or the next person to use the browser, is judged against the
  first person's resting face until someone recalibrates.
- It is for the live camera only. There is no step and no action for a photo or video
  file, and a stored baseline is not applied to files.

## Choosing a filter

A strip along the bottom of the picture lists **Auto**, the five filters and **Off**.

- **Auto** is the default: the filter follows the expression.
- A filter chosen by hand stays on every face whatever the expression. **Off** shows none.
- Under each filter's name is a small level showing how strongly its expression is being
  read on the first face, so the app can be seen reacting before a filter switches on. In
  Auto, the level of the filter that is on takes the colour of the status dot. The levels
  keep moving while a filter is chosen by hand.
- The choice lasts until the page is reloaded, and carries over between the camera and files.

It works with the keyboard like any group of radio buttons: Tab to reach it, arrow keys to
change it. On a narrow picture the strip scrolls sideways. It is drawn over the picture,
not on it, so it never appears in a saved photo or video.

## Photos and video

Under the picture there is a shutter button and a Photo / Video switch. Both capture what
the frame shows: the mirrored camera picture with its filters.

- **Photo** — a PNG at the camera's full resolution.
- **Video** — up to 15 seconds, no sound. MP4 where the browser can record it, otherwise
  WebM. If the browser cannot record at all, only the photo button is shown.

A capture is not saved straight away. It leaves the picture with the genie effect, the one
macOS uses to pour a window into the Dock, and lands on a small stack of thumbnails in the
bottom right corner of the window, newest on top. With reduced motion turned on in the
system settings it fades in on the stack instead.

- The stack stays where it is, with everything in it, when the camera is turned off and on
  again. It is not shown at all while there are no captures.
- Pressing the stack opens the gallery: every capture from this visit, newest first. A
  video shows its length, and a tick marks the ones already saved or shared.
- Pressing a capture shows it larger, where a video plays, with **Save** (a download),
  **Share** (the system share sheet, in browsers that can share files) and **Delete**,
  which asks first.
- **Save all** in the gallery downloads every capture not yet saved. A browser may ask
  before it lets a page save several files.

Captures are held in the tab's memory and nowhere else, so nothing is written to the
device until you save it, and nothing is uploaded. Closing or reloading the tab loses the
ones that were not saved. Browsers that can warn about that do so while any capture is
unsaved; phone browsers mostly cannot, so save before leaving. Files are named like
`emotifilterfx-2026-12-07-153012.png`.

Both the gallery and the larger view work from the keyboard: Tab moves between the
captures and the actions, Enter opens or presses, and Escape closes and returns to where
you were.

## Debug view

**Debug**, in the top bar while the camera or a file is showing, shows what the tracker
sees and how the expression rules are reading it. The `D` key does the same.

- **On the face** — a dot on each of the 478 landmarks, with lines along the face outline,
  eyes, brows and lips and a ring on each iris. The lines take the colour of the status dot
  while a filter is on for that face. With two faces in view, each is numbered.
- **Expressions** — the five smoothed scores for the first face, listed in the order they
  take priority. Each bar has a tick where its filter switches on and a fainter one where
  it switches off again. The row whose filter is on is marked with a filled dot in its
  colour. A ring means the score is past its threshold but waiting: for its hold time, or
  behind an expression that ranks above it. A line under the list says so when the filter
  picker is not on Auto, because expressions do not switch filters then.
- **Measurements** — the eleven readings the scores are worked out from. Mouth droop is
  shown ten times over so it can be read beside the others. With a calibration baseline in
  use there are three numbers: `raw` is what the tracker reads, `rest` is the resting
  value (also a tick on the bar), and `used` is what the rules are given. The heading
  opens and closes the list.
- **Frame rate** — frames drawn per second, how many pictures a second the tracker is
  given and how long it takes over each, the number of faces, and the picture's size. A
  photo is tracked for its first few frames and then reads `tracking idle`.

The marks are drawn on a layer over the picture, not on it, so a photo or video saved with
the view on comes out the same as with it off. On a small picture, such as on a phone, the
panel shrinks and starts with the measurements closed; on a short, wide one it shows the
expressions and scrolls for the rest.

The choice is kept in this browser (`localStorage`, key `emotifilterfx.debug`), so the view
is still on at the next visit. Nothing is built or drawn until it is first switched on.

## Development options

- `?debug=1` starts with the debug view on, and `?debug=0` with it off, whatever was chosen
  last time. Neither changes the remembered choice.
- `?force=` followed by `happy`, `sad`, `surprised`, `angry`, `wink` or `off` starts with
  that item chosen in the filter picker.

## Layout

| Path | What it is |
| --- | --- |
| `src/main.ts` | Camera, render loop and on-screen readout |
| `src/media.ts` | Opening a photo or video file, by button or by drag and drop |
| `src/tracker.ts` | Loads the face tracker |
| `src/emotion.ts` | Turns scores into an expression, or neutral |
| `src/calibration.ts` | The resting-face baseline: measuring, applying and storing it |
| `src/calibration-ui.ts`, `src/calibration.css` | The calibration step shown when the camera opens, and the Recalibrate action |
| `src/geometry.ts` | Landmark anchor points and the mouth-droop measure |
| `src/filters/` | One drawing per expression: rainbow, tears, burst, steam, twinkle |
| `src/picker.ts`, `src/picker.css` | The filter picker and its expression levels |
| `src/capture.ts`, `src/capture.css` | Photo and video capture, and its controls |
| `src/gallery.ts`, `src/gallery.css` | The stack of captures, the gallery and the larger view |
| `src/genie.ts` | The genie effect that carries a capture to the stack |
| `src/png.ts`, `src/png-worker.ts` | Writes a photo's file on a worker thread, so a busy page does not hold it up |
| `src/debug.ts`, `src/debug.css` | The debug view: marks on the face and the panel of readings |
| `public/models/` | The face tracking model |
| `scripts/copy-wasm.mjs` | Copies MediaPipe's runtime into `public/wasm` before dev and build |
