import { test } from 'node:test'
import assert from 'node:assert/strict'
import { World, material } from '../src/engine/world'
import { dot, cross, sub, length } from '../src/engine/math'
import type { V3 } from '../src/engine/types'

const make = () =>
  new World({
    sun: { direction: [1, 1, 1], energy: [1, 1, 1], sky: [1, 1, 1] },
    shadow: { target: [0, 0, 0], width: 6, height: 6 },
    grid: { origin: [-2, 0, -2], spacing: 1, size: [4, 4, 4] },
    lights: [],
    mirrors: [],
    fog: [0, 0, 0],
    skyColor: [1, 1, 1],
  })
const mat = material(0, 0xffffff, 1, { rect: [0.125, 0.25, 0.5, 0.5], density: 10 })
const key = (p: V3) => p.map(n => Math.round(n * 1e7)).join(',')
function sealed(w: World) {
  const edges = new Map<string, number>()
  for (const { p, n, uv } of w.faces) {
    const g = cross(sub(p[1], p[0]), sub(p.at(-1)!, p[0]))
    assert.ok(length(g) > 1e-10)
    for (const normal of Array.isArray(n[0]) ? (n as V3[]) : [n as V3]) {
      assert.ok(Math.abs(length(normal) - 1) < 1e-5)
      assert.ok(dot(g, normal) > 0, 'opposite winding')
    }
    for (const [x, y] of uv) {
      assert.ok(x >= 0.125 - 1e-8 && x <= 0.625 + 1e-8)
      assert.ok(y >= 0.25 - 1e-8 && y <= 0.75 + 1e-8)
    }
    for (const [i, t] of p.entries()) {
      const edge = key(t) + '/' + key(p[(i + 1) % p.length])
      edges.set(edge, (edges.get(edge) ?? 0) + 1)
    }
  }
  for (const [line, count] of edges) {
    const [a, b] = line.split('/')
    assert.notEqual(a, b)
    assert.equal(count, 1)
    assert.equal(edges.get(b + '/' + a), 1, 'unpaired edge ' + line)
  }
}
test('bevels share exact seams, keep chart centres and preserve the box collider', () => {
  for (const [radius, segments] of [
    [0.08, 1],
    [0.12, 3],
    [0.25, 2],
  ]) {
    const w = make()
    w.bevelBox(mat, [0, 0, 0], [1, 0.5, 0.75], radius, segments, true)
    assert.deepEqual(w.colliders, [[-0.5, -0.25, -0.375, 0.5, 0.25, 0.375]])
    if (radius === 0.08) assert.equal(w.charts.length, 6)
    if (radius === 0.25) assert.equal(w.charts.length, 2)
    sealed(w)
  }
})
test('lathe ends meet the projection seam even with an odd number of sides', () => {
  for (const count of [3, 7, 18]) {
    const w = make()
    w.at(
      [0.5, 2.1, 1.4],
      0.12,
      () =>
        w.lathe(
          mat,
          [0, 0, 0],
          [
            [0, 0.052],
            [0.012, 0.045],
            [0.132, 0.047],
            [0.144, 0.021],
          ],
          count,
        ),
      0.39,
    )
    sealed(w)
  }
})
test('invalid profiles and impossible bevels never enter the world', () => {
  const w = make()
  assert.throws(() => w.bevelBox(mat, [0, 0, 0], [1, 0.7, 0.5], 0.26))
  assert.throws(() =>
    w.lathe(
      mat,
      [0, 0, 0],
      [
        [1, 0.5],
        [1, 0.3],
      ],
    ),
  )
  assert.throws(() => w.disc(mat, [1, 1, 1], [0, 0, 0], 1))
  assert.equal(w.faces.length, 0)
})
test('parametric surfaces support local projections shared across twists and transforms', () => {
  const w = make()
  w.at([25, 7, 10], 0.43, () => {
    w.drape(
      mat,
      4,
      3,
      (u, v) => [u * 2, v * 3, Math.sin(v + u)],
      (u, v, p) => [p[0] + 3 * v, p[1] - 2 * u],
    )
  })
  assert.equal(w.faces.length, 12)
  assert.deepEqual(w.faces[0].uv, [
    [0, 0],
    [0.5, -0.5],
    [1.5, 0.5],
    [1, 1],
  ])
  assert.deepEqual(w.faces.at(-1)!.uv[2], [5, 1])
  w.grid(mat, 2, 2, (u, v) => [u, v, 0], undefined, [7, 9])
  assert.deepEqual(w.faces.at(-1)!.uv[2], [7, 9])
})

test('collapsed drape poles retain valid transformed normals for contact rays', () => {
  const w = make()
  w.at(
    [2, 1, -3],
    0.6,
    () => {
      w.drape(mat, 16, 1, (u, v) => [v * Math.sin(u * Math.PI * 2), 0, v * Math.cos(u * Math.PI * 2)])
    },
    0.83,
  )
  assert.equal(w.faces.length, 16)
  for (const { p, n } of w.faces) {
    assert.equal(p.length, 3)
    const g = cross(sub(p[1], p[0]), sub(p[2], p[0]))
    for (const normal of n as V3[]) {
      assert.ok(Math.abs(length(normal) - 1) < 1e-8)
      assert.ok(dot(normal, g) > 0.99 * length(g))
    }
  }
})
