/**
 * Lightweight zero-asset Web Audio API synthesizer for playful arcade SFX.
 * Gracefully degrades to no-op if audio is blocked or unsupported.
 */
export class AudioSynth {
  private ctx: AudioContext | null = null;
  private muted = false;
  private lastJetTickMs = 0;

  public get isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  public unlock(): void {
    const globalObj = globalThis as {
      readonly AudioContext?: new () => AudioContext;
      readonly webkitAudioContext?: new () => AudioContext;
    };
    if (this.ctx === null) {
      const Ctor = globalObj.AudioContext ?? globalObj.webkitAudioContext;
      if (Ctor === undefined) {
        return;
      }
      try {
        this.ctx = new Ctor();
      } catch {
        this.ctx = null;
        return;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    volume: number,
    type: OscillatorType,
  ): void {
    if (this.muted || this.ctx === null || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);

    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.onended = (): void => {
      osc.disconnect();
      gain.disconnect();
    };
    osc.start(now);
    osc.stop(now + durationSec);
  }

  public playStar(combo = 1): void {
    const semitoneSteps = [0, 2, 4, 7, 9, 12, 14, 16];
    const step = semitoneSteps[Math.min(semitoneSteps.length - 1, Math.max(0, combo - 1))] ?? 0;
    const pitchMul = Math.pow(2, step / 12);
    this.playTone(660 * pitchMul, 990 * pitchMul, 0.13, 0.08, 'triangle');
  }

  public playBoost(): void {
    this.playTone(280, 880, 0.24, 0.09, 'sawtooth');
  }

  public playCoinBoost(): void {
    this.playTone(523, 784, 0.14, 0.09, 'triangle');
    setTimeout(() => {
      this.playTone(784, 1175, 0.22, 0.1, 'triangle');
    }, 90);
  }

  public playStomp(): void {
    this.playTone(220, 560, 0.18, 0.12, 'square');
  }

  public playHazard(): void {
    // Punchy low solid-impact thud + downward buzz so hitting an obstacle feels unmistakable.
    this.playTone(170, 55, 0.2, 0.15, 'square');
    this.playTone(290, 95, 0.24, 0.1, 'sawtooth');
  }

  public playCountdown(isGo: boolean): void {
    if (isGo) {
      this.playTone(660, 990, 0.26, 0.1, 'triangle');
    } else {
      this.playTone(440, 440, 0.12, 0.07, 'sine');
    }
  }

  public playFinish(): void {
    this.playTone(523, 784, 0.2, 0.09, 'triangle');
    setTimeout(() => {
      this.playTone(784, 1046, 0.3, 0.1, 'triangle');
    }, 130);
  }

  public playJetpackTick(): void {
    const now = Date.now();
    if (now - this.lastJetTickMs < 95) {
      return;
    }
    this.lastJetTickMs = now;
    this.playTone(130, 95, 0.07, 0.03, 'triangle');
  }
}
