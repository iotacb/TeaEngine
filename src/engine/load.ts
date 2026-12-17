import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  Data3DTexture,
  DataArrayTexture,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RedFormat,
  Sphere,
  Vector3,
  type Texture,
} from 'three'
import { MeshoptDecoder } from 'meshoptimizer/decoder'
import { decodeContacts } from './contact'
import { Shelter } from './shelter'
import { readMesh } from './compression'
import { stride, type WorldData, type Chunk, type Daylight } from './types'

export type Content = {
  world: WorldData
  pieces: { part: Chunk; geometry: BufferGeometry }[]
  albedo: DataArrayTexture
  normal: DataArrayTexture
  weather: DataTexture
  contact: DataTexture
  lighting: Lighting
  loadSky: (id: string) => Promise<Lighting>
  loadShelter?: () => Promise<Shelter>
}
export type Lighting = {
  id: string
  settings: Daylight
  lightmap: DataTexture
  probes: Data3DTexture
}
/** Supply a virtual file system for offline builds or custom asset caches.
 * The reader receives the complete relative path including version queries. */
export type AssetReader = (path: string) => Promise<Response>
async function request(read: AssetReader, path: string) {
  const res = await read(path)
  if (!res.ok) throw Error('Failed to load ' + path + ' (' + res.status + ')')
  return res
}
async function pixels(read: AssetReader, path: string) {
  const blob = await (await request(read, path)).blob()
  let image: ImageBitmap | HTMLImageElement
  try {
    image = await createImageBitmap(blob)
  } catch {
    const url = URL.createObjectURL(blob)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      image = img
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  const { width, height } = image
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(image, 0, 0)
  if ('close' in image) image.close()
  const data = new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer)
  canvas.width = canvas.height = 1
  return { data, width, height }
}
function filtered<T extends Texture>(t: T, mipmaps = false) {
  t.wrapS = t.wrapT = mipmaps ? RepeatWrapping : ClampToEdgeWrapping
  t.magFilter = LinearFilter
  t.minFilter = mipmaps ? LinearMipmapLinearFilter : LinearFilter
  t.generateMipmaps = mipmaps
  t.needsUpdate = true
  return t
}
async function arrayMap(read: AssetReader, base: string, files: string[], small: boolean, done: () => void) {
  if (!files.length) return filtered(new DataArrayTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, 1))
  const side = small ? 512 : 1024
  const bytes = new Uint8Array(side * side * 4 * files.length)
  let next = 0
  // Bound peak image decode memory while still overlapping requests.
  await Promise.all(
    Array.from({ length: small ? 3 : 5 }, async () => {
      while (next < files.length) {
        const index = next++,
          file = files[index]
        const { data, width, height } = await pixels(read, base + file + (small ? '-sm' : '') + '.webp')
        if (width !== side || height !== side) throw Error('Unexpected dimensions for ' + file)
        bytes.set(data, side * side * 4 * index)
        done()
      }
    }),
  )
  const t = filtered(new DataArrayTexture(bytes, side, side, files.length), true)
  t.anisotropy = small ? 1 : 4
  return t
}
async function unpack(
  read: AssetReader,
  path: string,
  meta: WorldData,
  contacts: Promise<Awaited<ReturnType<typeof decodeContacts>> | undefined>,
) {
  const [buf, field] = await Promise.all([
    request(read, path).then(response => readMesh(response, meta)),
    contacts,
    MeshoptDecoder.ready,
  ])
  const { vertices: n, indices: m, vertexBytes: cut } = meta
  const v = new Uint8Array(n * stride),
    idx = new Uint32Array(m)
  MeshoptDecoder.decodeVertexBuffer(v, n, stride, buf.subarray(0, cut))
  MeshoptDecoder.decodeIndexBuffer(new Uint8Array(idx.buffer), m, 4, buf.subarray(cut))
  // Deliver the packed 16-bit streams without a float expansion. The
  // finish row and optional mask slice share a single four-byte stream.
  const pos = new Int16Array(n * 3),
    uv = new Int16Array(n * 2),
    light = new Uint16Array(n * 2),
    finishes = new Uint16Array(n * 2)
  const normal = new Int8Array(n * 4),
    color = new Uint8Array(n * 4),
    surface = new Uint8Array(n * 4)
  const normalSlot = meta.library.files.map((_, i) => meta.library.relief.indexOf(i))
  const maskSlot = meta.library.files.map((_, i) => {
    const index = meta.library.masks?.indexOf(i) ?? -1
    return index < 0 ? 0 : meta.library.relief.length + index + 1
  })
  const a = new Int16Array(v.buffer),
    u = new Uint16Array(v.buffer)
  for (let i = 0; i < n; i++) {
    const o = i * stride,
      k = o / 2
    for (let j = 0; j < 3; j++) {
      pos[i * 3 + j] = a[k + j]
      normal[i * 4 + j] = v[o + 16 + j]
    }
    normal[i * 4 + 3] = normalSlot[v[o + 23]]
    const row = meta.finishes ? u[k + 3] : 0
    if (row > (meta.finishes?.length ?? 0)) throw Error('Missing material finish for vertex ' + i)
    finishes[2 * i] = row
    finishes[2 * i + 1] = maskSlot[v[o + 23]]
    for (let j = 0; j < 2; j++) {
      uv[i * 2 + j] = a[k + 4 + j]
      light[i * 2 + j] = u[k + 6 + j]
    }
    for (let j = 0; j < 4; j++) {
      color[i * 4 + j] = v[o + 20 + j]
      surface[i * 4 + j] = v[o + 24 + j]
    }
  }
  // Uncharted static vertices reserve (0, 0..0.5) for local occlusion.
  // Model and level chunks never share vertices, so (0, 1) can distinguish
  // a moving actor without another attribute or shader variant.
  if (field) for (let i = 0; i < n; i++) if (!light[2 * i]) light[2 * i + 1] = field.vertices[i] * 128
  for (const part of meta.chunks) {
    if (!part.model) continue
    for (let i = part.start; i < part.start + part.length; i++) light[2 * idx[i] + 1] = 65535
  }
  const attrs = {
    position: new BufferAttribute(pos, 3),
    uv: new BufferAttribute(uv, 2),
    lightUV: new BufferAttribute(light, 2, true),
    normal: new BufferAttribute(normal, 4, true),
    pigment: new BufferAttribute(color, 4, false),
    surface: new BufferAttribute(surface, 4, false),
    finishAttr: new BufferAttribute(finishes, 2),
  }
  const index = new BufferAttribute(idx, 1)
  return meta.chunks.map(part => {
    const geometry = new BufferGeometry()
    for (const [name, attr] of Object.entries(attrs)) geometry.setAttribute(name, attr)
    geometry.setIndex(index)
    geometry.setDrawRange(part.start, part.length)
    const b = part.bounds
    geometry.boundingBox = new Box3(new Vector3().fromArray(b), new Vector3().fromArray(b, 3)).expandByScalar(0.01)
    geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new Sphere())
    return { part, geometry }
  })
}
/** Keep geometry and textures resident. Stage both irradiance textures
 * before changing the direct sun or releasing the previous set. */
