import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { expand, readMesh } from '../src/engine/compression'

const data = Uint8Array.from({ length: 216759 }, (_, i) => (Math.sin(i / 120) * 255) ^ (i >>> 4))
const bytes = new Uint8Array(deflateRawSync(data))
const meta = { format: 'meshopt-deflate', meshBytes: data.length, vertexBytes: 120000 }

for (const fallback of [false, true]) {
  test(
    (fallback ? 'Portable' : 'Stream') + ' decoder reproduces mesh bytes and rejects length mismatches',
    async () => {
      const saved = globalThis.DecompressionStream
      if (fallback) Reflect.set(globalThis, 'DecompressionStream', undefined)
      try {
        const response = new Response(
          new ReadableStream({
            start(controller) {
              for (let i = 0; i < bytes.length; i += 905) controller.enqueue(bytes.subarray(i, i + 905))
              controller.close()
            },
          }),
        )
        assert.deepEqual(await readMesh(response, meta), data)
        await assert.rejects(expand(new Response(bytes), data.length + 1), /unexpected length/)
        await assert.rejects(expand(new Response(bytes), data.length - 1), /unexpected length/)
        await assert.rejects(expand(new Response(bytes.slice(0, 40)), data.length))
      } finally {
        globalThis.DecompressionStream = saved
      }
    },
  )
}

test('Previous unwrapped scenes and invalid stream metadata', async () => {
  assert.deepEqual(await readMesh(new Response(data), { format: 'meshopt', vertexBytes: 150000 }), data)
  await assert.rejects(readMesh(new Response(bytes), { ...meta, meshBytes: meta.vertexBytes }), /mesh format/)
  await assert.rejects(readMesh(new Response(bytes), { ...meta, meshBytes: Infinity }), /asset length/)
  await assert.rejects(readMesh(new Response(bytes), { ...meta, format: 'unsupported' }), /mesh format/)
})
