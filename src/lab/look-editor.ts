import type { ExplorerInput, TeaRenderer, Look } from '../engine/index'
import { download } from '../engine/photos'
import { controls, readPreset } from './presets'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

export class LookEditor {
  private original = false
  private split = 0
  private readonly start: Look
  private edited: Look
  private readonly panel = el('editor')
  private readonly status = el('look-status')
  private readonly sliders = el('sliders')
  private readonly file = el<HTMLInputElement>('look-file')
  private readonly labels = new Map<keyof Look, [HTMLInputElement, HTMLOutputElement]>()
  private timer = 0

  constructor(
    private main: HTMLElement,
    private r: TeaRenderer,
    input: ExplorerInput,
    private move: (fraction: number) => void,
    world: string,
  ) {
    this.start = { ...r.look }
    this.edited = { ...this.start }
    input.bind(el('adjust'), () => this.open())
    input.bind(el('close-editor'), () => this.close())
    input.bind(el('preview-original'), () => this.preview(!this.original))
    input.bind(el('reset-look'), () => {
      this.edited = { ...this.start }
      this.preview(false)
      this.message('Restored the original look.')
    })
    input.bind(el('save-look'), () => {
      const data = JSON.stringify(this.edited, null, 2) + '\n'
      const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
      download(url, world + '-look.json')
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    })
    input.bind(el('load-look'), () => this.file.click())
    this.file.onchange = async () => {
      const file = this.file.files?.[0]
      this.file.value = ''
      if (!file) return
      try {
        if (file.size > 16384) throw Error('Use a preset smaller than 16 KB.')
        this.edited = readPreset(await file.text(), this.edited)
        this.preview(false)
        this.message('Preset loaded.')
      } catch (error) {
        this.message(
          error instanceof SyntaxError
            ? 'The preset needs valid JSON.'
            : error instanceof Error
              ? error.message
              : 'Could not open this preset.',
        )
      }
    }
    const tabs = Array.from(this.panel.querySelectorAll<HTMLButtonElement>('[data-group]'))
    for (const tab of tabs)
      input.bind(tab, () => {
        for (const other of tabs) other.setAttribute('aria-pressed', String(tab === other))
        for (const [key, [slider]] of this.labels)
          slider.parentElement!.hidden = controls[key][0] !== tab.dataset.group
        el('lab-weather').hidden = tab.dataset.group !== 'air'
        this.sliders.scrollTop = 0
      })
    for (const key of Object.keys(controls) as (keyof Look)[]) {
      const [group, name, low, high, step] = controls[key]
      const row = document.createElement('label')
      const slider = document.createElement('input')
      const value = document.createElement('output')
      slider.type = 'range'
      slider.id = 'look-' + key
      slider.min = String(low)
      slider.max = String(high)
      slider.step = String(step)
      slider.setAttribute('aria-label', name)
      value.htmlFor.add(slider.id)
      row.htmlFor = slider.id
      slider.oninput = () => {
        this.edited[key] = slider.valueAsNumber
        this.r.look[key] = this.edited[key]
        this.refresh(key)
      }
      slider.onchange = () => this.r.resetHistory()
      row.hidden = group !== 'light'
      row.append(name, value, slider)
      this.labels.set(key, [slider, value])
      this.sliders.append(row)
      this.refresh(key)
    }
    this.panel.onkeydown = e => {
      if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.repeat && ['Escape', 'KeyT', 'KeyO'].includes(e.code)) {
        e.preventDefault()
        this.handle(e.code)
      }
    }
  }
  private message(text: string) {
    clearTimeout(this.timer)
    this.status.textContent = text
    this.status.hidden = false
    this.timer = window.setTimeout(() => (this.status.hidden = true), 3200)
  }
  private refresh(key: keyof Look) {
    const [slider, label] = this.labels.get(key)!
    const value = this.r.look[key]
    slider.value = String(value)
    slider.disabled = this.original
    const decimals = Math.max(2, -Math.round(Math.log10(controls[key][4])))
    label.value = value.toFixed(decimals)
    label.classList.toggle('changed', this.start[key] !== value)
    slider.style.setProperty(
      '--amount',
      (100 * (value - Number(slider.min))) / (Number(slider.max) - Number(slider.min)) + '%',
    )
  }
  private preview(original: boolean) {
    this.original = original
    Object.assign(this.r.look, original ? this.start : this.edited)
    this.r.resetHistory()
    el('preview-original').setAttribute('aria-pressed', String(original))
    this.sliders.classList.toggle('original', original)
    for (const key of this.labels.keys()) this.refresh(key)
  }
  private open() {
    if (!this.panel.hidden) return
    this.split = this.r.divider
    this.move(0)
    this.panel.hidden = false
    this.main.classList.add('adjusting')
    el('adjust').setAttribute('aria-expanded', 'true')
    el('preview-original').focus({ preventScroll: true })
  }
  private close() {
    if (this.original) this.preview(false)
    this.panel.hidden = true
    this.status.hidden = true
    this.main.classList.remove('adjusting')
    this.move(this.split)
    el('adjust').setAttribute('aria-expanded', 'false')
    el('adjust').focus({ preventScroll: true })
  }
  handle(code: string) {
    if (code === 'KeyT') {
      if (this.panel.hidden) this.open()
      else this.close()
      return true
    }
    if (this.panel.hidden) return false
    if (code === 'Escape') this.close()
    if (code === 'KeyO') this.preview(!this.original)
    return code !== 'KeyF' && code !== 'KeyL'
  }
  dispose() {
    clearTimeout(this.timer)
  }
}
