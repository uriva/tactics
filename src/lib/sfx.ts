import type { BattleSimulation } from "../sim/engine.ts";

class CombatSfxEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = true;

  private seenProjIds = new Set<string>();
  private seenGrenadeIds = new Set<string>();
  private seenExpIds = new Set<string>();
  private lastShotAt = 0;
  private lastBlastAt = 0;
  private lastImpactAt = 0;
  private lastRound = -1;
  private lastEra: string = "";

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(on ? 0.42 : 0, this.ctx.currentTime, 0.02);
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  unlock(): void {
    if (typeof window === "undefined") return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 8;
      comp.attack.value = 0.003;
      comp.release.value = 0.15;

      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.42 : 0;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);

      // Reusable 1.2s white-noise buffer for gunfire & blasts
      const sampleRate = this.ctx.sampleRate;
      const length = Math.floor(sampleRate * 1.2);
      const buf = this.ctx.createBuffer(1, length, sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
  }

  reset(): void {
    this.seenProjIds.clear();
    this.seenGrenadeIds.clear();
    this.seenExpIds.clear();
  }

  private playGunshot(isBlue: boolean): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (now - this.lastShotAt < 0.055) return;
    this.lastShotAt = now;

    // Crisp rifle crack (bandpass noise burst)
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = (isBlue ? 1650 : 1350) + (Math.random() - 0.5) * 350;
    filter.Q.value = 1.1;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(now, Math.random() * 0.4, 0.095);

    // Subtle low-mid chamber punch
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(165 + Math.random() * 35, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.055);
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.18, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(oGain);
    oGain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  private playTankCannonFire(): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // 1. Thunderous 120mm sub-bass cannon punch
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(155, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.42);
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.72, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
    osc.connect(oGain);
    oGain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.48);

    // 2. Crisp supersonic muzzle blast crack
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const cFilter = this.ctx.createBiquadFilter();
    cFilter.type = "bandpass";
    cFilter.frequency.setValueAtTime(1050, now);
    cFilter.frequency.exponentialRampToValueAtTime(320, now + 0.14);
    cFilter.Q.value = 0.85;
    const cGain = this.ctx.createGain();
    cGain.gain.setValueAtTime(0.62, now);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    crack.connect(cFilter);
    cFilter.connect(cGain);
    cGain.connect(this.master);
    crack.start(now, Math.random() * 0.25, 0.18);

    // 3. Rolling low-pass cannon boom tail
    const tail = this.ctx.createBufferSource();
    tail.buffer = this.noiseBuffer;
    const tFilter = this.ctx.createBiquadFilter();
    tFilter.type = "lowpass";
    tFilter.frequency.setValueAtTime(580, now);
    tFilter.frequency.exponentialRampToValueAtTime(90, now + 0.72);
    const tGain = this.ctx.createGain();
    tGain.gain.setValueAtTime(0.55, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
    tail.connect(tFilter);
    tFilter.connect(tGain);
    tGain.connect(this.master);
    tail.start(now, 0, 0.8);
  }

  private playRocketLaunch(): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(1450, now + 0.12);
    filter.frequency.exponentialRampToValueAtTime(460, now + 0.36);
    filter.Q.value = 1.4;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.38, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(now, 0.05, 0.4);
  }

  private playShellImpact(heavy = false): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // 1. Massive earth-shaking sub-bass shockwave
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(heavy ? 88 : 102, now);
    osc.frequency.exponentialRampToValueAtTime(19, now + (heavy ? 0.92 : 0.75));
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(heavy ? 0.85 : 0.76, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.98 : 0.82));
    osc.connect(oGain);
    oGain.connect(this.master);
    osc.start(now);
    osc.stop(now + (heavy ? 1.0 : 0.85));

    // 2. Sharp shrapnel & concrete shatter transient
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const cFilter = this.ctx.createBiquadFilter();
    cFilter.type = "highpass";
    cFilter.frequency.setValueAtTime(1350, now);
    const cGain = this.ctx.createGain();
    cGain.gain.setValueAtTime(0.46, now);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    crack.connect(cFilter);
    cFilter.connect(cGain);
    cGain.connect(this.master);
    crack.start(now, Math.random() * 0.2, 0.2);

    // 3. Long rolling explosion debris rumble
    const rumble = this.ctx.createBufferSource();
    rumble.buffer = this.noiseBuffer;
    const rFilter = this.ctx.createBiquadFilter();
    rFilter.type = "lowpass";
    rFilter.frequency.setValueAtTime(920, now);
    rFilter.frequency.exponentialRampToValueAtTime(85, now + (heavy ? 1.15 : 0.95));
    const rGain = this.ctx.createGain();
    rGain.gain.setValueAtTime(0.7, now);
    rGain.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 1.18 : 0.98));
    rumble.connect(rFilter);
    rFilter.connect(rGain);
    rGain.connect(this.master);
    rumble.start(now, 0, heavy ? 1.2 : 1.0);
  }

  private playGrenadeThrow(): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(600, now);
    filter.frequency.exponentialRampToValueAtTime(1400, now + 0.14);
    filter.Q.value = 2.0;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(now, 0.1, 0.17);
  }

  private playExplosion(): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (now - this.lastBlastAt < 0.09) return;
    this.lastBlastAt = now;

    // Deep sub-bass thump
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(26, now + 0.45);
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.55, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
    osc.connect(oGain);
    oGain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.54);

    // Low-pass filtered explosion rumble tail
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(720, now);
    filter.frequency.exponentialRampToValueAtTime(120, now + 0.65);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.48, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);

    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.master);
    src.start(now, 0, 0.72);
  }

  private playImpact(isKill: boolean): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (!isKill && now - this.lastImpactAt < 0.09) return;
    this.lastImpactAt = now;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = isKill ? "lowpass" : "highpass";
    filter.frequency.value = isKill ? 420 : 2200;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(isKill ? 0.24 : 0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isKill ? 0.18 : 0.045));

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(now, Math.random() * 0.3, isKill ? 0.2 : 0.05);
  }

  // ── MEDIEVAL ERA SFX ──
  private playBowTwang(): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (now - this.lastShotAt < 0.06) return;
    this.lastShotAt = now;

    // Taut bowstring pluck
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(220 + Math.random() * 35, now);
    osc.frequency.exponentialRampToValueAtTime(92, now + 0.14);
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.24, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(oGain);
    oGain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.16);

    // Arrow fletching air whoosh
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(2400, now);
    filter.frequency.exponentialRampToValueAtTime(900, now + 0.11);
    filter.Q.value = 2.2;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.14, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.master);
    src.start(now, Math.random() * 0.3, 0.13);
  }

  private playCatapultLaunch(): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Heavy timber arm thud against crossbar
    const osc = this.ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(118, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.28);
    const lpf = this.ctx.createBiquadFilter();
    lpf.type = "lowpass";
    lpf.frequency.value = 340;
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.55, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(lpf);
    lpf.connect(oGain);
    oGain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.34);

    // Rope whip & flaming boulder whoosh
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(360, now);
    filter.frequency.exponentialRampToValueAtTime(980, now + 0.18);
    filter.Q.value = 1.2;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.35, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.master);
    src.start(now, 0.05, 0.36);
  }

  private playSwordClash(): void {
    if (!this.enabled || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    if (now - this.lastImpactAt < 0.075) return;
    this.lastImpactAt = now;

    // Metallic steel blade clang (inharmonic overtones)
    const base = 1350 + Math.random() * 280;
    for (const [mult, vol, dur] of [
      [1.0, 0.16, 0.22],
      [1.62, 0.12, 0.18],
      [2.43, 0.09, 0.14],
    ] as const) {
      const osc = this.ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(base * mult, now);
      osc.frequency.exponentialRampToValueAtTime(base * mult * 0.94, now + dur);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }
  }

  private playBoulderImpact(): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    // Heavy stone-crushing thud + fiery timber smash
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 0.55);
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(0.74, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
    osc.connect(oGain);
    oGain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.6);

    const rumble = this.ctx.createBufferSource();
    rumble.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(620, now);
    filter.frequency.exponentialRampToValueAtTime(95, now + 0.68);
    const rGain = this.ctx.createGain();
    rGain.gain.setValueAtTime(0.55, now);
    rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    rumble.connect(filter);
    filter.connect(rGain);
    rGain.connect(this.master);
    rumble.start(now, 0.05, 0.72);
  }

  private playArrowHit(): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (now - this.lastImpactAt < 0.09) return;
    this.lastImpactAt = now;

    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(170, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.065);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  // ── SPACE 3D ERA SFX ──
  private playLaserPew(isBlue: boolean): void {
    if (!this.enabled || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    if (now - this.lastShotAt < 0.05) return;
    this.lastShotAt = now;

    const osc = this.ctx.createOscillator();
    osc.type = isBlue ? "sawtooth" : "square";
    const startHz = (isBlue ? 1520 : 1180) + (Math.random() - 0.5) * 180;
    osc.frequency.setValueAtTime(startHz, now);
    osc.frequency.exponentialRampToValueAtTime(isBlue ? 230 : 175, now + 0.11);

    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(startHz * 0.9, now);
    filter.frequency.exponentialRampToValueAtTime(360, now + 0.11);
    filter.Q.value = 1.8;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  private playTorpedoLaunch(): void {
    if (!this.enabled || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;

    // Deep resonant plasma torpedo thrum
    const osc = this.ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(360, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.36);

    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1200, now);
    filter.frequency.exponentialRampToValueAtTime(180, now + 0.38);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.42, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.42);
  }

  private playSpaceExplosion(heavy = false): void {
    if (!this.enabled || !this.ctx || !this.master || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (!heavy && now - this.lastBlastAt < 0.09) return;
    this.lastBlastAt = now;

    // Muffled zero-G sub-bass plasma shockwave
    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(heavy ? 120 : 150, now);
    osc.frequency.exponentialRampToValueAtTime(22, now + (heavy ? 0.78 : 0.48));
    const oGain = this.ctx.createGain();
    oGain.gain.setValueAtTime(heavy ? 0.72 : 0.48, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.82 : 0.52));
    osc.connect(oGain);
    oGain.connect(this.master);
    osc.start(now);
    osc.stop(now + (heavy ? 0.85 : 0.55));

    // Sci-fi energy shield discharge shimmer
    const zing = this.ctx.createOscillator();
    zing.type = "sawtooth";
    zing.frequency.setValueAtTime(840, now);
    zing.frequency.exponentialRampToValueAtTime(110, now + 0.26);
    const zGain = this.ctx.createGain();
    zGain.gain.setValueAtTime(0.18, now);
    zGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    zing.connect(zGain);
    zGain.connect(this.master);
    zing.start(now);
    zing.stop(now + 0.3);
  }

  private playLaserImpact(): void {
    if (!this.enabled || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    if (now - this.lastImpactAt < 0.085) return;
    this.lastImpactAt = now;

    const osc = this.ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(920 + Math.random() * 260, now);
    osc.frequency.exponentialRampToValueAtTime(260, now + 0.07);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  ingest(sim: BattleSimulation): void {
    if (!this.enabled || sim.status !== "running") return;
    if (sim.round !== this.lastRound || sim.era !== this.lastEra) {
      this.lastRound = sim.round;
      this.lastEra = sim.era;
      this.reset();
    }
    if (!this.ctx || this.ctx.state !== "running") return;

    const era = sim.era;

    // Period-specific weapon launch SFX
    for (const p of sim.projectiles) {
      if (!this.seenProjIds.has(p.id)) {
        this.seenProjIds.add(p.id);
        if (p.kind === "shell") {
          this.playTankCannonFire();
        } else if (p.kind === "rocket") {
          this.playRocketLaunch();
        } else if (p.kind === "arrow") {
          this.playBowTwang();
        } else if (p.kind === "boulder") {
          this.playCatapultLaunch();
        } else if (p.kind === "laser") {
          this.playLaserPew(p.team === "blue");
        } else if (p.kind === "torpedo") {
          this.playTorpedoLaunch();
        } else {
          this.playGunshot(p.team === "blue");
        }
      }
    }

    // Grenade throws
    for (const g of sim.grenades) {
      if (!this.seenGrenadeIds.has(g.id)) {
        this.seenGrenadeIds.add(g.id);
        this.playGrenadeThrow();
      }
    }

    // Period-specific impacts, melee clashes & blasts
    for (const exp of sim.explosions) {
      if (!this.seenExpIds.has(exp.id)) {
        this.seenExpIds.add(exp.id);
        if (exp.id.startsWith("muzzle-")) {
          continue;
        }
        if (exp.id.startsWith("melee-")) {
          this.playSwordClash();
        } else if (era === "medieval") {
          if (exp.id.startsWith("boulder-") || exp.isBlast) {
            this.playBoulderImpact();
          } else {
            this.playArrowHit();
          }
        } else if (era === "space") {
          if (exp.id.startsWith("torpedo-") || exp.id.startsWith("vkill-")) {
            this.playSpaceExplosion(true);
          } else if (exp.isBlast) {
            this.playSpaceExplosion(false);
          } else {
            this.playLaserImpact();
          }
        } else if (
          exp.id.startsWith("shell-") ||
          exp.id.startsWith("boulder-") ||
          exp.id.startsWith("collapse-") ||
          exp.id.startsWith("vkill-")
        ) {
          this.playShellImpact(
            exp.id.startsWith("collapse-") || exp.id.startsWith("vkill-"),
          );
        } else if (exp.isBlast) {
          this.playExplosion();
        } else {
          this.playImpact(exp.scale >= 40);
        }
      }
    }

    // Keep tracking sets bounded
    if (this.seenProjIds.size > 400) this.seenProjIds.clear();
    if (this.seenGrenadeIds.size > 100) this.seenGrenadeIds.clear();
    if (this.seenExpIds.size > 300) this.seenExpIds.clear();
  }
}

export const combatSfx = new CombatSfxEngine();
