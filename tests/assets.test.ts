import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { MeshoptDecoder } from 'meshoptimizer/decoder'
import { stride, type WorldData } from '../src/engine/types'
import { Materials } from '../tools/materials'
import { decodeContacts } from '../src/engine/contact'
import { readMesh } from '../src/engine/compression'

async function dimensions(path: string, width: number, height = width) {
  const info = await sharp(path).metadata()
  assert.equal(info.width, width, path)
  assert.equal(info.height, height, path)
}

for (const name of ['meridian', 'water', 'drift']) {
  test(name + ' includes current lighting, valid mesh streams and both texture sizes', () => checkWorld(name))
}

async function checkWorld(name: string) {
  const base = 'public/' + name + '/'
  const world: WorldData = JSON.parse(readFileSync(base + 'world.json', 'utf8'))
  assert.equal(world.version, 3)
  const [nx, ny, nz] = world.config.grid.size
  assert.deepEqual(Object.keys(world.config.skies ?? {}), Object.keys(world.skyTransports ?? {}))
  for (const [id, key] of Object.entries({ default: world.transport, ...world.skyTransports })) {
    const suffix = id === 'default' ? '' : '-' + id
    const lighting = JSON.parse(readFileSync(base + 'lighting' + suffix + '.json', 'utf8'))
    assert.equal(key, lighting.transport, id + ' lighting is stale. Bake the scene again.')
    assert.equal(world.atlas, lighting.atlas)
    assert.equal(lighting.probes, nx * ny * nz)
    await dimensions(base + 'map' + suffix + '.webp', world.atlas, world.atlas * (world.config.directional ? 2 : 1))
    await dimensions(base + 'probes' + suffix + '.webp', nx * ny, nz * 6)
  }
  const { files, relief, masks = [], weather } = world.library
  for (const name of [...files, ...relief.map(i => files[i] + '-n'), ...masks.map(i => files[i] + '-mask')]) {
    await dimensions('public/textures/' + name + '.webp', 1024)
    await dimensions('public/textures/' + name + '-sm.webp', 512)
  }
  if (weather) await dimensions('public/textures/' + weather + '.webp', 512)
  if (world.config.contactRadius) {
    let vertexField: Uint8Array | undefined
    for (const small of [true, false]) {
      const bytes = new Uint8Array(readFileSync(base + (small ? 'contacts-sm.tea' : 'contacts.tea')))
      const field = await decodeContacts(bytes.buffer, world, small)
      assert.ok(field.width <= 4096 && field.height <= field.width)
      assert.equal(field.data.length, field.width * field.height)
      assert.ok(field.data.some(x => x > 128))
      assert.ok(field.vertices.some(x => x > 128))
      if (vertexField) assert.deepEqual(field.vertices, vertexField)
      vertexField = field.vertices
      await assert.rejects(decodeContacts(bytes.buffer.slice(0, 12), world, small), /Truncated/)
      bytes[3] ^= 8
      await assert.rejects(decodeContacts(bytes.buffer, world, small), /out of date/)
    }
  }
  const body = new Uint8Array(readFileSync(base + 'world.tea'))
  assert.equal(createHash('sha256').update(body).digest('hex').slice(0, 16), world.meshKey)
  const buf = await readMesh(new Response(body), world)
  await MeshoptDecoder.ready
  const vs = new Uint8Array(world.vertices * stride),
    idx = new Uint32Array(world.indices)
  MeshoptDecoder.decodeVertexBuffer(vs, world.vertices, stride, buf.subarray(0, world.vertexBytes))
  MeshoptDecoder.decodeIndexBuffer(new Uint8Array(idx.buffer), world.indices, 4, buf.subarray(world.vertexBytes))
  assert.ok(idx.every(i => i < world.vertices))
  let full = 0,
    coarse = world.chunks[0].reducedStart
  for (const chunk of world.chunks) {
    assert.equal(chunk.start, full)
    assert.equal(chunk.reducedStart, coarse)
    assert.equal(chunk.length % 3, 0)
    assert.equal(chunk.reducedLength % 3, 0)
    full += chunk.length
    coarse += chunk.reducedLength
  }
  assert.equal(full, world.chunks[0].reducedStart)
  assert.equal(coarse, world.indices)
  const attrs = new Uint32Array(vs.buffer)
  // Both mesh levels must retain the one-based finish selector. Older
  // meshes have zeroes in this reserved word and need no extra assets.
  const used = new Set<number>()
  for (let i = 0; i < coarse; i += 3) {
    const row = (n: number) => attrs[idx[n] * (stride / 4) + 1] >>> 16
    const slot = row(i)
    if (slot !== row(i + 1) || slot !== row(i + 2) || slot > (world.finishes?.length ?? 0))
      assert.fail('Crossed finish seam at ' + i)
    if (slot) used.add(slot)
  }
  assert.equal(used.size, world.finishes?.length ?? 0)
  for (let i = full; i < coarse; i += 3) {
    const a = (idx[i] * stride) / 4,
      b = (idx[i + 1] * stride) / 4,
      c = (idx[i + 2] * stride) / 4
    for (const k of [5, 6]) {
      if (attrs[a + k] !== attrs[b + k] || attrs[b + k] !== attrs[c + k])
        assert.fail('Crossed material seam at ' + i)
    }
  }
  for (let i = 0; i < vs.length; i += stride)
    if (vs[i + 23] >= files.length) assert.fail('Unassigned albedo at vertex ' + i / stride)
}

test('the material compiler derives linear reflectance, preserves alpha and packs tangent normals and elevation', async () => {
  const target = '.work/material-check'
  const library = new Materials(target)
  const paint = await sharp({
    create: { width: 8, height: 8, channels: 4, background: { r: 128, g: 64, b: 16, alpha: 0.5 } },
  })
    .png()
    .toBuffer()
  const normal = await sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 98, g: 168, b: 246 } },
  })
    .png()
    .toBuffer()
  const stone = await library.add('ochre', paint, {
    size: [3, 2],
    height: true,
    normal,
    properties: { rough: 0.3, density: 9 },
  })
  assert.equal(stone.rough, 0.3)
  assert.deepEqual(stone.scale, [3, 2])
  assert.equal(stone.density, 9)
  assert.ok(Math.abs(stone.albedo[0] - (128 / 255) ** 2.2) < 0.005)
  const pixel = async (name: string) =>
    sharp(target + '/' + name + '.webp')
      .ensureAlpha()
      .raw()
      .toBuffer()
  const albedo = await pixel('ochre-sm')
  assert.ok(Math.abs(albedo[3] - 128) < 4)
  const tangent = await pixel('ochre-n')
  for (const [i, wanted] of [98, 168, 74].entries()) assert.ok(Math.abs(tangent[i] - wanted) < 5)
  await dimensions(target + '/ochre-n-sm.webp', 512)
  assert.deepEqual(library.library.relief, [0])
  for (const name of ['ochre', 'invalid-sm', 'invalid-n', '../escape']) {
    await assert.rejects(() => library.add(name), /Duplicate|simple surface/)
  }
})
