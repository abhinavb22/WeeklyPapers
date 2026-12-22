// Writes ZIP files. Files of any size are read a piece at a time, and links are kept as links, which few packages do.
import { createReadStream } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { crc32, createDeflateRaw } from 'node:zlib'

/** name: with / between folders. from: the file to copy in. link: where a link leads, from where it is. */
export type ZipEntry = { name: string } & ({ from: string } | { link: string })

/** Shrinking these again only takes time. */
const PACKED = /\.(pdf|zip|gz|tgz|bz2|xz|7z|rar|png|jpe?g|gif|webp|heic|mp[34]|m4[av]|mov|avi|docx|xlsx|pptx)$/i
const MOST = 0xffffffff
/** Files near 4 GB get the larger kind of header, as packing can make them a little bigger. */
const BIG = 0xf0000000
const UTF8 = 1 << 11
const UNIX = 3 << 8
const FILE = 0o100644, LINK = 0o120777

interface Written { name: Buffer; at: number; crc: number; size: number; packed: number; method: number; time: number; big: boolean; mode: number }

export async function writeZip(path: string, entries: ZipEntry[], { signal, onProgress = () => {} }: { signal?: AbortSignal; /** With the bytes read so far. */ onProgress?: (bytes: number) => void } = {}) {
  const out = await open(path, 'w')
  try {
    let at = 0, read = 0
    const write = async (bytes: Buffer) => {
      for (let done = 0; done < bytes.length;) done += (await out.write(bytes, done, bytes.length - done, at + done)).bytesWritten
      at += bytes.length
    }
    const written: Written[] = []
    for (const entry of entries) {
      signal?.throwIfAborted()
      const about = 'from' in entry ? await stat(entry.from) : undefined
      const w: Written = {
        name: Buffer.from(entry.name), at, crc: 0, size: 0, packed: 0, method: about && !PACKED.test(entry.name) ? 8 : 0,
        time: dosTime(about?.mtime ?? new Date()), big: (about?.size ?? 0) > BIG, mode: about ? FILE : LINK,
      }
      // Its sizes aren't known yet, so the header is written again afterwards.
      await write(localHeader(w))
      const start = at
      const contents = 'from' in entry ? createReadStream(entry.from, { highWaterMark: 1 << 20 }) : [Buffer.from(entry.link)]
      const measured = async function* () {
        for await (const chunk of contents as AsyncIterable<Buffer>) {
          w.crc = crc32(chunk, w.crc)
          w.size += chunk.length
          onProgress(read += chunk.length)
          yield chunk
        }
      }
      const store = async (chunks: AsyncIterable<Buffer>) => { for await (const chunk of chunks) await write(chunk) }
      await (w.method ? pipeline(measured, createDeflateRaw(), store, { signal }) : pipeline(measured, store, { signal }))
      w.packed = at - start
      if (!w.big && Math.max(w.size, w.packed) >= MOST) throw new Error(`“${entry.name}” grew while it was being read`)
      const header = localHeader(w)
      await out.write(header, 0, header.length, w.at)
      written.push(w)
    }
    const directory = at
    for (const w of written) await write(directoryEntry(w))
    await write(ending(written.length, directory, at - directory))
    await out.sync()
  } finally {
    await out.close()
  }
}

/** Fields of 2, 4 or 8 bytes, as [size, value]. */
function fields(...all: [2 | 4 | 8, number][]): Buffer {
  const bytes = Buffer.alloc(all.reduce((sum, [size]) => sum + size, 0))
  let at = 0
  for (const [size, value] of all) {
    if (size === 8) bytes.writeBigUInt64LE(BigInt(value), at)
    else bytes.writeUIntLE(value, at, size)
    at += size
  }
  return bytes
}

const version = (big: boolean) => big ? 45 : 20

function localHeader({ name, crc, size, packed, method, time, big }: Written): Buffer {
  const more = big ? fields([2, 1], [2, 16], [8, size], [8, packed]) : Buffer.alloc(0)
  return Buffer.concat([
    fields([4, 0x04034b50], [2, version(big)], [2, UTF8], [2, method], [4, time], [4, crc], [4, big ? MOST : packed], [4, big ? MOST : size], [2, name.length], [2, more.length]),
    name, more,
  ])
}

function directoryEntry({ name, at, crc, size, packed, method, time, big, mode }: Written): Buffer {
  const far = at >= MOST
  const values: [8, number][] = [...(big ? [[8, size], [8, packed]] as [8, number][] : []), ...(far ? [[8, at]] as [8, number][] : [])]
  const more = values.length ? fields([2, 1], [2, values.length * 8], ...values) : Buffer.alloc(0)
  return Buffer.concat([
    fields([4, 0x02014b50], [2, UNIX | version(big || far)], [2, version(big || far)], [2, UTF8], [2, method], [4, time], [4, crc], [4, big ? MOST : packed], [4, big ? MOST : size],
      [2, name.length], [2, more.length], [2, 0], [2, 0], [2, 0], [4, mode * 0x10000], [4, far ? MOST : at]),
    name, more,
  ])
}

function ending(count: number, at: number, size: number): Buffer {
  const big = count >= 0xffff || at >= MOST || size >= MOST
  const larger = big ? fields(
    [4, 0x06064b50], [8, 44], [2, UNIX | 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, size], [8, at],
    [4, 0x07064b50], [4, 0], [8, at + size], [4, 1]) : Buffer.alloc(0)
  const few = Math.min(count, 0xffff)
  return Buffer.concat([larger, fields([4, 0x06054b50], [2, 0], [2, 0], [2, few], [2, few], [4, Math.min(size, MOST)], [4, Math.min(at, MOST)], [2, 0])])
}

/** The date in the upper half, the time in the lower. */
function dosTime(d: Date): number {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107)
  return ((year - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate()) * 0x10000 + (d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1)
}
