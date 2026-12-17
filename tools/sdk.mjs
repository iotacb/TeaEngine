/** Build a local, installable runtime + authoring library. Only uses npm
 * pack. The package is private and no publish operation is performed. */
import { mkdirSync, writeFileSync, readFileSync, existsSync, cpSync, readdirSync, chmodSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { build } from 'vite'
import ts from 'typescript'
import { wgslPlugin } from './wgsl.mjs'

const root = JSON.parse(readFileSync('package.json', 'utf8'))
const project = resolve('.work/sdk')
const output = resolve('release')
mkdirSync(project, { recursive: true })
mkdirSync(output, { recursive: true })
const entries = {
  index: 'src/engine/index.ts',
  author: 'src/engine/author.ts',
  compiler: 'tools/compiler.ts',
  inspector: 'src/lab/inspector.ts',
}
const runtime = ['three', 'meshoptimizer', 'fflate', 'sharp', '@types/three', '@types/node', '@webgpu/types']
const deps = { ...root.dependencies, ...root.devDependencies }
await build({
  plugins: [wgslPlugin()],
  configFile: false,
  publicDir: false,
  build: {
    lib: { entry: entries, formats: ['es'] },
    target: 'es2022',
    minify: false,
    outDir: join(project, 'lib'),
    emptyOutDir: true,
    rollupOptions: {
      external: id => id.startsWith('node:') || runtime.some(pkg => id === pkg || id.startsWith(pkg + '/')),
      output: { entryFileNames: '[name].mjs', chunkFileNames: 'shared/[name]-[hash].mjs' },
    },
  },
})

// The declaration graph mirrors the source tree. Make the relative imports
// usable by both bundler and NodeNext projects.
const { config } = ts.readConfigFile('tsconfig.json', ts.sys.readFile)
const { options } = ts.parseJsonConfigFileContent(config, ts.sys, process.cwd())
const types = join(project, 'types')
const program = ts.createProgram(Object.values(entries), {
  ...options,
  noEmit: false,
  declaration: true,
  emitDeclarationOnly: true,
  rootDir: process.cwd(),
  outDir: types,
})
const result = program.emit()
if (result.emitSkipped || result.diagnostics.length)
  throw Error(
    result.diagnostics.map(t => ts.flattenDiagnosticMessageText(t.messageText, ' ')).join('\n') ||
      'Declaration generation failed',
  )
for (const part of readdirSync(types, { recursive: true })) {
  if (!part.endsWith('.d.ts')) continue
  const path = join(types, part)
  const text = readFileSync(path, 'utf8').replace(/(['"])(\.\.?\/[a-zA-Z0-9_/-]+)\1/g, '$1$2.js$1')
  writeFileSync(path, text)
}
const api = {}
for (const [id, entry] of Object.entries(entries)) {
  api[id === 'index' ? '.' : './' + id] = {
    types: './types/' + entry.replace(/\.ts$/, '.d.ts'),
    import: './lib/' + id + '.mjs',
  }
}
const guides = ['gameplay.md', 'relay.md', 'water.md', 'cloth.md', 'finishes.md']
const manifest = {
  name: '@tea-engine/core',
  version: root.version,
  license: root.license,
  repository: root.repository,
  type: 'module',
  private: true,
  description: 'WebGPU and WebGL 2 lighting, world authoring and first-person gameplay for the browser',
  exports: api,
  bin: { 'tea-bake': './native/bake.mjs' },
  files: ['lib', 'native', 'types', 'README.md', ...guides],
  dependencies: Object.fromEntries(runtime.map(pkg => [pkg, deps[pkg]])),
  engines: { node: '>=22.12' },
}
cpSync('LICENSE', join(project, 'LICENSE'))
mkdirSync(join(project, 'native'), { recursive: true })
for (const file of ['baker.cpp', 'bake.mjs']) cpSync('tools/' + file, join(project, 'native', file))
chmodSync(join(project, 'native/bake.mjs'), 0o755)
const info =
  'TeaEngine\n\nImport @tea-engine/core from your browser app. Import @tea-engine/core/author and @tea-engine/core/compiler from Node.\n'
writeFileSync(join(project, 'README.md'), existsSync('docs/engine.md') ? readFileSync('docs/engine.md') : info)
for (const name of guides) cpSync(join('docs', name), join(project, name))
writeFileSync(join(project, 'package.json'), JSON.stringify(manifest, null, 2))
if (!process.env.npm_execpath) throw Error('Use npm run engine to build the package')
execFileSync(
  process.execPath,
  [process.env.npm_execpath, 'pack', '--pack-destination', output, '--ignore-scripts', '--silent'],
  { cwd: project, stdio: 'inherit' },
)
