// Browser code. Move an explorer with the keyboard or two thumbs, then
// check the player's distance to each chime after the collision step.
import { TeaRuntime, Walker, CollisionMap, ExplorerInput, SoundStage } from '@tea-engine/core'
import preset from './sun-court-look.json'

const canvas = document.querySelector('canvas')!
const score = document.querySelector('output')!
const reset = document.querySelector('button')!
const runtime = await TeaRuntime.create(canvas, { world: 'sun-court' })
const r = runtime.renderer
Object.assign(r.look, preset)
const world = r.content.world
const start = { x: 0, y: 0, z: 5.7, pitch: -0.027, yaw: 0 }
const player = new Walker(new CollisionMap(world.colliders), start)
player.onStep = p => {
  r.water.disturb([p.x, p.y, p.z])
}
const input = new ExplorerInput(canvas, document.getElementById('stick')!)
input.captureTab = false
input.resume(false)

let sound: SoundStage | undefined
function enableAudio() {
  if (!sound)
    try {
      sound = new SoundStage()
      sound.volume(0.54)
    } catch {
      return
    }
  void sound.ctx.resume().catch(() => {})
}
canvas.addEventListener('pointerdown', enableAudio)
window.addEventListener('keydown', enableAudio)

const bells = world.regions
  .filter(zone => zone.name === 'Chime')
  .map(({ bounds }) => ({
    mesh: r.actors.spawn('chime'),
    x: (bounds[0] + bounds[3]) / 2,
    z: (bounds[2] + bounds[5]) / 2,
    ringing: false,
  }))
let count = 0
function showScore() {
  reset.hidden = count !== bells.length
  score.textContent = reset.hidden
    ? 'Walk up to the chimes · ' + count + ' / ' + bells.length
    : 'All three chimes are ringing'
}
function restart() {
  player.place(start)
  count = 0
  bells.forEach((bell, i) => {
    bell.ringing = false
    r.setLight(i, null)
  })
  r.water.clear()
  r.resetHistory()
  showScore()
}
input.bind(reset, 'KeyR')
input.onAction = key => {
  if (key === 'KeyR') restart()
}
restart()
runtime.before = (time, dt) => {
  const command = input.sample(dt)
  player.look(command.dx, command.dy)
  player.update(dt, command)
  player.camera(r.camera, time)
  bells.forEach((bell, i) => {
    const { mesh, x, z } = bell
    if (!bell.ringing && Math.hypot(x - player.x, z - player.z) < 1.6) {
      bell.ringing = true
      const hz = [392, 494, 587][i]
      sound?.note({ frequency: hz, length: 2.4, level: 0.34, send: 1 })
      sound?.note({ frequency: hz * 2.013, length: 1.04, level: 0.072, send: 1 })
      r.setLight(i, { position: [x, 1.32, z], color: [3, 0.9, 0.13], range: 3 })
      count++
      showScore()
    }
    mesh.position.set(x, (bell.ringing ? 2.36 : 1.47) + 0.097 * Math.sin(time * 1.4 + i * 2), z)
    mesh.rotation.y += dt * (bell.ringing ? 2.35 : 0.54)
    mesh.rotation.x = Math.sin(time + i) * 0.3
  })
}
if (new URLSearchParams(location.search).has('inspect')) Object.assign(window, { player, runtime })
runtime.start()
