import type { TransmissionMessage } from "../sim/types.ts";

export function formatSpeakerName(from: string, team: "blue" | "red"): string {
  const side = team === "blue" ? "Blue" : "Red";
  const trk = from.match(/TRK(\d+)/i);
  if (trk) return `${side} Truck ${trk[1]}`;
  const tnk = from.match(/TNK(\d+)/i) ?? from.match(/T(\d+)$/i);
  if (tnk) return `${side} Tank ${tnk[1]}`;
  const drn = from.match(/-D(\d+)/i);
  if (drn) return `${side} Drone ${drn[1]}`;
  const num = from.match(/(\d+)$/);
  if (num) return `${side} Trooper ${num[1]}`;
  return from;
}

export function formatRadioMessageBody(msg: TransmissionMessage): string {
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
    return `Requesting truck pickup${sector ? ` (${sector})` : ""}`;
  }
  if (ch === "truck_ready") {
    return `Halted for boarding${seats !== null ? ` · ${seats} seats open` : ""}`;
  }
  if (ch === "truck_drop") {
    return `Deploying squad${sector ? ` (${sector})` : ""}`;
  }
  if (ch === "armor") {
    return `Enemy armor spotted${sector ? ` (${sector})` : ""}`;
  }
  if (ch === "recon") {
    return `Recon contact${sector ? ` (${sector})` : ""}`;
  }
  if (ch === "sos") {
    return `Taking heavy fire${sector ? ` (${sector})` : ""}`;
  }
  if (ch === "kill" || ch === "target") {
    return `Target locked${sector ? ` (${sector})` : ""}`;
  }
  if (ch === "contact") {
    return `Enemy contact${sector ? ` (${sector})` : ""}`;
  }
  return `${msg.channel}${sector ? ` (${sector})` : ""}`;
}

export function formatRadioCallout(msg: TransmissionMessage): string {
  return `${formatSpeakerName(msg.from, msg.team)}: ${formatRadioMessageBody(msg)}.`;
}

class TacticalRadioTts {
  private enabled = true;
  private lastSpokenAt = 0;
  private spokenIds = new Set<string>();
  private audioCtx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;

  setEnabled(value: boolean): void {
    this.enabled = value;
    if (!value && typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  unlock(): void {
    if (typeof window === "undefined") return;
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctx) return;
      if (!this.audioCtx) {
        this.audioCtx = new Ctx();
        const len = Math.floor(this.audioCtx.sampleRate * 0.8);
        const buf = this.audioCtx.createBuffer(1, len, this.audioCtx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        this.noiseBuf = buf;
      }
      if (this.audioCtx.state === "suspended") {
        void this.audioCtx.resume().catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  reset(): void {
    this.spokenIds.clear();
    this.lastSpokenAt = 0;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  private playSquelch(highPitch = true): void {
    this.unlock();
    if (!this.audioCtx || this.audioCtx.state !== "running") return;
    try {
      const now = this.audioCtx.currentTime;
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(highPitch ? 1380 : 940, now);
      osc.frequency.exponentialRampToValueAtTime(highPitch ? 1760 : 680, now + 0.045);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.14, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

      osc.connect(gain);
      gain.connect(this.audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.07);
    } catch {
      // ignore
    }
  }

  /** Fallback synthesized tactical radio-chatter burst when the browser/OS has no SpeechSynthesis voices installed */
  private playRadioChatterFallback(isBlue: boolean): void {
    this.unlock();
    if (!this.audioCtx || !this.noiseBuf || this.audioCtx.state !== "running") return;
    try {
      const now = this.audioCtx.currentTime;
      const syllables = 3 + Math.floor(Math.random() * 2);
      const baseFreq = isBlue ? 520 : 420;
      for (let i = 0; i < syllables; i++) {
        const t0 = now + 0.06 + i * 0.11;
        const dur = 0.075;
        // Band-limited radio static + formant vocal pulse
        const src = this.audioCtx.createBufferSource();
        src.buffer = this.noiseBuf;
        const bp = this.audioCtx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.setValueAtTime(baseFreq + ((i * 230) % 520) + Math.random() * 140, t0);
        bp.Q.value = 4.2;
        const g = this.audioCtx.createGain();
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(0.16, t0 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
        src.connect(bp);
        bp.connect(g);
        g.connect(this.audioCtx.destination);
        src.start(t0, Math.random() * 0.3, dur + 0.01);
      }
      // Closing radio squelch click
      setTimeout(() => this.playSquelch(false), Math.round((0.08 + syllables * 0.11) * 1000));
    } catch {
      // ignore
    }
  }

  /**
   * Inspect latest transmissions and speak at most one crisp tactical callout
   * every ~2.8 seconds (using browser SpeechSynthesis when voices exist, or synthesized radio chatter fallback).
   */
  ingest(transmissions: TransmissionMessage[]): void {
    if (!this.enabled || typeof window === "undefined") return;
    if (transmissions.length === 0) return;

    const now = performance.now();
    if (now - this.lastSpokenAt < 2800) return;

    const hasSpeechApi = "speechSynthesis" in window;
    if (hasSpeechApi && window.speechSynthesis.speaking) return;

    const unseen = transmissions.filter((m) => !this.spokenIds.has(m.id));
    if (unseen.length === 0) return;

    // Prioritize high-signal squad coordination calls (truck pickup/boarding/armor) & Blue team
    const chosen =
      unseen.find(
        (m) =>
          m.team === "blue" &&
          (m.channel === "truck_ready" || m.channel === "truck_drop" || m.channel === "pickup_req" || m.channel === "armor"),
      ) ??
      unseen.find((m) => m.team === "blue") ??
      unseen[0];
    this.spokenIds.add(chosen.id);
    if (this.spokenIds.size > 120) this.spokenIds.clear();

    this.lastSpokenAt = now;
    this.playSquelch(chosen.team === "blue");

    const voices = hasSpeechApi ? window.speechSynthesis.getVoices() : [];
    if (hasSpeechApi && voices.length > 0) {
      const utterance = new SpeechSynthesisUtterance(formatRadioCallout(chosen));
      const enVoice = voices.find((v) => /^en/i.test(v.lang)) ?? voices[0];
      if (enVoice) utterance.voice = enVoice;
      utterance.rate = 1.18;
      utterance.pitch = chosen.team === "blue" ? 1.02 : 0.86;
      utterance.volume = 0.92;
      utterance.onend = () => this.playSquelch(false);
      utterance.onerror = () => this.playRadioChatterFallback(chosen.team === "blue");
      window.speechSynthesis.speak(utterance);
    } else {
      // Browser/OS has no TTS voices installed -> play crisp tactical radio chatter burst!
      this.playRadioChatterFallback(chosen.team === "blue");
    }
  }
}

export const radioTts = new TacticalRadioTts();
