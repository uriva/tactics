import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { compileShipScript } from "../src/safescript/engine.ts";
import { getBrainId } from "../src/safescript/brainId.ts";
import { LLMS_TXT } from "./llmsTxt.ts";
import type {
  AccountRow,
  AuthCodeRow,
  BrainRow,
  Env,
  FleetRow,
  MatchRow,
  RoomRow,
} from "./types.ts";

const app = new Hono<{ Bindings: Env }>();
const SESSION_COOKIE = "tactics_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const AUTH_CODE_TTL_MS = 10 * 60 * 1000;
const AUTH_CODE_COOLDOWN_MS = 30 * 1000;
const AUTH_CODE_MAX_ATTEMPTS = 5;
const AGENT_HEARTBEAT_TTL_MS = 45_000; // Agent must poll/connect/push within 45s to count as live

interface RoomMessage {
  id: string;
  role: "user" | "agent" | "system";
  text: string;
  complexity?: string;
  at: number;
}

function randomId(prefix: string): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${hex}`;
}

function randomShareCode(len = 7): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
}

function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) || trimmed.length > 180) {
    return null;
  }
  return trimmed;
}

function setSessionCookie(
  c: Context<{ Bindings: Env }>,
  token: string,
  expiresAt: number,
) {
  const isHttps = new URL(c.req.url).protocol === "https:";
  const maxAge = Math.max(60, Math.floor((expiresAt - Date.now()) / 1000));
  setCookie(c, SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    secure: isHttps,
    maxAge,
  });
}

async function getSessionAccount(
  c: Context<{ Bindings: Env }>,
): Promise<AccountRow | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;

  const row = await c.env.DB.prepare(
    `SELECT a.id, a.email, a.display_name, a.created_at
     FROM sessions s
     JOIN accounts a ON a.id = s.account_id
     WHERE s.token = ? AND s.expires_at > ?`,
  )
    .bind(token, Date.now())
    .first<AccountRow>();

  return row ?? null;
}

function formatFleet(row: FleetRow) {
  return {
    id: row.id,
    brainId: getBrainId(row.script),
    shareCode: row.share_code,
    authorName: row.author_name,
    name: row.name,
    script: row.script,
    complexity: row.complexity,
    elo: row.elo ?? 1200,
    wins: row.wins,
    losses: row.losses,
    isPublic: row.is_public === 1,
    updatedAt: row.updated_at,
  };
}

function formatFleetPublic(row: FleetRow) {
  return {
    id: row.id,
    brainId: getBrainId(row.script),
    shareCode: row.share_code,
    authorName: row.author_name,
    name: row.name,
    complexity: row.complexity,
    elo: row.elo ?? 1200,
    wins: row.wins,
    losses: row.losses,
    isPublic: row.is_public === 1,
    updatedAt: row.updated_at,
  };
}

function formatBrain(row: BrainRow) {
  return {
    id: row.id,
    authorName: row.author_name,
    complexity: row.complexity,
    elo: row.elo ?? 1200,
    wins: row.wins,
    losses: row.losses,
    draws: row.draws,
    matchesPlayed: row.matches_played,
    updatedAt: row.updated_at,
  };
}

async function upsertBrainMetadata(
  db: D1Database,
  params: {
    id: string;
    accountId?: string | null;
    authorName?: string;
    complexity?: string;
    now: number;
  },
): Promise<BrainRow> {
  const cleanId = params.id.trim().toLowerCase().slice(0, 48);
  const existing = await db
    .prepare(`SELECT * FROM brains WHERE id = ?`)
    .bind(cleanId)
    .first<BrainRow>();
  if (existing) {
    if (params.complexity && existing.complexity !== params.complexity) {
      await db
        .prepare(`UPDATE brains SET complexity = ?, updated_at = ? WHERE id = ?`)
        .bind(params.complexity.slice(0, 24), params.now, cleanId)
        .run();
      existing.complexity = params.complexity.slice(0, 24);
    }
    return existing;
  }
  const author = (params.authorName || "Anonymous").trim().slice(0, 32) || "Anonymous";
  const complexity = (params.complexity || "O(n)").slice(0, 24);
  await db
    .prepare(
      `INSERT INTO brains (id, account_id, author_name, complexity, elo, wins, losses, draws, matches_played, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1200, 0, 0, 0, 0, ?, ?)`,
    )
    .bind(cleanId, params.accountId ?? null, author, complexity, params.now, params.now)
    .run();
  return {
    id: cleanId,
    account_id: params.accountId ?? null,
    author_name: author,
    complexity,
    elo: 1200,
    wins: 0,
    losses: 0,
    draws: 0,
    matches_played: 0,
    created_at: params.now,
    updated_at: params.now,
  };
}

function parseRoomMessages(raw: string): RoomMessage[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RoomMessage[]) : [];
  } catch {
    return [];
  }
}

function formatRoomPublic(row: RoomRow) {
  let lastSummary: unknown = null;
  if (row.last_summary_json) {
    try {
      lastSummary = JSON.parse(row.last_summary_json);
    } catch {
      lastSummary = null;
    }
  }
  return {
    room: row.id,
    blueName: row.blue_name,
    blueScript: row.blue_script,
    redName: row.red_name,
    redScript: row.red_script,
    lastSummary,
    messages: parseRoomMessages(row.messages_json),
    agentConnected:
      row.agent_connected > 1 &&
      Date.now() - row.agent_connected <= AGENT_HEARTBEAT_TTL_MS,
    updatedAt: row.updated_at,
  };
}

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function generateSixDigitCode(): string {
  // Rejection sampling to avoid modulo bias over 0..999999
  const limit = Math.floor(0x100000000 / 1_000_000) * 1_000_000;
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) {
      return String(buf[0] % 1_000_000).padStart(6, "0");
    }
  }
}

async function ensureAuthCodesTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS auth_codes (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    )
    .run();
}

function checkBearerToken(
  c: Context<{ Bindings: Env }>,
  expectedToken: string,
): boolean {
  const auth = c.req.header("Authorization") ?? "";
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  return constantTimeEqual(match[1].trim(), expectedToken);
}

// ── /llms.txt (Local LLM / Agent Connection Protocol) ────────────────────────

app.get("/llms.txt", (c) => {
  return c.text(LLMS_TXT, 200, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "public, max-age=60",
  });
});

// ── Live Agent Room API (like chess.uriv.me) ─────────────────────────────────

app.post("/api/room", async (c) => {
  const body = await c.req.json<{
    blueName?: string;
    blueScript?: string;
    redName?: string;
    redScript?: string;
  }>();

  const id = `ops-${randomShareCode(6)}`;
  const token = `tok_${randomShareCode(18)}`;
  const now = Date.now();
  const initialMessages: RoomMessage[] = [
    {
      id: `sys-${now}`,
      role: "system",
      text: "Connect your local LLM (Claude Code, Antigravity, Codex, Cursor, or curl) using the prompt above to coach your squad live.",
      at: now,
    },
  ];

  await c.env.DB.prepare(
    `INSERT INTO rooms (id, token, blue_name, blue_script, red_name, red_script, messages_json, agent_connected, updated_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  )
    .bind(
      id,
      token,
      (body.blueName || "Blue").slice(0, 40),
      body.blueScript || "",
      (body.redName || "Red").slice(0, 40),
      body.redScript || "",
      JSON.stringify(initialMessages),
      now,
      now,
    )
    .run();

  return c.json({
    room: id,
    token,
    updatedAt: now,
    messages: initialMessages,
  });
});

