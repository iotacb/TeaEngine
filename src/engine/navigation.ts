import type { V3, AABB, Collider } from './types'
import { type CollisionMap, overlap } from './walk'

export type NavigationOptions = { cell?: number; radius?: number; height?: number; step?: number }
type Node = { p: V3; ix: number; iz: number; links: number[]; previous: number; weight: number; closed: boolean }
type Item = { key: number; score: number }

class Frontier {
  readonly items: Item[] = []
  push(key: number, score: number) {
    const heap = this.items
    let i = heap.length
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (heap[parent].score <= score) break
      heap[i] = heap[parent]
      i = parent
    }
    heap[i] = { key, score }
  }
  pop() {
    const a = this.items,
      first = a[0],
      last = a.pop()!
    if (a.length) {
      let i = 0
      while (i * 2 + 1 < a.length) {
        let child = i * 2 + 1
        if (child + 1 < a.length && a[child + 1].score < a[child].score) child++
        if (last.score <= a[child].score) break
        a[i] = a[child]
        i = child
      }
      a[i] = last
    }
    return first.key
  }
}
const distance = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** Multi-level walking routes on static collision volumes. Each column can
 * hold several floors. Build this only for games that use movement guidance. */
export class Navigation {
  private nodes: Node[] = []
  private columns: number[][]
  private nx: number
  private nz: number
  readonly cell: number
  readonly step: number
  constructor(
    map: CollisionMap,
    readonly bounds: AABB,
    options: NavigationOptions = {},
  ) {
    const { cell = 0.21, height = 1.77, step = 0.235, radius = 0.295 } = options
    if (cell <= 0 || radius <= 0 || radius > 1 || step <= 0 || height <= step)
      throw Error('Invalid walker dimensions')
    this.cell = cell
    this.step = step
    this.nx = Math.floor((bounds[3] - bounds[0]) / cell) + 1
    this.nz = Math.floor((bounds[5] - bounds[2]) / cell) + 1
    if (this.nx < 1 || this.nz < 1 || this.nx * this.nz > 2e6) throw Error('Invalid navigation grid size')
    this.columns = new Array(this.nx * this.nz)
    const hits: Collider[] = []
    for (let j = 0; j < this.nz; j++)
      for (let i = 0; i < this.nx; i++) {
        const x = bounds[0] + i * cell,
          z = bounds[2] + j * cell
        const slot = j * this.nx + i
        hits.length = 0
        for (const b of map.near(x, z)) {
          if (overlap(x, z, radius, b)) hits.push(b)
        }
        for (const floor of hits) {
          const y = floor[4]
          if (y < bounds[1] || y > bounds[4]) continue
          if (hits.some(b => b[1] < y + height - 0.0001 && b[4] > y + 0.0001)) continue
          const stack = this.columns[slot] ?? (this.columns[slot] = [])
          if (stack.some(id => Math.abs(this.nodes[id].p[1] - y) < 0.0001)) continue
          const id = this.nodes.length
          this.nodes.push({ ix: i, iz: j, p: [x, y, z], links: [], previous: -1, weight: Infinity, closed: false })
          stack.push(id)
        }
      }
    // Connect one half of the stencil, symmetrically. Diagonals need room
    // in both intervening cells to keep paths from clipping door jambs.
    const delta = [
      [1, 0],
      [0, 1],
      [1, 1],
      [-1, 1],
    ]
    for (let id = 0; id < this.nodes.length; id++) {
      const n = this.nodes[id],
        { ix: i, iz: j } = n
      for (const [a, b] of delta) {
        if (!this.inBounds(i + a, j + b)) continue
        const next = this.columns[(j + b) * this.nx + i + a]
        if (!next) continue
        for (const to of next) {
          const other = this.nodes[to]
          if (Math.abs(other.p[1] - n.p[1]) > step + 0.0001) continue
          if (a && b && (!this.onLevel(i + a, j, n.p[1]) || !this.onLevel(i, j + b, n.p[1]))) continue
          n.links.push(to)
          other.links.push(id)
        }
      }
    }
  }
  private inBounds(x: number, z: number) {
    return x >= 0 && z >= 0 && x < this.nx && z < this.nz
  }
  private onLevel(x: number, z: number, h: number) {
    return this.columns[z * this.nx + x]?.some(i => Math.abs(h - this.nodes[i].p[1]) <= this.step + 0.0001)
  }
  private closest(p: V3, snap: number) {
    const i = Math.round((p[0] - this.bounds[0]) / this.cell),
      j = Math.round((p[2] - this.bounds[2]) / this.cell)
    const n = Math.ceil(snap / this.cell)
    let id = -1,
      best = snap
    for (let z = j - n; z <= j + n; z++)
      for (let x = i - n; x <= i + n; x++) {
        if (!this.inBounds(x, z)) continue
        const ids = this.columns[z * this.nx + x]
        if (!ids) continue
        for (const index of ids) {
          const d = distance(p, this.nodes[index].p)
          if (d < best && this.nodes[index].links.length) {
            id = index
            best = d
          }
        }
      }
    return id
  }
  /** A* on reachable supports. Coordinates are foot positions, in metres. */
  path(from: V3, to: V3, snap = 0.82): V3[] {
    const start = this.closest(from, snap),
      end = this.closest(to, snap)
    if (start < 0 || end < 0) return []
    const nodes = this.nodes,
      heap = new Frontier()
    for (const n of nodes) {
      n.weight = Infinity
      n.closed = false
      n.previous = -1
    }
    nodes[start].weight = 0
    heap.push(start, 0)
    while (heap.items.length) {
      const id = heap.pop(),
        here = nodes[id]
      if (here.closed) continue
      if (id === end) {
        const path: V3[] = []
        for (let i = id; i !== -1; i = nodes[i].previous) path.push([...nodes[i].p])
        return path.reverse()
      }
      here.closed = true
      for (const target of here.links) {
        const n = nodes[target]
        if (n.closed) continue
        const weight = here.weight + distance(here.p, n.p)
        if (weight >= n.weight - 1e-8) continue
        n.weight = weight
        n.previous = id
        heap.push(target, weight + distance(n.p, nodes[end].p))
      }
    }
    return []
  }
}
