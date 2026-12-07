# EmotifilterFX (web)

Live camera filters that follow your expression: smile for a rainbow, frown for tears.

This is a browser rebuild of [EmotifilterFX](https://github.com/parthgu/EmotifilterFX), a
2023 computer vision class project written in C++ with OpenCV. Everything runs in the
browser tab; video is never uploaded.

## Run it

Needs Node 20 or newer.

```sh
npm install
npm run dev
```

Open the address it prints (usually http://localhost:5173) and press **Start camera**.
Browsers only allow camera access on `localhost` or over https.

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

## Development options

- Press `D` while the camera is on to show the landmarks and live scores.
- `?debug=1` opens that view from the start.
- `?force=happy` or `?force=sad` shows a filter regardless of expression.

## Layout

| Path | What it is |
| --- | --- |
| `src/main.ts` | Camera, render loop and on-screen readout |
| `src/tracker.ts` | Loads the face tracker |
| `src/emotion.ts` | Turns scores into happy / sad / neutral |
| `src/geometry.ts` | Landmark anchor points and the mouth-droop measure |
| `src/filters/` | The rainbow and tear drawings |
| `public/models/` | The face tracking model |
| `scripts/copy-wasm.mjs` | Copies MediaPipe's runtime into `public/wasm` before dev and build |
