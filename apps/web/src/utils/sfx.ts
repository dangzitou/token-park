// Pure Web Audio API 16-bit retro arcade synthesizer (zero external assets, zero server memory)

class RetroSfxEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;

  private ensureContext(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.ctx = new Ctx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  unlock(): void {
    this.ensureContext();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(val: boolean): void {
    this.enabled = val;
    if (val) this.ensureContext();
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType = 'square',
    gainPeak = 0.14,
    delaySec = 0,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + durationSec);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  private playNoise(durationSec: number, filterFreq: number, gainPeak = 0.18, delaySec = 0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const bufferSize = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, now);
    filter.Q.setValueAtTime(1.2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainPeak, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + durationSec + 0.02);
  }

  // === KOF Arcade Combat SFX ===
  kofLightHit(): void {
    this.playNoise(0.075, 1900, 0.22);
    this.playTone(320, 110, 0.08, 'square', 0.14);
  }

  kofHeavyHit(): void {
    this.playNoise(0.14, 900, 0.28);
    this.playTone(170, 42, 0.16, 'sawtooth', 0.22);
    this.playTone(110, 35, 0.18, 'triangle', 0.2);
  }

  kofGuard(): void {
    this.playTone(880, 660, 0.06, 'square', 0.12);
    this.playTone(1320, 990, 0.08, 'triangle', 0.1, 0.02);
  }

  kofGuardCrush(): void {
    this.playNoise(0.24, 2400, 0.26);
    this.playTone(540, 90, 0.24, 'sawtooth', 0.2);
    this.playTone(980, 220, 0.18, 'square', 0.14, 0.04);
  }

  kofClash(): void {
    this.playTone(1100, 1760, 0.08, 'square', 0.15);
    this.playTone(1560, 880, 0.11, 'triangle', 0.14, 0.03);
    this.playNoise(0.1, 3200, 0.18, 0.02);
  }

  kofFireball(): void {
    this.playTone(220, 680, 0.14, 'sawtooth', 0.13);
    this.playNoise(0.16, 1500, 0.14, 0.03);
  }

  kofThrow(): void {
    this.playTone(260, 520, 0.08, 'triangle', 0.14);
    this.playNoise(0.16, 600, 0.26, 0.14);
    this.playTone(140, 38, 0.18, 'sawtooth', 0.22, 0.14);
  }

  kofDash(): void {
    this.playNoise(0.08, 1200, 0.1);
    this.playTone(220, 360, 0.07, 'triangle', 0.08);
  }

  kofSuper(): void {
    // Classic Neo-Geo Super Flash chime + explosive beam
    this.playTone(523, 1046, 0.12, 'square', 0.16, 0);
    this.playTone(784, 1568, 0.14, 'square', 0.15, 0.06);
    this.playNoise(0.32, 1100, 0.26, 0.16);
    this.playTone(220, 48, 0.34, 'sawtooth', 0.24, 0.16);
  }

  kofKo(): void {
    this.playNoise(0.35, 700, 0.3, 0);
    this.playTone(160, 36, 0.38, 'sawtooth', 0.26, 0);
    this.playTone(140, 34, 0.32, 'sawtooth', 0.16, 0.22);
    this.playTone(120, 32, 0.28, 'sawtooth', 0.1, 0.42);
  }

  // === Board Game SFX ===
  stonePlace(): void {
    this.playTone(520, 260, 0.05, 'triangle', 0.14);
    this.playNoise(0.03, 2400, 0.08);
  }

  chessCapture(heavy = false): void {
    // Crisp wooden slam + impact burst (heavier resonance for Rook/Cannon/Knight captures)
    this.playNoise(heavy ? 0.11 : 0.075, heavy ? 950 : 1400, heavy ? 0.24 : 0.18);
    this.playTone(heavy ? 210 : 260, heavy ? 62 : 92, heavy ? 0.14 : 0.095, 'square', heavy ? 0.2 : 0.16);
    this.playTone(heavy ? 120 : 155, 48, 0.12, 'triangle', heavy ? 0.19 : 0.14, 0.01);
  }

  chessCheck(): void {
    // Dramatic battle drum thump + sharp arcade brass/gong warning chime
    this.playNoise(0.14, 720, 0.22, 0);
    this.playTone(150, 52, 0.18, 'triangle', 0.22, 0);
    this.playTone(659, 880, 0.11, 'square', 0.15, 0.02);
    this.playTone(880, 1318, 0.18, 'square', 0.16, 0.11);
    this.playTone(1318, 1175, 0.22, 'triangle', 0.12, 0.16);
  }

  victoryFanfare(): void {
    this.playTone(523, 523, 0.1, 'square', 0.12, 0);
    this.playTone(659, 659, 0.1, 'square', 0.12, 0.1);
    this.playTone(784, 784, 0.1, 'square', 0.12, 0.2);
    this.playTone(1046, 1046, 0.22, 'square', 0.14, 0.3);
  }

  // === Pixel Tank Battle SFX ===
  tankFire(): void {
    this.playNoise(0.09, 1000, 0.2);
    this.playTone(260, 75, 0.11, 'square', 0.15);
  }

  tankBrick(): void {
    this.playNoise(0.11, 1600, 0.2);
    this.playTone(190, 65, 0.1, 'triangle', 0.14);
  }

  tankRicochet(): void {
    this.playTone(1450, 2200, 0.09, 'square', 0.12);
    this.playTone(1800, 920, 0.1, 'triangle', 0.1, 0.03);
  }

  tankExplode(): void {
    this.playNoise(0.32, 520, 0.3);
    this.playTone(140, 32, 0.34, 'sawtooth', 0.25);
    this.playNoise(0.2, 1100, 0.16, 0.08);
  }

  // === Pixel Dou Dizhu SFX ===
  cardPlay(): void {
    this.playNoise(0.04, 2800, 0.14);
    this.playTone(540, 340, 0.055, 'triangle', 0.13);
  }

  cardPass(): void {
    this.playTone(260, 190, 0.06, 'triangle', 0.09);
  }

  cardBid(): void {
    this.playTone(523, 659, 0.07, 'square', 0.11, 0);
    this.playTone(659, 880, 0.09, 'square', 0.12, 0.06);
  }

  cardCombo(): void {
    this.playTone(440, 523, 0.06, 'square', 0.11, 0);
    this.playTone(587, 698, 0.07, 'square', 0.12, 0.055);
    this.playTone(784, 1046, 0.11, 'square', 0.13, 0.11);
  }

  cardBomb(): void {
    this.playNoise(0.28, 650, 0.28, 0);
    this.playTone(190, 38, 0.3, 'sawtooth', 0.24, 0);
    this.playTone(320, 75, 0.18, 'square', 0.16, 0.04);
  }

  cardRocket(): void {
    this.playTone(300, 1480, 0.18, 'sawtooth', 0.16, 0);
    this.playNoise(0.36, 900, 0.3, 0.14);
    this.playTone(220, 34, 0.36, 'sawtooth', 0.26, 0.14);
    this.playTone(880, 1320, 0.14, 'square', 0.13, 0.2);
  }

  // === Pixel Werewolf SFX ===
  werewolfNight(): void {
    this.playTone(220, 165, 0.26, 'triangle', 0.14, 0);
    this.playTone(330, 294, 0.32, 'sine', 0.11, 0.16);
    this.playTone(294, 440, 0.28, 'triangle', 0.09, 0.36);
  }

  werewolfDawn(): void {
    this.playTone(523, 523, 0.08, 'square', 0.1, 0);
    this.playTone(659, 659, 0.08, 'square', 0.11, 0.09);
    this.playTone(784, 1046, 0.18, 'triangle', 0.13, 0.18);
  }

  werewolfDeath(): void {
    this.playNoise(0.18, 600, 0.2, 0);
    this.playTone(196, 98, 0.32, 'sawtooth', 0.16, 0.02);
    this.playTone(147, 73, 0.36, 'triangle', 0.15, 0.16);
  }

  werewolfSpeech(): void {
    this.playTone(460, 560, 0.045, 'square', 0.075, 0);
    this.playTone(620, 540, 0.04, 'triangle', 0.065, 0.045);
  }

  werewolfVote(): void {
    this.playNoise(0.05, 1800, 0.14, 0);
    this.playTone(320, 180, 0.07, 'square', 0.11, 0);
  }

  coin(): void {
    this.playTone(988, 988, 0.06, 'square', 0.11, 0);
    this.playTone(1319, 1319, 0.14, 'square', 0.12, 0.06);
  }
}

export const sfx = new RetroSfxEngine();
