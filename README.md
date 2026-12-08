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
scores a faint habitual smile as a clear one. **Calibrate**, in the top bar while the
camera is on, records your resting face so that expressions are judged against it.

- Press it, relax your face and hold still. After half a second to settle, every
  expression measurement is averaged for two seconds. The label over the picture fills a
  ring while it measures and says **Calibrated** when it is done. **Cancel** stops it, and
  it stops by itself if no face is in view; either way nothing changes.
- From then on each measurement is its change from that resting value, so the resting
  face reads Neutral. A score is rescaled so that rest reads 0 and the top still reads 1;
  mouth droop has its resting value taken off. The rules, priorities, smoothing and
  thresholds are the same ones as without a baseline.
- Sad is the one rule that gets more sensitive. With the resting droop known, tears switch
  on at a droop of about 0.018 of the mouth's width beyond rest, against 0.032 in all
  without a baseline. These two numbers have not been tuned on live faces either.
- Hold a relaxed face, not a pleasant one. Whatever is held becomes Neutral, so
  calibrating on a slight smile can make a relaxed face read as sad afterwards.
- The baseline is kept in this browser (`localStorage`, key `emotifilterfx.baseline`), so
  it is still there on the next visit. It is not sent anywhere. Where the browser blocks
  storage it lasts until the page is closed.
- **Reset calibration** forgets it and goes back to the fixed thresholds. On a narrow
  screen the button reads **Reset**.
- There is one baseline per browser, and it is applied to every face in the picture. A
  second person in view, or the next person to use the browser, is judged against the
  first person's resting face until someone calibrates again.
- It is for the live camera only. The action is hidden for a photo or video file, and a
  stored baseline is not applied to files.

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

## Development options

- Press `D` while the camera or a file is showing to see the landmarks and live scores.
  With a calibration baseline in use, a second column of numbers lists each measurement's
  resting value.
- `?debug=1` opens that view from the start.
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
| `src/calibration-ui.ts`, `src/calibration.css` | The Calibrate action and its progress display |
| `src/geometry.ts` | Landmark anchor points and the mouth-droop measure |
| `src/filters/` | One drawing per expression: rainbow, tears, burst, steam, twinkle |
| `src/picker.ts`, `src/picker.css` | The filter picker and its expression levels |
| `src/capture.ts`, `src/capture.css` | Photo and video capture, and its controls |
| `src/gallery.ts`, `src/gallery.css` | The stack of captures, the gallery and the larger view |
| `src/genie.ts` | The genie effect that carries a capture to the stack |
| `src/png.ts`, `src/png-worker.ts` | Writes a photo's file on a worker thread, so a busy page does not hold it up |
| `public/models/` | The face tracking model |
| `scripts/copy-wasm.mjs` | Copies MediaPipe's runtime into `public/wasm` before dev and build |