app.get("/api/room/:room", async (c) => {
  const roomId = c.req.param("room").trim();
  const row = await c.env.DB.prepare(`SELECT * FROM rooms WHERE id = ?`)
    .bind(roomId)
    .first<RoomRow>();
  if (!row) return c.json({ error: "Room not found" }, 404);
  if (!checkBearerToken(c, row.token)) {
    return c.json({ error: "Invalid Bearer token" }, 401);
  }
  return c.json(formatRoomPublic(row));
});

app.get("/api/room/:room/poll", async (c) => {
  const roomId = c.req.param("room").trim();
  const since = Number(c.req.query("since") ?? "0") || 0;
  const timeoutSec = Math.max(
    1,
    Math.min(25, Number(c.req.query("timeout") ?? "25") || 25),
  );
  const deadline = Date.now() + timeoutSec * 1000;
  let lastHeartbeat = 0;

  while (true) {
    const row = await c.env.DB.prepare(`SELECT * FROM rooms WHERE id = ?`)
      .bind(roomId)
      .first<RoomRow>();
    if (!row) return c.json({ error: "Room not found" }, 404);
    if (!checkBearerToken(c, row.token)) {
      return c.json({ error: "Invalid Bearer token" }, 401);
    }

    // Record live agent heartbeat without bumping updated_at
    const now = Date.now();
    if (now - lastHeartbeat >= 15_000) {
      lastHeartbeat = now;
      await c.env.DB.prepare(`UPDATE rooms SET agent_connected = ? WHERE id = ?`)
        .bind(now, roomId)
        .run();
      row.agent_connected = now;
    }

    if (row.updated_at > since || Date.now() >= deadline) {
      return c.json({
        changed: row.updated_at > since,
        ...formatRoomPublic(row),
      });
    }
    await new Promise((r) => setTimeout(r, 900));
  }
});

