# Working on the renderer

For a game, start with [WebGPU and HDR](engine.md#webgpu-and-hdr) and [physical finishes](finishes.md#physical-finishes). This note covers changes inside TeaEngine.

## Follow one frame

1. [TeaRuntime](../src/engine/runtime.ts) loads the same cooked assets for both backends. It requests a device before fetching the WebGPU driver. Once a canvas has a context, it cannot switch context type. Use a fresh canvas when comparing backends.
2. [TeaRenderer](../src/engine/renderer.ts) owns the camera, simulation, culling, render targets, materials and pass order. Three.js objects describe the scene on both paths. WebGL 2 uses the Three.js renderer. [WebGPUDriver](../src/engine/webgpu/driver.ts) traverses the visible objects itself, encodes draws and dispatches compute.
3. Static geometry shares index buffers. Repeated opaque actor parts can share a draw after culling. Each has a separate transform and previous pose. Preserve transparent order, procedural instance IDs and the camera's layer mask when changing batching.
4. The main view starts with scene radiance and depth. Inspectable and hybrid views add a receiver buffer. WebGPU hybrid views add a material buffer, and worlds with moving models also get a velocity buffer. See [programs.ts](../src/engine/webgpu/programs.ts) for the corresponding write masks. An overlay must leave any attachment it cannot populate untouched.
5. The [glass pass](../src/engine/glass.ts) draws panes beyond the waterline, then the [water surface](../src/engine/water-pass.ts), then panes on the eye's side. Suspended drops can sample the completed pool. Snapshot the source before reading a target that the same pass writes.
6. Hybrid composition mixes local reflections and optional diffuse bounce. Volume lighting, bloom, exposure, the lens, temporal resolve and display follow. The range of the presentation canvas and the precision of the lighting buffers are separate. A standard still uses an SDR destination. An EXR accumulates linear radiance after scattering and before bloom. It reuses the native half-float histories or allocates temporary readable float targets on WebGL 2. Both restore the live view.

## Add or change a shader

The raster programs in [shaders](../src/engine/shaders/) are shared. [The build plugin](../tools/wgsl.mjs) preprocesses variants, lays out uniforms, compiles to SPIR-V with glslang and translates to WGSL with Naga. Both Vite and [the SDK builder](../tools/sdk.mjs) run the plugin. Consumers receive a compressed WGSL archive. No compiler runs in the browser.

- Give a new engine material a unique `name`. Register its vertex and fragment sources in `buildShaders`, including shared snippets in the same order used by WebGL. Add any variant flags to `key` in [programs.ts](../src/engine/webgpu/programs.ts) in the same order. Keep shader names internal to the engine.
- Put each `uniform`, `in`, `out` or `flat out` declaration at the start of its own line. Multiple variables of the same type can share that line. Both sides of a varying use the same name. The plugin handles Tea's declaration conventions. It is not a general GLSL parser for user shaders.
- Group 0 holds dynamic vertex and fragment uniforms, packed model poses and the caustic density field. Uniforms occupy 16-byte slots. Keep [the CPU writer](../src/engine/webgpu/parameters.ts) in step with the build plugin for new types or arrays. Runtime loop counts come from material defines. Array capacities must cover the largest legal level.
- Group 1 holds the active textures and samplers. A new depth read needs an entry in `depthReads`. Shadow comparison samplers also need matching pipeline and texture descriptors. Check both the per-stage limit and WebGL's combined texture use on a three-room scene.
- Keep offscreen textures bottom-up. The vertex wrapper converts clip depth and corrects canvas orientation. The [still reader](../src/engine/still.ts) inverts rows for standard photos. Pass bottom-up rows straight to EXRExporter because it already reverses them. WebGPU buffer copies have a padded row pitch.
- Compute kernels live under [webgpu](../src/engine/webgpu/). When adding one, define resource usage at allocation, end any active render pass, encode the dispatch before the first reader, and release cached bindings on device loss. Retire resized resources after submission.
- Keep browser imports free of Node code. Games with custom Three.js materials should [select the WebGL 2 backend](finishes.md#adding-a-custom-threejs-effect).

## Verify a change

Run `npm run check`, `npm test`, `npm run build` and `npm run test:webgpu`. The last command requires a WebGPU adapter. It validates the shipped shader modules on a device and reads back the Pool image, material changes, motion vectors, caustic energy, mip levels and extended-range output. It reopens the Pool's OpenEXR and checks orientation, finite half-float channels and independence from display grading. It tests recovery after device destruction and exercises fallback when device negotiation fails. A simulated display change checks canvas reconfiguration. A physical HDR display is still needed for a visual HDR check.

Use `npm run verify` for the native solver, examples, extracted starter and guide. It also runs the graphics checks, allowing a machine without an adapter to test the fallback alone. To exercise the examples exclusively on WebGL 2, set `TEA_BACKEND=webgl2` for `npm run test:example`. Clear that environment variable for the strict WebGPU run.

For a visual regression, compare `/water.html?webgl&sdr#pool` and `/water.html?webgpu&sdr#pool` at the same resolution and quality. Repeat in `#drift` above and below the water, with the pane, wet floor, cloth and handrails in view. Use `?floats#drift` for repeated models and moving reflections. See [the water guide](water.md) for interaction controls. A rebuild of the engine does not require replacing the example bakes.
