import type { TransmissionMessage } from "../sim/types.ts";

export function formatSpeakerName(from: string, team: "blue" | "red"): string {
  const side = team === "blue" ? "Blue" : "Red";
  const namedPatterns: Array<[RegExp, string]> = [
    [/TRK(\d+)/i, "Truck"],
    [/TNK(\d+)/i, "Tank"],
    [/TANK$/i, "Tank"],
    [/-D(\d+)/i, "Drone"],
    [/KNT(\d+)/i, "Knight"],
    [/ARC(\d+)/i, "Archer"],
    [/CAV(\d+)/i, "Cavalry"],
    [/CAT(\d+)/i, "Catapult"],
    [/HWK(\d+)/i, "War Hawk"],
    [/FTR(\d+)/i, "Starfighter"],
    [/BMR(\d+)/i, "Bomber"],
    [/CRS(\d+)/i, "Battlecruiser"],
    [/FRG(\d+)/i, "Frigate"],
  ];
  for (const [re, label] of namedPatterns) {
    const m = from.match(re);
    if (m) return m[1] ? `${side} ${label} ${m[1]}` : `${side} ${label}`;
  }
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

  if (ch === "event" && msg.payload && typeof msg.payload === "object") {
    const p = msg.payload as Record<string, unknown>;
    if (typeof p.text === "string" && p.text.length > 0) {
      return p.text
        .replace(/B-TRK(\d+)/g, "Blue Truck $1")
        .replace(/R-TRK(\d+)/g, "Red Truck $1")
        .replace(/B-TNK(\d+)/g, "Blue Tank $1")
        .replace(/R-TNK(\d+)/g, "Red Tank $1")
        .replace(/B-TANK/g, "Blue Tank")
        .replace(/R-TANK/g, "Red Tank")
        .replace(/B-D(\d+)/g, "Blue Drone $1")
        .replace(/R-D(\d+)/g, "Red Drone $1")
        .replace(/B-KNT(\d+)/g, "Blue Knight $1")
        .replace(/R-KNT(\d+)/g, "Red Knight $1")
        .replace(/B-ARC(\d+)/g, "Blue Archer $1")
        .replace(/R-ARC(\d+)/g, "Red Archer $1")
        .replace(/B-CAV(\d+)/g, "Blue Cavalry $1")
        .replace(/R-CAV(\d+)/g, "Red Cavalry $1")
        .replace(/B-CAT(\d+)/g, "Blue Catapult $1")
        .replace(/R-CAT(\d+)/g, "Red Catapult $1")
        .replace(/B-HWK(\d+)/g, "Blue War Hawk $1")
        .replace(/R-HWK(\d+)/g, "Red War Hawk $1")
        .replace(/B-FTR(\d+)/g, "Blue Starfighter $1")
        .replace(/R-FTR(\d+)/g, "Red Starfighter $1")
        .replace(/B-BMR(\d+)/g, "Blue Bomber $1")
        .replace(/R-BMR(\d+)/g, "Red Bomber $1")
        .replace(/B-CRS(\d+)/g, "Blue Battlecruiser $1")
        .replace(/R-CRS(\d+)/g, "Red Battlecruiser $1")
        .replace(/B-FRG(\d+)/g, "Blue Frigate $1")
        .replace(/R-FRG(\d+)/g, "Red Frigate $1")
        .replace(/B-(\d+)/g, "Blue Trooper $1")
        .replace(/R-(\d+)/g, "Red Trooper $1");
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
    // No WebAudio sound effects for radio comms (visual waves + callout bubbles handle feedback!)
  }

  reset(): void {
    this.spokenIds.clear();
    this.lastSpokenAt = 0;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  /**
   * Speak crisp tactical callouts via browser SpeechSynthesis ONLY when OS voices are installed
   * (zero synthetic beep/chatter sound effects).
   */
  ingest(transmissions: TransmissionMessage[]): void {
    if (!this.enabled || typeof window === "undefined") return;
    if (!("speechSynthesis" in window)) return;
    if (transmissions.length === 0) return;

    const voices = window.speechSynthesis.getVoices();
    if (voices.length === 0) return;

    const now = performance.now();
    if (now - this.lastSpokenAt < 2800) return;
    if (window.speechSynthesis.speaking) return;

    const unseen = transmissions.filter((m) => !this.spokenIds.has(m.id));
    if (unseen.length === 0) return;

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
    const utterance = new SpeechSynthesisUtterance(formatRadioCallout(chosen));
    const enVoice = voices.find((v) => /^en/i.test(v.lang)) ?? voices[0];
    if (enVoice) utterance.voice = enVoice;
    utterance.rate = 1.18;
    utterance.pitch = chosen.team === "blue" ? 1.02 : 0.86;
    utterance.volume = 0.9;
    window.speechSynthesis.speak(utterance);
  }
}

export const radioTts = new TacticalRadioTts();