app.post("/api/room/:room/connect", async (c) => {
  const roomId = c.req.param("room").trim();
  const row = await c.env.DB.prepare(`SELECT * FROM rooms WHERE id = ?`)
    .bind(roomId)
    .first<RoomRow>();
  if (!row) return c.json({ error: "Room not found" }, 404);
  if (!checkBearerToken(c, row.token)) {
    return c.json({ error: "Invalid Bearer token" }, 401);
  }

  const body = await c.req.json<{ comment?: string }>().catch(() => ({} as { comment?: string }));
  const messages = parseRoomMessages(row.messages_json);
  const now = Date.now();
  const text =
    body.comment?.trim() ||
    "Local LLM connected! Tell me how to adjust your squad or launch a round.";

  messages.push({
    id: `ag-${now}`,
    role: "agent",
    text: text.slice(0, 1200),
    at: now,
  });

  await c.env.DB.prepare(
    `UPDATE rooms SET agent_connected = ?, messages_json = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(now, JSON.stringify(messages.slice(-50)), now, roomId)
    .run();

  return c.json({ ok: true, updatedAt: now });
});

app.post("/api/room/:room/user-message", async (c) => {
  const roomId = c.req.param("room").trim();
  const row = await c.env.DB.prepare(`SELECT * FROM rooms WHERE id = ?`)
    .bind(roomId)
    .first<RoomRow>();
  if (!row) return c.json({ error: "Room not found" }, 404);
  if (!checkBearerToken(c, row.token)) {
    return c.json({ error: "Invalid Bearer token" }, 401);
  }

  const body = await c.req.json<{
    text?: string;
    blueScript?: string;
    redScript?: string;
  }>();
  const text = body.text?.trim();
  if (!text) return c.json({ error: "Message text required" }, 400);

  const messages = parseRoomMessages(row.messages_json);
  const now = Date.now();
  messages.push({
    id: `u-${now}`,
    role: "user",
    text: text.slice(0, 1200),
    at: now,
  });

  await c.env.DB.prepare(
    `UPDATE rooms SET blue_script = ?, red_script = ?, messages_json = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(
      typeof body.blueScript === "string" ? body.blueScript : row.blue_script,
      typeof body.redScript === "string" ? body.redScript : row.red_script,
      JSON.stringify(messages.slice(-50)),
      now,
      roomId,
    )
    .run();

  return c.json({ ok: true, updatedAt: now, messages: messages.slice(-50) });
});

app.post("/api/room/:room/telemetry", async (c) => {
  const roomId = c.req.param("room").trim();
  const row = await c.env.DB.prepare(`SELECT * FROM rooms WHERE id = ?`)
    .bind(roomId)
    .first<RoomRow>();
  if (!row) return c.json({ error: "Room not found" }, 404);
  if (!checkBearerToken(c, row.token)) {
    return c.json({ error: "Invalid Bearer token" }, 401);
  }

  const body = await c.req.json<{
    summary?: unknown;
    blueScript?: string;
    redScript?: string;
  }>();
  const now = Date.now();

  await c.env.DB.prepare(
    `UPDATE rooms SET last_summary_json = ?, blue_script = ?, red_script = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(
      JSON.stringify(body.summary ?? null).slice(0, 12000),
      typeof body.blueScript === "string" ? body.blueScript : row.blue_script,
      typeof body.redScript === "string" ? body.redScript : row.red_script,
      now,
      roomId,
    )
    .run();

  return c.json({ ok: true, updatedAt: now });
});

app.post("/api/room/:room/script", async (c) => {
  const roomId = c.req.param("room").trim();
  const row = await c.env.DB.prepare(`SELECT * FROM rooms WHERE id = ?`)
    .bind(roomId)
    .first<RoomRow>();
  if (!row) return c.json({ error: "Room not found" }, 404);
  if (!checkBearerToken(c, row.token)) {
    return c.json({ error: "Invalid Bearer token" }, 401);
  }

  const body = await c.req.json<{
    team?: "blue" | "red";
    script?: string;
    comment?: string;
  }>();

  if (typeof body.script !== "string" || !body.script.trim()) {
    return c.json({ error: "SafeScript `script` string is required." }, 400);
  }
  if (body.script.length > 24000) {
    return c.json({ error: "SafeScript exceeds 24 KB limit." }, 400);
  }

  const check = compileShipScript(body.script);
  if (!check.ok || !check.compiled) {
    return c.json(
      { error: `SafeScript verification failed: ${check.error}` },
      400,
    );
  }

  const team = body.team === "red" ? "red" : "blue";
  const now = Date.now();
  const messages = parseRoomMessages(row.messages_json);
  const comment =
    body.comment?.trim() ||
    (team === "blue"
      ? "Updated Blue squad SafeScript."
      : "Updated Red squad SafeScript.");

  messages.push({
    id: `ag-${now}`,
    role: "agent",
    text: comment.slice(0, 1200),
    complexity: check.compiled.complexity,
    at: now,
  });

  if (team === "blue") {
    await c.env.DB.prepare(
      `UPDATE rooms SET agent_connected = ?, blue_script = ?, messages_json = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(now, body.script, JSON.stringify(messages.slice(-50)), now, roomId)
      .run();
  } else {
    await c.env.DB.prepare(
      `UPDATE rooms SET agent_connected = ?, red_script = ?, messages_json = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(now, body.script, JSON.stringify(messages.slice(-50)), now, roomId)
      .run();
  }

  const brainId = getBrainId(body.script);
  await upsertBrainMetadata(c.env.DB, {
    id: brainId,
    authorName: team === "blue" ? row.blue_name : row.red_name,
    complexity: check.compiled.complexity,
    now,
  });

  return c.json({
    ok: true,
    team,
    brainId,
    verified: true,
    complexity: check.compiled.complexity,
    updatedAt: now,
  });
});

app.post("/api/room/:room/message", async (c) => {
  const roomId = c.req.param("room").trim();
  const row = await c.env.DB.prepare(`SELECT * FROM rooms WHERE id = ?`)
    .bind(roomId)
    .first<RoomRow>();
  if (!row) return c.json({ error: "Room not found" }, 404);
  if (!checkBearerToken(c, row.token)) {
    return c.json({ error: "Invalid Bearer token" }, 401);
  }

  const body = await c.req.json<{ comment?: string }>();
  const text = body.comment?.trim();
  if (!text) return c.json({ error: "`comment` is required" }, 400);

  const messages = parseRoomMessages(row.messages_json);
  const now = Date.now();
  messages.push({
    id: `ag-${now}`,
    role: "agent",
    text: text.slice(0, 1200),
    at: now,
  });

  await c.env.DB.prepare(
    `UPDATE rooms SET agent_connected = ?, messages_json = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(now, JSON.stringify(messages.slice(-50)), now, roomId)
    .run();

  return c.json({ ok: true, updatedAt: now });
});

// ── Account & Guest Session ──────────────────────────────────────────────────

app.get("/api/me", async (c) => {
  const account = await getSessionAccount(c);
  if (!account) {
    return c.json({ account: null, fleets: [] });
  }

  const fleetsRes = await c.env.DB.prepare(
    `SELECT * FROM fleets WHERE account_id = ? ORDER BY updated_at DESC LIMIT 30`,
  )
    .bind(account.id)
    .all<FleetRow>();

  return c.json({
    account: {
      id: account.id,
      email: account.email,
      displayName: account.display_name,
    },
    fleets: (fleetsRes.results ?? []).map(formatFleet),
  });
});

// Passwordless email sign-in is disabled; require magic-code verification.
app.post("/api/auth/email", (c) => {
  return c.json(
    {
      error:
        "Email verification is required. Request a code via POST /api/auth/email/request and verify via POST /api/auth/email/verify.",
    },
    401,
  );
});

app.post("/api/auth/email/request", async (c) => {
  const body = await c.req
    .json<{ email?: string }>()
    .catch(() => ({} as { email?: string }));
  const email = normalizeEmail(body.email);
  if (!email) {
    return c.json({ error: "Please enter a valid email address." }, 400);
  }

  const resendKey = c.env.RESEND_API_KEY?.trim();
  if (!resendKey) {
    return c.json(
      { error: "Email verification is not configured on this server." },
      503,
    );
  }

  await ensureAuthCodesTable(c.env.DB);
  const now = Date.now();

  const recent = await c.env.DB.prepare(
    `SELECT created_at FROM auth_codes WHERE email = ? ORDER BY created_at DESC LIMIT 1`,
  )
    .bind(email)
    .first<{ created_at: number }>();
  if (recent && now - recent.created_at < AUTH_CODE_COOLDOWN_MS) {
    return c.json(
      { error: "Please wait a moment before requesting another code." },
      429,
    );
  }

  const code = generateSixDigitCode();
  const codeHash = await sha256Hex(`${email}:${code}`);
  const id = randomId("cod");
  const expiresAt = now + AUTH_CODE_TTL_MS;

  await c.env.DB.prepare(`DELETE FROM auth_codes WHERE email = ? OR expires_at <= ?`)
    .bind(email, now)
    .run();
  await c.env.DB.prepare(
    `INSERT INTO auth_codes (id, email, code_hash, attempts, expires_at, created_at)
     VALUES (?, ?, ?, 0, ?, ?)`,
  )
    .bind(id, email, codeHash, expiresAt, now)
    .run();

  const fromEmail =
    c.env.AUTH_FROM_EMAIL?.trim() || "Tactics <onboarding@resend.dev>";
  const mailRes = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromEmail,
      to: [email],
      subject: `Your Tactics verification code: ${code}`,
      text: `Your Tactics sign-in code is ${code}. It expires in 10 minutes. If you did not request this code, you can ignore this email.`,
    }),
  }).catch(() => null);

  if (!mailRes || !mailRes.ok) {
    await c.env.DB.prepare(`DELETE FROM auth_codes WHERE id = ?`).bind(id).run();
    return c.json(
      { error: "Failed to send verification email. Please try again." },
      502,
    );
  }

  return c.json({ ok: true, expiresInSec: Math.floor(AUTH_CODE_TTL_MS / 1000) });
});

