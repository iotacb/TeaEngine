import test from 'node:test'
import assert from 'node:assert/strict'
import { CollisionMap } from '../src/engine/walk'
import { Navigation } from '../src/engine/navigation'
test('no path across a solid wall or between stacked floors without stairs', () => {
  const map = new CollisionMap([
    [-3, -0.1, -3, 3, 0, 3],
    [-0.1, 0, -3, 0.1, 3, 3],
    [-3, 3, -3, 3, 3.2, 3],
  ])
  const graph = new Navigation(map, [-3, 0, -3, 3, 3.4, 3])
  assert.deepEqual(graph.path([-1, 0, 0], [1, 0, 0]), [])
  assert.deepEqual(graph.path([-1, 0, 0], [-1, 3.2, 0]), [])
  assert.ok(graph.path([-1, 3.2, 0], [1, 3.2, 0]).length > 1)
})
