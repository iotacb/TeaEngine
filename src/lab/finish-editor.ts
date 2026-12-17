import type { TeaRenderer } from '../engine/renderer'
import { Kind } from '../engine/types'
import { finishRanges, type FinishPatch } from '../engine/finish'
import { download } from '../engine/photos'
import style from './finish-editor.css?inline'

type Key = keyof FinishPatch
const labels: Record<Key, string> = {
  tint: 'Tint',
  normalScale: 'Normal strength',
  height: 'Relief depth',
  roughnessScale: 'Roughness scale',
  metalness: 'Metalness',
  weathering: 'Weathering',
  clearcoat: 'Clearcoat',
  coatRoughness: 'Coat roughness',
  anisotropy: 'Brushing',
  ior: 'Index of refraction',
  wetness: 'Wetness',
  puddles: 'Puddle coverage',
  wetDarkening: 'Wet darkening',
  wetRoughness: 'Film roughness',
  rippleScale: 'Ripple strength',
  transmission: 'Transmission',
  thickness: 'Pane thickness',
  absorptionDistance: 'Tint distance',
  frost: 'Frost',
}

// A finish may be shared between glass and opaque faces. Offer the
// applicable controls even when a value was omitted from the source.
function usage(r: TeaRenderer) {
  const kinds = new Map<string, { glass: boolean; solid: boolean; metal: number; wet: boolean }>()
  for (const { part, geometry } of r.content.pieces) {
    const attrs = geometry.attributes,
      index = geometry.index!
    for (let i = part.start; i < part.start + part.length; i += 3) {
      const v = index.getX(i)
      const name = r.finishes.at(attrs.finishAttr.getX(v))?.name
      if (!name) continue
      const surface = attrs.surface
      const entry = kinds.get(name) ?? { glass: false, solid: false, metal: surface.getY(v) / 255, wet: false }
      if (part.kind === Kind.glass) entry.glass = true
      else entry.solid = true
      if (surface.getZ(v) > 0) entry.wet = true
      kinds.set(name, entry)
    }
  }
  return kinds
}

/** Mount an isolated material panel for this world. Remove it before
 * disposing the renderer. Unnamed surfaces never appear in the menu. */
