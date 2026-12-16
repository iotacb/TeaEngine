import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Materials, heightSampler } from '../../tools/compiler'
import { FX } from '../../src/engine/author'

// Three CC0 texture sets by Poly Haven. Download only when explicitly
// rebuilding the example. There are no CDN requests at runtime.
const digests: Record<string, string> = {
  concrete_floor_02_diff: '6db84a6d87dc50508b9d134d6fbd2b7e876b8081a5f43a118a249ca18de73af5',
  concrete_floor_02_disp: '83e828fc3a4f3b0bbd9d92757cab67e56b5e22e7f1bbd3f5fbef241f30be6529',
  concrete_floor_02_nor_gl: 'fcda391b57a816d646ae15544688be53790478da5cd48dbe514b3c6901415e61',
  concrete_floor_02_rough: 'c7f026a611b7859903c61ec7fd4574944157223e9e7796413dd6e2a66eaeac7a',
  rocky_terrain_02_diff: 'd570c10b1d5302f4fde9e0e94f4cbab0d5e112fc3fe2b3b91c38a98bd3ddaf4b',
  rocky_terrain_02_disp: '86283342d3faa7a5b6e67438b5c3de5a8eaab3139ee133404bcb6124093dd2d2',
  rocky_terrain_02_nor_gl: 'f4f9d9671c660f4e509e96d5da3091887dfd557e1353e313fa2d1dc789499ffd',
  rocky_terrain_02_rough: '8652ee05de206888eb77f84df7c8080f6ffef27afadb7917127726570b66c45d',
  wood_floor_deck_diff: '1f2c623e87b0ee905f6f4ec8664dd19b4b135207c96e86198ff2919770b47166',
  wood_floor_deck_disp: 'ad618fa392898d17c7fec201afd9539d1213b8f749513b1a0b9ec13c0be33cea',
  wood_floor_deck_nor_gl: '2fa427b9196099c0ff72d1a1ab472e2a79ca2a76906a5c46d134f8a86e086d23',
  wood_floor_deck_rough: '5754d2c2a91a288bb257e0fa8c697d97b48472c9fb77c4c7f0ffcc302f3f60a2',
}
async function asset(set: string, kind: string) {
  const key = set + '_' + kind
  const path = '.work/scans/' + key + '.jpg'
  let data: Buffer
  if (!existsSync(path)) {
    const r = await fetch('https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/' + set + '/' + key + '_1k.jpg')
    if (!r.ok) throw Error(key + ' returned ' + r.status)
    data = Buffer.from(await r.arrayBuffer())
  } else data = readFileSync(path)
  if (createHash('sha256').update(data).digest('hex') !== digests[key])
    throw Error('Unexpected image bytes for ' + key)
  if (!existsSync(path)) writeFileSync(path, data)
  return path
}
export async function makeScans() {
  mkdirSync('.work/scans', { recursive: true })
  const kit = new Materials()
  const scan = async (set: string, id: string, size: number) => {
    const [albedo, normal, height, roughness] = await Promise.all(
      ['diff', 'nor_gl', 'disp', 'rough'].map(m => asset(set, m)),
    )
    return kit.add('press-' + id, albedo, {
      size,
      normal,
      roughness,
      height,
      properties: { density: 11 },
      quality: 94,
    })
  }
  const cement = await scan('concrete_floor_02', 'cement', 3.3)
  const deck = await scan('wood_floor_deck', 'deck', 2.62)
  const shale = await scan('rocky_terrain_02', 'shale', 2.82)
  const enamel = await kit.add('press-glaze', 0xf3ebd5, { properties: { rough: 0.264, fx: FX.enamel } })
  const ridge = await heightSampler(await asset('rocky_terrain_02', 'disp'), 0.14)
  await kit.weather(7322, 'press-noise')
  return { cement, deck, shale, enamel, ridge, library: kit.library }
}
