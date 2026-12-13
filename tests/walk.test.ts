import test from 'node:test'
import assert from 'node:assert/strict'
import { Walker, CollisionMap } from '../src/engine/walk'
import { PerspectiveCamera } from 'three'
test('gentle bob, steadier viewfinder and reduced motion preserve the same footfall cadence', () => {
  const flat = new CollisionMap([[-20, -1, -20, 20, 0, 20]])
  for (const run of [false, true]) {
    const steps: number[] = []
    for (const mode of ['walk', 'lens', 'reduced']) {
      const p = new Walker(flat, { x: 0, y: 0, z: 0, pitch: 0, yaw: 0 })
      const camera = new PerspectiveCamera()
      let count = 0,
        vertical = 0,
        lateral = 0,
        angle = 0
      p.motion = mode === 'reduced' ? 0 : 1
      p.onStep = () => count++
      for (let i = 0; i < 240; i++) {
        p.update(1 / 60, { forward: 1, strafe: 0, run })
        p.camera(camera, i / 60, mode === 'lens')
        vertical = Math.max(vertical, Math.abs(camera.position.y - 1.63))
        lateral = Math.max(lateral, Math.abs(camera.position.x - p.x))
        angle = Math.max(
          angle,
          Math.abs(camera.rotation.z),
          Math.abs(camera.rotation.x),
          Math.abs(camera.rotation.y),
        )
      }
      if (mode === 'reduced') assert.equal(vertical + lateral + angle, 0)
      else {
        assert.ok(vertical < (mode === 'lens' ? 0.005 : 0.016))
        assert.ok(lateral < (mode === 'lens' ? 0.004 : 0.017))
        assert.ok(angle < (mode === 'lens' ? 0.001 : 0.004))
        assert.ok(lateral > 0.001)
      }
      steps.push(count)
    }
    assert.ok(steps[0] >= 9 && steps.every(n => n === steps[0]))
  }
})
