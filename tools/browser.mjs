import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

if (existsSync('.work/browsers') && !process.env.PLAYWRIGHT_BROWSERS_PATH) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = resolve('.work/browsers')
}
const { chromium, webkit, devices } = await import('playwright')
export { devices }

export async function launch(apple = false) {
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  return apple
    ? webkit.launch({ headless: true })
    : chromium.launch({
        executablePath: process.env.CHROME_PATH || (existsSync(chrome) ? chrome : undefined),
        args: ['--enable-gpu', '--enable-unsafe-swiftshader'],
        headless: true,
      })
}

// Listen on each requested device so a game-provided error handler cannot
// accidentally hide validation errors from the browser checks.
export async function watchGraphics(page) {
  await page.addInitScript(forceGL => {
    if (forceGL) Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true })
    let errors = 0
    if (navigator.gpu && window.GPUAdapter) {
      const request = GPUAdapter.prototype.requestDevice
      GPUAdapter.prototype.requestDevice = async function (...options) {
        const device = await request.apply(this, options)
        device.addEventListener('uncapturederror', event => {
          ++errors
          console.error('WebGPU validation', event.error.message)
        })
        return device
      }
    }
    window.graphicsError = renderer =>
      renderer.backend === 'webgpu' ? errors + Number(renderer.lost) : renderer.gpu.getContext().getError()
  }, process.env.TEA_BACKEND === 'webgl2')
}
