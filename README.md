# EmotifilterFX (web)

Live camera filters that follow your expression: smile for a rainbow, frown for tears.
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
- **Filters** — drawn on a canvas each frame and anchored to the landmarks. Scores are
  smoothed, and each filter has separate on and off thresholds so it does not flicker.

The sad thresholds in `src/emotion.ts` were set from a handful of test photos and have not
been tuned on live faces yet.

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

## Development options

- Press `D` while the camera or a file is showing to see the landmarks and live scores.
- `?debug=1` opens that view from the start.
- `?force=happy` or `?force=sad` shows a filter regardless of expression.

## Layout

| Path | What it is |
| --- | --- |
| `src/main.ts` | Camera, render loop and on-screen readout |
| `src/media.ts` | Opening a photo or video file, by button or by drag and drop |
| `src/tracker.ts` | Loads the face tracker |
| `src/emotion.ts` | Turns scores into happy / sad / neutral |
| `src/geometry.ts` | Landmark anchor points and the mouth-droop measure |
| `src/filters/` | The rainbow and tear drawings |
| `src/capture.ts`, `src/capture.css` | Photo and video capture, and its controls |
| `public/models/` | The face tracking model |
| `scripts/copy-wasm.mjs` | Copies MediaPipe's runtime into `public/wasm` before dev and build |
