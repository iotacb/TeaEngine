import { expand } from './compression'
import type { WorldData } from './types'

/** One scalar per contact texel followed by a byte per vertex. Validate
 * the sample order against the cooked mesh before indexing either field. */
export async function decodeContacts(
  buffer: ArrayBuffer,
  world: Pick<WorldData, 'contactKey' | 'atlas' | 'vertices'>,
  small: boolean,
) {
  if (buffer.byteLength < 17) throw Error('Truncated contact field')
  const header = new DataView(buffer)
  const { contactKey, atlas, vertices } = world
  const side = Math.min(4096, 4 * atlas)
  const width = small ? Math.max(side / 2, atlas) : side
  const height = header.getUint16(10, true)
  const key = header.getBigUint64(0).toString(16).padStart(16, '0')
  if (
    key !== contactKey?.slice(0, 16) ||
    header.getUint16(8, true) !== width ||
    height < 1 ||
    height > width ||
    header.getUint32(12, true) !== vertices
  )
    throw Error('Contact field is out of date. Re-bake the world.')
  const n = width * height + vertices
  const packed = await expand(new Response(new Uint8Array(buffer, 16)), n)
  // Release the vertex portion once the mesh has consumed it.
  return { width, height, data: packed.slice(0, width * height), vertices: packed.subarray(width * height) }
}
