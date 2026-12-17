import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildShaders, packShaders } from '../tools/wgsl.mjs'
import { unpackShaders } from '../src/engine/webgpu/library'
import { ObjectHistory } from '../src/engine/webgpu/parameters'
import { Object3D } from 'three'

test('motion uses independent previous world poses and rejects gaps in visibility', () => {
  const history = new ObjectHistory(),
    root = new Object3D(),
    a = new Object3D(),
    b = new Object3D()
  root.add(a, b)
  root.position.set(7, 1, 3)
  a.position.x = 2
  root.updateMatrixWorld()
  const atStart = a.matrixWorld.clone()
  assert.ok(history.read(a).elements.every(x => x === 0))
  history.read(b)
  history.advance()
  root.rotation.y = 1
  root.updateMatrixWorld()
  assert.ok(history.read(a).equals(atStart))
  assert.ok(history.read(a).equals(atStart))
  history.advance()
  assert.ok(history.read(b).elements.every(x => x === 0))
  assert.ok(history.read(a).equals(a.matrixWorld))
})

test('all WebGPU pass variants compile, fit baseline device bindings and round-trip exactly', () => {
  const full = buildShaders()
  const shaders = unpackShaders(packShaders(full))
  assert.deepEqual(shaders.programs, full.programs)
  assert.equal(shaders.stages.length, full.stages.length)
  for (const [index, stage] of shaders.stages.entries()) {
    assert.deepEqual(stage, full.stages[index])
    assert.ok(stage.inputs.length <= 8)
    assert.ok(stage.size <= 16384)
    assert.ok(stage.textures.length <= 16, 'WebGPU stage ' + index + ' exceeds the portable texture budget')
    assert.equal(stage.size % 16, 0)
  }
  for (const [name, [v, f]] of Object.entries(shaders.programs)) {
    const vs = shaders.stages[v],
      fs = shaders.stages[f]
    assert.ok(vs.code.includes('@vertex'), name)
    assert.ok(fs.code.includes('@fragment'), name)
    const inputs = [...vs.textures, ...fs.textures]
    const ids = inputs.flatMap(t => (t.sampler ? [t.binding, t.binding + 1] : [t.binding]))
    assert.equal(ids.length, new Set(ids).size, name)
  }
  for (const id of [
    'opaque:INSPECT:SOLAR',
    'opaque:INSPECT:SOLAR:MOTION',
    'opaque:INSPECT:SOLAR:MOTION:DIFFUSE',
    'cut:MOTION',
    'glass:SOLAR',
    'glass:INSPECT:SOLAR:DIFFUSE',
    'fabric',
    'overflow',
    'spray:INSPECT:ROCK_BED',
    'display:CANVAS',
  ]) {
    assert.ok(shaders.programs[id], id)
  }
})
