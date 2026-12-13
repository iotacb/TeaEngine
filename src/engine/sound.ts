import { clamp } from './math'

export type Voice = {
  frequency: number
  end?: number
  level: number
  length: number
  attack?: number
  pan?: number
  delay?: number
  send?: number
}
/** An audio bus with a shared early-reflection / diffuse impulse response.
 * Create it from a user gesture to allow mobile Web Audio playback. */
export class SoundStage {
  readonly ctx: AudioContext | OfflineAudioContext
  readonly out: GainNode
  readonly wet: GainNode
  private readonly noise: AudioBuffer
  /** An optional offline audio graph and clock let a game score a replay
   * using the same footsteps, reverb and instruments as live playback. */
  constructor(offline?: { context: OfflineAudioContext; now: () => number }) {
    const ctx = (this.ctx = offline?.context ?? new AudioContext({ latencyHint: 'interactive' }))
    this.clock = offline?.now
    const out = (this.out = ctx.createGain())
    out.gain.value = 0.0001
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -11
    limiter.ratio.value = 5
    out.connect(limiter).connect(ctx.destination)
    const source = (this.noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate))
    const samples = source.getChannelData(0)
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
    const convolution = ctx.createConvolver()
    const impulse = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 2.15), ctx.sampleRate)
    for (let channel = 0; channel < 2; channel++) {
      const values = impulse.getChannelData(channel)
      let last = 0
      for (let i = 0; i < values.length; i++) {
        const t = i / ctx.sampleRate
        last = 0.56 * last + 0.44 * (Math.random() * 2 - 1)
        if (t > 0.029) values[i] = last * Math.exp(-3.01 * t) * Math.min(1, (t - 0.029) * 28)
      }
      for (const t of [0.032, 0.052, 0.061, 0.092, 0.147, 0.179])
        values[Math.floor((t + channel * 0.004) * ctx.sampleRate)] += 1.125 * Math.exp(-t * 3)
    }
    convolution.buffer = impulse
    this.wet = ctx.createGain()
    this.wet.gain.value = 0.67
    this.wet.connect(convolution).connect(out)
  }
  private readonly clock?: () => number
  get now() {
    return this.clock?.() ?? this.ctx.currentTime
  }
  volume(level: number) {
    this.out.gain.setTargetAtTime(clamp(level), this.now, 0.056)
  }
  private route(node: AudioNode, pan: number, send: number) {
    const panner = this.ctx.createStereoPanner()
    panner.pan.value = clamp(pan, -1, 1)
    node.connect(panner).connect(this.out)
    if (send > 0) {
      const gain = this.ctx.createGain()
      gain.gain.value = send
      panner.connect(gain).connect(this.wet)
    }
  }
  private shape(node: AudioNode, v: Voice) {
    const ctx = this.ctx,
      amp = ctx.createGain()
    const t = this.now + (v.delay ?? 0)
    amp.gain.setValueAtTime(0.00001, t)
    amp.gain.linearRampToValueAtTime(v.level, t + (v.attack ?? 0.003))
    amp.gain.exponentialRampToValueAtTime(0.00001, t + v.length)
    this.route(amp, v.pan ?? 0, v.send ?? 0.5)
    node.connect(amp)
    return t
  }
  note(v: Voice, type: OscillatorType = 'sine') {
    const osc = this.ctx.createOscillator()
    osc.type = type
    const t = this.shape(osc, v)
    osc.frequency.setValueAtTime(v.frequency, t)
    if (v.end) osc.frequency.exponentialRampToValueAtTime(v.end, t + v.length)
    osc.start(t)
    osc.stop(t + v.length + 0.01)
  }
  rustle(v: Voice, q = 0.75, type: BiquadFilterType = 'bandpass') {
    const n = this.ctx.createBufferSource(),
      bp = this.ctx.createBiquadFilter()
    n.buffer = this.noise
    // A long rumble may run past the end of the randomly offset buffer.
    n.loop = v.length > 1.29
    bp.type = type
    bp.Q.value = q
    n.connect(bp)
    const t = this.shape(bp, v)
    bp.frequency.setValueAtTime(v.frequency, t)
    if (v.end) bp.frequency.exponentialRampToValueAtTime(v.end, t + v.length)
    n.start(t, Math.random() * 1.7)
    n.stop(t + v.length + 0.01)
  }
  drone(hz: number, pan: number) {
    const source = this.ctx.createOscillator(),
      level = this.ctx.createGain()
    source.frequency.value = hz
    level.gain.value = 0
    source.connect(level)
    this.route(level, pan, 0.41)
    source.start()
    return level.gain
  }
  wind(hz: number, q: number, rate: number, pan: number) {
    const ctx = this.ctx,
      n = ctx.createBufferSource(),
      bp = ctx.createBiquadFilter(),
      amp = ctx.createGain()
    n.buffer = this.noise
    n.playbackRate.value = rate
    n.loop = true
    bp.type = 'bandpass'
    bp.frequency.value = hz
    bp.Q.value = q
    amp.gain.value = 0
    n.connect(bp).connect(amp)
    this.route(amp, pan, 0)
    n.start()
    return amp.gain
  }
  async dispose() {
    if ('close' in this.ctx) await this.ctx.close()
  }
}
