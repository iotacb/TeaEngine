# Building games with TeaEngine

This repository contains the engine, Meridian, Foundry, Tidewater (including Drift), the minimal viewer and the Sun Court template. Stillwater is distributed separately. Keep game exports, local working files and application code outside the public engine tree.

## Start here

1. Read [the game development playbook](docs/gameplay.md) for the build pipeline, project boundaries, design decisions and failure diagnosis. [Relay](docs/relay.md) implements a complete objective with a reset and tests. [The API guide](docs/engine.md) contains a runnable level, a runtime, an inspector and the rendering reference.
2. Identify the deliverable. For a separate new game, extract `release/TeaEngine-starter.zip` into a fresh project directory. If missing, use Node 22.12+, `npm ci` and `npm run starter` here with a C++17 compiler. The starter includes its own lockfile, engine tarball, lighting, documentation and agent instructions. `examples/starter` alone is the template source.
3. For an existing Vite game, run `npm run engine` here and install the generated `release/tea-engine-core-*.tgz` by its exact filename in that game's project. Use a new filename on updates so npm can distinguish local archives. For an engine change, work in this checkout and exercise a packaged consumer before handoff.

## TeaEngine skill

Use the globally installed `teaengine` skill to build, remodel or review TeaEngine locations. Invoke it with `$teaengine` in Codex or `/teaengine` in Claude Code. For new locations, start with ImageGen concepts from multiple angles, then follow the skill to reconstruct the scene in 3D, generate textures, bake lighting and compare the rendered views with the concepts.

### Before every GitHub release

1. **Review and update the installed `teaengine` skill before pushing the release commit or tag to GitHub.** Compare the candidate with the previous published tag, including any pending changes. Check the actual SDK, defaults, asset formats, examples, build commands and migration steps against `SKILL.md`, its references, scripts and sample assets. Do this for every release, including patches.
2. Correct stale guidance and helpers in the skill installation used by Codex and Claude Code. Record the reviewed engine version in the skill metadata. Keep personal reference images and private games outside the public repository and release assets.
3. Run `npm run verify`, then run `node "<skill>/scripts/check-release.mjs"` from the engine root, replacing `<skill>` with the directory containing `SKILL.md`. Exercise changed helpers against the extracted starter or another relevant packaged consumer. Resolve mismatches before pushing, repeat affected checks if the candidate changes, and report what changed or why the skill was already current.

## Where to work

| Change | Source entry |
| --- | --- |
| Public browser API, authoring API, Node compiler, optional inspector | `src/engine/index.ts`, `src/engine/author.ts`, `tools/compiler.ts`, `src/lab/inspector.ts` |
| Build, load and draw a frame | `tools/pack.ts`, `tools/bake.mjs`, `tools/baker.cpp`, `src/engine/load.ts`, `src/engine/runtime.ts`, `src/engine/renderer.ts`, `src/engine/shaders/` |
| Starter game and package construction | `examples/starter/`, `tools/starter.mjs`, `tools/sdk.mjs` |
| Gallery, Foundry, Tidewater and minimal viewer | `examples/meridian/`, `examples/foundry/`, `examples/water/`, `examples/minimal.ts` |

Keep game-specific rules, saves, controls, strings and asset IDs in the game. Keep Node-only imports out of the browser entry. A new public feature needs an export through the relevant entry, a consumer example, a test and an update to the matching guide. If changing binary layouts, consider both the loader and writer, format versions, both mesh detail levels, asset signatures and older builds.

## Check the affected path

- For engine development, use `npm run check`, `npm test` and `npm run build`. `npm run test:native` also compiles the solver. The root build uses the existing public assets. `npm run verify` adds browser tests for the examples, extracted starter and documentation. Install Chromium with `npx playwright install chromium` first.
- For starter or documentation work, run `npm run starter`, `npm run test:starter`, then `npm run test:guide` in order. The guide tests use the installed SDK from the extracted ZIP. Keep executable examples in sync with their test harnesses.
- A cook or bake writes real files under `public/` and `.work/`. Draft bakes replace existing lighting. Use a new project or a separate output workspace for drafts of existing high-sample scenes. Check the existing lighting manifests before replacing them. See the [root README](README.md) for the example and package commands.
- Report which game, scene, commands, devices and unverified cases the handoff covers. Distinguish testing a touch viewport from profiling a phone.
