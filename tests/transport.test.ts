import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { World, material } from '../src/engine/world'
import { pack, packCharts, bakeInput, validateWorld, quantization, projectDecals } from '../tools/pack'
import { Kind, stride, type WorldData } from '../src/engine/types'
import { MeshoptDecoder } from 'meshoptimizer/decoder'
import { readMesh } from '../src/engine/compression'

function fixture() {
  const w = new World({
    sun: { direction: [0.15, 1, 0.1], energy: [6, 5, 4], sky: [0.4, 0.6, 0.8] },
    shadow: { target: [0, 0, 0], width: 10, height: 10 },
    grid: { origin: [-1, 0.5, -1], spacing: 1, size: [3, 2, 3] },
    mirrors: [],
    lights: [],
    fog: [0, 0, 0],
    skyColor: [1, 1, 1],
  })
  const plaster = material(0, 0xffffff, 1, { density: 4 })
  w.floor(plaster, [0, 0, 0], 4, 4)
  w.front(plaster, [0, 1, -2], 4, 2)
  w.panel(plaster, [-2, 2, -2], [4, 0, 0], [0, 0, 4]) // underside of roof
  return w
}
test('keepShape retains even isolated brackets below the simplification error', async () => {
  const w = fixture()
  const bracket = material(1, 0xffffff, 1, { keepShape: true })
  const plain = material(0)
  w.ellipsoid(plain, [1, 1, 1], [0.44, 0.28, 0.33], 16, 8)
  for (const z of [1.73, 1.96]) w.rod(bracket, [1, 1, z], [1, 1.014, z], 0.002, 6)
  // Compile into an isolated fixture directory. Node runs each test file in its own process.
  const cwd = process.cwd()
  mkdirSync('.work/reduction-test', { recursive: true })
  try {
    process.chdir('.work/reduction-test')
    await pack(w, 'bolts', { files: ['stone', 'bracket'], relief: [] })
    const meta: WorldData = JSON.parse(readFileSync('public/bolts/world.json', 'utf8'))
    const mesh = await readMesh(new Response(new Uint8Array(readFileSync('public/bolts/world.tea'))), meta)
    await MeshoptDecoder.ready
    const vertices = new Uint8Array(stride * meta.vertices)
    const indices = new Uint32Array(meta.indices)
    MeshoptDecoder.decodeVertexBuffer(vertices, meta.vertices, stride, mesh.subarray(0, meta.vertexBytes))
    MeshoptDecoder.decodeIndexBuffer(
      new Uint8Array(indices.buffer),
      meta.indices,
      4,
      mesh.subarray(meta.vertexBytes),
    )
    const fixed = (start: number, end: number) => {
      const triangles: string[] = []
      for (let i = start; i < end; i += 3) {
        if (vertices[indices[i] * stride + 23] !== bracket.layer) continue
        const ids = [indices[i], indices[i + 1], indices[i + 2]]
        // Meshoptimizer can rotate the start vertex without changing winding.
        const first = ids.indexOf(Math.min(...ids))
        triangles.push([...ids.slice(first), ...ids.slice(0, first)].join('/'))
      }
      return triangles.sort()
    }
    const split = meta.chunks[0].reducedStart
    const original = fixed(0, split)
    assert.ok(original.length > 24)
    assert.ok(meta.indices - split < split, 'Other surfaces should still simplify')
    assert.deepEqual(fixed(split, meta.indices), original)
  } finally {
    process.chdir(cwd)
  }
})
test('light charts do not overlap at the bilinear filter footprint', () => {
  const { charts } = fixture()
  const side = packCharts(charts)
  const used = new Set<number>()
  for (const c of charts)
    for (let y = c.y - 1; y <= c.y + c.ny; y++)
      for (let x = c.x - 1; x <= c.x + c.nx; x++) {
        assert.ok(y >= 0 && x >= 0 && y < side && x < side)
        assert.ok(!used.has(x + side * y))
        used.add(x + side * y)
      }
})
test('rotated paint follows the receiving chart and does not inherit light from a parallel wall', () => {
  const w = fixture(),
    mat = material(0, 0xffffff, 1, { kind: Kind.decal, trace: false })
  packCharts(w.charts)
  const project = projectDecals(w.charts),
    c = w.charts[0]
  w.at([0, 0.012, 0], Math.PI * 0.25, () => w.floor(mat, [0, 0, 0], 1, 1))
  const uv = project(w.faces.at(-1)!)!
  assert.ok(Math.abs(uv[0][0] - c.x - 8.5) < 0.00001)
  assert.ok(uv[1][0] > uv[0][0] && uv[2][1] > uv[0][1])
  w.floor(mat, [0, 0.25, 0], 1, 1)
  assert.equal(project(w.faces.at(-1)!), undefined)
  w.floor(mat, [2, 0.005, 0], 1, 1)
  assert.equal(project(w.faces.at(-1)!), undefined)
})
test('models are local, probe lit and entirely absent from the static transport stream', () => {
  const world = fixture(),
    side = packCharts(world.charts),
    count = world.faces.length
  const scene = bakeInput(world, side)
  const mat = material(0, 0x33ffff, 1, { density: 12 })
  world.at([4, 3, 5], 0.4, () => world.model('wheel', () => world.box(mat, [0, 0, 0], [1, 1, 1])))
  const moving = world.faces.slice(count)
  assert.equal(moving.length, 6)
  assert.deepEqual(moving[0].p[0], [-0.5, -0.5, 0.5])
  assert.ok(moving.every(f => f.model === 'wheel' && !f.chart))
  assert.deepEqual(scene, bakeInput(world, side))
  assert.throws(() => world.model('wheel', () => {}), /unique/)
  assert.throws(() => world.model('bad', () => world.collider([1, 1, 1], [1, 1, 1])), /static colliders/)
})
test('packed polygon fans, poles and large coordinate ranges remain valid', () => {
  const w = fixture(),
    side = packCharts(w.charts),
    m = material(0)
  const initial = bakeInput(w, side)[18]
  w.face(m, [
    [110, 0, 0],
    [150, 0, 0],
    [170, 10, 0],
    [142, 17, 0],
    [110, 7, 0],
  ])
  assert.equal(bakeInput(w, side)[18], initial + 3)
  w.ellipsoid(m, [0, 1.3, 1], [1, 1, 1], 10, 6)
  const { origin, units } = quantization(w)
  for (const f of w.faces)
    for (const p of f.p)
      for (let k = 0; k < 3; k++) {
        const encoded = Math.round((p[k] - origin[k]) * units[k])
        assert.ok(Math.abs(encoded) <= 32767)
        assert.ok(Math.abs(encoded / units[k] + origin[k] - p[k]) <= 0.500001 / units[k])
      }
})
test('the scene compiler rejects impossible probe sizes or invalid material layers', () => {
  const w = fixture(),
    library = { files: ['clay'], relief: [] }
  validateWorld(w, library)
  assert.throws(() => validateWorld(w, { ...library, relief: [2] }), /texture library/)
  w.config.grid.size[1] = 43
  assert.throws(() => validateWorld(w, library), /probe grid/)
})
test('dust volumes are finite, have volume, and fit the mobile shader budget', () => {
  const w = fixture()
  const library = { files: ['clay'], relief: [] }
  w.config.dustVolumes = Array.from({ length: 8 }, (_, x) => [x, 0, 0, x + 1, 2.4, 4])
  validateWorld(w, library)
  w.config.dustVolumes.push([0, 0, 0, 6, 6, 6])
  assert.throws(() => validateWorld(w, library), /dust volumes/)
  for (const top of [0, -1, Infinity, NaN]) {
    w.config.dustVolumes = [[0, 0, 0, 1, top, 1]]
    assert.throws(() => validateWorld(w, library), /dust volumes/)
  }
})
test('rotated collision bounds enclose the true footprint and have a unit axis', () => {
  const w = fixture(),
    library = { files: ['clay'], relief: [] }
  w.at([3, 0, 2], Math.PI / 4, () => w.collider([0, 1, 0], [4, 2, 0.1]))
  validateWorld(w, library)
  const c = w.colliders[0]
  assert.equal(c.length, 10)
  assert.ok(Math.abs(c[3] - c[0] - 4.1 / Math.sqrt(2)) < 1e-10)
  c[3] += 0.2
  assert.throws(() => validateWorld(w, library), /rotated collision/)
  c[3] -= 0.2
  c[6] *= 0.33
  assert.throws(() => validateWorld(w, library), /rotated collision/)
})
test('invalid authoring data fails before publishing broken game assets', () => {
  const w = fixture(),
    library = { files: ['clay'], relief: [] }
  w.collider([0, 0, 0], [-1, 1, 1])
  assert.throws(() => validateWorld(w, library), /collision bounds/)
  w.colliders.pop()
  w.config.lights.push({ position: [0, 1, 0], color: [1, 1, 1], range: Infinity })
  assert.throws(() => validateWorld(w, library), /point light/)
  w.config.lights.pop()
  w.config.visibility = { spaces: [{ mask: 1, bounds: [[0, 0, 0, 1, 1, 1]] }], portals: [] }
  w.space(2, () => w.floor(material(0), [0, 0, 0], 1, 1))
  assert.throws(() => validateWorld(w, library), /unknown space/)
})
test('lighting keys are safe file components, with finite static sources and valid radii', () => {
  const w = fixture(),
    library = { files: ['clay'], relief: [] }
  const { sun, shadow, skyColor, fog } = w.config
  const alternate = { sun, shadow, skyColor, fog }
  for (const name of ['../sky', 'default', '', 'bad.key', 'BadSky']) {
    w.config.skies = { [name]: alternate }
    assert.throws(() => validateWorld(w, library), /sky name/)
  }
  w.config.skies = {
    evening: { ...alternate, lamps: [{ position: [0, 1, 1], color: [1, 1, 1], radius: 1.6, range: 1.5 }] },
  }
  assert.throws(() => validateWorld(w, library), /lamp/)
})
const exe = process.platform === 'win32' ? '.work/baker.exe' : '.work/baker'
test('contact visibility omits the markings sharing a chart and ignores sky colour', () => {
  const w = fixture(),
    side = packCharts(w.charts)
  const first = bakeInput(w, side, new Set())
  w.floor(material(0), [0, 0.01, 0], 0.2, 3.8)
  const mark = w.faces.at(-1)!
  w.config.sun.energy = [16, 12, 8]
  assert.deepEqual(bakeInput(w, side, new Set([mark])), first)
  assert.equal(bakeInput(w, side, new Set())[18], first[18] + 2)
  for (const radius of [NaN, 0, -1, 4.2]) {
    w.config.contactRadius = radius
    assert.throws(() => validateWorld(w, { files: ['brick'], relief: [] }), /contact radius/)
  }
})
test(
  'contacts integrate nearby occluders on charts and props with a finite radius',
  { skip: !existsSync(exe) },
  () => {
    const w = fixture(),
      side = packCharts(w.charts),
      c = w.charts[0]
    const center = ((c.y + 8) * 4 + 2) * side * 4 + (c.x + 8) * 4 + 2
    const output = '.work/occlusion-test',
      path = output + '.scene'
    w.floor(material(0, 0x443020, 1, { trace: false }), [0, 0.06, 0], 1, 1)
    const input = bakeInput(w, side, new Set())
    const run = (r: number, threads = 2) => {
      const data = new Float32Array(input.length + 2 + 14)
      data.set(input)
      data.set([2, r, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0], input.length)
      writeFileSync(path, data)
      execFileSync(exe, [path, output, '96', 'contacts', String(threads)], { stdio: 'pipe' })
      return readFileSync(output + '.occlusion')
    }
    const a = run(0.32)
    assert.ok(a[center] > 120 && a.at(-2)! > 120)
    assert.equal(a.at(-1), 0)
    assert.equal(a[center + 23], 0)
    assert.deepEqual(run(0.32, 1), a)
    assert.equal(run(0.04)[center], 0)
    assert.throws(() => run(-0.04))
  },
)
test(
  'a static lamp lights charts and probes, respects a blocker, ignores distant walls and bounces',
  { skip: !existsSync(exe) },
  () => {
    const w = fixture(),
      side = packCharts(w.charts),
      chart = w.charts[0]
    w.config.sun.sky = [0, 0, 0]
    w.config.sun.energy = [0, 0, 0]
    const mid = ((chart.y + 8) * side + chart.x + 8) * 4
    const run = (bounces = 0) => {
      writeFileSync('.work/lamp.scene', bakeInput(w, side))
      execFileSync(exe, ['.work/lamp.scene', '.work/lamp', '256', String(bounces), '2'])
      const texel = readFileSync('.work/lamp.map')
      // +Y face of the central probe below the emitter (x=1,y=0,z=1).
      const sample = 1 + 3 * (0 + 2 * 1),
        up = 2
      return {
        red: texel[mid],
        blue: texel[mid + 2],
        probe: readFileSync('.work/lamp.probes')[4 * (sample + up * 18)],
      }
    }
    assert.equal(run().red, 0)
    w.config.lamps = [{ position: [0, 1.34, 0], color: [3, 1, 0.4], range: 6, radius: 0.1 }]
    const lit = run()
    assert.ok(lit.red > 110 && lit.blue < lit.red * 0.5)
    assert.ok(lit.probe > 160)
    w.floor(material(0), [0, 0.77, 0], 2.42, 2.42)
    const blocked = run()
    assert.ok(blocked.red < 5 && blocked.probe < 5)
    assert.ok(run(3).red > blocked.red)
  },
)
test(
  'the baker rejects invalid and overlapping charts before starting worker threads',
  { skip: !existsSync(exe) },
  () => {
    const w = fixture(),
      raw = bakeInput(w, packCharts(w.charts))
    const scene = '.work/bad.scene'
    for (const [field, value] of [
      [19 + 9, 1],
      [19 + 11, -1],
      [19 + 11, Infinity],
      [13, 256.5],
      [14, NaN],
      [19 + 13 + 11, raw[19 + 11]],
    ]) {
      const bad = raw.slice()
      bad[field] = value
      writeFileSync(scene, bad)
      assert.throws(() => execFileSync(exe, [scene, '.work/bad', '2', '1', '1'], { stdio: 'pipe' }))
    }
  },
)
test(
  'native bake transports light, fills probes and is deterministic across thread counts',
  { skip: !existsSync(exe) },
  () => {
    const w = fixture(),
      side = packCharts(w.charts)
    mkdirSync('.work', { recursive: true })
    const scene = '.work/test.scene',
      base = '.work/test'
    writeFileSync(scene, bakeInput(w, side))
    const run = (bounces: number, threads: number) => {
      execFileSync(exe, [scene, base, '128', String(bounces), String(threads)])
      return readFileSync(base + '.map')
    }
    const ambient = run(0, 1),
      multi = run(3, 3)
    const c = w.charts[0],
      mid = ((c.y + 8) * side + c.x + 8) * 4
    assert.ok(multi[mid] > ambient[mid])
    assert.equal(multi.length, side * side * 4)
    assert.deepEqual(run(3, 1), multi)
    assert.equal(readFileSync(base + '.probes').length, 3 * 2 * 3 * 6 * 4)
  },
)
test(
  'direction chart follows incident lamps, retains dark padding and is worker deterministic',
  { skip: !existsSync(exe) },
  () => {
    const w = fixture(),
      side = packCharts(w.charts),
      c = w.charts[0]
    w.config.sun.sky = [0, 0, 0]
    w.config.sun.energy = [0, 0, 0]
    const path = '.work/incident'
    const run = (x: number, threads = 2) => {
      w.config.lamps = [{ position: [x, 1.28, 0], color: [3, 2, 1], range: 6, radius: 0.05 }]
      writeFileSync(path + '.scene', bakeInput(w, side))
      execFileSync(exe, [path + '.scene', path, '192', '0', String(threads)])
      return readFileSync(path + '.direction')
    }
    const a = run(-1),
      b = run(1)
    const k = ((c.y + 8) * side + c.x + 8) * 4
    assert.ok(a[k] < 78 && b[k] > 178)
    assert.ok(a[k + 1] > 174 && b[k + 1] > 174)
    assert.deepEqual(run(1, 1), b)
    const edge = (c.y * side + c.x) * 4
    assert.deepEqual(b.subarray(edge - 4, edge), b.subarray(edge, edge + 4))
    assert.equal(b.length, side * side * 4)
  },
)
