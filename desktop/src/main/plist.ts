export type Plist = null | boolean | number | string | Date | Buffer | Plist[] | { [key: string]: Plist }

/** Reads Apple's binary property list format, which the Mac app's backup uses. */
export function readPlist(bytes: Buffer): Plist {
  if (bytes.toString('latin1', 0, 8) !== 'bplist00') throw new Error('not a binary property list')
  const end = bytes.length - 32
  const offsetSize = bytes[end + 6], refSize = bytes[end + 7]
  const count = Number(bytes.readBigUInt64BE(end + 8)), top = Number(bytes.readBigUInt64BE(end + 16)), table = Number(bytes.readBigUInt64BE(end + 24))
  const uint = (at: number, size: number) => size === 8 ? Number(bytes.readBigInt64BE(at)) : bytes.readUIntBE(at, size)

  const read = (index: number, depth: number): Plist => {
    if (index >= count || depth > 100) throw new Error('damaged property list')
    const at = uint(table + index * offsetSize, offsetSize)
    const kind = bytes[at] >> 4, low = bytes[at] & 15
    let length = low, start = at + 1
    if (low === 15 && kind >= 4) {   // the length is an integer of its own
      const size = 1 << (bytes[start] & 15)
      length = uint(start + 1, size)
      start += 1 + size
    }
    const refs = (from: number) => Array.from({ length }, (_, i) => uint(from + i * refSize, refSize))
    switch (kind) {
      case 0: return low === 8 ? false : low === 9 ? true : null
      case 1: return low > 3 ? Number(bytes.readBigInt64BE(start + 8)) : uint(start, 1 << low)
      case 2: return low === 2 ? bytes.readFloatBE(start) : bytes.readDoubleBE(start)
      case 3: return new Date(Date.UTC(2001, 0, 1) + bytes.readDoubleBE(start) * 1000)
      case 4: return bytes.subarray(start, start + length)
      case 5: return bytes.toString('latin1', start, start + length)
      case 6: return Buffer.from(bytes.subarray(start, start + length * 2)).swap16().toString('utf16le')
      case 10: case 12: return refs(start).map((r) => read(r, depth + 1))
      case 13: {
        const values = refs(start + length * refSize)
        return Object.fromEntries(refs(start).map((key, i) => [String(read(key, depth + 1)), read(values[i], depth + 1)]))
      }
      default: throw new Error('unknown value in property list')
    }
  }
  return read(top, 0)
}
