/** Opt-in physical surface controls. Omit finish entirely for the
 * original Tea weathering, light response and wet patch distribution. */
export interface SurfaceFinish {
  /** Optional, unique identifier for live edits. Shared finishes may reuse a name. */
  name?: string
  /** sRGB colour multiplier, packed as 0xRRGGBB. White leaves the base colour unchanged. */
  tint?: number
  normalScale?: number
  /** Physical peak-to-valley displacement in metres for parallax mapping. */
  height?: number
  roughnessScale?: number
  /** Override the material metal factor, before sampling a metalness map. */
  metalness?: number
  /** Fraction of the legacy grime, oxide and stain treatment to apply. */
  weathering?: number
  clearcoat?: number
  coatRoughness?: number
  /** Signed brushing along the texture's U or V axis. */
  anisotropy?: number
  /** Dielectric index of refraction. */
  ior?: number
  /** Persistent thin film, independent of rain and the runoff simulation. */
  wetness?: number
  /** Coverage of resting puddles in the low spots of a wettable surface. */
  puddles?: number
  wetDarkening?: number
  wetRoughness?: number
  rippleScale?: number
  /** Glass transmission and physical optical path parameters, in metres. */
  transmission?: number
  thickness?: number
  /** Distance through glass at which transmitted white takes on the material tint. */
  absorptionDistance?: number
  frost?: number
}

export type FinishPatch = Omit<SurfaceFinish, 'name'>
export const maxFinishes = 2047
// Default, minimum, maximum. Validate cooked data and runtime changes
// identically, before mutating the shared parameter texture.
export const finishRanges = {
  tint: [0xffffff, 0, 0xffffff],
  normalScale: [1, 0, 4],
  height: [0, 0, 0.08],
  roughnessScale: [1, 0, 4],
  metalness: [-1, 0, 1],
  weathering: [0, 0, 1],
  clearcoat: [0, 0, 1],
  coatRoughness: [0.13, 0, 1],
  anisotropy: [0, -0.95, 0.95],
  ior: [1.5, 1, 2.6],
  wetness: [0, 0, 1],
  puddles: [0, 0, 1],
  wetDarkening: [0.22, 0, 1],
  wetRoughness: [0.09, 0, 1],
  rippleScale: [1, 0, 4],
  transmission: [0.98, 0, 1],
  thickness: [0.009, 0, 0.5],
  absorptionDistance: [0.16, 0.001, 100],
  frost: [0, 0, 1],
} as const

export function checkedFinish(input: SurfaceFinish): Readonly<SurfaceFinish> {
  const values: SurfaceFinish = {}
  if (input.name !== undefined) {
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 96)
      throw Error('A finish name must be a non-empty string of up to 96 characters')
    values.name = input.name
  }
  for (const key of Object.keys(input))
    if (key !== 'name' && !Object.hasOwn(finishRanges, key)) throw Error('Unknown surface finish control ' + key)
  for (const key of Object.keys(finishRanges) as (keyof FinishPatch)[]) {
    const value = input[key]
    if (value === undefined) continue
    const [, lo, hi] = finishRanges[key]
    if (key === 'tint' && !Number.isInteger(value)) throw Error('Finish tint must be a packed RGB integer')
    if (!Number.isFinite(value) || value < lo || value > hi)
      throw Error('Finish ' + key + ' must be between ' + lo + ' and ' + hi)
    values[key] = value
  }
  return Object.freeze(values)
}

export function finishRow(f: SurfaceFinish) {
  const get = (key: keyof FinishPatch) => f[key] ?? finishRanges[key][0]
  return [
    get('normalScale'),
    get('height'),
    get('roughnessScale'),
    get('weathering'),
    get('clearcoat'),
    get('coatRoughness'),
    get('anisotropy'),
    get('ior'),
    get('wetness'),
    get('puddles'),
    get('wetDarkening'),
    get('wetRoughness'),
    get('transmission'),
    get('thickness'),
    get('absorptionDistance'),
    get('frost'),
    get('rippleScale'),
    get('metalness'),
    get('tint'),
    0,
  ]
}
