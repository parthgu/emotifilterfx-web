// Copies the MediaPipe WebAssembly runtime out of node_modules into public/wasm
// so the site serves it itself instead of depending on a CDN at runtime.
import { cp, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const from = resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm')
const to = resolve(root, 'public/wasm')

await mkdir(to, { recursive: true })
for (const file of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  await cp(resolve(from, file), resolve(to, file))
}

// The tracker's worker (public/tracker-worker.js) is a classic worker, which
// MediaPipe's runtime needs, so it loads MediaPipe itself from this classic
// script copy rather than from the page's bundle.
await cp(
  resolve(root, 'node_modules/@mediapipe/tasks-vision/vision_bundle.js'),
  resolve(to, 'vision_bundle.js'),
)
