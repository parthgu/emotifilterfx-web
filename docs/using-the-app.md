# Using the app

## Camera or file

**Start camera** opens the camera. The picture is mirrored, like a selfie camera. The
first time, it begins with a short [calibration](calibration.md).

Without a camera, press **Use a photo or video**, or drop a file anywhere on the page.

- The file is read on the device and is not sent anywhere.
- Files are shown the right way round, not mirrored.
- A video plays muted, on a loop.
- Which formats open depends on the browser. JPEG, PNG, WebP, MP4 and WebM work almost
  everywhere.
- Closing the file lets go of it and returns to the opening screen.

## Choosing a filter

A strip along the bottom of the picture lists **Auto**, each filter, and **Off**.

| Choice | What it does |
| --- | --- |
| **Auto** (the default) | The filter follows the expression. |
| A filter | That filter stays on every face, whatever the expression. |
| **Off** | No filter is shown. |

Under each filter's name is a small level showing how strongly its expression is being
read on the first face, so you can see the app reacting before a filter switches on. In
Auto, the level of the filter that is on takes the colour of the status dot. The levels
keep moving while a filter is chosen by hand.

The choice lasts until the page is reloaded, and carries over between the camera and
files. On a narrow picture the strip scrolls sideways.

The strip is drawn over the picture, not on it, so it never appears in a saved photo or
video.

## The creatures

While an expression is held, the opening screen's creature for it peeks out from behind
the picture now and then: the yellow sun for happy, the blue droplet for sad, the orange
hexagon for surprised, the red triangle for angry, the purple nub for wink and the pink
cloud for a kiss.

- It first comes out half a second to a second after the expression is read.
- Then it comes and goes at random. Each time it might take a quick look, a normal one
  or a long one (from about a third of a second to five seconds), and it hides for
  anywhere from half a second to seven seconds before the next. Some peeks are shy: it
  comes out less far, and slowly. After a quick look it sometimes pops straight back out
  in the same place for a second look.
- Where it peeks from is random too: up over the top edge (left, middle or right) or out
  from the left or right side, on a different edge each time when it can. None come from
  the bottom.
- When the expression ends it goes back, after a quarter of a second in case it was a
  flicker. A new expression sends it back and brings out its own creature.

A place on the top edge is only used where there is room above the picture clear of the
top bar's buttons, so on a phone they peek from the sides. Where there is no room beside
the picture either, a creature peeks in over the picture from its edge, a little smaller.
It is never part of a saved photo or video. With reduced motion it fades in and out
instead of sliding.

## Photos and video

Under the picture there is a shutter button and a Photo / Video switch. Both capture
what the picture shows, filters included. For the camera that is the mirrored picture.
A file is captured as shown, not mirrored.

| Mode | What you get |
| --- | --- |
| Photo | A PNG at the picture's full resolution. |
| Video | Up to 15 seconds, no sound. MP4 where the browser can record it, otherwise WebM. |

### On a phone

On a phone-sized screen the camera's picture fills the screen, and the controls lie over
it, as in a phone's camera.

| The phone is | Picture | Where the controls are |
| --- | --- | --- |
| Held upright | Vertical, 9:16. Photos and videos are vertical too. | The shutter is at the bottom, with the switch and the filter picker above it. |
| On its side | Wide, as the camera gives it. | The shutter is at the right-hand edge, with the switch above it. The filter picker stays at the bottom. |

- "Phone-sized" goes by the window, so a desktop window made that small gets the same.
  Upright is no wider than 600 pixels and taller than it is wide. On its side is no taller
  than 500 pixels and wider than it is tall.
- Where the camera only has wide frames, the vertical picture is the middle of them.
- A video keeps the shape it started with. Turn the phone during a recording and the
  picture changes when the recording ends.
- A photo or video file keeps its own shape and the ordinary layout.

If the browser cannot record video at all, only the photo button is shown.

## The gallery

A capture is not saved straight away. It leaves the picture with a genie effect, the
one macOS uses to pour a window into the Dock, and lands on a small stack of thumbnails
in the bottom right corner of the window, newest on top. With reduced motion
turned on in the system settings it fades in on the stack instead.

- The stack stays where it is, with everything in it, when the camera is turned off and
  on again. It is not shown while there are no captures.
- Pressing the stack opens the gallery: every capture from this visit, newest first. A
  video shows its length, and a tick marks the ones already saved or shared.
- Pressing a capture shows it larger, where a video plays. From there you can **Save**
  it (a download), **Share** it (the system share sheet, in browsers that can share
  files) or **Delete** it, which asks first.
- **Save all** downloads every capture not yet saved, together in one zip file named
  like `facey-2026-12-07-153012.zip`. With only one left to save, it downloads that
  capture as it is.
- Pressing and holding a capture starts selecting, to **Save** or **Delete** several at
  once. Saving them works the same way: one on its own, several in one zip.

Captures are held in the tab's memory and nowhere else. Nothing is written to the device
until you save it, and nothing is uploaded.

Closing or reloading the tab loses the captures that were not saved. Browsers that can
warn about that do so while any capture is unsaved. Phone browsers mostly cannot, so
save before leaving.

Files are named like `facey-2026-12-07-153012.png`.

## Keyboard

- The filter strip works like any group of radio buttons: Tab to reach it, arrow keys
  to change it.
- In the gallery and the larger view, Tab moves between the captures and the actions,
  Enter opens or presses, and Escape closes and returns to where you were.
- `D` switches the [debug view](debug-view.md) on and off while a picture is showing.
