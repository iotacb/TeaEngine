import { cpSync, readFileSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { archive } from './archive.mjs'
import { notices } from './notices.mjs'

// A real consumer build. Resolve the package from its tarball, with no
// tsconfig aliases or relative imports back into the authoring workspace.
const root = JSON.parse(readFileSync('package.json', 'utf8'))
const { vite, tsx, typescript } = root.devDependencies
const bundle = 'release/tea-engine-core-' + root.version + '.tgz'
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const sdkHash = digest(bundle)
const vendor = 'vendor/tea-' + sdkHash.slice(0, 12) + '.tgz'
const cwd = resolve('.work/starter')
const file = name => join(cwd, name)
const write = (name, object) => writeFileSync(file(name), JSON.stringify(object, null, 2) + '\n')
mkdirSync(file('vendor'), { recursive: true })
cpSync(bundle, file(vendor))
cpSync('assets/TeaEngine-favicon.svg', file('public/assets/TeaEngine-favicon.svg'))
notices(file('public'))
const docs = [
  'LICENSE',
  'docs/engine.md',
  'docs/gameplay.md',
  'docs/relay.md',
  'docs/water.md',
  'docs/cloth.md',
  'docs/finishes.md',
]
for (const path of docs) cpSync(path, file(path))
const src = readdirSync('examples/starter')
for (const part of src) cpSync('examples/starter/' + part, file(part))
writeFileSync(file('.gitignore'), 'node_modules/\n.work/\ndist/\n')
write('package.json', {
  name: 'sun-court',
  license: 'MIT',
  version: '1.0.0',
  type: 'module',
  private: true,
  scripts: {
    dev: 'vite',
    check: 'tsc --noEmit',
    build: 'npm run check && vite build',
    relight: 'tsx level.ts && tea-bake sun-court',
    quick: 'npm run relight -- --quick',
    preview: 'vite preview',
  },
  dependencies: { '@tea-engine/core': 'file:./' + vendor },
  devDependencies: { vite, tsx, typescript },
})
write('tsconfig.json', {
  compilerOptions: {
    target: 'ES2022',
    module: 'ESNext',
    types: ['vite/client', 'node'],
    moduleResolution: 'bundler',
    strict: true,
    noEmit: true,
    isolatedModules: true,
    verbatimModuleSyntax: true,
    skipLibCheck: false,
  },
  include: ['*.ts'],
})
function npm(...args) {
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, stdio: 'inherit' })
}
npm('install', '--no-fund', '--no-audit', '--ignore-scripts')
npm('run', 'relight')
npm('run', 'build')
const starter = 'release/TeaEngine-starter.zip'
archive(
  cwd,
  [...src, ...docs, vendor, 'package.json', 'package-lock.json', 'tsconfig.json', '.gitignore', 'public'],
  starter,
)
writeFileSync(
  'release/SHA256SUMS.txt',
  `${digest(starter)}  ${basename(starter)}\n${sdkHash}  ${basename(bundle)}\n`,
)
