import type { BattleSummary } from "../sim/types.ts";

export interface AccountInfo {
  id: string;
  email: string;
  displayName: string;
}

export interface SavedFleet {
  id: string;
  shareCode: string;
  authorName: string;
  name: string;
  script: string;
  complexity: string;
  wins: number;
  losses: number;
  isPublic: boolean;
  updatedAt: number;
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

export async function signInWithEmail(params: {
  email: string;
  displayName?: string;
  currentFleet?: { name: string; script: string };
}): Promise<{ account: AccountInfo; fleets: SavedFleet[] }> {
  const res = await fetch("/api/auth/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    account?: AccountInfo;
    fleets?: SavedFleet[];
    error?: string;
  };
  if (!res.ok || !data.account) {
    throw new Error(data.error || "Failed to save email");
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
    throw new Error(data.error || "Failed to save fleet");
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

export async function requestCoachUpdate(params: {
  instruction: string;
  currentScript: string;
  lastSummary: BattleSummary | null;
}): Promise<{
  explanation: string;
  script: string;
  complexity: string;
  verified: boolean;
}> {
  const res = await fetch("/api/coach", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    explanation?: string;
    script?: string;
    complexity?: string;
    verified?: boolean;
    error?: string;
  };
  if (!res.ok || !data.script) {
    throw new Error(data.error || "Coach request failed");
  }
  return {
    explanation: data.explanation || "Updated your fleet SafeScript.",
    script: data.script,
    complexity: data.complexity || "O(n)",
    verified: Boolean(data.verified),
  };
}

export async function requestRivalAdapt(params: {
  rivalScript: string;
  lastSummary: BattleSummary;
  round: number;
}): Promise<{
  explanation: string;
  script: string;
  complexity: string;
}> {
  const res = await fetch("/api/rival/adapt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    explanation?: string;
    script?: string;
    complexity?: string;
    error?: string;
  };
  if (!res.ok || !data.script) {
    throw new Error(data.error || "Rival adaptation failed");
  }
  return {
    explanation: data.explanation || "Rival adapted its fleet software.",
    script: data.script,
    complexity: data.complexity || "O(n)",
  };
}

export async function recordMatch(params: {
  blueFleetId?: string | null;
  redFleetId?: string | null;
  opponentType: string;
  winner: "blue" | "red" | "draw";
  durationSec: number;
  summary: BattleSummary;
}): Promise<void> {
  await fetch("/api/matches", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  }).catch(() => {});
}