export function attachFinishEditor(
  r: TeaRenderer,
  options: { parent?: HTMLElement; open?: boolean; selected?: string } = {},
) {
  const host = document.createElement('aside')
  host.className = 'tea-finishes'
  host.setAttribute('aria-label', 'Material editor')
  const root = host.attachShadow({ mode: 'open' })
  const css = document.createElement('style')
  css.textContent = style
  root.innerHTML = `
    <details>
      <summary>Materials <span></span></summary>
      <div class="body">
        <select aria-label="Material"></select>
        <div class="tabs" role="group" aria-label="Finish properties"></div>
        <div class="rows"></div>
        <div class="actions">
          <button type="button" class="reset">Reset</button>
          <button type="button" class="load">Load</button>
          <input type="file" accept=".json,application/json" aria-label="Load material preset" hidden>
          <button type="button" class="save">Save JSON</button>
        </div>
        <div class="notice" role="status" hidden></div>
      </div>
    </details>`
  root.prepend(css)
  const panel = root.querySelector('details')!
  const select = root.querySelector('select')!
  const tabs = root.querySelector<HTMLElement>('.tabs')!
  const rows = root.querySelector<HTMLElement>('.rows')!
  const kinds = usage(r)
  const notice = root.querySelector<HTMLElement>('.notice')!
  const preset = root.querySelector<HTMLInputElement>('input[type=file]')!
  for (const name of r.finishes.names) if (kinds.has(name)) select.add(new Option(name, name))
  if (options.selected && kinds.has(options.selected)) select.value = options.selected

  function controls(keys: Key[]) {
    rows.replaceChildren()
    const name = select.value
    for (const key of keys) {
      const [fallback, min, max] = finishRanges[key]
      const length = key === 'height' || key === 'thickness'
      const log = key === 'absorptionDistance'
      const row = document.createElement('label')
      const input = document.createElement('input')
      const value = document.createElement('output')
      const color = key === 'tint'
      input.type = color ? 'color' : 'range'
      input.id = 'finish-' + key
      input.setAttribute('aria-label', labels[key])
      input.min = String(log ? Math.log10(min) : min)
      input.max = String(log ? Math.log10(max) : max)
      input.step = String(key === 'height' ? 0.0001 : key === 'thickness' ? 0.001 : 0.01)
      row.htmlFor = input.id
      value.htmlFor.add(input.id)
      const format = (x: number) =>
        color
          ? '#' + x.toString(16).padStart(6, '0')
          : length
            ? (x * 1000).toFixed(1) + ' mm'
            : log
              ? +x.toPrecision(3) + ' m'
              : x.toFixed(2)
      const display = (x: number) => {
        value.value = format(x)
        input.setAttribute('aria-valuetext', value.value)
      }
      const initial = r.finishes.get(name)[key] ?? (key === 'metalness' ? kinds.get(name)!.metal : fallback)
      input.value = color ? format(initial) : String(log ? Math.log10(initial) : initial)
      display(initial)
      input.oninput = () => {
        const x = color
          ? Number.parseInt(input.value.slice(1), 16)
          : log
            ? +(10 ** input.valueAsNumber).toPrecision(4)
            : input.valueAsNumber
        r.finishes.set(name, { [key]: x })
        display(x)
      }
      row.append(labels[key], value, input)
      rows.append(row)
    }
    rows.scrollTop = 0
  }

  let selected = ''
  function refresh() {
    if (!select.value) return
    const kind = kinds.get(select.value)!
    const groups: Record<string, Key[]> = {}
    if (kind.solid) {
      groups.Surface = ['tint', 'roughnessScale', 'metalness', 'anisotropy', 'normalScale', 'height', 'weathering']
      groups.Coat = ['clearcoat', 'coatRoughness', 'ior']
      groups.Wetness = ['wetness', 'wetDarkening', 'wetRoughness']
      if (kind.wet) groups.Wetness.push('puddles', 'rippleScale')
    }
    if (kind.glass) {
      groups.Glass = ['tint', 'transmission', 'ior', 'thickness', 'absorptionDistance', 'frost']
      if (!kind.solid) groups.Surface = ['roughnessScale', 'normalScale', 'weathering', 'wetness']
    }
    if (!groups[selected]) selected = Object.keys(groups)[0]
    tabs.replaceChildren()
    for (const title of Object.keys(groups)) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = title
      button.setAttribute('aria-pressed', String(selected === title))
      button.onclick = () => {
        selected = title
        for (const other of tabs.children) other.setAttribute('aria-pressed', String(other === button))
        controls(groups[title])
      }
      tabs.append(button)
    }
    controls(groups[selected])
  }
  select.onchange = () => {
    notice.hidden = true
    selected = ''
    refresh()
  }
  root.querySelector<HTMLButtonElement>('.load')!.onclick = () => preset.click()
  preset.onchange = async () => {
    const file = preset.files?.[0]
    if (!file) return
    preset.value = ''
    try {
      if (file.size > 65536) throw Error('Choose a single finish JSON file.')
      const settings = JSON.parse(await file.text())
      if (!host.isConnected) return
      if (!kinds.has(settings?.name)) throw Error('This world has no finish with that name.')
      // A preset is a complete snapshot. Clear any omitted overrides in
      // the same validated update so a bad file can never partially apply.
      const defaults = Object.fromEntries(Object.keys(finishRanges).map(key => [key, undefined]))
      r.finishes.set(settings.name, { ...defaults, ...settings })
      select.value = settings.name
      notice.hidden = true
      refresh()
    } catch (error) {
      notice.textContent =
        error instanceof SyntaxError
          ? 'Choose a valid JSON file.'
          : String(error instanceof Error ? error.message : error)
      notice.hidden = false
    }
  }
  root.querySelector<HTMLButtonElement>('.reset')!.onclick = () => {
    notice.hidden = true
    r.finishes.reset(select.value)
    refresh()
  }
  root.querySelector<HTMLButtonElement>('.save')!.onclick = () => {
    const blob = new Blob([JSON.stringify(r.finishes.get(select.value), null, 2) + '\n'], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    download(url, 'finish-' + select.value.replace(/[^\w-]/g, '-') + '.json')
    setTimeout(() => URL.revokeObjectURL(url), 4000)
  }
  panel.onkeydown = e => {
    // A closed summary can retain focus. Let movement and shortcuts
    // through while keeping range and menu navigation inside the panel.
    if (!panel.open && !['Enter', ' '].includes(e.key)) return
    if (
      e.target instanceof HTMLSelectElement ||
      ['Escape', 'Enter', ' ', 'Tab', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key) ||
      e.key.startsWith('Arrow')
    )
      e.stopPropagation()
    if (e.key === 'Escape') {
      panel.open = false
      root.querySelector('summary')!.focus()
    }
  }
  panel.ontoggle = () => {
    if (!panel.open) return
    root.querySelector('summary span')!.textContent =
      (r.backend === 'webgpu' ? 'WebGPU' : 'WebGL 2') + ' · ' + r.output.toUpperCase()
    refresh()
  }
  if (select.length) {
    ;(options.parent ?? document.body).append(host)
    panel.open = options.open ?? false
  }
  return {
    element: host,
    get open() {
      return panel.open
    },
    set open(value: boolean) {
      panel.open = value
    },
    dispose: () => host.remove(),
  }
}
