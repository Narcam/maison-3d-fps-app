// =========================================================================
// SoundEngine — 100% procedural Web Audio API synthesizer (zero external files)
// Synthesizes subtle footsteps and distinct door/bay/garage/gate SFX.
// Volume and mute state persist in localStorage.
// =========================================================================

const STORAGE_VOLUME_KEY = 'maison3d_audio_volume';
const STORAGE_MUTED_KEY = 'maison3d_audio_muted';
const STORAGE_MUSIC_MUTED_KEY = 'maison3d_music_muted';
const DEFAULT_VOLUME = 0.6;
const ZOMBIE_MUSIC_STEP_S = 60 / 118 / 2; // 8th-note grid at ~118 BPM
const ZOMBIE_MUSIC_GAIN = 0.24;
const VISIT_MUSIC_STEP_S = 60 / 68 / 2; // Gentle 8th-note grid at ~68 BPM
const VISIT_MUSIC_GAIN = 0.18;

// 8-bar (64-step) calm warm chord progression for Visit Mode (Cmaj7 / Am9 / Fmaj7 / G6 / Em7 / Am7 / Dm9 / G9sus4)
const VISIT_CHORDS_HZ: ReadonlyArray<readonly number[]> = [
  [261.63, 329.63, 392.0, 493.88], // Cmaj7
  [220.0, 261.63, 329.63, 493.88], // Am9
  [174.61, 220.0, 261.63, 329.63], // Fmaj7
  [196.0, 246.94, 293.66, 329.63], // G6
  [164.81, 246.94, 293.66, 392.0], // Em7
  [220.0, 261.63, 329.63, 392.0],  // Am7
  [146.83, 220.0, 261.63, 329.63], // Dm9
  [196.0, 261.63, 293.66, 392.0],  // G9sus4
];

const VISIT_BASS_HZ: readonly number[] = [
  130.81, 110.0, 87.31, 98.0,
  82.41, 110.0, 73.42, 98.0,
];

// Sparse delicate arpeggio melody (64 steps, 8 steps per bar)
const VISIT_ARP_HZ: readonly number[] = [
  // Cmaj7
  523.25, 0, 659.25, 0, 587.33, 0, 493.88, 0,
  // Am9
  493.88, 0, 523.25, 0, 659.25, 0, 0, 0,
  // Fmaj7
  523.25, 0, 440.0, 0, 523.25, 0, 659.25, 0,
  // G6
  587.33, 0, 493.88, 0, 392.0, 0, 0, 0,
  // Em7
  493.88, 0, 587.33, 0, 783.99, 0, 659.25, 0,
  // Am7
  659.25, 0, 523.25, 0, 440.0, 0, 0, 0,
  // Dm9
  523.25, 0, 659.25, 0, 587.33, 0, 440.0, 0,
  // G9sus4
  493.88, 0, 523.25, 0, 587.33, 0, 0, 0,
];

// 64-step (Motif A + Motif B) D harmonic minor spooky-playful zombie loop
const BASS_LINE_HZ: readonly number[] = [
  // Motif A (steps 0-31): bouncy pizzicato bass
  146.83, 0, 174.61, 0, 164.81, 0, 138.59, 0,
  146.83, 0, 220.0, 0, 207.65, 196.0, 174.61, 0,
  116.54, 0, 146.83, 0, 110.0, 0, 138.59, 0,
  146.83, 0, 110.0, 0, 146.83, 0, 138.59, 0,
  // Motif B (steps 32-63): playful chromatic creep & turnaround
  146.83, 0, 164.81, 0, 174.61, 0, 185.0, 0,
  196.0, 0, 174.61, 0, 164.81, 0, 146.83, 0,
  116.54, 0, 110.0, 0, 103.83, 0, 110.0, 0,
  138.59, 0, 146.83, 0, 110.0, 0, 138.59, 0,
];

