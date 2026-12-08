# Debug view

The debug view shows what the tracker sees and how the expression rules are reading it.
Switch it on with **Debug** in the top bar, or the `D` key, while the camera or a file
is showing. The code is in `src/debug.ts`.

## What it shows

| Part | What is in it |
| --- | --- |
| On the face | A dot on each of the 478 landmarks, with lines along the face outline, eyes, brows and lips and a ring on each iris. |
| Expressions | The smoothed score of each expression for the first face, in the order they take priority. |
| Measurements | The fifteen readings the scores are worked out from. |
| Performance | Frames drawn per second, how many pictures a second the tracker is given and how long it takes over each, the number of faces, and the picture's size. |

### On the face

The lines take the colour of the status dot while a filter is on for that face. With two
faces in view, each is numbered.

### Expressions

Each bar has a tick where its filter switches on and a fainter one where it switches off
again.

- A filled dot in the expression's colour marks the row whose filter is on.
- A ring means the score is past its threshold but waiting: for its hold time, or behind
  an expression that ranks above it.
- A line under the list says so when the filter picker is not on Auto, because
  expressions do not switch filters then.

### Measurements

Mouth droop is shown ten times over so it can be read beside the others. The heading
opens and closes the list.

With a [calibration](calibration.md) resting face in use there are three numbers per
row:

| Number | Meaning |
| --- | --- |
| `raw` | What the tracker reads. |
| `rest` | The resting value, also shown as a tick on the bar. |
| `used` | What the rules are given. |

### Performance

A photo is tracked for its first few frames, and then Tracking reads `Idle`.

### Folding the panel

The panel's header folds it down to one line that shows the frame rate and the time the
tracker takes over each picture. Press it again to open the panel.

## Good to know

- The marks are drawn on a layer over the picture, not on it. A photo or video saved
  with the view on comes out the same as with it off.
- The panel sits in the top right corner of the picture, under the Debug button. On a
  narrower picture it starts below the status label, and during calibration it moves to
  the bottom corner, out of the card's way.
- On a small picture the panel is tighter and starts folded, with the measurements
  closed. It scrolls for whatever does not fit.
- On a phone-sized screen the camera's picture fills the screen, and the panel moves out
  of the way of the face and the controls. Held upright, it sits on top of the filter
  picker, as wide as it, with its header at the bottom, and opens upward. On its side,
  it has the top left corner of the picture. The hint gives up its place while the view
  is on.
- Whether the panel is folded is kept under `facey.debug.collapsed`. Until it has been
  folded or opened by hand, it follows the picture's size.
- The choice is kept in this browser, in `localStorage` under the key
  `facey.debug`, so the view is still on at the next visit.
- Nothing is built or drawn until the view is first switched on.
- `?debug=1` and `?debug=0` in the address override the remembered choice for one visit.
  See [Development](development.md#url-options).