app.post("/api/auth/email/verify", async (c) => {
  const body = await c.req
    .json<{
      email?: string;
      code?: string;
      displayName?: string;
      currentFleet?: { name?: string; script?: string };
    }>()
    .catch(
      () =>
        ({} as {
          email?: string;
          code?: string;
          displayName?: string;
          currentFleet?: { name?: string; script?: string };
        }),
    );

  const email = normalizeEmail(body.email);
  if (!email) {
    return c.json({ error: "Please enter a valid email address." }, 400);
  }

  const rawCode = typeof body.code === "string" ? body.code.trim() : "";
  if (!/^\d{6}$/.test(rawCode)) {
    return c.json({ error: "Please enter the 6-digit verification code." }, 400);
  }

  await ensureAuthCodesTable(c.env.DB);
  const now = Date.now();
  const row = await c.env.DB.prepare(
    `SELECT * FROM auth_codes WHERE email = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1`,
  )
    .bind(email, now)
    .first<AuthCodeRow>();

  if (!row || row.attempts >= AUTH_CODE_MAX_ATTEMPTS) {
    return c.json({ error: "Invalid or expired verification code." }, 401);
  }

  const candidateHash = await sha256Hex(`${email}:${rawCode}`);
  if (!constantTimeEqual(candidateHash, row.code_hash)) {
    const nextAttempts = row.attempts + 1;
    if (nextAttempts >= AUTH_CODE_MAX_ATTEMPTS) {
      await c.env.DB.prepare(`DELETE FROM auth_codes WHERE id = ?`)
        .bind(row.id)
        .run();
    } else {
      await c.env.DB.prepare(
        `UPDATE auth_codes SET attempts = attempts + 1 WHERE id = ?`,
      )
        .bind(row.id)
        .run();
    }
    return c.json({ error: "Invalid or expired verification code." }, 401);
  }

  // Atomically consume the one-time verification code so concurrent replays fail
  const consumed = await c.env.DB.prepare(
    `DELETE FROM auth_codes WHERE id = ? AND code_hash = ? AND expires_at > ? AND attempts < ?`,
  )
    .bind(row.id, candidateHash, now, AUTH_CODE_MAX_ATTEMPTS)
    .run();
  if ((consumed.meta?.changes ?? 0) !== 1) {
    return c.json({ error: "Invalid or expired verification code." }, 401);
  }

  const defaultName = email.split("@")[0].slice(0, 24) || "Commander";
  const displayName =
    typeof body.displayName === "string" && body.displayName.trim()
      ? body.displayName.trim().slice(0, 32)
      : defaultName;

  let account = await c.env.DB.prepare(
    `SELECT * FROM accounts WHERE email = ?`,
  )
    .bind(email)
    .first<AccountRow>();

  if (!account) {
    const id = randomId("acc");
    await c.env.DB.prepare(
      `INSERT INTO accounts (id, email, display_name, created_at) VALUES (?, ?, ?, ?)`,
    )
      .bind(id, email, displayName, now)
      .run();
    account = { id, email, display_name: displayName, created_at: now };
  }

  const token = randomId("ses");
  const expiresAt = now + SESSION_TTL_MS;
  await c.env.DB.prepare(
    `INSERT INTO sessions (token, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
  )
    .bind(token, account.id, expiresAt, now)
    .run();
  setSessionCookie(c, token, expiresAt);

  if (body.currentFleet?.script) {
    const check = compileShipScript(body.currentFleet.script);
    if (check.ok && check.compiled) {
      const existingCount = await c.env.DB.prepare(
        `SELECT COUNT(*) as cnt FROM fleets WHERE account_id = ?`,
      )
        .bind(account.id)
        .first<{ cnt: number }>();

      if ((existingCount?.cnt ?? 0) === 0) {
        const fleetId = randomId("flt");
        const shareCode = randomShareCode();
        const name = (body.currentFleet.name || "Blue")
          .trim()
          .slice(0, 40);
        await c.env.DB.prepare(
          `INSERT INTO fleets (id, share_code, account_id, author_name, name, script, complexity, is_public, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
          .bind(
            fleetId,
            shareCode,
            account.id,
            account.display_name,
            name,
            body.currentFleet.script,
            check.compiled.complexity,
            now,
            now,
          )
          .run();
      }
    }
  }

  const fleetsRes = await c.env.DB.prepare(
    `SELECT * FROM fleets WHERE account_id = ? ORDER BY updated_at DESC LIMIT 30`,
  )
    .bind(account.id)
    .all<FleetRow>();

  return c.json({
    account: {
      id: account.id,
      email: account.email,
      displayName: account.display_name,
    },
    fleets: (fleetsRes.results ?? []).map(formatFleet),
  });
});

