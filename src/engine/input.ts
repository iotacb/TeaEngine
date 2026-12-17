import type { WalkInput } from './walk'
import { clamp } from './math'

export class ExplorerInput {
  private keys = new Set<string>()
  private drag?: { id: number; x: number; y: number }
  private stick?: { id: number; x: number; y: number; r: number }
  private axes = [0, 0]
  private angular = [0, 0]
  private lockedPointer = false
  private firstMotion = true
  private controller = new AbortController()
  private active = false
  private canvas: HTMLCanvasElement
  private pad: HTMLElement
  private knob: HTMLElement
  sensitivity = 1
  captureTab = true
  onAction?: (code: string) => void
  onRelease?: () => void
  onTouch?: () => void
  constructor(canvas: HTMLCanvasElement, pad: HTMLElement) {
    this.canvas = canvas
    this.pad = pad
    this.knob = pad.firstElementChild as HTMLElement
    const opts = { signal: this.controller.signal }
    const action = (code: string) => this.onAction?.(code)
    window.addEventListener(
      'keydown',
      e => {
        if (!this.active || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
        if (e.target instanceof HTMLElement && e.target.matches('input,select,textarea,[contenteditable=true]'))
          return
        if (e.target instanceof HTMLButtonElement && ['Space', 'Enter'].includes(e.code)) return
        if (
          ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code) ||
          (this.captureTab && e.code === 'Tab')
        )
          e.preventDefault()
        this.keys.add(e.code)
        if (!e.repeat) action(e.code)
      },
      opts,
    )
    window.addEventListener('keyup', e => this.keys.delete(e.code), opts)
    const interrupt = () => {
      this.reset()
      if (this.active) this.onRelease?.()
    }
    window.addEventListener('blur', interrupt, opts)
    window.addEventListener('pagehide', interrupt, opts)
    document.addEventListener('freeze', interrupt, opts)
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) interrupt()
      },
      opts,
    )
    document.addEventListener(
      'pointerlockchange',
      () => {
        this.resetLook()
        if (!document.pointerLockElement && this.active) this.onRelease?.()
        if (!this.active && this.locked) document.exitPointerLock()
      },
      opts,
    )
    document.addEventListener(
      'mousemove',
      e => {
        // Some browsers deliver only mouse events under pointer lock.
        if (this.active && this.locked && !this.lockedPointer) this.lockedMotion(e)
      },
      opts,
    )
    canvas.addEventListener('contextmenu', e => e.preventDefault(), opts)
    canvas.addEventListener(
      'pointerdown',
      e => {
        if (!this.active) return
        e.preventDefault()
        if (e.pointerType === 'mouse' && e.button === 2) {
          action('KeyC')
          return
        }
        if (e.pointerType === 'mouse' && this.locked) {
          action('Shutter')
          return
        }
        canvas.setPointerCapture(e.pointerId)
        const x = e.clientX,
          y = e.clientY
        if (e.pointerType !== 'mouse') this.onTouch?.()
        if (e.pointerType !== 'mouse' && x < canvas.clientWidth * 0.44 && !this.stick) {
          this.stick = { id: e.pointerId, x, y, r: clamp(canvas.clientHeight * 0.09, 36, 65) }
          this.pad.style.left = x + 'px'
          this.pad.style.top = y + 'px'
          this.pad.style.width = this.pad.style.height = this.stick.r * 2 + 'px'
          this.pad.hidden = false
        } else if (!this.drag) this.drag = { id: e.pointerId, x, y }
      },
      opts,
    )
    canvas.addEventListener(
      'pointermove',
      e => {
        if (!this.active) return
        if (this.locked) {
          if (e.pointerType !== 'mouse') return
          this.lockedPointer = true
          const samples = e.getCoalescedEvents?.()
          if (samples?.length) {
            for (const sample of samples) this.lockedMotion(sample)
          } else this.lockedMotion(e)
          return
        }
        const { stick, drag } = this
        if (stick?.id === e.pointerId) {
          const dx = e.clientX - stick.x,
            dy = e.clientY - stick.y
          const d = Math.max(stick.r, Math.hypot(dx, dy))
          this.axes = [dx / d, dy / d]
          this.knob.style.transform = 'translate(' + (dx / d) * stick.r + 'px,' + (dy / d) * stick.r + 'px)'
        } else if (drag?.id === e.pointerId) {
          const scale =
            e.pointerType === 'mouse'
              ? 0.0038
              : 2.78 / Math.max(400, Math.min(canvas.clientWidth, canvas.clientHeight))
          this.rotate(e.clientX - drag.x, e.clientY - drag.y, scale)
          drag.x = e.clientX
          drag.y = e.clientY
        }
      },
      opts,
    )
    const up = (e: PointerEvent) => {
      if (this.stick?.id === e.pointerId) this.resetPad()
      if (this.drag?.id === e.pointerId) this.drag = undefined
    }
    canvas.addEventListener('pointerup', up, opts)
    canvas.addEventListener('pointercancel', up, opts)
    canvas.addEventListener('lostpointercapture', up, opts)
    canvas.addEventListener(
      'wheel',
      e => {
        if (!this.active) return
        e.preventDefault()
        action(e.deltaY < 0 ? 'ZoomIn' : 'ZoomOut')
      },
      { ...opts, passive: false },
    )
  }
  /** Connect a gameplay button to an action or callback. Browsers can drop
   * compatibility clicks during a second touch or just after a fast drag.
   * Accept the finger release directly and consume its optional click. */
  bind(button: HTMLElement, action: string | (() => void)) {
    const trigger = typeof action === 'string' ? () => this.onAction?.(action) : action
    const opts = { signal: this.controller.signal }
    const held = new Set<number>()
    let touchUntil = 0
    button.addEventListener(
      'pointerdown',
      e => {
        if (e.pointerType === 'touch') {
          if (this.active) held.add(e.pointerId)
        } else touchUntil = 0
      },
      opts,
    )
    // WebKit can hit-test the synthetic click against a menu that the
    // release just opened. Cancel it at its original touch target.
    button.addEventListener(
      'touchend',
      e => {
        if (e.cancelable && performance.now() < touchUntil) e.preventDefault()
      },
      { ...opts, passive: false },
    )
    const cancel = (e: PointerEvent) => held.delete(e.pointerId)
    button.addEventListener('pointercancel', cancel, opts)
    button.addEventListener('lostpointercapture', cancel, opts)
    button.addEventListener(
      'pointerup',
      e => {
        if (!held.delete(e.pointerId)) return
        touchUntil = performance.now() + 700
        if (!this.active || button.matches(':disabled')) return
        const { left, right, top, bottom } = button.getBoundingClientRect()
        if (e.clientX >= left && e.clientX <= right && e.clientY >= top && e.clientY <= bottom) trigger()
      },
      opts,
    )
    button.addEventListener(
      'click',
      e => {
        // Keyboard, assistive technology and programmatic clicks have no tap count.
        if (e.detail && performance.now() < touchUntil) return
        if (this.active) trigger()
      },
      opts,
    )
  }
  private lockedMotion({ movementX: x, movementY: y }: MouseEvent) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || (!x && !y)) return
    // Lock acquisition and cursor recentering can report a screen-sized
    // displacement. Reject isolated warps before sensitivity is applied.
    // Check individual samples so a fast sweep can still span a full turn.
    const limit = this.firstMotion ? 80 : 256
    this.firstMotion = false
    if (Math.hypot(x, y) <= limit) this.rotate(x, y, 0.00205)
  }
  private rotate(x: number, y: number, scale: number) {
    this.angular[0] += x * this.sensitivity * scale
    this.angular[1] += y * this.sensitivity * scale
  }
  sample(dt: number): WalkInput & { dx: number; dy: number } {
    const down = (...keys: string[]) => (keys.some(k => this.keys.has(k)) ? 1 : 0)
    const dx = this.angular[0] + (down('ArrowRight') - down('ArrowLeft')) * dt * 1.55 * this.sensitivity
    const dy = this.angular[1] + (down('ArrowDown') - down('ArrowUp')) * dt * 1.31 * this.sensitivity
    this.angular = [0, 0]
    return {
      dx,
      dy,
      forward: down('KeyW') - down('KeyS') - this.axes[1],
      strafe: down('KeyD') - down('KeyA') + this.axes[0],
      run: !!down('ShiftLeft', 'ShiftRight') || Math.hypot(...this.axes) > 0.98,
    }
  }
  private resetPad() {
    this.axes = [0, 0]
    this.stick = undefined
    this.pad.hidden = true
    this.knob.style.transform = ''
  }
  private resetLook() {
    this.firstMotion = true
    this.lockedPointer = false
    this.drag = undefined
    this.angular = [0, 0]
  }
  reset() {
    this.keys.clear()
    this.resetLook()
    this.resetPad()
  }
  get locked() {
    return document.pointerLockElement === this.canvas
  }
  resume(lock: boolean) {
    this.reset()
    this.active = true
    if (lock && !this.locked && typeof this.canvas.requestPointerLock === 'function') {
      try {
        const result = this.canvas.requestPointerLock()
        result?.catch(() => {
          /* Sandboxed browsers can still drag to look. */
        })
      } catch {
        /* No permission for pointer lock. */
      }
    }
  }
  release() {
    this.active = false
    this.reset()
    if (this.locked) document.exitPointerLock()
  }
  dispose() {
    this.release()
    this.controller.abort()
  }
}
