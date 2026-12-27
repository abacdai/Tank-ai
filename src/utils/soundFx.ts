import type { GameEvent, PowerUpType, TankSkinId } from '../shared/gameTypes.ts';

class SoundEffects {
  private ctx: AudioContext | null = null;
  private muted = false;
  private trainingMuted = false;

  constructor() {
    try {
      this.muted = localStorage.getItem('mr_thank_muted') === '1';
    } catch {
      this.muted = false;
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(val: boolean): void {
    this.muted = val;
    try {
      localStorage.setItem('mr_thank_muted', val ? '1' : '0');
    } catch {
      // Ignore storage error
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public setTrainingMode(active: boolean): void {
    this.trainingMuted = active;
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || this.trainingMuted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private beep(freqStart: number, freqEnd: number, duration: number, gainPeak: number, type: OscillatorType = 'triangle'): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  public updateEngine(_active: boolean, _speedRatio: number, _skinId?: TankSkinId): void {
    // Engine rumble removed in minimal build
  }

  public stopEngine(): void {
    // No-op
  }

  public playShot(_skinId?: TankSkinId): void {
    this.beep(220, 75, 0.08, 0.08, 'triangle');
  }

  public playBounce(): void {
    this.beep(720, 920, 0.04, 0.03, 'sine');
  }

  public playLaser(): void {
    this.beep(980, 220, 0.16, 0.08, 'sawtooth');
  }

  public playExplosion(_killerSkinId?: TankSkinId): void {
    this.beep(130, 36, 0.24, 0.14, 'sawtooth');
  }

  public playPickup(_powerUp?: PowerUpType): void {
    this.beep(520, 820, 0.1, 0.06, 'triangle');
  }

  public playShieldBreak(): void {
    this.beep(880, 280, 0.12, 0.07, 'sine');
  }

  public playRoundWin(): void {
    this.beep(523, 784, 0.18, 0.08, 'triangle');
  }

  public playThroneSlam(): void {
    this.beep(140, 42, 0.3, 0.12, 'sawtooth');
  }

  public triggerEvents(events: GameEvent[]): void {
    if (this.muted || this.trainingMuted) return;
    for (const ev of events) {
      if (ev.type === 'shot') this.playShot(ev.skinId);
      else if (ev.type === 'bounce') this.playBounce();
      else if (ev.type === 'explosion') this.playExplosion(ev.killerSkinId ?? ev.skinId);
      else if (ev.type === 'round_end' || ev.type === 'match_end') {
        if (ev.winnerId) this.playRoundWin();
      }
    }
  }
}

export const soundFx = new SoundEffects();
