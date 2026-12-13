// Optional, separate page. The game never downloads the inspection UI.
import { inspectWorld } from '@tea-engine/core/inspector'
import preset from './sun-court-look.json'

await inspectWorld({
  world: 'sun-court',
  title: 'Sun Court',
  look: preset,
  viewpoints: {
    Entrance: [0, 0, 5.7, -0.027, 0],
    'West chime': [-2.4, 0, 1.65, -0.105, 0.28],
    'Far wall': [2, 0, -6.5, 0.08, 2.82],
  },
  setup(r) {
    const chimes = r.content.world.regions
      .filter(zone => zone.name === 'Chime')
      .map(({ bounds }) => {
        const mesh = r.actors.spawn('chime')
        mesh.position.set((bounds[0] + bounds[3]) / 2, 1.47, (bounds[2] + bounds[5]) / 2)
        return mesh
      })
    return (time, dt) => {
      chimes.forEach((mesh, i) => {
        mesh.position.y = 1.47 + 0.097 * Math.sin(time * 1.4 + i * 2)
        mesh.rotation.y += dt * 0.54
        mesh.rotation.x = Math.sin(time + i) * 0.3
      })
    }
  },
})
