#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { deflateRawSync } from 'node:zlib'
import sharp from 'sharp'

mkdirSync('.work', { recursive: true })
const win = process.platform === 'win32'
const exe = win ? '.work/baker.exe' : '.work/baker'
const src = fileURLToPath(new URL('./baker.cpp', import.meta.url))
function build() {
  const vswhere = join(process.env['ProgramFiles(x86)'] || '', 'Microsoft Visual Studio/Installer/vswhere.exe')
  if (win && existsSync(vswhere) && !process.env.CXX) {
    const dir = execFileSync(
      vswhere,
      [
        '-latest',
        '-products',
        '*',
        '-requires',
        'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
        '-property',
        'installationPath',
      ],
      { encoding: 'utf8' },
    ).trim()
    if (dir) {
      const vc = join(dir, 'VC/Auxiliary/Build/vcvars64.bat')
      writeFileSync(
        '.work/compile.cmd',
        '@echo off\r\nset "PATH=%TEA_VS%;%PATH%"\r\ncall "%TEA_VC%" >nul || exit /b 1\r\ncl /nologo /O2 /fp:fast /EHsc /std:c++17 "%TEA_CPP%" /Fo.work\\baker.obj /Fe.work\\baker.exe\r\n',
      )
      execFileSync('cmd.exe', ['/d', '/c', '.work\\compile.cmd'], {
        stdio: 'inherit',
        env: { ...process.env, TEA_CPP: src, TEA_VC: vc, TEA_VS: dirname(vswhere) },
      })
      return
    }
  }
  execFileSync(process.env.CXX || 'c++', ['-std=c++17', '-O3', '-ffast-math', '-pthread', src, '-o', exe], {
    stdio: 'inherit',
  })
}
// npm normalizes tarball mtimes. A compiler installed from a newer SDK
// can have the same timestamp as the previous version.
const signature = createHash('sha256')
  .update(readFileSync(src))
  .update([process.platform, process.arch, process.env.CXX].join('|'))
  .digest('hex')
const stamp = '.work/baker.sha256'
if (!existsSync(exe) || !existsSync(stamp) || readFileSync(stamp, 'utf8') !== signature) {
  build()
  writeFileSync(stamp, signature)
}
if (process.argv.includes('--compile')) process.exit(0)
const name = process.argv.find((arg, i) => i > 1 && !arg.startsWith('-'))
if (!name || !/^[a-z0-9_-]+$/i.test(name))
  throw Error('Usage: tea-bake <world-id> [--quick | --sky=id | --contacts]')
