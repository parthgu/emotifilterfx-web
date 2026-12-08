/**
 * Writes a canvas out as a PNG.
 *
 * `canvas.toBlob` does this in whatever time the page has to spare. While the
 * camera is on, tracking and drawing fill nearly every frame, and the file
 * can take a second or more to arrive. A worker has a thread of its own, so
 * there the same file is ready in a few hundredths of a second however busy
 * the page is. Browsers that cannot do it that way fall back to `toBlob`.
 */

interface Reply {
  id: number
  blob: Blob | null
}

/** Undefined until the first use; null when this browser cannot use one. */
let worker: Worker | null | undefined
let nextId = 0
const waiting = new Map<number, (blob: Blob | null) => void>()

function startWorker(): Worker | null {
  if (worker !== undefined) return worker
  worker = null
  if (
    typeof Worker === 'undefined' ||
    typeof OffscreenCanvas === 'undefined' ||
    typeof createImageBitmap !== 'function'
  ) {
    return null
  }
  try {
    const started = new Worker(new URL('./png-worker.ts', import.meta.url), { type: 'module' })
    started.addEventListener('message', (event: MessageEvent<Reply>) => {
      const done = waiting.get(event.data.id)
      waiting.delete(event.data.id)
      done?.(event.data.blob)
    })
    started.addEventListener('error', () => {
      // It could not load or has broken: stop using it, and let everything
      // that was waiting on it be written the other way.
      worker = null
      for (const done of waiting.values()) done(null)
      waiting.clear()
    })
    worker = started
  } catch {
    worker = null
  }
  return worker
}

/** Gets the worker running ahead of the first photo, so that one is not slower than the rest. */
export function preparePng(): void {
  startWorker()
}

/**
 * The canvas as a PNG at its full size, or null if it could not be written.
 * The canvas must stay as it is until the promise settles.
 */
export async function writePng(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const helper = startWorker()
  if (helper) {
    try {
      const bitmap = await createImageBitmap(canvas)
      const blob = await new Promise<Blob | null>((resolve) => {
        const id = nextId++
        waiting.set(id, resolve)
        helper.postMessage({ id, bitmap }, [bitmap])
      })
      if (blob) return blob
    } catch {
      // Written on the page instead.
    }
  }
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}
