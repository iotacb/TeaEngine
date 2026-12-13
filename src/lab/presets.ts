import { defaults, type Look } from '../engine/look'

export type Group = 'light' | 'air' | 'lens'
type Control = [group: Group, label: string, low: number, high: number, step: number]
export const controls: Record<keyof Look, Control> = {
  exposure: ['light', 'Exposure', 0.05, 4, 0.01],
  autoExposure: ['light', 'Eye adaptation', 0, 1, 0.01],
  contrast: ['light', 'Contrast', 0.5, 2, 0.01],
  gi: ['light', 'Bounce light', 0, 3, 0.01],
  ao: ['light', 'Ambient occlusion', 0, 2, 0.01],
  shadow: ['light', 'Sun shadows', 0, 1, 0.01],
  softness: ['light', 'Shadow softness', 0, 2, 0.01],
  density: ['air', 'Haze density', 0, 0.06, 0.0001],
  shafts: ['air', 'Light shafts', 0, 2, 0.01],
  water: ['air', 'Wet reflections', 0, 1, 0.01],
  wind: ['air', 'Wind', 0, 2, 0.01],
  dust: ['air', 'Airborne dust', 0, 2, 0.01],
  bloom: ['lens', 'Bloom', 0, 0.2, 0.001],
  flare: ['lens', 'Lens flare', 0, 2, 0.01],
  split: ['lens', 'Split toning', 0, 2, 0.01],
  grain: ['lens', 'Film grain', 0, 0.12, 0.001],
  vignette: ['lens', 'Vignette', 0, 2, 0.01],
}
export function readPreset(text: string, base: Look = defaults) {
  const values: unknown = JSON.parse(text)
  if (typeof values !== 'object' || !values || Array.isArray(values) || !Object.keys(values).length)
    throw Error('Choose a TeaEngine look preset.')
  const next = { ...base }
  for (const [name, value] of Object.entries(values)) {
    if (!Object.hasOwn(controls, name)) throw Error('This file contains unknown settings.')
    const key = name as keyof Look
    const [, label, min, max] = controls[key]
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
      throw Error(label + ' must be between ' + min + ' and ' + max + '.')
    next[key] = value
  }
  return next
}
