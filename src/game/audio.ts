/**
 * Procedural Web Audio synthesizer tailored for an antique brass & limestone observatory.
 * Warm metallic chimes, muted stone footsteps, ratcheting clockwork dial ticks,
 * low resonant shadow-freeze hums, and soft solar-heat tension.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;
  private volume = 0.65;
  private lastRatchetAt = 0;
  private lastHeatTickAt = 0;

  public configure(muted: boolean, volume: number): void {
    this.muted = muted;
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume * 0.6,
        this.ctx.currentTime,
        0.03,
      );
    }
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume * 0.6;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private getReady(): { ctx: AudioContext; out: GainNode } | null {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') {
      return null;
    }
    return { ctx: this.ctx, out: this.masterGain };
  }

  public playDialTick(): void {
    const now = performance.now();
    if (now - this.lastRatchetAt < 65) return;
    this.lastRatchetAt = now;

    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520 + Math.random() * 45, t);
    osc.frequency.exponentialRampToValueAtTime(160, t + 0.028);

    gain.gain.setValueAtTime(0.08, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.035);

    osc.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc.stop(t + 0.04);
  }

  public playStep(inShadow: boolean): void {
    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const base = inShadow ? 135 : 175;
    osc.frequency.setValueAtTime(base + Math.random() * 25, t);
    osc.frequency.exponentialRampToValueAtTime(62, t + 0.045);

    gain.gain.setValueAtTime(0.045, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

    osc.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  public playDash(inShadow: boolean): void {
    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    // Filtered noise burst for airy cloak/dash whoosh
    const bufferSize = Math.floor(ctx.sampleRate * 0.14);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(inShadow ? 900 : 1400, t);
    filter.frequency.exponentialRampToValueAtTime(320, t + 0.14);
    filter.Q.value = 1.6;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.22, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(t);
  }

  public playChime(index = 0): void {
    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    // Pentatonic luminous bell chord (D5, F#5, A5, B5, D6)
    const freqs = [587.33, 739.99, 880.0, 987.77, 1174.66];
    const root = freqs[index % freqs.length];

    [1, 2, 3.01].forEach((mult, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(root * mult, t);

      const peak = i === 0 ? 0.24 : i === 1 ? 0.08 : 0.04;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(peak, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + (i === 0 ? 0.95 : 0.55));

      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 1.0);
    });
  }

  public playStarMote(): void {
    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    [880, 1318.5].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t + i * 0.055);
      gain.gain.setValueAtTime(0.001, t + i * 0.055);
      gain.gain.linearRampToValueAtTime(0.14, t + i * 0.055 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.055 + 0.42);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t + i * 0.055);
      osc.stop(t + i * 0.055 + 0.45);
    });
  }

  public playGateOpen(): void {
    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    // Deep resonant bronze chord
    [146.83, 220.0, 293.66, 440.0].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i < 2 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, t + i * 0.045);
      gain.gain.setValueAtTime(0.001, t + i * 0.045);
      gain.gain.linearRampToValueAtTime(0.16, t + i * 0.045 + 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 1.45);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t + i * 0.045);
      osc.stop(t + 1.5);
    });
  }

  public playSentinelFreeze(): void {
    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(340, t);
    osc.frequency.exponentialRampToValueAtTime(84, t + 0.28);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1100, t);
    filter.frequency.exponentialRampToValueAtTime(220, t + 0.28);

    gain.gain.setValueAtTime(0.16, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc.stop(t + 0.32);
  }

  public playSentinelWake(): void {
    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(390, t + 0.22);

    gain.gain.setValueAtTime(0.11, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);

    osc.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc.stop(t + 0.27);
  }

  public playHeatWarning(heat: number): void {
    const now = performance.now();
    const interval = Math.max(120, 420 - heat * 290);
    if (now - this.lastHeatTickAt < interval) return;
    this.lastHeatTickAt = now;

    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420 + heat * 260, t);
    gain.gain.setValueAtTime(0.045 * heat, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);

    osc.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc.stop(t + 0.07);
  }

  public playPlinthSlide(): void {
    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(88, t);
    osc.frequency.linearRampToValueAtTime(70, t + 0.09);

    gain.gain.setValueAtTime(0.065, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);

    osc.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  public playFail(): void {
    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    [261.63, 207.65, 146.83].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t + i * 0.06);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 640;

      gain.gain.setValueAtTime(0.11, t + i * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.06 + 0.45);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      osc.start(t + i * 0.06);
      osc.stop(t + i * 0.06 + 0.48);
    });
  }

  public playStageClear(): void {
    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    const notes = [293.66, 369.99, 440.0, 587.33, 739.99];
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i % 2 === 0 ? 'triangle' : 'sine';
      const at = t + i * 0.075;
      osc.frequency.setValueAtTime(f, at);
      gain.gain.setValueAtTime(0.001, at);
      gain.gain.linearRampToValueAtTime(0.17, at + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0008, at + 1.15);

      osc.connect(gain);
      gain.connect(out);
      osc.start(at);
      osc.stop(at + 1.2);
    });
  }

  public playMirrorRotate(): void {
    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    [420, 680].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, t + i * 0.03);
      osc.frequency.exponentialRampToValueAtTime(f * 1.18, t + i * 0.03 + 0.09);
      gain.gain.setValueAtTime(0.001, t + i * 0.03);
      gain.gain.linearRampToValueAtTime(i === 0 ? 0.1 : 0.06, t + i * 0.03 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.03 + 0.12);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t + i * 0.03);
      osc.stop(t + i * 0.03 + 0.14);
    });
  }

  public playPlateToggle(opened: boolean): void {
    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    const freqs = opened ? [246.94, 369.99, 493.88] : [329.63, 246.94];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t + i * 0.04);
      gain.gain.setValueAtTime(0.001, t + i * 0.04);
      gain.gain.linearRampToValueAtTime(0.09, t + i * 0.04 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.04 + 0.28);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t + i * 0.04);
      osc.stop(t + i * 0.04 + 0.3);
    });
  }

  public playSolarFlare(): void {
    const r = this.getReady();
    if (!r) return;
    const { ctx, out } = r;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(110, t);
    osc.frequency.exponentialRampToValueAtTime(360, t + 0.18);
    osc.frequency.exponentialRampToValueAtTime(92, t + 0.72);

    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(523.25, t);
    osc2.frequency.exponentialRampToValueAtTime(220, t + 0.65);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1900, t);
    filter.frequency.exponentialRampToValueAtTime(380, t + 0.72);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.18, t + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.75);

    osc.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    osc.start(t);
    osc2.start(t);
    osc.stop(t + 0.78);
    osc2.stop(t + 0.78);
  }
}
