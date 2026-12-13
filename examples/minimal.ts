// One camera, a model and a one-minute day. No input or game state.
import { TeaRuntime } from '@tea-engine/core'

const canvas = document.querySelector('canvas')!
const message = document.querySelector('output')!
try {
  const app = await TeaRuntime.create(canvas, { world: 'meridian' })
  const r = app.renderer
  r.camera.position.set(1.66, 1.69, 6.25)
  r.camera.lookAt(0, 2.38, 0)
  const globe = r.actors.spawn('globe')
  globe.position.set(0, 2.38, 0)
  await r.setDayCycle(60)
  app.before = time => {
    globe.rotation.y = time * 0.4
  }
  message.textContent = 'One day every minute'
  app.start()
} catch (error) {
  message.textContent = String(error)
  throw error
}
