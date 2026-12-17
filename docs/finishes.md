# Surfaces and light

[Foundry](https://github.com/iotacb/TeaEngine/tree/main/examples/foundry) is a working compressor house. Run `npm run dev` in the engine checkout and open `/foundry.html`. Use WASD to walk or drag the left half of a touch display. Drag to look. Press 1 to see the flywheel and steam, 2 to inspect wet concrete or 3 to inspect ceramic edges. Press Space to spill water. Toggle the effects at the bottom to isolate their contributions.

The SDK also includes the [engine reference](https://github.com/iotacb/TeaEngine/blob/main/docs/engine.md). This guide uses `w` for a `World` and `r` for a `TeaRenderer`. Import browser classes from `@tea-engine/core`, geometry functions from `@tea-engine/core/author` and Node build functions from `@tea-engine/core/compiler`.

## Try the pool

Run `npm run dev` in the engine checkout. Open `/water.html?materials#pool` for the outdoor bath or `/water.html?floats&materials#drift` for indoor glass, wet tile, brass and floating vinyl. Move with WASD, drag to look and press H for an unobstructed view. M toggles the material panel. In Drift, N changes the light, T toggles floating toys and G lifts the water. Use **Reset** on the panel to restore one material. **Save JSON** downloads that material's values. **Load** restores a saved preset by name, replacing the current overrides after validation.

## Start with the surface

Choose a capture with the same physical scale for every map. Use the original color map without baked lighting. Supply independent linear height, roughness and normal images. A scalar `properties.rough` remains the fallback for older assets.

```ts
import { Materials, heightSampler } from '@tea-engine/core/compiler'
import { FX, reliefPatch, tilePanel } from '@tea-engine/core/author'

const set = new Materials()
const concrete = await set.add('cement', 'art/color.jpg', {
  size: 3.3,
  normal: 'art/normal.jpg',
  normalY: 'up',
  roughness: 'art/roughness.jpg',
  height: 'art/height.jpg',
  properties: { density: 12, fx: FX.floor, wet: 1 },
})
```

OpenGL normals use `up`. For DirectX normals select `down`. Pass `orm: 'art/orm.png'` to load occlusion from red, roughness from green and metalness from blue. Individual `occlusion`, `roughness` and `metalness` images override their packed channels. Use `wetMask` for water retention, from black (dry) to white (fully wettable). The four corresponding `*Channel` options accept `'red'`, `'green'` or `'blue'` and default to red for individual files. A metalness map multiplies the material metal factor, which defaults to 1 with a metal map or ORM and 0 otherwise. The compiler reserves the top value in the relief alpha channel for scalar fallback. It packs independent roughness into 121 values above half alpha to limit premultiplication error. Albedo transparency remains independent. Both device sizes use the same material index.

WebGPU builds color mipmaps in linear light and weights by opacity so thin leaves retain their color. When a relief slice contains roughness, the filter adds unresolved normal variance to the GGX lobe. A scalar roughness override and the separate occlusion, wetness and metal masks keep their own encodings.

For a real silhouette, sample the height on a small patch. A recess of 0.02 metres at black and a rise of 0.02 metres at white give 0.04 metres total range. Keep a smooth, separate collision volume. Vertex samples and texture coordinates run from 0 to 1.

```ts
const height = await heightSampler('art/height.jpg', 0.04)
reliefPatch(w, concrete, {
  p: [-1, 0.2, 1], u: [2, 0, 0], v: [0, 0, -2],
  cells: [72, 72], sample: height,
})
const grout = await set.add('mortar', 0x484441)
const glaze = await set.add('ceramic', 0x32877a, { properties: { rough: 0.22, density: 10 } })
tilePanel(w, {
  p: [-1, 0, -1], u: [2, 0, 0], v: [0, 2, 0],
  count: [8, 8], face: glaze, grout, core: concrete,
  depth: 0.009, joint: 0.005, radius: 0.004, damage: 0.23, seed: 104,
})
```

The cross product of `u` and `v` points out of the surface. The two tile spans must be perpendicular. Use `damage` as a probability per tile. The same seed gives identical damage on each rebuild. Model high-frequency details near the camera, then use a normal map across the rest of the wall.

## Physical finishes

Set `properties.finish` in `Materials.add` or `finish` in `material()`. Use a unique name per value set. Reuse an identical finish for pieces that should change together. An omitted finish retains the existing surface response. Adding an ORM, metalness, occlusion or wetness map also opts that layer into physical shading.

```ts
import { Kind } from '@tea-engine/core/author'
const deck = await set.add('deck', 'art/tile-color.jpg', {
  size: 2.4, normal: 'art/tile-normal.png', height: 'art/tile-height.png',
  orm: 'art/tile-orm.png', wetMask: 'art/tile-wet.png',
  properties: { fx: FX.floor, wet: 1, density: 12, finish: {
    name: 'Deck', height: 0.004, clearcoat: 0.28, wetness: 0.22, puddles: 0.45,
  } },
})
const alloy = await set.add('alloy', 0xdddfe5, {
  properties: { metal: 1, rough: 0.21, finish: { name: 'Rails', anisotropy: 0.64 } },
})
const glass = await set.add('pane', 0xb9e8f4, {
  properties: { kind: Kind.glass, fx: FX.pane, trace: false, rough: 0.08,
    finish: { name: 'Glazing', ior: 1.51, thickness: 0.012, absorptionDistance: 0.18,
      transmission: 0.98, frost: 0.04 } },
})
```

All lengths below are in metres. The runtime validates patches before applying them.

| Control | Range and effect |
| --- | --- |
| `tint` | Packed sRGB color multiplier from `0x000000` to `0xffffff`. The default white preserves the base color. It tints glass transmission and metallic reflections. |
| `normalScale`, `height`, `roughnessScale` | Normal and roughness multipliers from 0 to 4, both default 1. Parallax depth from 0 to 0.08, default 0. A height map is separate from the depth in metres. |
| `metalness`, `anisotropy` | Metal factor from 0 to 1 overrides `metal`. Signed brushing from −0.95 to 0.95 selects the UV axis, default 0. For metal use the base color to tint the specular reflection. |
| `clearcoat`, `coatRoughness`, `weathering` | Top layer strength, independent lobe roughness and amount of existing wear, each from 0 to 1. Defaults are 0, 0.13 and 0. |
| `wetness`, `puddles` | Persistent film and standing water coverage, each 0 to 1, default 0. Rain and simulated runoff can increase them. |
| `wetDarkening`, `wetRoughness`, `rippleScale` | Absorbent surface darkening and water roughness from 0 to 1, defaults 0.22 and 0.09. Ripple strength from 0 to 4, default 1. |
| `ior`, `transmission`, `frost` | Dielectric refractive index from 1 to 2.6, default 1.5. Pane transmission and frost from 0 to 1, defaults 0.98 and 0. |
| `thickness`, `absorptionDistance` | Pane depth from 0 to 0.5, default 0.009. Distance at which white takes the pane tint from 0.001 to 100, default 0.16. |

Place a pane over an actual opening. The shader estimates travel through a parallel slab, rejects foreground depths and blurs the background for frosted glass. Panes on the far side of the waterline draw before the basin. Panes on the viewer’s side refract the completed water. Each layer shares one color and depth snapshot. The split uses the water level at the camera or the mean level outside the basin. Wave crests at a distant pane, successive transparent layers and hidden geometry are approximate. Use a room capture for a strong reflection. A wall behind the pane still blocks baked light.

For a deck set `wet` above zero on horizontal `FX.floor`, `FX.ground` or `FX.pool` faces. Include its elevation in the world's `mirrors`. Wet regions fill recesses before spreading across the tile. The gameplay query `r.water.wetness(point)` estimates bulk moisture from coverage, weather and the water simulation. Fine texture masks and displaced texels affect the image only. A thin wet finish on a rail can catch highlights without a floor receiver.

### Change a finish during play

```ts
import { attachFinishEditor } from '@tea-engine/core/inspector'

console.log(r.finishes.names, r.finishes.get('Deck'))
r.finishes.set('Deck', { wetness: 0.65, rippleScale: 0.45 })
r.finishes.set('Rails', { tint: 0xffc48a, metalness: 0.94, roughnessScale: 0.84 })
r.finishes.reset('Rails')
const panel = attachFinishEditor(r, { selected: 'Deck', open: true })
// Call panel.dispose() with your game's other cleanup.
```

Import `attachFinishEditor` from `@tea-engine/core/inspector` in the browser. The inspector already attaches a panel for named finishes. A patch changes the shared GPU parameters, both mesh detail levels and future actor instances. An omitted key retains its current value. An explicit `undefined` restores the default for that key. `reset(name)` restores the entire authored finish. These edits refresh reflections and temporal history. The baked indirect light, collision and silhouettes stay fixed. To persist a change, copy the saved JSON into `finish` and cook the level.

Keep the generated `-mask.webp` and `-mask-sm.webp` files alongside the other textures. They store linear occlusion, wetness and metalness in RGB. A library supports 128 relief slices and up to 256 total relief and mask slices. A level can contain 2,047 distinct finishes.

## Directional transport

Set `directional: true` in the world constructor, cook and bake every sky. Keep the matching JSON and WebP files together. The native solver accumulates a luminance-weighted direction from incoming radiance and area lamps. It filters moments and energy over the same chart support. The shader uses the resulting first moment to modulate bounce light when a tangent normal changes. A single direction per texel cannot resolve opposing sources separately.

The upper half of the new lightmap contains the original irradiance. The lower half stores the signed moment. The configured chart resolution and mesh streams stay unchanged. Allow twice the lightmap storage and check maximum texture height when packing a day cycle. The manifest declares the additional data. The loader rejects mismatched pairs. Old scenes keep their single-height lightmaps. Try `r.directionality = 0` to compare with scalar irradiance. The default is 1.

## Nearby reflections

Set `hybrid: true` when authoring to allocate an extra RGBA8 receiver and an HDR composition buffer. Glossy surfaces, glass and wet ground trace a view-space ray against current scene depth, refine a crossing and reject discontinuities. The existing room captures and planar reflections cover missing, occluded or off-screen samples. Use `r.reflectionMix` from 0 to 1 to change the weight. Compact mode skips tracing. An active inspector split reuses the attachment for diagnostics. A ray can only hit the foremost opaque surface. A glass pane can receive a reflection but cannot supply another pane’s hidden detail.

With `hybrid: true` and WebGPU, set `r.screenBounce = 0.9` to add one short-range diffuse bounce. The range is 0 to 2 and the default is 0. A half-resolution compute pass samples the visible scene within 1.8 metres, including moving models and reflected light from the water. It tests depth and surface orientation, then applies the receiving material’s diffuse color at full resolution. The result supplements the baked light. Off-screen sources and hidden geometry depend on that bake. Compact mode, WebGL 2 and an active inspector split skip the pass. The original lighting controls and `r.reflectionMix` remain independent.

Planar captures use reduced geometry, crop the visible receivers and reuse the last valid projection until camera, lighting or actor motion requires a refresh. On WebGPU, nearby reflections retain metal tint, track the top coat and soften with the glass. Hybrid worlds scale mirror resolution with projected coverage and keep separate thresholds for growing and shrinking. Still photographs use the quality tier's fixed mirror size.

### Adding a custom Three.js effect

Choose `backend: 'webgl2'` for your own Three.js shaders. The native WebGPU pipeline uses the SDK's precompiled passes. The engine's own materials write both attachments. If you add a custom object to `r.scene`, the fragment shader must also write location 1 when using hybrid reflections or an inspectable renderer. WebGL can otherwise reject the draw with `INVALID_OPERATION`. In a Three.js `ShaderMaterial`, reserve location 1 and write zero to leave an opaque custom effect out of reflection tracing. Keep your existing colour calculation at location 0.

```glsl
layout(location=1) out highp vec4 receiver;
void main() {
  receiver = vec4(0.0);
  gl_FragColor = vec4(0.3, 0.1, 0.02, 0.0);
}
```

With a GLSL 3 `RawShaderMaterial`, explicitly declare `layout(location=0) out vec4 color;` and write `color` instead of `gl_FragColor`. Match the engine's light encoding in either case. A custom shader that only runs in its own scene and render target is independent of these attachments.

## Water films

```ts
const floor = r.water.wetFloor({
  bounds: [-4, -6, 4, 6], level: 0, cells: [96, 144],
  elevation: (x, z) => 0.003 * x + 0.001 * Math.sin(z * 3),
  drain: (x, z) => x < -3 && z > 3 ? 0.8 : 0,
  rainRate: 0.24, evaporation: 0.022,
})
floor.pour(1, 2, 8)
```

The horizontal bounds give minimum X, minimum Z, maximum X and maximum Z. Supply a terrain height relative to `level` within half a metre. Return `null` at a sealed obstacle. Rain respects the roof mask. Flow exchanges water between adjacent cells according to their water levels. Rain, evaporation and drain rates are in millimetres per second. The example uses accelerated rainfall so the effect is visible during a short visit. The volume is in litres. Use `floor.litres`, `floor.depthAt(x,z)` in millimetres or `r.water.wetness([x,y,z])` on a 0 to 1 scale.

The renderer advances the active floor at 24 fixed steps per second. Use `r.water.wetFloor()` to remove it. Only one sheet of up to 256 × 256 cells is active. It shades horizontal wettable materials near the specified terrain. Use separate [water surfaces](water.md) for bodies of deep water and waves.

Pass this floor as `spillTo` when you create a [pool](water.md#lift-water-and-swim-through-it) to catch airborne spray and wash from the rim. `floor.elevationAt(x,z)` returns the ground height in world metres before standing water, or `undefined` at a sealed cell or outside the bounds.

## Local steam

```ts
const fog = r.mist({
  bounds: [-2, 0, -4, 4, 5, 2],
  cells: [36, 24, 36], drift: [0.2, 0, 0],
  lift: 0.8, dissipation: 0.35, extinction: 1.4,
})
const pipe = fog.add([0, 0.5, 0], 0.42, 3.2)
fog.burst([0, 1, 0], 0.75)
pipe.rate = 0
```

One world-space volume advects density at 20 Hz. Wind is in metres per second. Density can leave the bounds. Use the six coordinates of an axis-aligned box and allow the plume to rise before reaching its ceiling. `fog.densityAt(position)` returns a sample. Passing `r.mist()` frees the field. The model approximates buoyancy and dissipation. It neither solves air pressure nor automatically finds walls. Keep bounds inside the space. A slower moisture field adds condensation on glass. The view integrates scattering through the volume up to opaque scene depth. Use `tint` for the linear scattering colour.

## Motion and camera

High, ultra and balanced quality use a cubic history filter, luminance and chroma clipping, a depth disagreement check and a changing-light response. Set `r.temporalDetail = false` for the previous bilinear history. The compact path uses fewer samples. WebGPU records motion from each visible opaque actor's previous world transform. A depth check rejects coverage changes and the reappearance of a hidden actor. Fine history accumulates up to 32 samples at rest and shortens the history for changing water highlights. WebGL 2 rejects camera-only history for independent motion. Cloth and particles use reactive coverage. There is no per-bone velocity buffer.

```ts
Object.assign(r.sensor, {
  enabled: true, iso: 400, seconds: 1 / 60, aperture: 4, bias: 0,
  center: 0.55, open: 1.42, close: 3.8,
  distortion: 0.011, dispersion: 0.44, shoulder: 0.105, noise: 0.008,
})
```

The sensor is opt-in. The default reference exposure is ISO 400 at f/4 and 1/60 s. Doubling the ISO doubles relative exposure. Positive `bias` opens exposure in stops. `r.optics.fStop` overrides the sensor aperture when the thin lens is active. The shutter controls exposure only. The sensor does not integrate object motion over a frame. Use `r.look.autoExposure = 0` for manual testing. `center` is the central metering weight. `open` and `close` set adaptation rates in inverse seconds. Distortion is radial and dispersion is in pixels. The sensor noise term scales with ISO.

## Sources and rebuilding

The pool examples use the checked-in Foundry scans. Run `npm run textures:water` to regenerate tile, limewash, brushed metal and foliage locally. Run `npm run relight:water` and `npm run relight:drift` only when replacing lighting. To match the checked-in bakes set `BOUNCES=5` and use `SAMPLES=256` for the outdoor pool or `SAMPLES=384` for Drift.

The Foundry example uses [Concrete Floor 02](https://polyhaven.com/a/concrete_floor_02), [Wood Floor Deck](https://polyhaven.com/a/wood_floor_deck) and [Rocky Terrain 02](https://polyhaven.com/a/rocky_terrain_02) from Poly Haven under [CC0](https://polyhaven.com/license). The game needs no network access to the source site. Run `npm run relight:foundry` in the engine checkout to download and verify the source maps in `.work/scans`, cook the room and rebuild lighting. The distributed example uses 384 samples and five bounces. Set `SAMPLES=384` and `BOUNCES=5` in your environment to match it.
