/**
 * Procedural WebAudio Dark-Orchestral BGM & Combat SFX Synthesizer.
 * Zero external audio files required — keeps package ultra-compact (< 1 MB)
 * while delivering deep Monster Hunter-style percussion, brass drones, sword clangs,
 * dragon roars, spectator screams, and panicked rat squeaks!
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  public muted = false;

  private bgmTimer: number | null = null;
  private bgmBeat = 0;
  public enragedMode = false;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.42;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.buildNoiseBuffer(this.ctx);
      this.startBgmLoop();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  private startBgmLoop(): void {
    if (this.bgmTimer !== null) return;
    // D-minor dark hunting cadence (136 BPM eighth-note pulse = 220ms)
    const bassNotes = [73.42, 73.42, 87.31, 82.41, 65.41, 65.41, 58.27, 82.41]; // D2, F2, E2, C2, Bb1, E2
    this.bgmTimer = window.setInterval(() => {
      if (!this.ctx || !this.masterGain || this.muted || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const step = this.bgmBeat % 16;
      this.bgmBeat++;

      // Deep war-drum taiko hits
      if (step === 0 || step === 6 || step === 10 || (this.enragedMode && step === 14)) {
        this.triggerDrum(now, step === 0 ? 64 : 52, step === 0 ? 0.24 : 0.16);
      }

      // Dark low brass / cello phrase every 2 steps
      if (step % 2 === 0) {
        const freq = bassNotes[(step >> 1) % bassNotes.length];
        this.triggerDarkCello(now, freq, this.enragedMode ? 0.13 : 0.09, 0.42);
        if (this.enragedMode && step % 4 === 0) {
          this.triggerDarkCello(now, freq * 1.5, 0.07, 0.35); // Dramatic fifth harmony!
        }
      }
    }, 220);
  }

  private triggerDrum(time: number, startFreq: number, gainVal: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq * 1.7, time);
    osc.frequency.exponentialRampToValueAtTime(28, time + 0.26);

    gain.gain.setValueAtTime(gainVal, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.32);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + 0.34);
  }

  private triggerDarkCello(time: number, freq: number, gainVal: number, dur: number): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(340, time);

    gain.gain.setValueAtTime(0.002, time);
    gain.gain.linearRampToValueAtTime(gainVal, time + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  public playSwordSwing(tier: number, heavy: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(heavy ? 320 : 520, now);
    filter.frequency.exponentialRampToValueAtTime(140, now + 0.28);
    filter.Q.value = 1.8;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.28 + tier * 0.08, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.35);
  }

  public playHitImpact(isWeakpoint: boolean, isRanged: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    this.triggerDrum(now, isWeakpoint ? 125 : 88, isWeakpoint ? 0.38 : 0.24);

    // Metallic ring harmonic on weakpoint cleave!
    if (isWeakpoint || !isRanged) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isWeakpoint ? 620 : 380, now);
      osc.frequency.exponentialRampToValueAtTime(180, now + 0.16);
      g.gain.setValueAtTime(0.2, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.2);
    }
  }

  public playBowgunFire(isCharged: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    this.triggerDrum(now, isCharged ? 160 : 115, isCharged ? 0.34 : 0.2);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(900, now);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(isCharged ? 0.26 : 0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isCharged ? 0.28 : 0.12));

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.3);
  }

  public playPartBreakFanfare(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    this.triggerDrum(now, 145, 0.5);

    // Triumphant brass horn chord (D3 - A3 - D4 - F#4)
    const freqs = [146.83, 220.0, 293.66, 369.99];
    for (let i = 0; i < freqs.length; i++) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freqs[i], now + i * 0.04);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1200;

      g.gain.setValueAtTime(0.001, now + i * 0.04);
      g.gain.linearRampToValueAtTime(0.11, now + i * 0.04 + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.95);

      osc.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain);
      osc.start(now + i * 0.04);
      osc.stop(now + 1.0);
    }
  }

  public playDragonRoar(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.linearRampToValueAtTime(175, now + 0.22);
    osc.frequency.exponentialRampToValueAtTime(58, now + 1.25);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(540, now);

    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.32, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.3);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 1.35);
  }

  public playDragonBreath(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(360, now);
    bp.Q.value = 0.8;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.26, now + 0.25);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.45);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 1.5);
  }

  public playSpectatorScream(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    for (let v = 0; v < 2; v++) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      const base = 520 + v * 140;
      osc.frequency.setValueAtTime(base, now + v * 0.06);
      osc.frequency.exponentialRampToValueAtTime(280, now + 0.55);

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 950;
      bp.Q.value = 3.0;

      g.gain.setValueAtTime(0.11, now + v * 0.06);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.58);

      osc.connect(bp);
      bp.connect(g);
      g.connect(this.masterGain);
      osc.start(now + v * 0.06);
      osc.stop(now + 0.6);
    }
  }

  public playRatSqueaks(panicked: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const chirps = panicked ? 4 : 2;
    for (let i = 0; i < chirps; i++) {
      const t = now + i * 0.075;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const f = panicked ? 2400 + (i % 2) * 550 : 1850 + i * 220;
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.72, t + 0.06);
      g.gain.setValueAtTime(0.08, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.07);
    }
  }

  public playMovementFoley(kind: 'jump' | 'dodge' | 'switch'): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    if (kind === 'jump') {
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(280, now + 0.12);
    } else if (kind === 'dodge') {
      osc.frequency.setValueAtTime(210, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.16);
    } else {
      osc.frequency.setValueAtTime(480, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.09);
    }
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }
}
