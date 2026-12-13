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
