import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BufferGeometry, RawShaderMaterial } from 'three'
import { StaticBatch } from '../src/engine/static-batch'

test('static submissions preserve gaps, backwards jumps to another LOD and byte offsets', () => {
  const first = new RawShaderMaterial(),
    next = new RawShaderMaterial()
  const batch = new StaticBatch(new BufferGeometry(), first, 3, 7)
  assert.equal(batch.visible, false)
  batch.append(12, 9)
  batch.append(21, 3)
  batch.append(35, 0)
  batch.append(81, 6)
  batch.append(0, 3)
  batch.append(3, 3)
  assert.equal(batch.visible, true)
  assert.equal(batch._multiDrawCount, 3)
  assert.deepEqual([...batch._multiDrawStarts.slice(0, 3)], [48, 324, 0])
  assert.deepEqual([...batch._multiDrawCounts.slice(0, 3)], [12, 6, 6])
  batch.begin(next)
  assert.equal(batch.visible, false)
  assert.equal(batch.material, next)
  batch.append(6, 3)
  assert.equal(batch._multiDrawCount, 1)
  assert.equal(batch._multiDrawStarts[0], 24)
  assert.equal(batch._multiDrawCounts[0], 3)
})
