import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

export function notices(folder, fonts = false) {
  const read = (name, file = 'LICENSE') => readFileSync(join('node_modules', name, file), 'utf8').trim()
  const sections = [
    ['TeaEngine', readFileSync('LICENSE', 'utf8').trim()],
    ['Three.js', read('three')],
    ['meshoptimizer', read('meshoptimizer', 'LICENSE.md')],
    ['fflate', read('fflate')],
    [
      'Vite module preload helper',
      read('vite', 'LICENSE.md').split('# Licenses of bundled dependencies')[0].trim(),
    ],
  ]
  if (fonts)
    sections.push([
      'Foundry and Tidewater materials',
      'Concrete Floor 02, Wood Floor Deck and Rocky Terrain 02 by Poly Haven. CC0 1.0. https://polyhaven.com/license',
    ])
  if (fonts)
    for (const [name, path] of [
      ['Cormorant Garamond', '@fontsource-variable/cormorant-garamond'],
      ['DM Sans', '@fontsource-variable/dm-sans'],
      ['IBM Plex Mono', '@fontsource/ibm-plex-mono'],
    ])
      sections.push([name, read(path)])
  mkdirSync(folder, { recursive: true })
  const text = sections
    .map(([name, license]) => name + '\n' + '-'.repeat(name.length) + '\n\n' + license + '\n')
    .join('\n')
  const path = join(folder, 'third-party.txt')
  if (!existsSync(path) || readFileSync(path, 'utf8') !== text) writeFileSync(path, text)
}

// Generate notices before Vite copies public/ into the web build.
if (process.argv.includes('--game')) notices('public', true)