// Quirky off-beat organ / harpsichord stabs (64 steps)
const ORGAN_STABS_HZ: ReadonlyArray<readonly number[] | null> = [
  // A
  null, [293.66, 349.23, 440.0], null, null,
  null, [277.18, 329.63, 415.3], null, [293.66, 349.23],
  null, [233.08, 293.66, 349.23], null, null,
  null, [220.0, 277.18, 329.63], null, [233.08, 293.66],
  // A'
  null, [293.66, 349.23, 440.0], null, null,
  null, [261.63, 311.13, 392.0], null, [293.66, 349.23],
  null, [233.08, 293.66, 349.23], null, null,
  null, [220.0, 277.18, 329.63], null, null,
  // B (diminished quirky chords)
  null, [293.66, 349.23, 415.3], null, [293.66, 349.23],
  null, [261.63, 329.63, 392.0], null, null,
  null, [233.08, 277.18, 349.23], null, [233.08, 293.66],
  null, [220.0, 277.18, 329.63], null, [277.18, 349.23],
  // B' turnaround
  null, [293.66, 349.23, 440.0], null, null,
  null, [233.08, 293.66, 349.23], null, [220.0, 277.18, 329.63],
  null, [277.18, 329.63, 415.3], null, null,
  null, [293.66, 349.23, 440.0], null, null,
];

// Mischievous staccato melody line (64 steps)
const MELODY_LINE_HZ: readonly number[] = [
  // Motif A
  0, 0, 587.33, 0, 698.46, 659.25, 587.33, 0,
  554.37, 0, 587.33, 0, 0, 0, 440.0, 0,
  466.16, 0, 587.33, 0, 554.37, 523.25, 440.0, 0,
  587.33, 0, 0, 0, 0, 0, 0, 0,
  // Motif B
  698.46, 659.25, 587.33, 0, 783.99, 0, 698.46, 0,
  659.25, 0, 587.33, 554.37, 587.33, 0, 0, 0,
  466.16, 440.0, 415.3, 0, 440.0, 0, 554.37, 0,
  587.33, 0, 698.46, 0, 587.33, 0, 0, 0,
];

