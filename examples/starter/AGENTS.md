# TeaEngine game project

This file travels with the Sun Court starter. In a packaged project the manuals live in `docs/`. In the TeaEngine template source they live under the repository root. Read `docs/gameplay.md` first, `docs/relay.md` for a tested gameplay example and `docs/engine.md` for authoring and API details.

## First session

- Check the user's game brief and the existing files. Start with one playable objective and a restart path. Preserve player data and any already authored content.
- In the extracted project, use Node 22.12 or newer. Run `npm ci`, `npm run build`, then `npm run dev`. Test the printed local URL and `/lab.html`. The shipped scene runs without compiling C++. If this directory only contains the template, use the parent engine repository's `npm run starter` to produce the complete ZIP first.
- Trace a chime from `level.ts` through the region lookup and actor spawn in `main.ts`. Check the HUD and touch markup in `index.html`. Read `lab.ts` before changing the level or model names.
- Check the installed API with `node_modules/@tea-engine/core/package.json` and its `types/` declarations. The project pins this version with `vendor/` and `package-lock.json`. Make game changes in project sources. Package changes belong in the engine source workspace.

## Working rules

- The browser owns gameplay. Import from `@tea-engine/core` there and use `@tea-engine/core/inspector` on the separate lab page. Author with `/author` and `/compiler` in Node. Keep the world ID aligned in `pack`, the bake command, runtime and lab.
- Distances are metres, angles radians and time seconds. Y is up. At yaw zero the player faces negative Z. Walker coordinates are feet. World colliders use center and full size. Regions use minimum and maximum corners.
- Make movement, objectives and UI work before spending time on lighting. Use one `runtime.before` handler to sample input, move, update the camera, resolve actions and animate actors. Give keyboard and touch the same actions. Reuse actors across restarts. Add game-specific tests for failure, completion and reset.
- After level edits run `npm run quick` for a draft or `npm run relight` for the starter's normal bake. Both replace current baked assets and require a C++17 compiler. `npm run build` type-checks and bundles the existing assets. Include the matching compiled files when handing off a runnable project.
- Check a production preview, the inspector, desktop and touch inputs, collision, resuming after blur, restart and any custom saves. Report actual results, the start command and any untested hardware. The playbook has a release checklist and troubleshooting table.
