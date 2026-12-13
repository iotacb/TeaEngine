import { inflateSync } from 'fflate'
import type { WorldData } from './types'

/**
 * The baked byte length is known. Decode directly into one bounded allocation,
 * even when a host serves .tea without HTTP content encoding. Streaming the
 * fetch also overlaps network transfer with decompression on supported engines.
 */
export async function expand(response: Response, length: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!Number.isSafeInteger(length) || length <= 0 || length > 0x7fffffff) throw Error('Invalid asset length')
  let decoder: DecompressionStream | undefined
  try {
    decoder = new DecompressionStream('deflate-raw')
  } catch {
    // Older browsers may support only the gzip and zlib containers.
  }
  const mismatch = () => Error('Compressed asset has an unexpected length')
  if (!decoder || !response.body) {
    // One sentinel byte detects truncation to the supplied output buffer.
    const dest = new Uint8Array(length + 1)
    const result = inflateSync(new Uint8Array(await response.arrayBuffer()), { out: dest })
    if (result.length !== length) throw mismatch()
    return dest.subarray(0, length)
  }
  const out = new Uint8Array(length)
  const reader = response.body.pipeThrough(decoder).getReader()
  let offset = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (offset + value.byteLength > length) {
        await reader.cancel()
        throw mismatch()
      }
      out.set(value, offset)
      offset += value.byteLength
    }
  } finally {
    reader.releaseLock()
  }
  if (offset !== length) throw mismatch()
  return out
}

export async function readMesh(response: Response, world: Pick<WorldData, 'format' | 'meshBytes' | 'vertexBytes'>) {
  const { format, meshBytes, vertexBytes } = world
  if (format === 'meshopt') return new Uint8Array(await response.arrayBuffer())
  if (format !== 'meshopt-deflate' || !meshBytes || meshBytes <= vertexBytes) throw Error('Invalid mesh format')
  return expand(response, meshBytes)
}