async function loadLighting(read: AssetReader, dir: string, world: WorldData, id: string): Promise<Lighting> {
  const base = id === 'default'
  if (!base && !Object.hasOwn(world.skyTransports ?? {}, id)) throw Error('Unknown sky ' + id)
  const suffix = base ? '' : '-' + id
  const settings = base ? world.config : world.config.skies![id]
  const key = base ? world.transport : world.skyTransports![id]
  const lighting = await (await request(read, dir + 'lighting' + suffix + '.json')).json()
  if (!key || !settings || lighting.transport !== key || !!lighting.directional !== !!world.config.directional)
    throw Error('Lighting is out of date. Re-bake ' + dir + id + '.')
  const version =
    '?v=' +
    key.slice(0, 16) +
    '-' +
    lighting.samples +
    '-' +
    lighting.bounces +
    (lighting.directional ? '-dir' : '')
  const [nx, ny, nz] = world.config.grid.size
  const [map, vol] = await Promise.all(
    ['map', 'probes'].map(kind => pixels(read, dir + kind + suffix + '.webp' + version)),
  )
  if (
    map.width !== world.atlas ||
    map.height !== world.atlas * (lighting.directional ? 2 : 1) ||
    vol.width !== nx * ny ||
    vol.height !== nz * 6
  )
    throw Error('Mismatched lighting dimensions in ' + dir + id)
  const lightmap = filtered(new DataTexture(map.data, map.width, map.height))
  // Put the six ambient faces along Y, typically the shortest grid axis.
  // This keeps the volume below mobile WebGL 2's minimum depth limit of 256.
  const row = nx * ny * 4,
    brick = new Uint8Array(vol.data.length)
  for (let face = 0; face < 6; face++)
    for (let z = 0; z < nz; z++) {
      const offset = (face * nz + z) * row
      brick.set(vol.data.subarray(offset, offset + row), (z * 6 + face) * row)
    }
  const probes = filtered(new Data3DTexture(brick, nx, ny * 6, nz))
  return { id, settings, lightmap, probes }
}
export async function loadContent(
  name: string,
  small: boolean,
  progress: (value: number) => void,
  base = './',
  read: AssetReader = path => fetch(path),
  sky = 'default',
): Promise<Content> {
  const dir = base + name + '/',
    tex = base + 'textures/'
  const world: WorldData = await (await request(read, dir + 'world.json')).json()
  if (world.version !== 3 || !world.transport) throw Error('Incompatible Tea scene. Please cook the level again.')
  const { files, relief, masks = [], weather: mask } = world.library
  if (masks.length + relief.length > 256) throw Error('Too many surface maps')
  let completed = 0
  const done = () => progress(++completed / (files.length + relief.length + masks.length + 3))
  const loadSky = (id: string) => loadLighting(read, dir, world, id)
  const contacts = world.contactKey
    ? request(read, dir + 'contacts' + (small ? '-sm' : '') + '.tea?v=' + world.contactKey.slice(0, 16))
        .then(response => response.arrayBuffer())
        .then(buf => decodeContacts(buf, world, small))
    : Promise.resolve(undefined)
  const [pieces, albedo, normal, lighting, noise, field] = await Promise.all([
    unpack(read, dir + 'world.tea?v=' + world.meshKey, world, contacts).then(result => {
      done()
      return result
    }),
    arrayMap(read, tex, [...files], small, done),
    arrayMap(read, tex, [...relief.map(i => files[i] + '-n'), ...masks.map(i => files[i] + '-mask')], small, done),
    loadSky(sky).then(result => {
      done()
      return result
    }),
    (mask
      ? pixels(read, tex + mask + '.webp')
      : Promise.resolve({ width: 1, height: 1, data: new Uint8Array([128, 128, 128, 255]) })
    ).then(result => {
      done()
      return result
    }),
    contacts,
  ])
  // Colour and relief need different mip filters. Keep linear mask
  // layers after the relief slices in the same texture binding.
  albedo.userData.albedo = true
  normal.userData.reliefLayers = relief.length
  const weather = filtered(new DataTexture(noise.data, noise.width, noise.height), true)
  const contact = filtered(
    new DataTexture(field?.data ?? new Uint8Array([0]), field?.width ?? 1, field?.height ?? 1, RedFormat),
  )
  const cover = world.shelter
  const loadShelter = cover
    ? async () => Shelter.decode(await request(read, dir + 'rain.tea?v=' + cover.key), world)
    : undefined
  return { world, pieces, albedo, normal, weather, contact, lighting, loadSky, loadShelter }
}
