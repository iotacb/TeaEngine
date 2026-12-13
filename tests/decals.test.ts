import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { World, material, fitDecals, Kind, type Face } from '../src/engine/author'
import { packCharts, projectDecals } from '../tools/pack'

const settings = JSON.parse(readFileSync('public/meridian/world.json', 'utf8')).config
const wall = material(0, 0xffffff, 1, { density: 4 })
const mark = material(1, 0xffffff, 1, { kind: Kind.decal, rect: [0.125, 0.25, 0.5, 0.5], trace: false })
const select = (face: Face) => face.mat === mark

test('raised prints follow the wall normal and retain the original light chart', () => {
  const w = new World(settings)
  const panel = { ...mark, kind: Kind.solid, density: 4, printLift: 0.035 }
  w.at([2, 0, 0], Math.PI / 2, () => w.front(panel, [0, 1, 0], 3, 2))
  const [face] = w.faces
  assert.ok(Math.abs(face.chart!.p[0] - 2) < 1e-8)
  assert.ok(face.p.every(p => Math.abs(p[0] - 2.035) < 1e-8))
  assert.throws(() => w.front({ ...panel, trace: true }, [0, 1, 0], 3, 2), /printLift/)
  assert.equal(w.charts.length, 1)
})

test('paint clips at both jambs without stretching the image into a doorway', () => {
  const w = new World(settings)
  for (const s of [-1, 1]) w.front(wall, [s * 1.25, 1, 0], 1.5, 2)
  w.front(mark, [0, 1, 0.047], 4, 1)
  const [coverage] = fitDecals(w, { select })
  assert.equal(coverage, 0.75)
  const paint = w.faces.filter(select)
  assert.equal(paint.length, 2)
  for (const f of paint) {
    for (let i = 0; i < f.p.length; i++) {
      const [x, , z] = f.p[i]
      assert.ok(Math.abs(x) >= 0.5)
      assert.ok(Math.abs(z - 0.002) < 1e-8)
      assert.equal(f.uv[i][0], 0.125 + (x + 2) * 0.125)
    }
  }
})

test('a rotated print follows the foremost tiles and does not duplicate onto the wall underneath', () => {
  const w = new World(settings)
  w.at([2, 0, -1], 0.41, () => {
    w.front(wall, [0, 1.5, 0], 4, 3)
    w.space(2, () => w.front(wall, [0, 0.75, 0.03], 4, 1.5))
    w.at([0, 1.5, 0.05], 0, () => w.front(mark, [0, 0, 0], 1.54, 1.21), 0, 0.317)
  })
  const [coverage] = fitDecals(w, { select })
  assert.ok(Math.abs(coverage - 1) < 1e-8)
  const pieces = w.faces.filter(select)
  assert.equal(pieces.length, 2)
  packCharts(w.charts)
  const project = projectDecals(w.charts)
  for (const f of pieces) {
    assert.ok(project(f))
    for (const [x, y, z] of f.p) {
      const offset = (x - 2) * Math.sin(0.41) + (z + 1) * Math.cos(0.41)
      assert.ok(Math.abs(offset - (f.spaces === 2 ? 0.032 : 0.002)) < 1e-8)
      assert.ok(f.spaces === 2 ? y <= 1.50001 : y >= 1.49999)
    }
  }
})

test('an entirely unsupported poster fails the cook without partially applying other prints', () => {
  const w = new World(settings)
  w.front(wall, [0, 1, 0], 2, 2)
  w.front(mark, [0, 1, 0.01], 1, 1)
  w.front(mark, [2.1, 1, 0.01], 1, 1)
  const before = w.faces.map(f => f.p)
  assert.throws(() => fitDecals(w, { select }), /No support/)
  assert.deepEqual(
    w.faces.map(f => f.p),
    before,
  )
})
test('a backed enamel sign does not sample the occluded chart behind its metal case', () => {
  const w = new World(settings)
  const plate = material(0, 0xffffff, 1, { rect: [0, 0, 1, 1], trace: false })
  w.front(wall, [0, 1, 0], 3, 2)
  packCharts(w.charts)
  const project = projectDecals(w.charts)
  w.front(plate, [0, 1, 0.032], 0.8, 0.4)
  assert.equal(project(w.faces.at(-1)!), undefined)
  w.front(plate, [0, 1, 0.002], 0.8, 0.4)
  assert.ok(project(w.faces.at(-1)!))
})
