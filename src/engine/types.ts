import type { SurfaceFinish } from './finish'
export type { FinishPatch, SurfaceFinish } from './finish'

/** Tea world coordinates are right-handed, Y up, in metres. */
export type V3 = [number, number, number]
export type V2 = [number, number]
export type AABB = [number, number, number, number, number, number]
/** World-space bounds, optionally followed by the horizontal unit axis
 * (x,z) and the two half-extents in that local frame. */
export type Collider = AABB | [...AABB, number, number, number, number]
export type Region = { name: string; bounds: AABB }
export type LightGrid = { origin: V3; spacing: number; size: V3 }
export type Sun = { direction: V3; energy: V3; sky: V3 }
export type Light = { position: V3; color: V3; range: number }
/** A space uses a single bit. Geometry can belong to several adjacent spaces. */
export type Space = { mask: number; bounds: AABB[] }
export type Portal = { a: number; b: number; bounds: AABB }
export type ReflectionVolume = { position: V3; bounds: AABB }
/** An alternate time of day shares the same geometry, charts and probe grid. */
export interface Daylight {
  sun: Sun
  shadow: { target: V3; width: number; height: number }
  fog: V3
  skyColor: V3
  horizon?: V3
  /** Amount of visible moonlight and stars at this key, from zero to one. */
  night?: number
  /** Static soft local sources integrated into irradiance and probes.
   * Position and radius are in metres. Diffuse intensity is linear at 1 m. */
  lamps?: (Light & { radius?: number })[]
}
/** A point on a repeating, 24-hour local solar clock. Each sky references
 * an existing bake. A direction override can reuse the same indirect light. */
export interface DayKey {
  hour: number
  sky: string
  direction?: V3
  /** Optional linear multipliers, useful when reusing one bake at several hours. */
  direct?: V3
  ambient?: V3
  night?: number
}
export interface WorldSettings extends Daylight {
  /** Bake a luminance-weighted direction alongside every diffuse chart. */
  directional?: boolean
  /** Allocate the optional reflection receiver buffer. */
  hybrid?: boolean
  /** Optional keyframes in increasing order. The last wraps back to the first. */
  dayCycle?: DayKey[]
  /** Optional diffuse-only bake for cloud cover and lightning. */
  overcast?: string
  /** Optional local visibility bake. Set the maximum trace distance in metres. */
  contactRadius?: number
  /** Optional indoor regions with denser, probe-lit airborne dust. */
  dustVolumes?: AABB[]
  reflections?: ReflectionVolume[]
  visibility?: { spaces: Space[]; portals: Portal[] }
  skies?: Record<string, Daylight>
  grid: LightGrid
  mirrors: number[]
  lights: Light[]
}
export type Chunk = {
  bounds: AABB
  start: number
  length: number
  reducedStart: number
  reducedLength: number
  /** Named model in local coordinates. Only visible when spawned. */
  model?: string
  kind: number
  detail: number
  spaces: number
}
export type TextureLibrary = {
  files: readonly string[]
  relief: readonly number[]
  /** Layers with a companion linear occlusion, wetness and metalness image. */
  masks?: readonly number[]
  weather?: string
}
export type Quantization = { origin: V3; units: V3; texels: V2 }
export type WorldData = {
  version: 3
  transport: string
  skyTransports?: Record<string, string>
  meshKey: string
  contactKey?: string
  /** Optional top-down weather coverage in the horizontal probe footprint. */
  shelter?: { width: number; height: number; floor: number; span: number; key: string }
  encoding: Quantization
  config: WorldSettings
  colliders: Collider[]
  regions: Region[]
  chunks: Chunk[]
  receivers: { plane: number; spaces: number; bounds: AABB; fx?: number; wet?: number; finish?: number }[]
  /** One-based row in the reserved word at byte six of a version 3 vertex. */
  finishes?: readonly SurfaceFinish[]
  vertices: number
  indices: number
  vertexBytes: number
  /** Meshopt stream size after removing the optional outer compression. */
  meshBytes?: number
  atlas: number
  library: TextureLibrary
  format: string
}
export const stride = 28

export const Kind = { solid: 0, cutout: 1, glass: 2, decal: 3 } as const
export const FX = {
  base: 0,
  floor: 1,
  pool: 2,
  leaf: 3,
  wall: 4,
  iron: 5,
  glow: 6,
  fabric: 7,
  pane: 8,
  ground: 9,
  enamel: 10,
  tile: 11,
  water: 12,
  canopy: 13,
  lamp: 14,
} as const