const quick = process.argv.includes('--quick')
const samples = Number(process.env.SAMPLES || (quick ? 6 : 96))
const bounces = Number(process.env.BOUNCES || (quick ? 2 : 4))
const threads = Number(process.env.THREADS || Math.max(1, Math.min(128, Math.floor(availableParallelism() * 0.75))))
for (const [key, value, min, max] of [
  ['SAMPLES', samples, 1, 65536],
  ['BOUNCES', bounces, 0, 16],
  ['THREADS', threads, 1, 128],
]) {
  if (!Number.isInteger(value) || value < min || value > max)
    throw Error(key + ' must be an integer from ' + min + ' to ' + max)
}
const dst = 'public/' + name + '/'
const {
  config: {
    directional = false,
    grid: {
      size: [nx, ny, nz],
    },
  },
  atlas,
  vertices,
  contactKey,
  transport,
  skyTransports,
} = JSON.parse(readFileSync(dst + 'world.json', 'utf8'))
const filter = process.argv.find(arg => arg.startsWith('--sky='))?.slice(6)
const skies = { default: transport, ...skyTransports }
if (filter && !Object.hasOwn(skies, filter)) throw Error('No lighting state ' + filter + ' in ' + name)
const contactOnly = process.argv.includes('--contacts')
if (contactOnly && !contactKey) throw Error('Set contactRadius and cook this world before baking contacts')
if (contactKey && (!filter || contactOnly)) {
  const prefix = '.work/' + name + '.contact'
  const hash = createHash('sha256')
    .update(readFileSync(prefix + '.scene'))
    .digest('hex')
  if (hash !== contactKey) throw Error('Contact input is out of sync. Cook ' + name + ' again.')
  const spp = Math.min(96, samples)
  execFileSync(exe, [prefix + '.scene', prefix, String(spp), 'contacts', String(threads)], { stdio: 'inherit' })
  const size = Math.min(4096, atlas * 4)
  const data = readFileSync(prefix + '.occlusion')
  if (data.length !== size * size + vertices) throw Error('Mismatched contact dimensions')
  for (const mobile of [false, true]) {
    const side = mobile ? Math.max(size / 2, atlas) : size
    const step = size / side
    const quantize = v => Math.round((Math.round((v * 31) / 252) * 255) / 31)
    // Remove fully unused rows. Keep one empty row for clamped lookups
    // below the last nonzero chart. Two 16-bit extents fit the header.
    let last = size * size - 1
    while (last > 0 && data[last] === 0) last--
    const height = Math.min(side, Math.floor(last / size / step) + 2)
    const field = Buffer.alloc(side * height + vertices)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < side; x++) {
        const i = step * (x + y * size)
        const v = step === 1 ? data[i] : (data[i] + data[i + 1] + data[i + size] + data[i + size + 1]) * 0.25
        field[x + y * side] = quantize(v)
      }
    for (let i = 0; i < vertices; i++) field[side * height + i] = quantize(data[size * size + i])
    const header = Buffer.alloc(16)
    header.write(hash.slice(0, 16), 'hex')
    header.writeUInt16LE(side, 8)
    header.writeUInt16LE(height, 10)
    header.writeUInt32LE(vertices, 12)
    const file = Buffer.concat([header, deflateRawSync(field, { level: 9 })])
    writeFileSync(dst + 'contacts' + (mobile ? '-sm' : '') + '.tea', file)
    console.log('Contacts', side, height, vertices + ' vertices', Math.round(file.length / 1024) + ' KiB')
  }
}
if (contactOnly) process.exit(0)
for (const [id, transport] of Object.entries(skies)) {
  if (filter && id !== filter) continue
  if (!/^[a-z][a-z0-9_-]*$/.test(id)) throw Error('Invalid lighting state')
  const prefix = '.work/' + name + (id === 'default' ? '' : '.' + id)
  const suffix = id === 'default' ? '' : '-' + id
  console.log('Lighting', name, id)
  if (!existsSync(prefix + '.scene')) throw Error('Missing native input. Run npm run cook -- ' + name + ' first.')
  const digest = createHash('sha256')
    .update(readFileSync(prefix + '.scene'))
    .digest('hex')
  if (digest !== transport) throw Error('Native input is out of sync. Run npm run cook -- ' + name + ' first.')
  execFileSync(exe, [prefix + '.scene', prefix, String(samples), String(bounces), String(threads)], {
    stdio: 'inherit',
  })
  for (const [kind, width, height] of [
    ['map', atlas, atlas * (directional ? 2 : 1)],
    ['probes', nx * ny, nz * 6],
  ]) {
    const buf =
      directional && kind === 'map'
        ? Buffer.concat([readFileSync(prefix + '.map'), readFileSync(prefix + '.direction')])
        : readFileSync(prefix + '.' + kind)
    if (buf.length !== width * height * 4) throw Error('Mismatched geometry and transport')
    // Use lossless RGB. The fourth channel is visibility, used for denoising
    // offline only. Dropping it avoids premultiplied-alpha conversions on Safari.
    for (let i = 3; i < buf.length; i += 4) buf[i] = 255
    const out = await sharp(buf, { raw: { width, height, channels: 4 } })
      .removeAlpha()
      .webp({ lossless: true, effort: 5 })
      .toFile(dst + kind + suffix + '.webp')
    console.log(kind, width, height, Math.round(out.size / 1024) + ' KiB')
  }
  writeFileSync(
    dst + 'lighting' + suffix + '.json',
    JSON.stringify({
      transport,
      samples,
      bounces,
      probes: nx * ny * nz,
      atlas,
      ...(directional ? { directional: true } : {}),
    }),
  )
}
