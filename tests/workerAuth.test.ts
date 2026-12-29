import { describe, expect, it, vi } from "vitest";
import app from "../worker/index.ts";
import type { Env } from "../worker/types.ts";

interface StoredRow {
  [key: string]: unknown;
}

function createMockDb() {
  const accounts = new Map<string, StoredRow>();
  const sessions = new Map<string, StoredRow>();
  const authCodes = new Map<string, StoredRow>();
  const fleets = new Map<string, StoredRow>();
  const brains = new Map<string, StoredRow>();
  const matches: StoredRow[] = [];

  const prepare = (sql: string) => {
    const normalized = sql.replace(/\s+/g, " ").trim();
    let bound: unknown[] = [];

    const stmt = {
      bind(...args: unknown[]) {
        bound = args;
        return stmt;
      },
      async first<T = StoredRow>(): Promise<T | null> {
        if (normalized.startsWith("SELECT a.id, a.email, a.display_name, a.created_at FROM sessions s")) {
          const [token, now] = bound as [string, number];
          const s = sessions.get(token);
          if (!s || Number(s.expires_at) <= now) return null;
          const acc = accounts.get(String(s.account_id));
          return (acc as T) ?? null;
        }
        if (normalized.startsWith("SELECT created_at FROM auth_codes WHERE email = ?")) {
          const [email] = bound as [string];
          const rows = [...authCodes.values()]
            .filter((r) => r.email === email)
            .sort((a, b) => Number(b.created_at) - Number(a.created_at));
          return (rows[0] as T) ?? null;
        }
        if (normalized.startsWith("SELECT * FROM auth_codes WHERE email = ? AND expires_at > ?")) {
          const [email, now] = bound as [string, number];
          const rows = [...authCodes.values()]
            .filter((r) => r.email === email && Number(r.expires_at) > now)
            .sort((a, b) => Number(b.created_at) - Number(a.created_at));
          return (rows[0] as T) ?? null;
        }
        if (normalized.startsWith("SELECT * FROM accounts WHERE email = ?")) {
          const [email] = bound as [string];
          const acc = [...accounts.values()].find((a) => a.email === email);
          return (acc as T) ?? null;
        }
        if (normalized.startsWith("SELECT COUNT(*) as cnt FROM fleets WHERE account_id = ?")) {
          const [accountId] = bound as [string];
          const cnt = [...fleets.values()].filter((f) => f.account_id === accountId).length;
          return { cnt } as T;
        }
        if (normalized.startsWith("SELECT * FROM fleets WHERE id = ?")) {
          const [id] = bound as [string];
          return ((fleets.get(id) as T) ?? null);
        }
        if (normalized.startsWith("SELECT account_id FROM brains WHERE id = ?")) {
          const [id] = bound as [string];
          const b = brains.get(id);
          return (b ? ({ account_id: b.account_id } as T) : null);
        }
        if (normalized.startsWith("SELECT * FROM brains WHERE id = ?")) {
          const [id] = bound as [string];
          return ((brains.get(id) as T) ?? null);
        }
        return null;
      },
      async all<T = StoredRow>(): Promise<{ results: T[] }> {
        if (normalized.startsWith("SELECT * FROM fleets WHERE account_id = ?")) {
          const [accountId] = bound as [string];
          const results = [...fleets.values()].filter((f) => f.account_id === accountId);
          return { results: results as T[] };
        }
        return { results: [] };
      },
      async run(): Promise<{ success: boolean; meta: { changes: number } }> {
        let changes = 1;
        if (normalized.startsWith("CREATE TABLE IF NOT EXISTS auth_codes")) {
          changes = 0;
        } else if (normalized.startsWith("DELETE FROM auth_codes WHERE email = ? OR expires_at <= ?")) {
          const [email, now] = bound as [string, number];
          changes = 0;
          for (const [id, r] of authCodes.entries()) {
            if (r.email === email || Number(r.expires_at) <= now) {
              authCodes.delete(id);
              changes++;
            }
          }
        } else if (normalized.startsWith("DELETE FROM auth_codes WHERE id = ? AND code_hash = ?")) {
          const [id, codeHash, now, maxAttempts] = bound as [string, string, number, number];
          const r = authCodes.get(id);
          if (
            r &&
            r.code_hash === codeHash &&
            Number(r.expires_at) > now &&
            Number(r.attempts) < maxAttempts
          ) {
            authCodes.delete(id);
            changes = 1;
          } else {
            changes = 0;
          }
        } else if (normalized.startsWith("DELETE FROM auth_codes WHERE id = ?")) {
          const [id] = bound as [string];
          changes = authCodes.delete(id) ? 1 : 0;
        } else if (normalized.startsWith("UPDATE auth_codes SET attempts = attempts + 1 WHERE id = ?")) {
          const [id] = bound as [string];
          const r = authCodes.get(id);
          if (r) {
            r.attempts = Number(r.attempts) + 1;
          }
        } else if (normalized.startsWith("INSERT INTO auth_codes")) {
          const [id, email, codeHash, expiresAt, createdAt] = bound as [string, string, string, number, number];
          authCodes.set(id, { id, email, code_hash: codeHash, attempts: 0, expires_at: expiresAt, created_at: createdAt });
        } else if (normalized.startsWith("INSERT INTO accounts")) {
          const [id, email, displayName, createdAt] = bound as [string, string, string, number];
          accounts.set(id, { id, email, display_name: displayName, created_at: createdAt });
        } else if (normalized.startsWith("INSERT INTO sessions")) {
          const [token, accountId, expiresAt, createdAt] = bound as [string, string, number, number];
          sessions.set(token, { token, account_id: accountId, expires_at: expiresAt, created_at: createdAt });
        } else if (normalized.startsWith("INSERT INTO matches")) {
          matches.push({ id: bound[0], blue_fleet_id: bound[1], red_fleet_id: bound[2], winner: bound[6] });
        } else if (normalized.startsWith("INSERT INTO brains")) {
          const [id, accountId, author, complexity, createdAt, updatedAt] = bound as [string, string | null, string, string, number, number];
          brains.set(id, {
            id,
            account_id: accountId,
            author_name: author,
            complexity,
            elo: 1200,
            wins: 0,
            losses: 0,
            draws: 0,
            matches_played: 0,
            created_at: createdAt,
            updated_at: updatedAt,
          });
        } else if (normalized.startsWith("UPDATE brains SET")) {
          const id = String(bound[bound.length - 1]);
          const b = brains.get(id);
          if (b && normalized.includes("elo = ?")) {
            b.elo = bound[0];
          }
        } else if (normalized.startsWith("UPDATE fleets SET")) {
          const [elo, id] = bound as [number, string];
          const f = fleets.get(id);
          if (f) f.elo = elo;
        }
        return { success: true, meta: { changes } };
      },
    };
    return stmt;
  };

  return {
    db: { prepare } as unknown as D1Database,
    accounts,
    sessions,
    authCodes,
    fleets,
    brains,
    matches,
  };
}

