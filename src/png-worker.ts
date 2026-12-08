// Runs off the page's own thread: turns a picture into a PNG file. See png.ts.

self.addEventListener('message', (event: MessageEvent<{ id: number; bitmap: ImageBitmap }>) => {
  const { id, bitmap } = event.data
  void (async () => {
    let blob: Blob | null = null
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
      blob = await canvas.convertToBlob({ type: 'image/png' })
    } catch {
      // The page writes the file itself when it hears there is none.
    }
    bitmap.close()
    self.postMessage({ id, blob })
  })()
})
