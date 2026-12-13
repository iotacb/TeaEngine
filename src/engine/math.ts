import type { V3 } from './types'
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const mul = (a: V3, t: number): V3 => [a[0] * t, a[1] * t, a[2] * t]
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const length = (a: V3) => Math.sqrt(dot(a, a))
export const norm = (a: V3): V3 => mul(a, 1 / (length(a) || 1))
export const mix = (a: V3, b: V3, t: number): V3 => add(a, mul(sub(b, a), t))
export const clamp = (x: number, l = 0, h = 1) => Math.min(h, Math.max(x, l))
export const TAU = Math.PI * 2
export const X: V3 = [1, 0, 0],
  Y: V3 = [0, 1, 0],
  Z: V3 = [0, 0, 1]
export function xyz(p: V3, u: V3, x: number, v: V3, y: number, w: V3, z: number): V3 {
  return [
    p[0] + u[0] * x + v[0] * y + w[0] * z,
    p[1] + u[1] * x + v[1] * y + w[1] * z,
    p[2] + u[2] * x + v[2] * y + w[2] * z,
  ]
}
/** Reproducible across JS engines. Separate seeds keep unrelated features stable. */
export function random(seed: number) {
  return (a = 0, b = 1) => {
    seed = (seed + 0x6d2b79f5) | 0
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return a + ((b - a) * ((x ^ (x >>> 14)) >>> 0)) / 4294967296
  }
}
export function rgb(hex: number): V3 {
  return [((hex >>> 16) & 255) / 255, ((hex >>> 8) & 255) / 255, (hex & 255) / 255]
}