const THEREMIN_CUES: Readonly<Record<number, { fromHz: number; toHz: number; dur: number }>> = {
  0: { fromHz: 587.33, toHz: 698.46, dur: 0.72 },
  12: { fromHz: 659.25, toHz: 554.37, dur: 0.65 },
  24: { fromHz: 698.46, toHz: 466.16, dur: 0.85 },
  32: { fromHz: 554.37, toHz: 880.0, dur: 0.8 },
  44: { fromHz: 830.61, toHz: 587.33, dur: 0.75 },
  56: { fromHz: 554.37, toHz: 587.33, dur: 0.92 },
};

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
  private musicGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private volume: number;
  private muted: boolean;
  private musicMuted: boolean;
  private stepParity = 0;
  private activeMusicTrack: 'none' | 'zombie' | 'visit' = 'none';
  private musicTimer: number | null = null;
  private musicStep = 0;
  private musicNextTime = 0;
  private visitMusicTimer: number | null = null;
  private visitMusicStep = 0;
  private visitMusicNextTime = 0;
  private chainsawOsc: OscillatorNode | null = null;
  private chainsawSubOsc: OscillatorNode | null = null;
  private chainsawGain: GainNode | null = null;
  private chainsawActive = false;

  constructor() {
    const savedVol = readStorage(STORAGE_VOLUME_KEY);
    const parsedVol = savedVol !== null ? Number.parseFloat(savedVol) : DEFAULT_VOLUME;
    this.volume = Number.isFinite(parsedVol) ? Math.min(1, Math.max(0, parsedVol)) : DEFAULT_VOLUME;
    this.muted = readStorage(STORAGE_MUTED_KEY) === '1';
    this.musicMuted = readStorage(STORAGE_MUSIC_MUTED_KEY) === '1';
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
        this.musicGain = this.ctx.createGain();
        this.musicGain.gain.value = this.getActiveMusicGainValue();
        this.musicGain.connect(this.masterGain);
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

  public isMusicMuted(): boolean {
    return this.musicMuted;
  }

  private getActiveMusicGainValue(): number {
    if (this.musicMuted || this.activeMusicTrack === 'none') return 0;
    return this.activeMusicTrack === 'visit' ? VISIT_MUSIC_GAIN : ZOMBIE_MUSIC_GAIN;
  }

  public setMusicMuted(muted: boolean): void {
    this.musicMuted = muted;
    writeStorage(STORAGE_MUSIC_MUTED_KEY, muted ? '1' : '0');
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(
        this.getActiveMusicGainValue(),
        this.ctx.currentTime,
        0.04
      );
    }
  }

  public toggleMusicMute(): boolean {
    this.setMusicMuted(!this.musicMuted);
    return this.musicMuted;
  }

  public startZombieMusic(): void {
    this.stopVisitMusic();
    this.unlock();
    if (!this.ctx || !this.musicGain) return;
    this.activeMusicTrack = 'zombie';
    this.musicGain.gain.setTargetAtTime(
      this.getActiveMusicGainValue(),
      this.ctx.currentTime,
      0.05
    );
    if (this.musicTimer !== null) return;

    this.musicNextTime = this.ctx.currentTime + 0.05;
    this.musicTimer = window.setInterval(() => {
      this.scheduleZombieMusicTick();
    }, 120);
  }

  public pauseZombieMusic(): void {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    if (this.activeMusicTrack === 'zombie') {
      this.activeMusicTrack = 'none';
      if (this.musicGain && this.ctx) {
        this.musicGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      }
    }
  }

  public stopZombieMusic(): void {
    this.pauseZombieMusic();
    this.musicStep = 0;
  }

  public startVisitMusic(): void {
    this.stopZombieMusic();
    this.unlock();
    if (!this.ctx || !this.musicGain) return;
    this.activeMusicTrack = 'visit';
    this.musicGain.gain.setTargetAtTime(
      this.getActiveMusicGainValue(),
      this.ctx.currentTime,
      0.12
    );
    if (this.visitMusicTimer !== null) return;

    this.visitMusicNextTime = this.ctx.currentTime + 0.08;
    this.visitMusicTimer = window.setInterval(() => {
      this.scheduleVisitMusicTick();
    }, 140);
  }

  public pauseVisitMusic(): void {
    if (this.visitMusicTimer !== null) {
      window.clearInterval(this.visitMusicTimer);
      this.visitMusicTimer = null;
    }
    if (this.activeMusicTrack === 'visit') {
      this.activeMusicTrack = 'none';
      if (this.musicGain && this.ctx) {
        this.musicGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      }
    }
  }

  public stopVisitMusic(): void {
    this.pauseVisitMusic();
    this.visitMusicStep = 0;
  }

  private scheduleVisitMusicTick(): void {
    if (!this.ctx || !this.musicGain) return;
    const lookahead = 0.55;
    while (this.visitMusicNextTime < this.ctx.currentTime + lookahead) {
      const step = this.visitMusicStep % VISIT_ARP_HZ.length;
      const t = this.visitMusicNextTime;
      const bar = Math.floor(step / 8);

      // Trigger warm pad + soft bass at the start of each bar
      if (step % 8 === 0) {
        const chord = VISIT_CHORDS_HZ[bar % VISIT_CHORDS_HZ.length];
        if (chord) {
          this.playVisitPad(chord, VISIT_MUSIC_STEP_S * 8, t);
        }
        const bassHz = VISIT_BASS_HZ[bar % VISIT_BASS_HZ.length] ?? 0;
        if (bassHz > 0) {
          this.playVisitBass(bassHz, VISIT_MUSIC_STEP_S * 7.5, t);
        }
      }

      // Sparse delicate arpeggio chime
      const arpHz = VISIT_ARP_HZ[step] ?? 0;
      if (arpHz > 0) {
        this.playVisitArp(arpHz, VISIT_MUSIC_STEP_S * 3.8, t);
      }

      this.visitMusicStep++;
      this.visitMusicNextTime += VISIT_MUSIC_STEP_S;
    }
  }

  private playVisitPad(freqs: readonly number[], dur: number, startTime: number): void {
    if (!this.ctx || !this.musicGain) return;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(760, startTime);
    filter.Q.value = 0.5;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.11, startTime + dur * 0.25);
    gain.gain.linearRampToValueAtTime(0.085, startTime + dur * 0.72);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.45);

    filter.connect(gain);
    gain.connect(this.musicGain);

    for (const freq of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, startTime);
      osc.connect(filter);
      osc.start(startTime);
      osc.stop(startTime + dur + 0.5);
    }
  }

  private playVisitBass(freq: number, dur: number, startTime: number): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(340, startTime);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.14, startTime + 0.22);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.25);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.3);
  }

  private playVisitArp(freq: number, dur: number, startTime: number): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400, startTime);
    filter.frequency.exponentialRampToValueAtTime(620, startTime + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.075, startTime + 0.045);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.12);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.16);
  }

  private scheduleZombieMusicTick(): void {
    if (!this.ctx || !this.musicGain) return;
    const lookahead = 0.28;
    while (this.musicNextTime < this.ctx.currentTime + lookahead) {
      const step = this.musicStep % BASS_LINE_HZ.length;
      const t = this.musicNextTime;

      // 1. Bouncy pizzicato bass in D harmonic minor
      const bassHz = BASS_LINE_HZ[step] ?? 0;
      if (bassHz > 0) {
        this.playBassPizzicato(bassHz, t);
      }

      // 2. Quirky off-beat organ / harpsichord stabs
      const stab = ORGAN_STABS_HZ[step % ORGAN_STABS_HZ.length];
      if (stab) {
        this.playOrganStab(stab, t);
      }

      // 3. Mischievous staccato melody line (Motif A + Motif B)
      const melHz = MELODY_LINE_HZ[step] ?? 0;
      if (melHz > 0) {
        this.playMelodyNote(melHz, t);
      }

      // 4. Playful spooky theremin glissando responses
      const cue = THEREMIN_CUES[step];
      if (cue) {
        this.playThereminGliss(cue.fromHz, cue.toHz, cue.dur, t);
      }

      // 5. Light quirky percussion (woodblock & shaker)
      const beatMod = step % 8;
      if (beatMod === 0 || beatMod === 4 || (step >= 32 && beatMod === 6)) {
        this.playWoodblock(beatMod === 0, t);
      }
      if (step % 2 === 1) {
        this.playShaker(t);
      }

      this.musicStep++;
      this.musicNextTime += ZOMBIE_MUSIC_STEP_S;
    }
  }

  private playMelodyNote(freq: number, startTime: number): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, startTime);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1650, startTime);
    filter.frequency.exponentialRampToValueAtTime(620, startTime + 0.14);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(0.095, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.16);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(startTime);
    osc.stop(startTime + 0.17);
  }

  private playWoodblock(accent: boolean, startTime: number): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const base = accent ? 920 : 760;
    osc.frequency.setValueAtTime(base, startTime);
    osc.frequency.exponentialRampToValueAtTime(base * 0.62, startTime + 0.045);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(accent ? 0.11 : 0.07, startTime + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.055);

    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(startTime);
    osc.stop(startTime + 0.06);
  }

  private playShaker(startTime: number): void {
    if (!this.ctx || !this.musicGain || !this.noiseBuffer) return;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(5500, startTime);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(0.04, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.048);

    noise.connect(hp);
    hp.connect(gain);
    gain.connect(this.musicGain);
    noise.start(startTime);
    noise.stop(startTime + 0.055);
  }

  private playBassPizzicato(freq: number, startTime: number): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.96, startTime + 0.16);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(720, startTime);
    filter.frequency.exponentialRampToValueAtTime(220, startTime + 0.18);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(0.45, startTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.21);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(startTime);
    osc.stop(startTime + 0.22);
  }

  private playOrganStab(freqs: readonly number[], startTime: number): void {
    if (!this.ctx || !this.musicGain) return;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(0.11, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.16);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(980, startTime);
    filter.Q.value = 1.1;

    filter.connect(gain);
    gain.connect(this.musicGain);

    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      // Slight cheeky detune for a rickety Halloween organ feel
      osc.frequency.setValueAtTime(f * 1.004, startTime);
      osc.connect(filter);
      osc.start(startTime);
      osc.stop(startTime + 0.18);
    }
  }

  private playThereminGliss(
    fromHz: number,
    toHz: number,
    dur: number,
    startTime: number
  ): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(fromHz, startTime);
    osc.frequency.exponentialRampToValueAtTime(toHz, startTime + dur);

    const lfo = this.ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(6.2, startTime);
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.setValueAtTime(10, startTime);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.085, startTime + 0.1);
    gain.gain.linearRampToValueAtTime(0.05, startTime + dur * 0.72);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.08);

    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(startTime);
    lfo.start(startTime);
    osc.stop(startTime + dur + 0.1);
    lfo.stop(startTime + dur + 0.1);
  }

  public playFlashlightClick(on: boolean): void {
    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(on ? 1500 : 1050, now);
    osc.frequency.exponentialRampToValueAtTime(on ? 620 : 420, now + 0.025);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.11, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.036);
  }

  public playPlayerHit(): void {
    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    const now = this.ctx.currentTime;

    // Low impact punch
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(150, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.18);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.28, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);

    // Quick scrape burst
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 680;
    bp.Q.value = 1.4;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.exponentialRampToValueAtTime(0.18, now + 0.008);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.16);
  }

  public playZombieGroan(
    distanceMeters: number,
    pan: number,
    variant: number,
    muffled = false
  ): void {
    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain) return;
    const maxDist = 18;
    if (distanceMeters > maxDist) return;
    const distGain = Math.pow(Math.max(0, 1 - distanceMeters / maxDist), 1.6);
    if (distGain < 0.03) return;

    const now = this.ctx.currentTime;
    const baseHz = 76 + (variant % 5) * 9;
    const dur = 0.42 + (variant % 3) * 0.11;

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(baseHz * 1.12, now);
    osc.frequency.linearRampToValueAtTime(baseHz * 0.88, now + dur);

    const lfo = this.ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(5.2 + (variant % 3), now);
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.setValueAtTime(6.5, now);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const f1 = this.ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.setValueAtTime(290 + (variant % 4) * 45, now);
    f1.Q.value = 3.0;

    const f2 = this.ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.setValueAtTime(760 + (variant % 3) * 60, now);
    f2.Q.value = 2.5;

    const peakGain = (muffled ? 0.16 : 0.22) * distGain;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(f1);
    osc.connect(f2);
    f1.connect(gain);
    f2.connect(gain);

    // Low-pass muffling when heard through a closed door
    let outNode: AudioNode = gain;
    if (muffled) {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(360, now);
      lp.Q.value = 0.85;
      gain.connect(lp);
      outNode = lp;
    }

    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.min(1, Math.max(-1, pan)), now);
      outNode.connect(panner);
      panner.connect(this.masterGain);
    } else {
      outNode.connect(this.masterGain);
    }

    osc.start(now);
    lfo.start(now);
    osc.stop(now + dur + 0.04);
    lfo.stop(now + dur + 0.04);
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

  public playKnifeSlash(): void {
    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1600, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.14);
    filter.Q.value = 1.6;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.17);
  }

  public playPistolShot(): void {
    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    const now = this.ctx.currentTime;

    // Crisp crack noise
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1450, now);
    bp.frequency.exponentialRampToValueAtTime(380, now + 0.12);
    bp.Q.value = 0.7;

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.exponentialRampToValueAtTime(0.38, now + 0.004);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.16);

    // Dry punch oscillator
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.08);
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.0001, now);
    oGain.gain.exponentialRampToValueAtTime(0.28, now + 0.003);
    oGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    osc.connect(oGain);
    oGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playShotgunBlast(): void {
    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    const now = this.ctx.currentTime;

    // Wide heavy blast noise
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2200, now);
    lp.frequency.exponentialRampToValueAtTime(240, now + 0.34);
    lp.Q.value = 0.6;

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, now);
    nGain.gain.exponentialRampToValueAtTime(0.5, now + 0.006);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);

    noise.connect(lp);
    lp.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.4);

    // Deep sub boom
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.24);
    const subLp = this.ctx.createBiquadFilter();
    subLp.type = 'lowpass';
    subLp.frequency.value = 260;
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.0001, now);
    oGain.gain.exponentialRampToValueAtTime(0.36, now + 0.005);
    oGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

    osc.connect(subLp);
    subLp.connect(oGain);
    oGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  public setChainsawActive(active: boolean): void {
    if (this.chainsawActive === active) return;
    this.chainsawActive = active;

    if (!active) {
      if (this.chainsawGain && this.ctx) {
        this.chainsawGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.04);
      }
      const osc = this.chainsawOsc;
      const sub = this.chainsawSubOsc;
      const gain = this.chainsawGain;
      this.chainsawOsc = null;
      this.chainsawSubOsc = null;
      this.chainsawGain = null;
      if (osc && sub && this.ctx) {
        const stopAt = this.ctx.currentTime + 0.09;
        try {
          osc.stop(stopAt);
          sub.stop(stopAt);
        } catch {
          // Ignore already stopped oscillators.
        }
        window.setTimeout(() => {
          try {
            osc.disconnect();
            sub.disconnect();
            gain?.disconnect();
          } catch {
            // Ignore disconnect errors.
          }
        }, 140);
      }
      return;
    }

    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.04);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340;
    filter.Q.value = 1.2;

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(92, now);

    const sub = this.ctx.createOscillator();
    sub.type = 'square';
    sub.frequency.setValueAtTime(46, now);

    osc.connect(filter);
    sub.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    sub.start(now);

    this.chainsawOsc = osc;
    this.chainsawSubOsc = sub;
    this.chainsawGain = gain;
  }

  public playZombieHit(): void {
    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    const now = this.ctx.currentTime;

    // Wet viscous squelch
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(520, now);
    bp.frequency.exponentialRampToValueAtTime(1180, now + 0.06);
    bp.frequency.exponentialRampToValueAtTime(280, now + 0.14);
    bp.Q.value = 2.8;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.24, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);

    noise.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.17);
  }

  public playZombieDeath(): void {
    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(46, now + 0.48);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(140, now + 0.48);
    filter.Q.value = 2.2;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.26, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.55);
  }

  public playWeaponPickup(): void {
    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const freqs = [523.25, 659.25, 880.0];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.055;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.16, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.18);
    });
  }

  public playMedkitHeal(): void {
    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const freqs = [523.25, 659.25, 783.99, 1046.5];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.065;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.14, t + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.30);
    });
  }

  public playVictoryFanfare(): void {
    if (this.muted || this.volume <= 0.001 || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes: Array<{ freq: number; offset: number; dur: number }> = [
      { freq: 523.25, offset: 0.0, dur: 0.18 },
      { freq: 659.25, offset: 0.14, dur: 0.18 },
      { freq: 783.99, offset: 0.28, dur: 0.18 },
      { freq: 1046.5, offset: 0.44, dur: 0.65 },
      { freq: 783.99, offset: 0.44, dur: 0.65 },
      { freq: 659.25, offset: 0.44, dur: 0.65 },
    ];
    for (const n of notes) {
      const t = now + n.offset;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n.freq, t);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + n.dur);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + n.dur + 0.04);
    }
  }

  public dispose(): void {
    this.setChainsawActive(false);
    this.stopZombieMusic();
    this.stopVisitMusic();
    if (this.ctx) {
      void this.ctx.close().catch(() => {
        // Ignore close errors.
      });
      this.ctx = null;
      this.masterGain = null;
      this.musicGain = null;
      this.noiseBuffer = null;
    }
  }
}
