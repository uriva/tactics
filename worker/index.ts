import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { compileShipScript } from "../src/safescript/engine.ts";
import { generateVerifiedShipScript } from "./coach.ts";
import type { AccountRow, Env, FleetRow } from "./types.ts";

const app = new Hono<{ Bindings: Env }>();
const SESSION_COOKIE = "spaceships_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function randomId(prefix: string): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${hex}`;
}

function randomShareCode(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(7);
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
    shareCode: row.share_code,
    authorName: row.author_name,
    name: row.name,
    script: row.script,
    complexity: row.complexity,
    wins: row.wins,
    losses: row.losses,
    isPublic: row.is_public === 1,
    updatedAt: row.updated_at,
  };
}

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

app.post("/api/auth/email", async (c) => {
  const body = await c.req.json<{
    email?: string;
    displayName?: string;
    currentFleet?: { name?: string; script?: string };
  }>();

  const email = normalizeEmail(body.email);
  if (!email) {
    return c.json({ error: "Please enter a valid email address." }, 400);
  }

  const defaultName = email.split("@")[0].slice(0, 24) || "Commander";
  const displayName =
    typeof body.displayName === "string" && body.displayName.trim()
      ? body.displayName.trim().slice(0, 32)
      : defaultName;

  const now = Date.now();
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

  // Create session
  const token = randomId("ses");
  const expiresAt = now + SESSION_TTL_MS;
  await c.env.DB.prepare(
    `INSERT INTO sessions (token, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
  )
    .bind(token, account.id, expiresAt, now)
    .run();
  setSessionCookie(c, token, expiresAt);

  // If guest passed their current fleet, save it immediately so they keep their ships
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
        const name = (body.currentFleet.name || "My Fleet").trim().slice(0, 40);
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

  const name = (body.name || "Untitled Fleet").trim().slice(0, 40) || "Fleet";
  const isPublic = body.isPublic === false ? 0 : 1;
  const now = Date.now();

  // Update existing fleet owned by this account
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

  // Create new fleet (works for signed-in users AND for guest challenge links!)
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

  const created = await c.env.DB.prepare(`SELECT * FROM fleets WHERE id = ?`)
    .bind(fleetId)
    .first<FleetRow>();

  return c.json({ fleet: created ? formatFleet(created) : null });
});

app.get("/api/fleets/public", async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT * FROM fleets WHERE is_public = 1 ORDER BY wins DESC, updated_at DESC LIMIT 25`,
  ).all<FleetRow>();

  return c.json({
    fleets: (res.results ?? []).map(formatFleet),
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
    return c.json({ error: "Fleet challenge not found." }, 404);
  }
  return c.json({ fleet: formatFleet(row) });
});

app.post("/api/matches", async (c) => {
  const body = await c.req.json<{
    blueFleetId?: string | null;
    redFleetId?: string | null;
    opponentType?: string;
    winner?: string;
    durationSec?: number;
    summary?: unknown;
  }>();

  const winner =
    body.winner === "blue" || body.winner === "red" || body.winner === "draw"
      ? body.winner
      : "draw";
  const now = Date.now();

  await c.env.DB.prepare(
    `INSERT INTO matches (id, blue_fleet_id, red_fleet_id, opponent_type, winner, duration_sec, summary_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      randomId("mat"),
      body.blueFleetId ?? null,
      body.redFleetId ?? null,
      (body.opponentType || "computer").slice(0, 32),
      winner,
      Number(body.durationSec) || 0,
      JSON.stringify(body.summary ?? {}).slice(0, 8000),
      now,
    )
    .run();

  if (body.blueFleetId && winner !== "draw") {
    const col = winner === "blue" ? "wins" : "losses";
    await c.env.DB.prepare(`UPDATE fleets SET ${col} = ${col} + 1 WHERE id = ?`)
      .bind(body.blueFleetId)
      .run();
  }
  if (body.redFleetId && winner !== "draw") {
    const col = winner === "red" ? "wins" : "losses";
    await c.env.DB.prepare(`UPDATE fleets SET ${col} = ${col} + 1 WHERE id = ?`)
      .bind(body.redFleetId)
      .run();
  }

  return c.json({ ok: true });
});

// ── LLM Fleet Coach & Adaptive LLM Rival ─────────────────────────────────────

app.post("/api/coach", async (c) => {
  const apiKey = c.env.GEMINI_API_KEY;
  if (!apiKey) {
    return c.json(
      { error: "GEMINI_API_KEY is not configured on this server." },
      503,
    );
  }

  const body = await c.req.json<{
    instruction?: string;
    currentScript?: string;
    lastSummary?: unknown;
  }>();

  if (!body.instruction || !body.instruction.trim()) {
    return c.json({ error: "Tell your fleet engineer what to change." }, 400);
  }

  const prompt = `Commander instruction for modifying OUR fleet's SafeScript:
"${body.instruction.trim()}"

Current fleet SafeScript:
\`\`\`safescript
${body.currentScript || ""}
\`\`\`

${
  body.lastSummary
    ? `Last round battle telemetry:\n${JSON.stringify(body.lastSummary, null, 2)}`
    : "No round played yet."
}

Update the SafeScript to implement the commander's instruction cleanly, keeping wall avoidance and smart sensor/radio coordination.`;

  try {
    const result = await generateVerifiedShipScript(apiKey, prompt);
    return c.json(result);
  } catch (err) {
    return c.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to update SafeScript",
      },
      500,
    );
  }
});

app.post("/api/rival/adapt", async (c) => {
  const apiKey = c.env.GEMINI_API_KEY;
  if (!apiKey) {
    return c.json({ error: "GEMINI_API_KEY is not configured." }, 503);
  }

  const body = await c.req.json<{
    rivalScript?: string;
    lastSummary?: unknown;
    round?: number;
  }>();

  const prompt = `You are the opposing LLM Fleet Commander (Red Team) preparing for Round ${(body.round ?? 1) + 1}.
Analyze the last round's battle telemetry and evolve your Red Team SafeScript to counter the Blue Team's tactics!
Consider: radio coordination (focus fire, flanking calls, SOS), kiting/dodging incoming projectiles, formation spacing, or aggressive ambush.

Your current Red Team SafeScript:
\`\`\`safescript
${body.rivalScript || ""}
\`\`\`

Last round telemetry:
${JSON.stringify(body.lastSummary ?? {}, null, 2)}

Return an improved, valid SafeScript for Red Team.`;

  try {
    const result = await generateVerifiedShipScript(apiKey, prompt);
    return c.json(result);
  } catch (err) {
    return c.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to adapt rival script",
      },
      500,
    );
  }
});

// Fallback to SPA static assets
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
