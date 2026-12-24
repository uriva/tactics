import type { TransmissionMessage } from "../sim/types.ts";

export function formatRadioCallout(msg: TransmissionMessage): string {
  const speaker = msg.from
    .replace("-TRK", " truck ")
    .replace("-TNK", " tank ")
    .replace("-D", " drone ")
    .replace("-", " ");
  const ch = msg.channel.toLowerCase();

  let sector = "";
  let seats: number | null = null;
  if (msg.payload && typeof msg.payload === "object") {
    const p = msg.payload as Record<string, unknown>;
    if (typeof p.seats === "number") seats = p.seats;
    const pos = Array.isArray(p.pos)
      ? p.pos
      : Array.isArray(p.enemyPos)
        ? p.enemyPos
        : null;
    if (pos && pos.length >= 2) {
      const y = Number(pos[1]);
      const x = Number(pos[0]);
      if (Number.isFinite(y) && Number.isFinite(x)) {
        if (y < -420) sector = "north lane";
        else if (y > 420) sector = "south lane";
        else if (Math.abs(x) < 420) sector = "mid";
        else sector = x > 0 ? "east" : "west";
      }
    }
  }

  if (ch === "pickup_req") {
    return `${speaker}, requesting truck pickup${sector ? `, ${sector}` : ""}.`;
  }
  if (ch === "truck_ready") {
    return `${speaker}, halted for boarding${seats !== null ? `, ${seats} seats` : ""}.`;
  }
  if (ch === "truck_drop") {
    return `${speaker}, deploying squad${sector ? `, ${sector}` : ""}.`;
  }
  if (ch === "armor") {
    return `${speaker}, enemy armor spotted${sector ? `, ${sector}` : ""}.`;
  }
  if (ch === "recon") {
    return `${speaker}, recon contact${sector ? `, ${sector}` : ""}.`;
  }
  if (ch === "sos") {
    return `${speaker}, taking fire${sector ? `, ${sector}` : ""}.`;
  }
  if (ch === "kill" || ch === "target") {
    return `${speaker}, target locked${sector ? `, ${sector}` : ""}.`;
  }
  if (ch === "contact") {
    return `${speaker}, contact${sector ? `, ${sector}` : ""}.`;
  }
  return `${speaker}, ${ch}${sector ? `, ${sector}` : ""}.`;
}

class TacticalRadioTts {
  private enabled = true;
  private lastSpokenAt = 0;
  private spokenIds = new Set<string>();
  private audioCtx: AudioContext | null = null;

  setEnabled(value: boolean): void {
    this.enabled = value;
    if (!value && typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  reset(): void {
    this.spokenIds.clear();
    this.lastSpokenAt = 0;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  private playSquelch(highPitch = true): void {
    if (typeof window === "undefined") return;
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctx) return;
      if (!this.audioCtx) this.audioCtx = new Ctx();
      if (this.audioCtx.state === "suspended") {
        void this.audioCtx.resume();
      }

      const now = this.audioCtx.currentTime;

      // Short radio squelch noise burst + crisp comms beep
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(highPitch ? 1320 : 940, now);
      osc.frequency.exponentialRampToValueAtTime(highPitch ? 1680 : 720, now + 0.045);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.045, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);

      osc.connect(gain);
      gain.connect(this.audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.065);
    } catch {
      // ignore audio errors
    }
  }

  private formatCallout(msg: TransmissionMessage): string {
    return formatRadioCallout(msg);
  }

  /**
   * Inspect latest transmissions and speak at most one crisp tactical callout
   * every ~3 seconds (preferring your CT squad's radio).
   */
  ingest(transmissions: TransmissionMessage[]): void {
    if (!this.enabled || typeof window === "undefined") return;
    if (!("speechSynthesis" in window)) return;
    if (transmissions.length === 0) return;

    const now = performance.now();
    if (now - this.lastSpokenAt < 3100) return;
    if (window.speechSynthesis.speaking) return;

    // Prefer recent unseen CT (blue) callout, else any unseen callout
    const unseen = transmissions.filter((m) => !this.spokenIds.has(m.id));
    if (unseen.length === 0) return;

    const chosen = unseen.find((m) => m.team === "blue") ?? unseen[0];
    this.spokenIds.add(chosen.id);
    if (this.spokenIds.size > 120) this.spokenIds.clear();

    this.lastSpokenAt = now;
    this.playSquelch(chosen.team === "blue");

    const utterance = new SpeechSynthesisUtterance(this.formatCallout(chosen));
    utterance.rate = 1.22;
    utterance.pitch = chosen.team === "blue" ? 1.02 : 0.86;
    utterance.volume = 0.85;
    utterance.onend = () => this.playSquelch(false);
    window.speechSynthesis.speak(utterance);
  }
}

export const radioTts = new TacticalRadioTts();
