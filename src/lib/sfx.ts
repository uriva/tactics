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

  ingest(sim: BattleSimulation): void {
    if (!this.enabled || sim.status !== "running") return;
    if (sim.round !== this.lastRound) {
      this.lastRound = sim.round;
      this.reset();
    }
    if (!this.ctx || this.ctx.state !== "running") return;

    // Rifle shots, 120mm tank cannons & AT rocket launches
    for (const p of sim.projectiles) {
      if (!this.seenProjIds.has(p.id)) {
        this.seenProjIds.add(p.id);
        if (p.kind === "shell") {
          this.playTankCannonFire();
        } else if (p.kind === "rocket") {
          this.playRocketLaunch();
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

    // Blasts, 120mm shell detonations, building collapses & bullet impacts
    for (const exp of sim.explosions) {
      if (!this.seenExpIds.has(exp.id)) {
        this.seenExpIds.add(exp.id);
        if (exp.id.startsWith("muzzle-")) {
          // Tank muzzle flash already accompanied by playTankCannonFire()
          continue;
        }
        if (exp.id.startsWith("shell-") || exp.id.startsWith("collapse-") || exp.id.startsWith("vkill-")) {
          this.playShellImpact(exp.id.startsWith("collapse-") || exp.id.startsWith("vkill-"));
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
