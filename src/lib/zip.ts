// A ZIP file made while it is sent, one file in memory at a time. Server only. For photos and small tables, so nothing is compressed.
import { AsyncLocalStorage } from 'node:async_hooks'
import { crc32 } from 'node:zlib'

export type ZipFile = { name: string; data: Buffer }

/** A plain ZIP (no compression, UTF-8 names), made as it is read. */
export async function* zip(files: AsyncIterable<ZipFile>, now = new Date()): AsyncGenerator<Buffer> {
  const time = (now.getUTCHours() << 11) | (now.getUTCMinutes() << 5) | (now.getUTCSeconds() >> 1)
  const date = ((now.getUTCFullYear() - 1980) << 9) | ((now.getUTCMonth() + 1) << 5) | now.getUTCDate()
  const list: Buffer[] = []
  let at = 0
  for await (const { name, data } of files) {
    const n = Buffer.from(name)
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0800, 2); common.writeUInt16LE(0, 4)
    common.writeUInt16LE(time, 6); common.writeUInt16LE(date, 8); common.writeUInt32LE(crc32(data), 10)
    common.writeUInt32LE(data.length, 14); common.writeUInt32LE(data.length, 18); common.writeUInt16LE(n.length, 22)
    yield Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common, n])
    yield data
    const end = Buffer.alloc(14)
    end.writeUInt32LE(at, 10)
    list.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), common, end, n]))
    at += 30 + n.length + data.length
  }
  const index = Buffer.concat(list)
  const last = Buffer.alloc(22)
  last.writeUInt32LE(0x06054b50, 0); last.writeUInt16LE(list.length, 8); last.writeUInt16LE(list.length, 10)
  last.writeUInt32LE(index.length, 12); last.writeUInt32LE(at, 16)
  yield index
  yield last
}

/** The answer to a request that downloads a ZIP. */
export function zipResponse(files: AsyncIterable<ZipFile>, fileName: string): Response {
  const inside = AsyncLocalStorage.snapshot() // the answer is read after this returns, and must still be this business's
  const parts = zip(files)
  const body = new ReadableStream<Uint8Array>({
    async pull(out) {
      const { done, value } = await inside(() => parts.next())
      if (done) out.close()
      else out.enqueue(value)
    },
    async cancel() { await inside(() => parts.return(undefined)) },
  })
  return new Response(body, { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${fileName}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } })
}
