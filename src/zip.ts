/**
 * Zip archives made in the browser, with each file stored as it is. Captures
 * are compressed already (PNG, WebM, MP4), so squeezing them again would cost
 * time and save almost nothing. The archive is a Blob made of the files
 * themselves with the zip's headers between them, so nothing is copied until
 * the browser writes it out.
 */

/** Bytes checksummed between pauses, so that a long video does not hold up the page. */
const CHUNK = 4 * 1024 * 1024
/** The largest size or position a zip can hold without its 64-bit extension. */
const LIMIT = 0xffffffff
/** The most files a zip can hold without its 64-bit extension. */
const MOST_FILES = 0xffff
/** Zip 2.0, the oldest version that stores files as they are and names them in UTF-8. */
const VERSION = 20
/** The names are UTF-8. */
const UTF8 = 0x0800

/** The CRC-32 of every byte, which zip uses to check each file. */
const TABLE = (() => {
  const table = new Uint32Array(256)
  for (let byte = 0; byte < 256; byte++) {
    let crc = byte
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
    table[byte] = crc
  }
  return table
})()

/** A file ready to go into a zip, with its checksum worked out. */
export interface Entry {
  file: File
  crc: number
}

/** Lets the page draw and answer the pointer before the next piece of work. */
function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve))
}

/** Works out a file's checksum a piece at a time, pausing before each piece. */
export async function entry(file: File): Promise<Entry> {
  let crc = 0xffffffff
  for (let start = 0; start < file.size; start += CHUNK) {
    await pause()
    const bytes = new Uint8Array(await file.slice(start, start + CHUNK).arrayBuffer())
    for (let index = 0; index < bytes.length; index++) {
      crc = TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8)
    }
  }
  return { file, crc: (crc ^ 0xffffffff) >>> 0 }
}

/**
 * The same names, with `-2`, `-3` and so on before the extension of any that
 * would clash, as two photos taken in the same second do. Case is ignored, as
 * it is on the disks of most computers.
 */
function uniqueNames(names: string[]): string[] {
  const taken = new Set<string>()
  return names.map((name) => {
    const dot = name.lastIndexOf('.')
    const stem = dot > 0 ? name.slice(0, dot) : name
    const extension = dot > 0 ? name.slice(dot) : ''
    let unique = name
    for (let count = 2; taken.has(unique.toLowerCase()); count++) {
      unique = `${stem}-${count}${extension}`
    }
    taken.add(unique.toLowerCase())
    return unique
  })
}

/** A time the way zip keeps it: local time, to two seconds, from 1980 on. */
function dosTime(at: Date): { time: number; date: number } {
  if (at.getFullYear() < 1980) return { time: 0, date: (1 << 5) | 1 }
  return {
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
    date: ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
  }
}

/**
 * Puts these files into one zip called `name`, in this order. Throws a
 * RangeError if they are too many or too large for a plain zip, about 4 GB.
 */
export function zip(entries: Entry[], name: string): File {
  if (entries.length > MOST_FILES) throw new RangeError('Too many files for a zip.')
  const encoder = new TextEncoder()
  const names = uniqueNames(entries.map((each) => each.file.name))
  const parts: BlobPart[] = []
  const directory: BlobPart[] = []
  let offset = 0
  let directorySize = 0

  entries.forEach(({ file, crc }, index) => {
    if (file.size > LIMIT || offset > LIMIT) throw new RangeError('Too large for a zip.')
    const path = encoder.encode(names[index])
    const { time, date } = dosTime(new Date(file.lastModified))
    // The part of the header that the file's own header and its line in the
    // directory at the end share, from the version needed to the name's length.
    const shared = (view: DataView, at: number) => {
      view.setUint16(at, VERSION, true)
      view.setUint16(at + 2, UTF8, true)
      view.setUint16(at + 4, 0, true) // Stored, not compressed.
      view.setUint16(at + 6, time, true)
      view.setUint16(at + 8, date, true)
      view.setUint32(at + 10, crc, true)
      view.setUint32(at + 14, file.size, true) // Size in the zip.
      view.setUint32(at + 18, file.size, true) // Size once out of it.
      view.setUint16(at + 22, path.length, true)
      view.setUint16(at + 24, 0, true) // No extra fields.
    }

    const local = new DataView(new ArrayBuffer(30 + path.length))
    local.setUint32(0, 0x04034b50, true)
    shared(local, 4)
    new Uint8Array(local.buffer, 30).set(path)
    parts.push(local, file)

    const line = new DataView(new ArrayBuffer(46 + path.length))
    line.setUint32(0, 0x02014b50, true)
    line.setUint16(4, VERSION, true) // Made by zip 2.0 on MS-DOS, so no Unix permissions.
    shared(line, 6)
    // A comment's length, the disk, and the file's attributes are all left at 0.
    line.setUint32(42, offset, true)
    new Uint8Array(line.buffer, 46).set(path)
    directory.push(line)

    offset += local.byteLength + file.size
    directorySize += line.byteLength
  })
  if (offset > LIMIT) throw new RangeError('Too large for a zip.')

  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, entries.length, true) // On this disk,
  end.setUint16(10, entries.length, true) // and in all.
  end.setUint32(12, directorySize, true)
  end.setUint32(16, offset, true)

  return new File([...parts, ...directory, end], name, { type: 'application/zip' })
}
