import type { AssetReader } from './load'

/**
 * Read an optional <template> of base64 assets. Relative names are IDs
 * inside the template, without leading ./ or cache query strings.
 * In an ordinary web build return undefined to select the fetch reader.
 */
export function embeddedAssets(id = 'tea-files'): AssetReader | undefined {
  const bundle = document.getElementById(id) as HTMLTemplateElement | null
  if (!bundle) return
  return async path => {
    const key = path.split('?')[0].replace(/^\.\//, '')
    const entry = bundle.content.getElementById(key)
    if (!entry) throw Error('Missing embedded asset ' + key)
    const encoded = entry.textContent!.trim()
    const bytes = atob(encoded)
    const data = new Uint8Array(bytes.length)
    for (let i = 0; i < bytes.length; i++) data[i] = bytes.charCodeAt(i)
    return new Response(data, { headers: { 'Content-Type': entry.dataset.type ?? 'application/octet-stream' } })
  }
}
