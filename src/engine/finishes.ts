import { DataTexture, FloatType, RGBAFormat } from 'three'
import { checkedFinish, finishRow, maxFinishes, type FinishPatch, type SurfaceFinish } from './finish'

/** One shared row per authored finish, fetched in the vertex shader.
 * Editing a named finish works across both mesh detail levels and actors. */
export class MaterialFinishes {
  private readonly original: readonly Readonly<SurfaceFinish>[]
  private readonly current: Readonly<SurfaceFinish>[]
  private readonly slots = new Map<string, number>()
  private readonly data: Float32Array
  /** @internal */
  readonly texture: DataTexture
  constructor(
    finishes: readonly SurfaceFinish[] = [],
    private readonly changed?: () => void,
  ) {
    if (finishes.length > maxFinishes) throw Error('Too many surface finishes')
    this.original = [{ weathering: 1 }, ...finishes.map(checkedFinish)]
    this.current = this.original.slice()
    this.data = new Float32Array(20 * this.current.length)
    this.current.forEach((f, i) => {
      if (f.name) {
        if (this.slots.has(f.name)) throw Error('Duplicate finish ' + f.name)
        this.slots.set(f.name, i)
      }
      this.data.set(finishRow(f), 20 * i)
    })
    this.texture = new DataTexture(this.data, 5, this.current.length, RGBAFormat, FloatType)
    this.texture.name = 'Tea material finishes'
    this.texture.needsUpdate = true
  }
  get names() {
    return [...this.slots.keys()]
  }
  private slot(name: string) {
    const row = this.slots.get(name)
    if (!row) throw Error('Unknown finish ' + name)
    return row
  }
  get(name: string) {
    return this.current[this.slot(name)]
  }
  /** @internal */
  at(row: number) {
    return this.current[row]
  }
  private update(row: number, finish: Readonly<SurfaceFinish>) {
    this.data.set(finishRow(finish), 20 * row)
    this.current[row] = finish
    this.texture.needsUpdate = true
    this.changed?.()
  }
  /** Merge a patch into the current settings. An undefined field restores its default. */
  set(name: string, patch: FinishPatch) {
    const row = this.slot(name)
    const next = checkedFinish({ ...this.current[row], ...patch, name })
    this.update(row, next)
  }
  reset(name: string) {
    const row = this.slot(name)
    this.update(row, this.original[row])
  }
}
