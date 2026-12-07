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
The shutter under the picture works on a file too and saves it as shown, not mirrored.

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

Under the picture there is a shutter button and a Photo / Video switch. Both save what the
frame shows: the mirrored camera picture with its filters.

- **Photo** — a PNG at the camera's full resolution.
- **Video** — up to 15 seconds, no sound. MP4 where the browser can record it, otherwise
  WebM. If the browser cannot record at all, only the photo button is shown.

Where the browser can share files, the result opens the system share sheet; otherwise it is
downloaded. A video that reaches the 15 second limit shows a **Share video** button instead,
because browsers only open the share sheet after a tap. Files are named like
`emotifilterfx-2026-12-07-153012.png`. Nothing is uploaded.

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
| `src/calibration-ui.ts`, `src/calibration.css` | The Calibrate action and its progress display |
| `src/geometry.ts` | Landmark anchor points and the mouth-droop measure |
| `src/filters/` | One drawing per expression: rainbow, tears, burst, steam, twinkle |
| `src/picker.ts`, `src/picker.css` | The filter picker and its expression levels |
| `src/capture.ts`, `src/capture.css` | Photo and video capture, and its controls |
| `src/debug.ts`, `src/debug.css` | The debug view: marks on the face and the panel of readings |
| `public/models/` | The face tracking model |
| `scripts/copy-wasm.mjs` | Copies MediaPipe's runtime into `public/wasm` before dev and build |
