import test from 'node:test'
import assert from 'node:assert/strict'
import { defaults } from '../src/engine/look'
import { controls, readPreset } from '../src/lab/presets'
import { readFileSync } from 'node:fs'

test('all engine look parameters round-trip without loss', () => {
  assert.deepEqual(Object.keys(controls).sort(), Object.keys(defaults).sort())
  assert.deepEqual(readPreset(JSON.stringify(defaults)), defaults)
  const changes = readPreset(readFileSync('examples/starter/sun-court-look.json', 'utf8'))
  assert.equal(changes.gi, 0.93)
  assert.equal(changes.density, defaults.density)
  const user = readPreset('{"density":0.0012,"ao":0}', changes)
  assert.equal(user.gi, 0.93)
  assert.equal(user.density, 0.0012)
  assert.equal(user.ao, 0)
  assert.equal(changes.ao, defaults.ao)
})
test('invalid look input cannot partially change the old look', () => {
  const base = { ...defaults }
  for (const text of [
    'false',
    'null',
    '[{}]',
    '{}',
    '{',
    '{"gi":1e1000}',
    '{"exposure":0}',
    '{"density":-0.1}',
    '{"gi":1,"shadow":4}',
    '{"sky":"dusk"}',
    '{"gi":"0.85"}',
    '{"__proto__":{}}',
  ]) {
    assert.throws(() => readPreset(text, base))
    assert.deepEqual(base, defaults)
  }
})
