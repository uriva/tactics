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

    // Rifle shots
    for (const p of sim.projectiles) {
      if (!this.seenProjIds.has(p.id)) {
        this.seenProjIds.add(p.id);
        this.playGunshot(p.team === "blue");
      }
    }

    // Grenade throws
    for (const g of sim.grenades) {
      if (!this.seenGrenadeIds.has(g.id)) {
        this.seenGrenadeIds.add(g.id);
        this.playGrenadeThrow();
      }
    }

    // Blasts & bullet impacts
    for (const exp of sim.explosions) {
      if (!this.seenExpIds.has(exp.id)) {
        this.seenExpIds.add(exp.id);
        if (exp.isBlast) {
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
