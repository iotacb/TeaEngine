# Interactive cloth

Open `/water.html#drift` in the engine checkout. Press **C** to face two curtains. Walk through with **W**, drag a fold, or press **E** to throw a ball. **R** resets the room. The [example](https://github.com/iotacb/TeaEngine/blob/main/examples/water/drift.ts) connects the same cloth simulation to a player, a moving sphere and the pointer.

## Hang a curtain

Add this helper to your game and call `const curtain = hangCurtain(r, player)` once after creating the renderer and walker. The example spans X from −1 to 1 at Z = 3, across the starting path in Sun Court. Author a rail if you want one. Leave a gap in the level collision where the player should pass through the fabric.

```ts
import type { Actor, TeaRenderer, Walker } from '@tea-engine/core'
import { Vector3, type Ray } from 'three'

export function hangCurtain(r: TeaRenderer, player: Walker) {
  const panel = r.cloth.add({
    top: [0, 2.5, 3], size: [2, 2.36], segments: [24, 28],
    folds: 5, foldDepth: 0.057, floor: 0,
    color: 0xc3e6e1, trim: 0xf3cb87, opacity: 0.68,
    wind: [0.2, 0, 0.45],
  })
  const untrack = r.cloth.trackWalker(player)
  return {
    panel,
    remove() {
      untrack()
      r.cloth.remove(panel)
    },
  }
}
```

Update the player and any moving objects in your existing `runtime.before`. The renderer synchronizes actor transforms, solves the cloth and uploads the new vertices once per draw. Call `r.cloth.clear()` after a restart or teleport to restore all sheets and forget the last positions of colliders. This retains registrations, live wind and gravity. Use `curtain.remove()` when leaving the room.

## Make contact

A walker supplies a vertical capsule. A cooked actor supplies its world-aligned bounding box, including parent transforms. Use a custom sphere for a ball or a capsule for another character. Register each source once, return `undefined` when it is inactive, and call the returned function to unregister it. Track a composite actor's parts separately if they need separate bounds.

```ts
export function trackProps(r: TeaRenderer, crate: Actor, ball: Actor) {
  const stopCrate = r.cloth.trackActor(crate)
  const stopBall = r.cloth.track(() => {
    if (!ball.visible || !ball.parent) return
    const center = ball.getWorldPosition(ball.position.clone()).toArray()
    return { center, radius: 0.22 }
  })
  return () => {
    stopCrate()
    stopBall()
  }
}
```

Use `track(() => ({ min: [x0, y0, z0], max: [x1, y1, z1] }))` for a support, or `{ center, radius, height }` for a capsule. Total height includes both caps. Contacts move unpinned particles out of the solid. Your controller keeps authority over the solid. For feedback, pass a second argument to any tracking method. The callback receives the deepest contact for that source per update, with `cloth`, `point`, outward `normal` and penetration `depth` in metres. Use it to play a rustle or take momentum out of a ball.

## Bounce a moving object

Use `r.cloth.sweepSphere(start, end, radius)` before committing a ball's next position. It checks the current triangles on both sides, including the edges between pins. A miss returns `undefined`. A hit gives the sheet, the first fraction of the segment reached, the nearest point on the fabric, the corrected sphere center and a unit normal pointing **towards the ball**. A sphere already overlapping the sheet gets a correction at fraction zero.

```ts
export function moveBall(r: TeaRenderer, ball: Actor, velocity: Vector3, dt: number) {
  const end = ball.position.clone().addScaledVector(velocity, dt)
  const hit = r.cloth.sweepSphere(ball.position.toArray(), end.toArray(), 0.22)
  if (!hit) {
    ball.position.copy(end)
    return
  }
  const n = new Vector3(...hit.normal)
  ball.position.fromArray(hit.center)
  const approach = -velocity.dot(n)
  if (approach <= 0) return
  velocity.addScaledVector(n, 1.35 * approach)
  hit.cloth.impulse(hit.point, n.multiplyScalar(-approach).toArray(), 0.5)
}
```

This example uses a root actor in world space. The query leaves the mesh unchanged. Keep a tracked sphere for sustained contact while the fabric moves around it. Subdivide long frames for gravity and repeat impacts. Model rigid rails and posts separately, as in Drift.

## Grab a fold

Use a world-space picking ray. The result identifies the nearest visible-side or back-side triangle and its nearest corner. Check the collision map separately to prevent grabbing through a wall.

```ts
export function grab(r: TeaRenderer, player: Walker, ray: Ray) {
  const hit = r.cloth.pick(ray, 3)
  if (!hit || !player.map.clear(ray.origin.toArray(), hit.point)) return
  const { cloth, column, row, distance } = hit
  if (cloth.pinned(column, row)) return
  cloth.pin(column, row)
  return {
    move(next: Ray) {
      const p = next.at(distance, next.origin.clone())
      cloth.pin(column, row, p.toArray())
    },
    release() {
      cloth.unpin(column, row)
    },
  }
}
```

Call `move` with the updated ray while dragging. Release on pointer up, cancellation, lost capture and window blur. To nudge a patch without grabbing, use `curtain.panel.impulse([0, 1, 3], [0, 0, -2], 0.4)`. Arguments are a world point, velocity change in m/s and radius in metres. The call returns whether any free particles were in range.

## Sheet settings

| Option | Behaviour |
| --- | --- |
| `top`, `size` | Center of the top edge in world metres and a pair giving width and length. With no rotation the width runs along X and the cloth hangs down. |
| `yaw`, `pitch` | Radians. A pitch of π/2 lays the sheet towards −Z. |
| `segments` | Number of intervals along each axis. Defaults to `[20, 24]`, with 2–96 per axis. The final corner is at `[columns - 1, rows - 1]`. |
| `folds`, `foldDepth` | Number of pleats and their amplitude in metres. Use at least three horizontal intervals per fold. Defaults to zero folds and 0.045 m. |
| `pins` | Defaults to `'top'`. Also accepts `'corners'` for the two top corners, `'left'`, `'none'` or an array of zero-based column and row pairs. |
| `wind`, `gravity` | Three-component accelerations in world m/s². Defaults to no wind and gravity of −9.81 on Y. Adjust the live vectors on the sheet to change forces. |
| `damping`, `bend` | Damping in inverse seconds (0–100, default 2.35) and resistance to bending (0–1, default 0.32). |
| `floor`, `thickness` | Optional horizontal floor height and contact padding in metres. Padding defaults to 0.018 m. |
| `color`, `trim`, `opacity` | sRGB hex colors for fabric and optional hem. Opacity is greater than 0 and at most 1. Sheer panels draw after water. |
| `casts`, `reflected` | Dynamic shadow casting defaults on for opacity of at least 0.85. Mirror visibility defaults on. |

Inspect `point(column, row)` and `pinned(column, row)`. Move an anchor with `pin(column, row, worldPoint)`, or pin in place by omitting the point. `reset()` restores one sheet's initial pose and attachment pattern.

For tests without a renderer, create a `ClothField` and call `advance(dt)` yourself. It uses 90 Hz fixed steps with structural, diagonal and bending constraints. Each update accepts up to 0.125 seconds. Use smaller panels or fewer segments to save CPU time. Match particle spacing to the smallest collider. Contacts sweep between sampled object positions, but a very thin object can still slip between particles. Sheets do not collide with themselves or one another. Register solid supports explicitly.
