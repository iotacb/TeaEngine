import assert from 'node:assert/strict'
import test from 'node:test'
import { ExplorerInput } from '../src/engine/input'

test('locked look rejects cursor warps without losing fast sweeps or counting compatibility events twice', () => {
  const canvas = new EventTarget()
  const doc = Object.assign(new EventTarget(), { pointerLockElement: null as EventTarget | null })
  const pad = { firstElementChild: { style: {} } }
  Object.assign(globalThis, { window: new EventTarget(), document: doc })
  const input = new ExplorerInput(canvas as HTMLCanvasElement, pad as unknown as HTMLElement)
  const lock = (target: EventTarget | null) => {
    doc.pointerLockElement = target
    doc.dispatchEvent(new Event('pointerlockchange'))
  }
  const move = (movementX: number, movementY: number) => ({ movementX, movementY })
  const mouse = (x: number, y: number) => doc.dispatchEvent(Object.assign(new Event('mousemove'), move(x, y)))
  const pointer = (...samples: ReturnType<typeof move>[]) => {
    const x = samples.reduce((sum, s) => sum + s.movementX, 0)
    const y = samples.reduce((sum, s) => sum + s.movementY, 0)
    canvas.dispatchEvent(
      Object.assign(new Event('pointermove'), move(x, y), {
        pointerType: 'mouse',
        getCoalescedEvents: () => samples,
      }),
    )
    mouse(x, y)
  }
  try {
    input.resume(false)
    lock(canvas)
    pointer(move(0, 0), move(493, -298), move(7, 1))
    pointer(move(960, -540), move(8, -1))
    const look = input.sample(1 / 60)
    assert.ok(Math.abs(look.dx - 15 * 0.00205) < 1e-10)
    assert.equal(look.dy, 0)
    pointer(...Array.from({ length: 60 }, () => move(30, 0)))
    assert.ok(Math.abs(input.sample(1 / 30).dx - 1800 * 0.00205) < 1e-10)
    pointer(move(12, 0))
    lock(null)
    assert.equal(input.sample(0).dx, 0)
    lock(canvas)
    mouse(170, -120)
    mouse(4, 3)
    mouse(800, 400)
    const fallback = input.sample(0)
    assert.equal(fallback.dx, 4 * 0.00205)
    assert.equal(fallback.dy, 3 * 0.00205)
  } finally {
    lock(null)
    input.dispose()
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'window')
  }
})
