import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { zipSync } from 'fflate'

/** Package an explicit file set. No checkout metadata, build caches,
 * recordings, server state or unrelated files belong in these archives. */
export function archive(base, files, target) {
  const entries = {}
  function add(name) {
    const path = join(base, name)
    if (statSync(path).isDirectory()) {
      for (const file of readdirSync(path).sort()) add(name ? name + '/' + file : file)
      return
    }
    const packed = /\.(?:png|webp|woff2|tgz|jpe?g|tea)$/i.test(name)
    entries[name] = [readFileSync(path), { level: packed ? 0 : 8 }]
  }
  for (const name of files) add(name)
  const data = zipSync(entries)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, data)
  console.log(target, Object.keys(entries).length, 'files', Math.round(data.length / 1024) + ' KiB')
}
