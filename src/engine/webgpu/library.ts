import { inflateSync, strFromU8 } from 'fflate'
import type { Parameters } from './parameters'

type Input = { name: string; binding: number; type: string; sampler: boolean }
type Stage = Parameters & { code: string; inputs: string[]; textures: Input[] }
export type Library = { programs: Record<string, [number, number]>; stages: Stage[] }

export function unpackShaders(archive: string): Library {
  const text = atob(archive),
    bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  const {
    dictionary,
    programs,
    stages,
    lines,
    temporaries,
  }: {
    dictionary: string[]
    programs: Library['programs']
    stages: Omit<Stage, 'code'>[]
    lines: number[][]
    temporaries: number[][]
  } = JSON.parse(strFromU8(inflateSync(bytes)))
  return {
    programs,
    stages: stages.map((stage, index) => {
      const deltas = temporaries[index]
      let id = 0,
        next = 0,
        row = 0
      const code = lines[index]
        .map(delta => dictionary[(row += delta)])
        .join('\n')
        .replace(/#/g, () => String((id += deltas[next++])))
      return { ...stage, code }
    }),
  }
}
