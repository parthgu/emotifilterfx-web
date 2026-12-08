# Debug view

The debug view shows what the tracker sees and how the expression rules are reading it.
Switch it on with **Debug** in the top bar, or the `D` key, while the camera or a file
is showing. The code is in `src/debug.ts`.

## What it shows

| Part | What is in it |
| --- | --- |
| On the face | A dot on each of the 478 landmarks, with lines along the face outline, eyes, brows and lips and a ring on each iris. |
| Expressions | The smoothed score of each expression for the first face, in the order they take priority. |
| Measurements | The eleven readings the scores are worked out from. |
| Frame rate | Frames drawn per second, how many pictures a second the tracker is given and how long it takes over each, the number of faces, and the picture's size. |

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

### Frame rate

A photo is tracked for its first few frames and then reads `tracking idle`.

## Good to know

- The marks are drawn on a layer over the picture, not on it. A photo or video saved
  with the view on comes out the same as with it off.
- On a small picture the panel shrinks and starts with the measurements closed. On a
  short, wide one it shows the expressions and scrolls for the rest.
- On a phone-sized screen the camera's picture fills the screen, and the panel moves out
  of the way of the controls. Held upright, it sits on top of the filter picker and is as
  wide as it. On its side, it has the top left corner of the picture. The hint gives up
  its place while the view is on.
- The choice is kept in this browser, in `localStorage` under the key
  `emotifilterfx.debug`, so the view is still on at the next visit.
- Nothing is built or drawn until the view is first switched on.
- `?debug=1` and `?debug=0` in the address override the remembered choice for one visit.
  See [Development](development.md#url-options).
