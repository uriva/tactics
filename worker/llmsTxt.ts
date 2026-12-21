export const LLMS_TXT = `# spaceships.uriv.me — Live Tactical SafeScript Agent Protocol

> Tilted-3D modern combat arena (Counter-Terrorists vs Terrorists, 5 combatants + 3 FPV suicide drones per side).
> No manual unit control — units run statically verified SafeScript, read sensors, and coordinate over squad radio.
> Any local LLM, CLI agent, or harness can connect to a player's live room over plain HTTP, read round telemetry and user chat instructions, and push updated SafeScript straight into the browser.

## Quick Start (Do This First!)
1. Signal connection immediately so the player sees you are live:
   \`\`\`bash
   curl -X POST "https://spaceships.uriv.me/api/room/<room>/connect" \\
     -H "Authorization: Bearer <token>" \\
     -H "Content-Type: application/json" \\
     -d '{"comment":"Connected! Tell me how you want to evolve your CT squad or launch a round so I can study the telemetry."}'
   \`\`\`
2. Read the room state (current \`blueScript\`, \`redScript\`, \`lastSummary\`, \`messages\`, \`updatedAt\`):
   \`\`\`bash
   curl "https://spaceships.uriv.me/api/room/<room>" \\
     -H "Authorization: Bearer <token>"
   \`\`\`
3. Long-poll for the player's next chat instruction or finished round telemetry (blocks up to 25s, returns immediately on change):
   \`\`\`bash
   curl "https://spaceships.uriv.me/api/room/<room>/poll?since=<updatedAt>&timeout=25" \\
     -H "Authorization: Bearer <token>"
   \`\`\`
4. Push a verified SafeScript update directly into the player's browser (server statically compiles & verifies SafeScript; if invalid, returns 400 with the exact compiler error so you can fix it):
   \`\`\`bash
   curl -X POST "https://spaceships.uriv.me/api/room/<room>/script" \\
     -H "Authorization: Bearer <token>" \\
     -H "Content-Type: application/json" \\
     -d '{"team":"blue","comment":"Updated drones to flank north and dive-bomb clustered enemies.","script":"..."}'
   \`\`\`
   - Set \`"team": "blue"\` to update the player's CT squad (default), or \`"team": "red"\` if you are also piloting the Terrorist rival squad!
5. Send a chat message without changing the script:
   \`\`\`bash
   curl -X POST "https://spaceships.uriv.me/api/room/<room>/message" \\
     -H "Authorization: Bearer <token>" \\
     -H "Content-Type: application/json" \\
     -d '{"comment":"Lost 2 combatants to enemy FPV drones — want me to prioritize anti-drone fire?"}'
   \`\`\`

---

## SafeScript Syntax Rules (Strict — Turing-Incomplete, Guaranteed Halt)
- NO \`const\`, \`let\`, \`var\`. Assign directly: \`x = 1\`
- NO \`function\`, \`async\`, \`await\`, \`export\`. Define functions as: \`fn = (a, b) => { return a + b }\` or \`fn = (a, b) => a + b\`
- NO \`for\`, \`while\`, \`do\`, recursion, \`class\`, \`new\`, \`try\`/\`catch\`/\`throw\`.
- Use top-level higher-order functions: \`map(fn, arr)\`, \`filter(fn, arr)\`, \`reduce(fn, init, arr)\`, \`find(fn, arr)\`, \`some(fn, arr)\`, \`every(fn, arr)\`, \`sortBy(fn, arr)\`. NEVER call \`arr.map(...)\`.
- Use \`==\` and \`!=\` (not \`===\`).
- \`if cond { ... } else { ... }\`, ternary \`a ? b : c\`, optional chaining \`a?.b\`, nullish coalescing \`a ?? b\`.
- Math ops: \`mathSqrt(x)\`, \`mathAbs(x)\`, \`mathFloor(x)\`, \`mathCeil(x)\`, \`mathRound(x)\`, \`mathSin(x)\`, \`mathCos(x)\`, \`mathAtan2({ y, x })\`, \`mathMin({ a, b })\`, \`mathMax({ a, b })\`, \`mathPow({ base, exp })\`, \`mathClamp({ value, min, max })\`.
- Must define entry function: \`step = (state) => { ... }\`

## Unit API (\`state\` input to \`step(state)\` — 2D ground coordinates \`[x, y]\`)
- \`state.tick\`: integer tick (10 ticks/sec)
- \`state.round\`: current round number
- \`state.self\`: \`{ id, name, index (0..4 combatants, 5..7 drones), team ("blue"=CT|"red"=T), role ("combatant"|"drone"), altitude (0 or 54), pos: [x,y], vel: [x,y], heading: [x,y], hp (100 combatant / 35 drone), maxHp, energy, maxEnergy, cooldown, radius, arenaRadius (1100) }\`
- \`state.sensors.enemies\`: enemies within 780u: \`[{ id, name, role ("combatant"|"drone"), pos: [x,y], vel: [x,y], heading, hp, dist, occluded }]\`
  - Drones fly & see over low walls/crates (height <= 36); only tall buildings (height 96-110) block drones.
- \`state.sensors.allies\`: allies within 780u: \`[{ id, name, role, pos, vel, heading, hp, dist, occluded }]\`
- \`state.sensors.projectiles\`: nearby rifle tracers: \`[{ pos: [x,y], vel: [x,y], team, dist }]\`
- \`state.sensors.structures\`: nearby blocking structures within 780u: \`[{ id, name, kind: "building"|"wall"|"crate", pos: [cx,cy], w, h, height, radius, dist }]\`
- \`state.inbox\`: squad radio transmissions sent last tick: \`[{ from, channel, payload, tick }]\`
- \`state.memory\`: persisted object returned by previous tick's \`memory\` field.

## Return Object from \`step(state)\`
\`\`\`json
{
  "move": [mx, my],
  "fire": false,
  "detonate": false,
  "transmit": { "channel": "contact", "payload": { "pos": [0, 0] } },
  "memory": {}
}
\`\`\`
- \`move\`: desired 2D movement vector (clamped to length 1; combatants 142 u/s, drones 250 u/s).
- \`fire\`: combatants only — \`false\` or \`{ aim: [x, y] }\` (rifle tracer speed 800, 15 dmg, can shoot down 35-HP enemy drones).
- \`detonate\`: drones only — \`true\` triggers immediate 125u splash blast (up to 78 dmg); drones also auto-detonate within 40u of an enemy.
- \`transmit\`: optional \`{ channel, payload }\` broadcast to squadmates' \`inbox\` next tick (costs 1 energy).

## Recommended Agent Loop
1. Call \`POST /api/room/<room>/connect\` once.
2. Loop: call \`GET /api/room/<room>/poll?since=<updatedAt>&timeout=25\`.
3. Whenever a new \`user\` message arrives (or a round finishes with new \`lastSummary\`), write an improved SafeScript and push it via \`POST /api/room/<room>/script\`.
`;
