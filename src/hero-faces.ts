// A trial look for the opening screen's floating faces: drawn tiles in the
// style of the first app icon, a rounded tile of one flat colour on a 32 by 32
// grid with every feature in white. See the `?hero=` option in hero-emoji.ts.

const tile = (colour: string, features: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7.5" fill="${colour}"/>${features}</svg>`

const EYES =
  '<circle cx="11.5" cy="12.5" r="2.4" fill="#fff"/><circle cx="20.5" cy="12.5" r="2.4" fill="#fff"/>'
const mouth = (path: string): string =>
  `<path d="${path}" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`
const SMILE = mouth('M9.5 19c1.5 3 3.9 4.5 6.5 4.5s5-1.5 6.5-4.5')

const TILE_FACES: Record<string, string> = {
  undecided: tile('#0071e3', EYES + mouth('M9 20.5c2.6 3 4.4 3 7 0s4.4-3 7 0')),
  happy: tile('#ffb800', EYES + SMILE),
  sad: tile('#5e5ce6', EYES + mouth('M10 23c1.4-2.7 3.6-4 6-4s4.6 1.3 6 4')),
  surprised: tile(
    '#ff9f0a',
    '<circle cx="11.5" cy="11.5" r="2.6" fill="#fff"/><circle cx="20.5" cy="11.5" r="2.6" fill="#fff"/><ellipse cx="16" cy="21.3" rx="3" ry="3.7" fill="#fff"/>',
  ),
  angry: tile(
    '#ff453a',
    '<path d="M8.6 9.4l5.2 2.4M23.4 9.4l-5.2 2.4" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="11.5" cy="14.6" r="2.2" fill="#fff"/><circle cx="20.5" cy="14.6" r="2.2" fill="#fff"/>' +
      mouth('M10.5 23c1.4-2 3.3-2.9 5.5-2.9s4.1.9 5.5 2.9'),
  ),
  wink: tile(
    '#bf5af2',
    '<circle cx="11.5" cy="12.5" r="2.4" fill="#fff"/><path d="M17.9 13.3c.7-1.3 1.6-1.9 2.6-1.9s1.9.6 2.6 1.9" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' +
      SMILE,
  ),
  grin: tile('#30b84f', EYES + '<path d="M9.3 18.4h13.4a6.7 6.7 0 0 1-13.4 0z" fill="#fff"/>'),
  blank: tile('#8e8e93', EYES + mouth('M10.5 21h11')),
}

// Six of the eight. The first five are the expressions the emoji show in the
// same places. The blue one is left out so that it is not one of the larger
// tiles, and so is the grey one.
const TILE_DEFAULT = ['wink', 'angry', 'happy', 'surprised', 'sad', 'grin']

/**
 * The markup for each of the six places. `option` is the `?faces=` URL
 * option: faces by name, separated by commas, in the stylesheet's order. A
 * place left empty or misspelt keeps its default. It is there to try the two
 * faces the default leaves out.
 */
export function drawnTiles(option: string | null): string[] {
  const asked = (option ?? '').split(',').map((name) => name.trim())
  return TILE_DEFAULT.map((fallback, place) => {
    const name = Object.hasOwn(TILE_FACES, asked[place] ?? '') ? asked[place] : fallback
    return TILE_FACES[name]
  })
}
