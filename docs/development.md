# Development

The app is plain TypeScript built with Vite, with no framework. There is no test suite,
so check changes in a browser.

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | Installs dependencies. Needs Node 20.19 or newer (on Node 22, 22.12 or newer). |
| `npm run dev` | Serves the app, usually at http://localhost:5173. |
| `npm run build` | Type-checks with `tsc`, then writes a static site to `dist/`. |
| `npm run preview` | Serves the built site from `dist/`. |

`dev` and `build` first run `scripts/copy-wasm.mjs`, which copies MediaPipe's runtime
into `public/wasm`, so the site serves it itself and does not depend on a CDN.

## Working without a camera

Press **Use a photo or video** and open a face photo. Calibration does not apply to
files, so the fixed thresholds are used.

## URL options

| Option | What it does |
| --- | --- |
| `?force=` then `happy`, `sad`, `surprised`, `angry`, `wink`, `kiss` or `off` | Starts with that item chosen in the filter picker. |
| `?debug=1` | Starts with the [debug view](debug-view.md) on, whatever was chosen last time. |
| `?debug=0` | Starts with it off, whatever was chosen last time. |

Neither `?debug=` option changes the remembered choice.

## What is stored in the browser

Both are in `localStorage`, and neither is sent anywhere. Before the rename to Facey they
were `emotifilterfx.baseline` and `emotifilterfx.debug`; a value under an old key is moved
to the new key the first time it is read (`src/storage.ts`).

| Key | What it holds | Written by |
| --- | --- | --- |
| `facey.baseline` | The resting face from [calibration](calibration.md) | `src/calibration.ts` |
| `facey.debug` | `1` while the debug view is switched on | `src/debug.ts` |

Captured photos and videos are not stored. They are held in the tab's memory until they
are saved or the tab closes.

## Where the code is

| Path | What it is |
| --- | --- |
| `index.html` | The page: opening screen, top bar, picture frame and capture controls |
| `src/main.ts` | Camera, render loop and on-screen readout |
| `src/start-button.ts`, `src/start-button.css` | The Start camera button while the camera starts: its spinner, label and width |
| `src/media.ts` | Opening a photo or video file, by button or by drag and drop |
| `src/tracker.ts`, `public/tracker-worker.js` | Loads the face tracker and runs it on a worker thread, so a slow device keeps drawing smoothly. Where a worker cannot run it, it runs on the page instead |
| `src/emotion.ts` | Turns scores into an expression, or neutral |
| `src/geometry.ts` | Landmark anchor points, and the measures taken from landmarks: mouth droop, mouth width and lip fullness |
| `src/calibration.ts` | The resting face: measuring, applying and storing it |
| `src/calibration-ui.ts`, `src/calibration.css` | The calibration step shown when the camera opens, and the Recalibrate action |
| `src/filters/` | One drawing per expression |
| `src/picker.ts`, `src/picker.css` | The filter picker and its expression levels |
| `src/capture.ts`, `src/capture.css` | Photo and video capture, and its controls |
| `src/portrait.ts`, `src/portrait.css` | The camera's picture on a phone-sized screen: its shape, the crop, and the layout around it |
| `src/gallery.ts`, `src/gallery.css` | The stack of captures, the gallery and the larger view |
| `src/genie.ts` | The genie effect that carries a capture to the stack |
| `src/png.ts`, `src/png-worker.ts` | Writes a photo's file on a worker thread, so a busy page does not hold it up |
| `src/debug.ts`, `src/debug.css` | The debug view: marks on the face and the panel of readings |
| `public/models/` | The face tracking model |
| `scripts/copy-wasm.mjs` | Copies MediaPipe's runtime, and the copy of MediaPipe the tracker's worker loads, into `public/wasm` before dev and build |

## Deployment

`.github/workflows/deploy.yml` builds the site and publishes it to GitHub Pages on every
push to `main`. It is served at https://parthgu.github.io/facey/.

`vite.config.ts` sets a relative base, so the built site works from any path.

## The README picture

`docs/images/faces.webp` is three screenshots of the app's picture frame, side by side.
Each painting was opened with **Use a photo or video** with the picker on Auto, so the
labels and filters are what the app read, with no `?force=` option.

The paintings are in the public domain. Each was cropped before opening.

| Painting | Source |
| --- | --- |
| Joseph Ducreux, *Self-Portrait in a Mocking Pose*, 1793 | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Joseph_Ducreux_-_Self-portrait_of_the_artist_as_a_mocker.jpg) |
| Joseph Ducreux, *Self-portrait, called the Surprise*, 1790s | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Self-portrait,_entitled_The_Surprise_in_Terror,_by_Joseph_Ducreux.jpg) |
| Gustave Courbet, *The Man Made Mad with Fear*, about 1844 | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:The_Man_Made_Mad_with_Fear_by_Gustave_Courbet_(detail).jpg) |
