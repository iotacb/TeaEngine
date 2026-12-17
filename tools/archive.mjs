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
  // ZIP uses local calendar fields. Keep identical inputs independent of
  // the build clock and time zone with the earliest representable date.
  const data = zipSync(entries, { mtime: new Date(1980, 0, 1) })
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, data)
  console.log(target, Object.keys(entries).length, 'files', Math.round(data.length / 1024) + ' KiB')
}
