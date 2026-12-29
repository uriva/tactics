import type { BattleSummary } from "../sim/types.ts";

export interface AccountInfo {
  id: string;
  email: string;
  displayName: string;
}

export interface SavedFleet {
  id: string;
  brainId?: string;
  shareCode: string;
  authorName: string;
  name: string;
  script?: string; // private: only returned to the owner via /api/me
  complexity: string;
  elo: number;
  wins: number;
  losses: number;
  isPublic: boolean;
  updatedAt: number;
}

export interface GlobalBrain {
  id: string;
  authorName: string;
  complexity: string;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
  matchesPlayed: number;
  updatedAt: number;
}

export interface GlobalMatch {
  id: string;
  blueBrainId: string;
  redBrainId: string;
  opponentType: string;
  winner: "blue" | "red" | "draw";
  durationSec: number;
  createdAt: number;
}

export interface RoomMessage {
  id: string;
  role: "user" | "agent" | "system";
  text: string;
  complexity?: string;
  at: number;
}

export interface RoomState {
  room: string;
  blueName: string;
  blueScript: string;
  redName: string;
  redScript: string;
  lastSummary: BattleSummary | null;
  messages: RoomMessage[];
  agentConnected: boolean;
  updatedAt: number;
}

export async function createRoom(params: {
  blueName: string;
  blueScript: string;
  redName: string;
  redScript: string;
}): Promise<{
  room: string;
  token: string;
  updatedAt: number;
  messages: RoomMessage[];
}> {
  const res = await fetch("/api/room", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error("Failed to create agent room");
  return (await res.json()) as {
    room: string;
    token: string;
    updatedAt: number;
    messages: RoomMessage[];
  };
}

export async function fetchRoom(
  room: string,
  token: string,
): Promise<RoomState | null> {
  const res = await fetch(`/api/room/${encodeURIComponent(room)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  return (await res.json()) as RoomState;
}

export async function postRoomUserMessage(params: {
  room: string;
  token: string;
  text: string;
  blueScript: string;
  redScript: string;
}): Promise<{ updatedAt: number; messages: RoomMessage[] }> {
  const res = await fetch(`/api/room/${encodeURIComponent(params.room)}/user-message`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.token}`,
    },
    body: JSON.stringify({
      text: params.text,
      blueScript: params.blueScript,
      redScript: params.redScript,
    }),
  });
  const data = (await res.json()) as {
    updatedAt?: number;
    messages?: RoomMessage[];
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || "Failed to send message");
  return {
    updatedAt: data.updatedAt ?? Date.now(),
    messages: data.messages ?? [],
  };
}

export async function postRoomTelemetry(params: {
  room: string;
  token: string;
  summary: BattleSummary;
  blueScript: string;
  redScript: string;
}): Promise<void> {
  await fetch(`/api/room/${encodeURIComponent(params.room)}/telemetry`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.token}`,
    },
    body: JSON.stringify({
      summary: params.summary,
      blueScript: params.blueScript,
      redScript: params.redScript,
    }),
  }).catch(() => {});
}

export async function fetchMe(): Promise<{
  account: AccountInfo | null;
  fleets: SavedFleet[];
}> {
  const res = await fetch("/api/me");
  if (!res.ok) return { account: null, fleets: [] };
  return (await res.json()) as {
    account: AccountInfo | null;
    fleets: SavedFleet[];
  };
}

export async function requestEmailCode(email: string): Promise<void> {
  const res = await fetch("/api/auth/email/request", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error || "Failed to send verification code");
  }
}

export async function verifyEmailCode(params: {
  email: string;
  code: string;
  displayName?: string;
  currentFleet?: { name: string; script: string };
}): Promise<{ account: AccountInfo; fleets: SavedFleet[] }> {
  const res = await fetch("/api/auth/email/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    account?: AccountInfo;
    fleets?: SavedFleet[];
    error?: string;
  };
  if (!res.ok || !data.account) {
    throw new Error(data.error || "Failed to verify code");
  }
  return { account: data.account, fleets: data.fleets ?? [] };
}

export async function signOut(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST" });
}

export async function saveFleetToServer(params: {
  id?: string;
  name: string;
  script: string;
  isPublic?: boolean;
}): Promise<SavedFleet> {
  const res = await fetch("/api/fleets", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as { fleet?: SavedFleet; error?: string };
  if (!res.ok || !data.fleet) {
    throw new Error(data.error || "Failed to save squad");
  }
  return data.fleet;
}

export async function fetchPublicFleets(): Promise<SavedFleet[]> {
  const res = await fetch("/api/fleets/public");
  if (!res.ok) return [];
  const data = (await res.json()) as { fleets?: SavedFleet[] };
  return data.fleets ?? [];
}

export async function fetchFleetByCode(code: string): Promise<SavedFleet | null> {
  const res = await fetch(`/api/fleets/code/${encodeURIComponent(code)}`);
  if (!res.ok) return null;
  const data = (await res.json()) as { fleet?: SavedFleet };
  return data.fleet ?? null;
}

export async function fetchGlobalBrains(): Promise<GlobalBrain[]> {
  const res = await fetch("/api/brains");
  if (!res.ok) return [];
  const data = (await res.json()) as { brains?: GlobalBrain[] };
  return data.brains ?? [];
}

export async function fetchRecentMatches(): Promise<GlobalMatch[]> {
  const res = await fetch("/api/matches/recent");
  if (!res.ok) return [];
  const data = (await res.json()) as { matches?: GlobalMatch[] };
  return data.matches ?? [];
}

export async function recordMatch(params: {
  blueFleetId?: string | null;
  redFleetId?: string | null;
  blueBrainId?: string | null;
  redBrainId?: string | null;
  blueComplexity?: string;
  redComplexity?: string;
  opponentType: string;
  winner: "blue" | "red" | "draw";
  durationSec: number;
  summary: BattleSummary;
}): Promise<{ blueElo?: number; redElo?: number } | null> {
  const res = await fetch("/api/matches", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  }).catch(() => null);
  if (!res || !res.ok) return null;
  return (await res.json().catch(() => null)) as {
    blueElo?: number;
    redElo?: number;
  } | null;
}
