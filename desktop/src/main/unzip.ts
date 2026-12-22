// Takes the PDFs out of a ZIP file, whatever folders they're in.
import { createReadStream, createWriteStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { crc32, createInflateRaw } from 'node:zlib'

const MOST = 0xffffffff
const broken = () => new Error('the ZIP file is damaged or incomplete')

interface Entry { name: string; method: number; crc: number; packed: number; at: number }

/** Only names are used, never folders, so nothing can be written elsewhere. Returns how many there were. */
export async function unzipPdfs(zip: string, to: string): Promise<number> {
  const file = await open(zip)
  try {
    const read = async (at: number, length: number) => {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, at)
      if (bytesRead < length) throw broken()
      return buffer
    }
    const pdfs = (await entriesOf(read, (await file.stat()).size)).filter((e) => e.packed > 0 && /^[^.\\:][^\\:]*\.pdf$/i.test(e.name))
    for (const { name, method, crc, packed, at } of pdfs) {
      const header = await read(at, 30)
      if (header.readUInt32LE(0) !== 0x04034b50 || ![0, 8].includes(method)) throw broken()
      const start = at + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
      let sum = 0
      const checked = async function* (chunks: AsyncIterable<Buffer>) { for await (const chunk of chunks) { sum = crc32(chunk, sum); yield chunk } }
      const source = createReadStream(zip, { start, end: start + packed - 1 }), target = createWriteStream(join(to, name))
      await (method ? pipeline(source, createInflateRaw(), checked, target) : pipeline(source, checked, target))
      if (sum !== crc) throw broken()
    }
    return pdfs.length
  } finally {
    await file.close()
  }
}

/** From the list at the end of the file. */
async function entriesOf(read: (at: number, length: number) => Promise<Buffer>, size: number): Promise<Entry[]> {
  const tailAt = Math.max(0, size - 0xffff - 42), tail = await read(tailAt, size - tailAt)
  const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  if (end < 0 || end + 22 > tail.length) throw broken()
  let length = tail.readUInt32LE(end + 12), at = tail.readUInt32LE(end + 16)
  // Past 4 GB the real numbers are in a record before it.
  if (at === MOST || length === MOST || tail.readUInt16LE(end + 10) === 0xffff) {
    if (end < 20 || tail.readUInt32LE(end - 20) !== 0x07064b50) throw broken()
    const larger = await read(Number(tail.readBigUInt64LE(end - 12)), 56)
    length = Number(larger.readBigUInt64LE(40))
    at = Number(larger.readBigUInt64LE(48))
  }
  if (at + length > size) throw broken()
  const list = await read(at, length), entries: Entry[] = []
  for (let i = 0; i + 46 <= list.length && list.readUInt32LE(i) === 0x02014b50;) {
    const [nameLength, moreLength, noteLength] = [28, 30, 32].map((o) => list.readUInt16LE(i + o))
    const name = list.toString('utf8', i + 46, i + 46 + nameLength), more = list.subarray(i + 46 + nameLength, i + 46 + nameLength + moreLength)
    let packed = list.readUInt32LE(i + 20), start = list.readUInt32LE(i + 42)
    for (let m = 0; m + 4 <= more.length; m += 4 + more.readUInt16LE(m + 2)) {
      if (more.readUInt16LE(m) !== 1) continue
      let o = m + 4
      if (list.readUInt32LE(i + 24) === MOST) o += 8
      if (packed === MOST) { packed = Number(more.readBigUInt64LE(o)); o += 8 }
      if (start === MOST) start = Number(more.readBigUInt64LE(o))
    }
    entries.push({ name: posix.basename(name), method: list.readUInt16LE(i + 10), crc: list.readUInt32LE(i + 16), packed, at: start })
    i += 46 + nameLength + moreLength + noteLength
  }
  return entries
}
