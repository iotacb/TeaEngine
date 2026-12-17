// Compile the same surface, water and lens programs for both renderers.
// All parsing and SPIR-V translation happens here, never in the browser.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import preprocess from '@shaderfrog/glsl-parser/preprocessor/index.js'
import glslang from '@webgpu/glslang'
import { translate } from 'naga-wasm'

let compiler
const shaders = resolve('src/engine/shaders')
const radiance = 'vec3 packLight(vec3 x){return x;}\nvec3 unpackLight(vec3 x){return x;}\n'
const depthReads = new Set(['tDepth', 'tSceneDepth', 'tFloor', 'tBackdropDepth', 'tGlassDepth'])
const constants = [
  'AO_TAPS',
  'STEPS',
  'TORCH_SAMPLES',
  'SOLAR_TAPS',
  'MIST_STEPS',
  'PUPIL_TAPS',
  'SSR_STEPS',
  'WAVE_COUNT',
  'ROWS',
  'RIM',
  'DUST_VOLUMES',
]

function declarations(source, vertex, packed, varyings) {
  const inputs = []
  const code = source.replace(/^(flat\s+)?(in|out)\s+(\w+)\s+([^;]+);/gm, (_, flat, dir, type, list) =>
    list
      .split(',')
      .map(part => {
        const name = part.trim()
        let location = 0
        if (vertex && dir === 'in') {
          location = inputs.push(name) - 1
          // GL can convert integer attributes to floats during vertex fetch.
          // On WebGPU retain the quantized streams and convert in the shader.
          if (packed && ['position', 'uv', 'pigment', 'surface', 'finishAttr'].includes(name)) {
            const prefix = name === 'position' || name === 'uv' ? 'i' : 'u'
            return (
              'layout(location=' +
              location +
              ') in ' +
              prefix +
              type +
              ' raw_' +
              name +
              ';\n#define ' +
              name +
              ' ' +
              type +
              '(raw_' +
              name +
              ')\n'
            )
          }
        } else if (vertex) location = varyings.push(name) - 1
        else if (dir === 'in') {
          location = varyings.indexOf(name)
          if (location === -1) throw Error('Missing vertex output for ' + name)
        }
        return 'layout(location=' + location + ') ' + (flat ?? '') + dir + ' ' + type + ' ' + name + ';'
      })
      .join('\n'),
  )
  return { code, inputs }
}

// Each entry occupies a whole number of 16-byte slots. This gives std140
// and WGSL the same stride even for scalar arrays and arrays of vec2.
function bindings(source, vertex) {
  const fields = [],
    textures = [],
    members = [],
    header = []
  let slots = 0
  let code = source.replace(/^uniform\s+(?:highp\s+)?(\w+)\s+([^;]+);/gm, (_, type, list) => {
    for (const part of list.split(',')) {
      const match = /^(\w+)(?:\[(\d+)\])?$/.exec(part.trim())
      if (!match) throw Error('Unsupported shader parameter ' + part)
      const [, name, extent] = match
      if (type.startsWith('sampler')) {
        const compare = type.endsWith('Shadow')
        const texture = type.replace('sampler', 'texture').replace('Shadow', '')
        const binding = (vertex ? 64 : 0) + textures.length * 2
        const base = 'layout(set=1,binding='
        header.push(
          base + binding + ') uniform ' + texture + ' ' + name + ';',
          base + (binding + 1) + ') uniform ' + (compare ? 'samplerShadow' : 'sampler') + ' s_' + name + ';',
          '#define ' + name + ' ' + type + '(' + name + ',s_' + name + ')',
        )
        textures.push({ name, binding })
      } else {
        const integer = type === 'int' || type === 'bool'
        const width = type === 'mat4' ? 16 : type.startsWith('vec') ? Number(type.at(-1)) : 1
        if (!integer && type !== 'float' && type !== 'mat4' && !type.startsWith('vec'))
          throw Error('Unsupported type ' + type)
        const count = Number(extent ?? 1)
        fields.push({ name, offset: slots * 4, width, count, integer })
        slots += count * (width === 16 ? 4 : 1)
        const storage = width === 16 ? 'mat4' : integer ? 'ivec4' : 'vec4'
        members.push(storage + ' ' + name + (extent ? '[' + count + ']' : '') + ';')
        if (!extent) {
          const value = 'tea.' + name + (width >= 4 ? '' : '.' + 'xyzw'.slice(0, width))
          header.push('#define ' + name + ' (' + value + (type === 'bool' ? '!=0' : '') + ')')
        }
      }
    }
    return ''
  })
  for (const { name, width, count } of fields) {
    if (count <= 1) continue
    code = code.replace(
      new RegExp('\\b' + name + '\\[([^\\]]+)\\]', 'g'),
      '(tea.' + name + '[$1]' + (width < 4 ? '.' + 'xyzw'.slice(0, width) : '') + ')',
    )
  }
  if (members.length)
    header.unshift(
      'layout(std140,set=0,binding=' +
        (vertex ? 0 : 1) +
        ') uniform Parameters {\n' +
        members.join('\n') +
        '\n} tea;',
    )
  return { source: header.join('\n') + '\n' + code, textures, fields, size: slots * 16 }
}

