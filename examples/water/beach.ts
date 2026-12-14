// Shared by the cooked sand, walking colliders and the ocean depth samples.
export function beach(x: number, z: number) {
  const d = z - 25 + 1.55 * Math.sin(0.157 * x) + 0.27 * Math.cos(0.72 * x + 0.16 * z)
  return d * 0.105 + 0.036 * Math.sin(x * 1.25 + z * 0.3) * Math.cos(0.84 * z) - Math.max(0, -d - 7) * 0.32
}