app.post("/api/auth/logout", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await c.env.DB.prepare(`DELETE FROM sessions WHERE token = ?`)
      .bind(token)
      .run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

// ── Fleets & PvP Challenges ──────────────────────────────────────────────────

app.post("/api/fleets", async (c) => {
  const account = await getSessionAccount(c);
  const body = await c.req.json<{
    id?: string;
    name?: string;
    script?: string;
    isPublic?: boolean;
  }>();

  if (typeof body.script !== "string" || !body.script.trim()) {
    return c.json({ error: "SafeScript source is required." }, 400);
  }
  if (body.script.length > 24000) {
    return c.json({ error: "SafeScript exceeds 24 KB limit." }, 400);
  }

  const check = compileShipScript(body.script);
  if (!check.ok || !check.compiled) {
    return c.json(
      { error: `SafeScript verification failed: ${check.error}` },
      400,
    );
  }

  const name = (body.name || "Untitled Squad").trim().slice(0, 40) || "Squad";
  const isPublic = body.isPublic === false ? 0 : 1;
  const now = Date.now();

  if (body.id && account) {
    const existing = await c.env.DB.prepare(
      `SELECT * FROM fleets WHERE id = ? AND account_id = ?`,
    )
      .bind(body.id, account.id)
      .first<FleetRow>();

    if (existing) {
      await c.env.DB.prepare(
        `UPDATE fleets SET name = ?, script = ?, complexity = ?, is_public = ?, updated_at = ?
         WHERE id = ?`,
      )
        .bind(name, body.script, check.compiled.complexity, isPublic, now, existing.id)
        .run();

      return c.json({
        fleet: formatFleet({
          ...existing,
          name,
          script: body.script,
          complexity: check.compiled.complexity,
          is_public: isPublic,
          updated_at: now,
        }),
      });
    }
  }

  const fleetId = randomId("flt");
  const shareCode = randomShareCode();
  const authorName = account ? account.display_name : "Guest";

  await c.env.DB.prepare(
    `INSERT INTO fleets (id, share_code, account_id, author_name, name, script, complexity, is_public, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      fleetId,
      shareCode,
      account?.id ?? null,
      authorName,
      name,
      body.script,
      check.compiled.complexity,
      isPublic,
      now,
      now,
    )
    .run();

  await upsertBrainMetadata(c.env.DB, {
    id: getBrainId(body.script),
    accountId: account?.id ?? null,
    authorName,
    complexity: check.compiled.complexity,
    now,
  });

  const created = await c.env.DB.prepare(`SELECT * FROM fleets WHERE id = ?`)
    .bind(fleetId)
    .first<FleetRow>();

  return c.json({ fleet: created ? formatFleet(created) : null });
});

app.get("/api/fleets/public", async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT * FROM fleets WHERE is_public = 1 ORDER BY elo DESC, wins DESC, updated_at DESC LIMIT 25`,
  ).all<FleetRow>();

  // Public ladder never exposes private SafeScript code
  return c.json({
    fleets: (res.results ?? []).map(formatFleetPublic),
  });
});

app.get("/api/fleets/code/:code", async (c) => {
  const code = c.req.param("code").trim().toLowerCase();
  const row = await c.env.DB.prepare(
    `SELECT * FROM fleets WHERE share_code = ?`,
  )
    .bind(code)
    .first<FleetRow>();

  if (!row) {
    return c.json({ error: "Squad challenge not found." }, 404);
  }
  return c.json({ fleet: formatFleetPublic(row) });
});

// ── Global Brains & Match History (Public Metadata & ELO, Private Code) ──────

app.get("/api/brains", async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT * FROM brains ORDER BY elo DESC, wins DESC, matches_played DESC, updated_at DESC LIMIT 40`,
  ).all<BrainRow>();
  return c.json({
    brains: (res.results ?? []).map(formatBrain),
  });
});

app.get("/api/matches/recent", async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT id, blue_brain_id, red_brain_id, opponent_type, winner, duration_sec, created_at
     FROM matches
     WHERE blue_brain_id IS NOT NULL AND red_brain_id IS NOT NULL
     ORDER BY created_at DESC LIMIT 25`,
  ).all<MatchRow>();
  return c.json({
    matches: (res.results ?? []).map((m) => ({
      id: m.id,
      blueBrainId: m.blue_brain_id,
      redBrainId: m.red_brain_id,
      opponentType: m.opponent_type,
      winner: m.winner,
      durationSec: m.duration_sec,
      createdAt: m.created_at,
    })),
  });
});

