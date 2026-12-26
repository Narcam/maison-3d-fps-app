// =========================================================================
// SoundEngine — 100% procedural Web Audio API synthesizer (zero external files)
// Synthesizes subtle footsteps and distinct door/bay/garage/gate SFX.
// Volume and mute state persist in localStorage.
// =========================================================================

const STORAGE_VOLUME_KEY = 'maison3d_audio_volume';
const STORAGE_MUTED_KEY = 'maison3d_audio_muted';
const DEFAULT_VOLUME = 0.6;

function readStorage(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or sandbox errors.
  }
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private volume: number;
  private muted: boolean;
  private stepParity = 0;

  constructor() {
    const savedVol = readStorage(STORAGE_VOLUME_KEY);
    const parsedVol = savedVol !== null ? Number.parseFloat(savedVol) : DEFAULT_VOLUME;
    this.volume = Number.isFinite(parsedVol) ? Math.min(1, Math.max(0, parsedVol)) : DEFAULT_VOLUME;
    this.muted = readStorage(STORAGE_MUTED_KEY) === '1';
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtor = window.AudioContext;
      if (!AudioCtor) return;
      try {
        this.ctx = new AudioCtor();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : this.volume;
        this.masterGain.connect(this.ctx.destination);
        this.noiseBuffer = this.createNoiseBuffer(this.ctx, 0.8);
      } catch {
        this.ctx = null;
        this.masterGain = null;
        return;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        // Browser may block autoplay before gesture.
      });
    }
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 9187;
    for (let i = 0; i < length; i++) {
      seed = (seed * 16807) % 2147483647;
      data[i] = (seed / 2147483647) * 2 - 1;
    }
    return buffer;
  }

  public getVolume(): number {
    return this.volume;
  }

  public setVolume(value: number): void {
    this.volume = Math.min(1, Math.max(0, value));
    writeStorage(STORAGE_VOLUME_KEY, this.volume.toFixed(2));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.015);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    writeStorage(STORAGE_MUTED_KEY, muted ? '1' : '0');
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.015);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public playFootstep(sprinting: boolean): void {
    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    const now = this.ctx.currentTime;
    const parity = this.stepParity % 2 === 0 ? 1 : 1.12;
    this.stepParity++;

    // Soft filtered noise burst
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime((sprinting ? 480 : 340) * parity, now);
    filter.Q.value = 0.8;

    const gain = this.ctx.createGain();
    const peak = sprinting ? 0.14 : 0.085;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.095);

    // Subtle low thud
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime((sprinting ? 95 : 80) * parity, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.065);

    const thudGain = this.ctx.createGain();
    thudGain.gain.setValueAtTime(sprinting ? 0.1 : 0.06, now);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);

    osc.connect(thudGain);
    thudGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  public playDoorSound(doorType: string, opening: boolean): void {
    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    const now = this.ctx.currentTime;

    if (doorType === 'french_door') {
      // Smooth aluminum rail sliding swoosh
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(opening ? 650 : 900, now);
      filter.frequency.linearRampToValueAtTime(opening ? 1050 : 520, now + 0.34);
      filter.Q.value = 3.2;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.4);
      return;
    }

    if (doorType === 'porte_garage') {
      // Low metallic rumble sweep
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(opening ? 58 : 88, now);
      osc.frequency.linearRampToValueAtTime(opening ? 96 : 52, now + 0.45);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 260;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.12, now + 0.06);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.52);
      return;
    }

    if (doorType === 'portail_fer_noir') {
      // Subtle iron creak + soft clack
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(opening ? 290 : 350, now);
      osc.frequency.linearRampToValueAtTime(opening ? 410 : 240, now + 0.28);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.09, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.36);
      return;
    }

    // Wooden door / closet door latch click + gentle knock
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(opening ? 520 : 360, now);
    osc.frequency.exponentialRampToValueAtTime(opening ? 190 : 120, now + 0.05);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 900;
    filter.Q.value = 1.6;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.14, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => {
        // Ignore close errors.
      });
      this.ctx = null;
      this.masterGain = null;
      this.noiseBuffer = null;
    }
  }
}
