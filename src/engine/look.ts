/** Linear light, atmosphere and lens controls shared by every scene. */
export const defaults = {
  exposure: 1.04,
  autoExposure: 0.31,
  contrast: 1.39,
  gi: 0.85,
  ao: 1,
  shafts: 0.47,
  shadow: 1,
  softness: 0.38,
  density: 0.0104,
  bloom: 0.027,
  grain: 0.017,
  vignette: 1.21,
  flare: 0.86,
  water: 1,
  dust: 1,
  split: 1,
  wind: 1,
}
export type Look = typeof defaults