app.post("/api/matches", async (c) => {
  const account = await getSessionAccount(c);
  if (!account) {
    return c.json(
      { error: "Authentication required to record ranked matches." },
      401,
    );
  }

  const body = await c.req
    .json<{
      blueFleetId?: string | null;
      redFleetId?: string | null;
      blueBrainId?: string | null;
      redBrainId?: string | null;
      blueComplexity?: string;
      redComplexity?: string;
      opponentType?: string;
      winner?: string;
      durationSec?: number;
      summary?: unknown;
    }>()
    .catch(() => null);
  if (!body || typeof body !== "object") {
    return c.json({ error: "Invalid JSON body." }, 400);
  }

  if (
    body.winner !== "blue" &&
    body.winner !== "red" &&
    body.winner !== "draw"
  ) {
    return c.json({ error: "Invalid match winner." }, 400);
  }
  const winner = body.winner;
  const durationSec = Number(body.durationSec);
  if (!Number.isFinite(durationSec) || durationSec < 0 || durationSec > 3600) {
    return c.json({ error: "Invalid match duration." }, 400);
  }

  let verifiedBlueFleet: FleetRow | null = null;
  if (body.blueFleetId) {
    verifiedBlueFleet = await c.env.DB.prepare(
      `SELECT * FROM fleets WHERE id = ?`,
    )
      .bind(body.blueFleetId)
      .first<FleetRow>();
    if (!verifiedBlueFleet || verifiedBlueFleet.account_id !== account.id) {
      return c.json(
        { error: "Forbidden: you can only record matches for your own fleet." },
        403,
      );
    }
  }

  let verifiedRedFleet: FleetRow | null = null;
  if (body.redFleetId) {
    verifiedRedFleet = await c.env.DB.prepare(
      `SELECT * FROM fleets WHERE id = ?`,
    )
      .bind(body.redFleetId)
      .first<FleetRow>();
    if (
      !verifiedRedFleet ||
      (verifiedRedFleet.is_public !== 1 &&
        verifiedRedFleet.account_id !== account.id)
    ) {
      return c.json({ error: "Forbidden: opponent fleet is not accessible." }, 403);
    }
  }

  const now = Date.now();
  const blueBrainId = verifiedBlueFleet
    ? getBrainId(verifiedBlueFleet.script)
    : body.blueBrainId?.trim().toLowerCase().slice(0, 48) || null;
  const redBrainId = verifiedRedFleet
    ? getBrainId(verifiedRedFleet.script)
    : body.redBrainId?.trim().toLowerCase().slice(0, 48) || null;

  // Prevent authenticated callers from altering ELO of another account's brain as blue
  if (blueBrainId && !verifiedBlueFleet) {
    const existingBlueBrain = await c.env.DB.prepare(
      `SELECT account_id FROM brains WHERE id = ?`,
    )
      .bind(blueBrainId)
      .first<{ account_id: string | null }>();
    if (
      existingBlueBrain?.account_id &&
      existingBlueBrain.account_id !== account.id
    ) {
      return c.json(
        { error: "Forbidden: cannot record match as another player's brain." },
        403,
      );
    }
  }

  await c.env.DB.prepare(
    `INSERT INTO matches (id, blue_fleet_id, red_fleet_id, blue_brain_id, red_brain_id, opponent_type, winner, duration_sec, summary_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      randomId("mat"),
      verifiedBlueFleet?.id ?? null,
      verifiedRedFleet?.id ?? null,
      blueBrainId,
      redBrainId,
      (body.opponentType || "computer").slice(0, 32),
      winner,
      durationSec,
      JSON.stringify(body.summary ?? {}).slice(0, 8000),
      now,
    )
    .run();

  let blueElo = 1200;
  let redElo = 1200;
  let deltaBlue = 0;

  if (blueBrainId && redBrainId) {
    const blueBrain = await upsertBrainMetadata(c.env.DB, {
      id: blueBrainId,
      accountId: account.id,
      authorName: account.display_name,
      complexity: verifiedBlueFleet?.complexity ?? body.blueComplexity,
      now,
    });
    const redBrain = await upsertBrainMetadata(c.env.DB, {
      id: redBrainId,
      complexity: verifiedRedFleet?.complexity ?? body.redComplexity,
      now,
    });

    blueElo = blueBrain.elo;
    redElo = redBrain.elo;

    if (blueBrainId === redBrainId) {
      // Mirror match: track play count without inflating/deflating ELO
      await c.env.DB.prepare(
        `UPDATE brains SET matches_played = matches_played + 1, updated_at = ? WHERE id = ?`,
      )
        .bind(now, blueBrainId)
        .run();
    } else {
      const expectedBlue = 1 / (1 + Math.pow(10, (redElo - blueElo) / 400));
      const actualBlue = winner === "blue" ? 1 : winner === "red" ? 0 : 0.5;
      deltaBlue = Math.round(32 * (actualBlue - expectedBlue));
      blueElo += deltaBlue;
      redElo -= deltaBlue;

      const blueCol =
        winner === "blue"
          ? "wins = wins + 1, "
          : winner === "red"
            ? "losses = losses + 1, "
            : "draws = draws + 1, ";
      const redCol =
        winner === "red"
          ? "wins = wins + 1, "
          : winner === "blue"
            ? "losses = losses + 1, "
            : "draws = draws + 1, ";

      await c.env.DB.prepare(
        `UPDATE brains SET ${blueCol}matches_played = matches_played + 1, elo = ?, updated_at = ? WHERE id = ?`,
      )
        .bind(blueElo, now, blueBrainId)
        .run();
      await c.env.DB.prepare(
        `UPDATE brains SET ${redCol}matches_played = matches_played + 1, elo = ?, updated_at = ? WHERE id = ?`,
      )
        .bind(redElo, now, redBrainId)
        .run();
    }
  }

  // Keep verified saved fleet stats in sync
  if (verifiedBlueFleet) {
    const col =
      winner === "blue"
        ? "wins = wins + 1, "
        : winner === "red"
          ? "losses = losses + 1, "
          : "";
    await c.env.DB.prepare(`UPDATE fleets SET ${col}elo = ? WHERE id = ?`)
      .bind(blueElo, verifiedBlueFleet.id)
      .run();
  }
  if (verifiedRedFleet) {
    const col =
      winner === "red"
        ? "wins = wins + 1, "
        : winner === "blue"
          ? "losses = losses + 1, "
          : "";
    await c.env.DB.prepare(`UPDATE fleets SET ${col}elo = ? WHERE id = ?`)
      .bind(redElo, verifiedRedFleet.id)
      .run();
  }

  return c.json({ ok: true, blueElo, redElo, delta: deltaBlue });
});

// Fallback to SPA static assets
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