function stage(text, vertex, defines, packed, varyings) {
  const kind = vertex ? 'vertex' : 'fragment'
  // Loop bounds depend on quality, the wave spectrum and scene settings.
  // Reserve the largest arrays and pass the live count with the draw.
  let source = preprocess(
    text
      .replaceAll('\r', '')
      .replace('uWaves[WAVE_COUNT]', 'uWaves[12]')
      .replace('uDustBox[DUST_VOLUMES*2]', 'uDustBox[16]')
      .replaceAll('#if DUST_VOLUMES > 0', '#ifdef WEBGPU'),
    { defines: { ...defines, WEBGPU: '1' }, stopOnError: true },
  )
  source = source
    .replace(/^precision\s+[^;]+;/gm, '')
    .replaceAll('gl_InstanceID', 'gl_InstanceIndex')
    .replaceAll('gl_VertexID', 'gl_VertexIndex')
  for (const key of constants) {
    const pattern = new RegExp('\\b' + key + '\\b', 'g')
    if (pattern.test(source)) source = 'uniform int ' + key + ';\n' + source
  }
  if (vertex) {
    // Naga converts Vulkan clip Y. Store the offscreen images in GL's
    // bottom-up convention and reverse it once on canvas presentation.
    source =
      source.replace(/void\s+main\s*\(\s*\)/, 'void teaVertex()') +
      '\nvoid main(){teaVertex();gl_Position.z=.5*(gl_Position.z+gl_Position.w);' +
      (defines.CANVAS ? 'gl_Position.y=-gl_Position.y;' : '') +
      '}\n'
  }
  // One-mip PCF has no implicit derivatives, including in the dust vertex stage.
  source = source
    .replace(/textureGrad\((tShadow|tTorch|tDynamic),(.+?),vec2\(0\.\),vec2\(0\.\)\)/g, 'textureLod($1,$2,0.)')
    .replace(/texture\((tShadow|tDynamic|tTorch),/g, 'teaCompare_$1(')
  for (const name of ['tShadow', 'tDynamic', 'tTorch'])
    if (source.includes('teaCompare_' + name + '('))
      source = 'float teaCompare_' + name + '(vec3 p){return textureLod(' + name + ',p,0.);}\n' + source
  const { code, inputs } = declarations(source, vertex, packed, varyings)
  const { source: glsl, fields, textures, size } = bindings(code, vertex)
  const spirv = compiler.compileGLSL('#version 450\n' + glsl, kind)
  let wgsl = translate({ from: 'spirv', to: 'wgsl', source: spirv })
  // Non-comparison depth reads are scalar in WGSL. The depth images
  // have one level, so use explicit level zero in every control flow.
  for (const { name } of textures)
    if (depthReads.has(name)) {
      wgsl = wgsl.replace('var ' + name + ': texture_2d<f32>;', 'var ' + name + ': texture_depth_2d;')
      wgsl = wgsl.replace(
        new RegExp('textureSample(?:Level)?\\(' + name + ', s_' + name + ', (.+?)\\);', 'g'),
        (_, args) =>
          'vec4<f32>(textureSampleLevel(' + name + ', s_' + name + ', ' + args.replace(/, 0f$/, '') + ', 0));',
      )
    }
  // The GLSL programs explicitly bound the UV gradients on discontinuous
  // surfaces. As in GL, comparisons in non-uniform flow use fixed LODs.
  wgsl = 'diagnostic(off, derivative_uniformity);\n' + wgsl
  const active = []
  for (const { name, binding } of textures) {
    const match = new RegExp('@binding\\(' + binding + '\\)\\s+var (\\w+): (texture_\\w+)').exec(wgsl)
    if (!match) continue
    const [, variable, type] = match
    // SPIR-V keeps declarations from unreachable library functions. Only
    // allocate layout entries for resources used by the entry point.
    if (!new RegExp('texture\\w+\\(' + variable + '\\b').test(wgsl)) continue
    const sampler = new RegExp('textureSample\\w*\\(' + variable + '\\b').test(wgsl)
    active.push({ name, binding, type, sampler })
  }
  return { code: wgsl, inputs, fields, size, textures: active }
}

export function buildShaders(watch = () => {}) {
  compiler ??= glslang()
  const files = new Map()
  function read(...names) {
    return (
      names
        .map(name => {
          if (!files.has(name)) {
            const path = join(shaders, name)
            watch(path)
            files.set(name, readFileSync(path, 'utf8'))
          }
          return files.get(name)
        })
        .join('\n') + '\n'
    )
  }
  const stages = [],
    programs = {},
    cache = new Map()
  const save = shader => {
    if (!cache.has(shader.code)) {
      cache.set(shader.code, stages.length)
      stages.push(shader)
    }
    return cache.get(shader.code)
  }
  const add = (name, vert, frag, flags = [], variants = []) => {
    for (let bits = 0; bits < 1 << variants.length; bits++) {
      const selected = variants.filter((_, i) => bits & (1 << i))
      const id = [name, ...selected].join(':')
      const defs = Object.fromEntries([...flags, ...selected].map(key => [key, '1']))
      if (defs.DIFFUSE && !defs.INSPECT) continue
      if (defs.SOLAR) defs.SOLAR_TAPS = 'SOLAR_TAPS'
      const varyings = []
      try {
        const vertex = stage(vert, true, defs, vert === world, varyings)
        const fragment = stage(radiance + frag, false, defs, false, varyings)
        programs[id] = [save(vertex), save(fragment)]
      } catch (error) {
        throw new Error('Failed to compile ' + id + ': ' + error.message, { cause: error })
      }
    }
  }
  const world = read('world.vert'),
    cloth = read('cloth.vert'),
    screen = read('screen.vert')
  const surface = read('irradiance.glsl', 'shelter.glsl', 'vapour.glsl', 'room.glsl', 'caustics.glsl', 'world.frag')
  const inspect = ['INSPECT'],
    lit = ['INSPECT', 'SOLAR']
  add('opaque', world, surface, [], [...lit, 'MOTION', 'DIFFUSE'])
  add('cut', world, surface, ['CUTOUT'], [...lit, 'MOTION', 'DIFFUSE'])
  add('glass', world, surface, ['PANE'], [...lit, 'DIFFUSE'])
  add('fabric', cloth, surface, ['CLOTH'], lit)
  add('reflect', world, surface, ['REFLECT_PASS'])
  add('reflectCut', world, surface, ['CUTOUT', 'REFLECT_PASS'])
  add('fabricMirror', cloth, surface, ['CLOTH', 'REFLECT_PASS'])
  add('shadow', world, read('depth.frag'), ['DEPTH_PASS'])
  add('shadowCut', world, read('depth.frag'), ['CUTOUT', 'DEPTH_PASS'])
  add('fabricShadow', cloth, read('depth.frag'))
  add('sky', screen, read('sky.frag'), [], inspect)
  add('volume', screen, read('air.frag'))
  add('glow', screen, read('bloom.frag'))
  add('halo', screen, read('halo.frag'))
  add('hybrid', screen, read('hybrid.frag'))
  add('adapt', screen, read('optics.glsl', 'exposure.frag'))
  add('negative', screen, read('optics.glsl', 'negative.frag'))
  add('bokeh', screen, read('optics.glsl', 'bokeh.frag'))
  add(
    'out',
    screen,
    read('optics.glsl', 'vapour.glsl', 'caustics.glsl', 'finish.frag'),
    [],
    ['INSPECT', 'MOBILE_AA'],
  )
  add('accumulate', screen, read('history.frag'))
  add('display', screen, read('grain.glsl', 'display.frag'), [], ['INSPECT', 'CANVAS'])
  add('motes', read('irradiance.glsl', 'motes.vert'), read('motes.frag'), ['PROBES_ONLY'], inspect)
  add('rain', read('shelter.glsl', 'rain.vert'), read('rain.frag'), [], inspect)
  const wave = read('water.vert'),
    water = read('room.glsl', 'caustics.glsl', 'water.frag')
  add('pool', wave, water, [], inspect)
  add('overflow', wave, water, ['OVERFLOW'], inspect)
  add('ocean', wave, water, ['OCEAN'], inspect)
  add('shore', wave, water, ['OCEAN', 'SURF'], inspect)
  add('cascade', wave, water, ['CASCADE'], ['INSPECT', 'ROCK_BED'])
  const spray = ['CASCADE', 'SPRAY']
  add('spray', wave, water, spray, ['INSPECT', 'ROCK_BED'])
  add('sheet', read('sheet.vert'), water, [...spray, 'SHEET'], inspect)
  add('impact', wave, water, [...spray, 'IMPACT'], inspect)
  add('contact', wave, water, [...spray, 'CONTACT'], inspect)
  add(
    'lift',
    read('drop-shape.glsl', 'drop.vert'),
    read('room.glsl', 'caustics.glsl', 'drop-shape.glsl', 'water.frag', 'drop.frag'),
    ['LIFT'],
    inspect,
  )
  add('bubbles', read('bubbles.vert'), read('bubbles.frag'), [], inspect)
  return { programs, stages }
}

// Identical source lines recur across distant variants with different
// temporary IDs. Share the lines, keeping the ID deltas in a separate
// stream. This is lossless, including the compiler's line numbers.
export function packShaders({ programs, stages }) {
  const dictionary = [],
    index = new Map(),
    lines = [],
    temporaries = []
  const packed = stages.map(({ code, ...stage }) => {
    if (code.includes('#')) throw Error('Unexpected WGSL preprocessor directive')
    const deltas = []
    let id = 0
    const rows = code.split('\n').map(line => {
      const key = line.replace(/\b(_e|param_|phi_)(0|[1-9]\d*)/g, (_, prefix, value) => {
        deltas.push(Number(value) - id)
        id = Number(value)
        return prefix + '#'
      })
      if (!index.has(key)) {
        index.set(key, dictionary.length)
        dictionary.push(key)
      }
      return index.get(key)
    })
    // Keep equivalent stages close inside DEFLATE's sliding window.
    // Successive new dictionary entries are usually only one row apart.
    lines.push(rows.map((row, i) => row - (rows[i - 1] ?? 0)))
    temporaries.push(deltas)
    return stage
  })
  return deflateRawSync(JSON.stringify({ dictionary, programs, stages: packed, lines, temporaries }), {
    level: 9,
  }).toString('base64')
}

export function wgslPlugin() {
  return {
    name: 'tea-wgsl',
    resolveId(id) {
      if (id === 'virtual:tea-wgsl') return '\0tea-wgsl'
    },
    load(id) {
      if (id !== '\0tea-wgsl') return
      const data = buildShaders(path => this.addWatchFile(path))
      const archive = packShaders(data)
      return 'export default ' + JSON.stringify(archive)
    },
  }
}
