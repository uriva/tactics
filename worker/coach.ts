import { compileShipScript } from "../src/safescript/engine.ts";

const SAFESCRIPT_SHIP_SPEC = `You are an elite tactical AI engineer writing SafeScript for an aerial modern combat squad (Counter-Terrorists vs Terrorists, 5v5) inside a circular urban compound (radius 1100) with concrete buildings, blast walls, and cargo crates.

CRITICAL SAFESCRIPT SYNTAX RULES (STRICT — VIOLATIONS WILL FAIL COMPILATION):
- NO \`const\`, \`let\`, \`var\`. Assign directly: \`x = 1\`
- NO \`function\` keyword, NO \`async\`/\`await\`, NO \`export\`. Define functions as: \`fn = (a, b) => { return a + b }\` or \`fn = (a, b) => a + b\`
- NO \`for\`, \`while\`, \`do\`, recursion, \`class\`, \`new\`, \`try\`/\`catch\`/\`throw\`.
- Use top-level higher-order functions: \`map(fn, arr)\`, \`filter(fn, arr)\`, \`reduce(fn, init, arr)\`, \`find(fn, arr)\`, \`some(fn, arr)\`, \`every(fn, arr)\`, \`sortBy(fn, arr)\`. NEVER call \`arr.map(...)\` or \`arr.filter(...)\`.
- Use \`==\` and \`!=\` (not \`===\`).
- \`if cond { ... } else { ... }\` (parentheses optional). Ternary \`a ? b : c\`, optional chaining \`a?.b\`, nullish coalescing \`a ?? b\` are supported.
- Available math ops: \`mathSqrt(x)\`, \`mathAbs(x)\`, \`mathFloor(x)\`, \`mathCeil(x)\`, \`mathRound(x)\`, \`mathSin(x)\`, \`mathCos(x)\`, \`mathAtan2({ y, x })\`, \`mathMin({ a, b })\`, \`mathMax({ a, b })\`, \`mathPow({ base, exp })\`, \`mathClamp({ value, min, max })\`.
- Must define entry function: \`step = (state) => { ... }\`

OPERATIVE API (\`state\` input to \`step(state)\` — all vectors are 2D \`[x, y]\`):
- \`state.tick\`: integer tick counter (10 ticks/sec)
- \`state.round\`: current round number
- \`state.self\`: \`{ id, name, index (0..4), team ("blue"=CT | "red"=T), pos: [x,y], vel: [x,y], heading: [x,y], hp (0..100), maxHp, energy (0..100), maxEnergy, cooldown (sec), radius (16), arenaRadius (1100) }\`
- \`state.sensors.enemies\`: enemies within 760u: \`[{ id, name, pos: [x,y], vel: [x,y], heading, hp, dist, occluded }]\` (\`occluded\` is true if a building/wall/crate blocks line-of-sight)
- \`state.sensors.allies\`: allies within 760u: \`[{ id, name, pos: [x,y], vel: [x,y], heading, hp, dist, occluded }]\`
- \`state.sensors.projectiles\`: nearby rifle tracers: \`[{ pos: [x,y], vel: [x,y], team, dist }]\`
- \`state.sensors.structures\`: nearby compound cover within 760u: \`[{ id, name, kind: "building"|"wall"|"crate", pos: [cx,cy], w, h, radius, dist }]\` (\`dist\` is clearance from structure edge; structures block bullets and line-of-sight)
- \`state.inbox\`: squad radio transmissions sent last tick: \`[{ from, channel, payload, tick }]\`
- \`state.memory\`: persisted object returned by previous tick's \`memory\` field.

RETURN OBJECT FROM \`step(state)\`:
{
  move: [mx, my],                // desired 2D movement direction (clamped to length 1)
  fire: false | { aim: [x,y] },  // fire rifle round (speed ~780, range ~950, costs 12 energy)
  transmit: null | { channel: "contact", payload: { ... } }, // squad radio broadcast (costs 1 energy)
  memory: { ... }                // optional persisted state for next tick
}

RESPONSE FORMAT:
Return ONLY valid JSON with two keys:
{
  "explanation": "1-2 concise sentences explaining what you changed in the fleet's SafeScript.",
  "script": "// complete valid SafeScript source defining step = (state) => { ... }"
}`;

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: { message?: string };
}

async function callGeminiJson(
  apiKey: string,
  userPrompt: string,
): Promise<{ explanation: string; script: string }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: SAFESCRIPT_SHIP_SPEC }],
      },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.45,
        responseMimeType: "application/json",
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Gemini API error (${res.status}): ${body.slice(0, 220)}`);
  }

  const data = (await res.json()) as GeminiResponse;
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
  if (!text) {
    throw new Error(data.error?.message || "Empty response from Gemini");
  }

  const parsed = JSON.parse(text) as { explanation?: string; script?: string };
  if (typeof parsed.script !== "string" || !parsed.script.trim()) {
    throw new Error("Gemini did not return a SafeScript string");
  }

  return {
    explanation:
      typeof parsed.explanation === "string" && parsed.explanation.trim()
        ? parsed.explanation.trim()
        : "Updated fleet SafeScript.",
    script: parsed.script.trim(),
  };
}

export interface CoachResult {
  explanation: string;
  script: string;
  complexity: string;
  verified: boolean;
}

export async function generateVerifiedShipScript(
  apiKey: string,
  userPrompt: string,
): Promise<CoachResult> {
  let attempt = await callGeminiJson(apiKey, userPrompt);
  let check = compileShipScript(attempt.script);

  if (!check.ok || !check.compiled) {
    // One automatic repair pass with the exact SafeScript compiler error
    const repairPrompt = `${userPrompt}

Your previous SafeScript failed static compilation with this exact error:
${check.error}

Previous script:
\`\`\`safescript
${attempt.script}
\`\`\`

Fix the error strictly obeying SafeScript syntax (no const/let/var, no loops, use top-level map/filter/sortBy/find, use == instead of ===) and return valid JSON with "explanation" and "script".`;

    attempt = await callGeminiJson(apiKey, repairPrompt);
    check = compileShipScript(attempt.script);
  }

  if (!check.ok || !check.compiled) {
    throw new Error(
      `Generated SafeScript failed verification: ${check.error}`,
    );
  }

  return {
    explanation: attempt.explanation,
    script: attempt.script,
    complexity: check.compiled.complexity,
    verified: true,
  };
}