function makeEnv(db: D1Database, resendKey?: string): Env {
  return {
    DB: db,
    ASSETS: { fetch: async () => new Response("not found", { status: 404 }) } as unknown as Fetcher,
    RESEND_API_KEY: resendKey,
  };
}

describe("tactics worker auth & ranked match security", () => {
  it("disables passwordless /api/auth/email takeover", async () => {
    const mock = createMockDb();
    const res = await app.request(
      "http://localhost/api/auth/email",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "victim@example.com" }),
      },
      makeEnv(mock.db, "re_test_key"),
    );
    expect(res.status).toBe(401);
    expect(mock.sessions.size).toBe(0);
  });

  it("fails closed on /api/auth/email/request when RESEND_API_KEY is missing", async () => {
    const mock = createMockDb();
    const res = await app.request(
      "http://localhost/api/auth/email/request",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "player@example.com" }),
      },
      makeEnv(mock.db, undefined),
    );
    expect(res.status).toBe(503);
    expect(mock.authCodes.size).toBe(0);
  });

  it("completes magic-code verification, rejects wrong/replayed codes, and gates /api/matches", async () => {
    const mock = createMockDb();
    let capturedCode = "";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
        const m = body.text?.match(/\b(\d{6})\b/);
        capturedCode = m?.[1] ?? "";
        return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
      });

    try {
      const env = makeEnv(mock.db, "re_test_key");

      // Step 1: request magic code
      const reqRes = await app.request(
        "http://localhost/api/auth/email/request",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "player@example.com" }),
        },
        env,
      );
      expect(reqRes.status).toBe(200);
      const reqJson = (await reqRes.json()) as Record<string, unknown>;
      expect(reqJson.code).toBeUndefined();
      expect(capturedCode).toMatch(/^\d{6}$/);

      // Wrong code fails
      const badVerify = await app.request(
        "http://localhost/api/auth/email/verify",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "player@example.com",
            code: capturedCode === "000000" ? "111111" : "000000",
          }),
        },
        env,
      );
      expect(badVerify.status).toBe(401);

      // Correct code succeeds and sets cookie
      const okVerify = await app.request(
        "http://localhost/api/auth/email/verify",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "player@example.com",
            code: capturedCode,
            displayName: "Ace",
          }),
        },
        env,
      );
      expect(okVerify.status).toBe(200);
      const cookieHeader = okVerify.headers.get("set-cookie") ?? "";
      const sessionCookie = cookieHeader.split(";")[0];
      expect(sessionCookie).toContain("tactics_session=");

      // Replay of same code fails
      const replayRes = await app.request(
        "http://localhost/api/auth/email/verify",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "player@example.com",
            code: capturedCode,
          }),
        },
        env,
      );
      expect(replayRes.status).toBe(401);

      // Unauthenticated POST /api/matches is rejected (401)
      const unauthMatch = await app.request(
        "http://localhost/api/matches",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            blueBrainId: "brain-a",
            redBrainId: "brain-b",
            winner: "blue",
            durationSec: 45,
          }),
        },
        env,
      );
      expect(unauthMatch.status).toBe(401);

      // Authenticated caller cannot tamper with another user's fleet
      mock.fleets.set("flt_victim", {
        id: "flt_victim",
        share_code: "abc1234",
        account_id: "acc_other",
        author_name: "Victim",
        name: "VictimFleet",
        script: "step = (s) => ({ thrust: [0,0,0], fire: false })",
        complexity: "O(1)",
        elo: 1500,
        wins: 10,
        losses: 0,
        is_public: 1,
        created_at: Date.now(),
        updated_at: Date.now(),
      });
      const idorMatch = await app.request(
        "http://localhost/api/matches",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: sessionCookie,
          },
          body: JSON.stringify({
            blueFleetId: "flt_victim",
            redBrainId: "brain-b",
            winner: "red",
            durationSec: 45,
          }),
        },
        env,
      );
      expect(idorMatch.status).toBe(403);

      // Authenticated caller can record a match for their own brain
      const okMatch = await app.request(
        "http://localhost/api/matches",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: sessionCookie,
          },
          body: JSON.stringify({
            blueBrainId: "my-brain",
            redBrainId: "computer-brain",
            winner: "blue",
            durationSec: 45,
          }),
        },
        env,
      );
      expect(okMatch.status).toBe(200);
      expect(mock.matches.length).toBe(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
