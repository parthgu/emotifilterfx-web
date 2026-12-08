# EmotifilterFX (web)

EmotifilterFX looks at your face, works out which emotion it is showing, and draws a
filter for that emotion over the picture. It works live on your camera, or on a photo or
video file.

**[Try it in your browser](https://parthgu.github.io/emotifilterfx-web/)**

![Three portraits open in the app. A label on each names the emotion read from the face (Happy, Surprised, Sad), and each has a different filter drawn on it.](docs/images/faces.webp)

*Three public-domain paintings opened in the app. The label at the top is the emotion the
app read from the face, and the drawing is the filter for it.*

Everything runs in the browser tab. Your camera picture, photos and videos are never
uploaded.

This is a browser rebuild of [EmotifilterFX](https://github.com/parthgu/EmotifilterFX), a
2023 computer vision class project written in C++ with OpenCV.

## What you can do

- **Use your camera or a file.** Start the camera, or open a photo or video from your
  device.
- **Let your face pick the filter, or pick it yourself.** By default the filter follows
  your expression. A strip along the bottom of the picture lets you hold one filter on,
  or turn filters off.
- **Keep the result.** Take a photo or record a video of up to 15 seconds, filter
  included. Captures wait in a gallery until you save or share them.
- **See what the app sees.** The debug view draws the tracked points on your face and
  shows the live score behind each emotion.

[Using the app](docs/using-the-app.md) covers each of these in full.

## Run it locally

Needs Node 20.19 or newer (on Node 22, that means 22.12 or newer).

```sh
npm install
npm run dev
```

Open the address it prints (usually http://localhost:5173) and press **Start camera**.
Browsers only allow camera access on `localhost` or over https.

No camera? Press **Use a photo or video**, or drop a file anywhere on the page.

`npm run build` type-checks the code and writes a static site to `dist/` that can be
hosted anywhere.

## How it works

Every frame goes through the same four steps.

| Step | What happens | Code |
| --- | --- | --- |
| 1. Track | [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker) finds 478 points on each face and a set of scores such as "smile" and "jaw open". It follows up to two faces. | `src/tracker.ts` |
| 2. Compare with rest | On the camera, each measurement is taken as a change from your own resting face, which is measured once when the camera first opens. | `src/calibration.ts` |
| 3. Decide | A rule per emotion turns the measurements into a score from 0 to 1. A score that stays over its threshold switches that emotion on. If none does, the face is neutral. | `src/emotion.ts` |
| 4. Draw | The filter for that emotion is drawn on a canvas over the picture, anchored to the tracked points so it follows the face. | `src/filters/` |

The app reads a handful of emotions today, each with its own filter.
[How expressions are read](docs/expressions.md) lists them, with the rule for each and
the faces it is known to get wrong.

## More detail

| Page | What is in it |
| --- | --- |
| [Using the app](docs/using-the-app.md) | Camera and files, choosing a filter, photos and video, the gallery |
| [How expressions are read](docs/expressions.md) | The emotions and their filters, the rule for each, priority, known misreadings |
| [Calibration](docs/calibration.md) | Why a resting face is measured, what the step does, and its limits |
| [Debug view](docs/debug-view.md) | What each mark and number in the debug view means |
| [Development](docs/development.md) | Commands, URL options, what is stored in the browser, where the code is, deployment |

## Credits

The paintings in the picture above are in the public domain: two self-portraits by Joseph
Ducreux (1790s) and *The Man Made Mad with Fear* by Gustave Courbet (about 1844).
[Sources](docs/development.md#the-readme-picture).
