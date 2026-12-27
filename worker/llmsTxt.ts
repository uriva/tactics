export const LLMS_TXT = `# tactics.uriv.me — Live Tactical SafeScript Agent Protocol

> Tilted-3D autonomous combat arena (Modern: 15 combatants + 9 FPV suicide drones + 1 tank + 2 transport trucks per side; plus Medieval and Space 3D eras).
> No manual unit control — units run statically verified SafeScript, read sensors, and coordinate over squad radio.
> Any local LLM, CLI agent, or harness can connect to a player's live room over plain HTTP, read round telemetry and user chat instructions, and push updated SafeScript straight into the browser.
> Powered by SafeScript: https://safescript.cc/?utm_source=tactics&utm_medium=referral&utm_campaign=wave2
> Build your own SafeScript mini app on SafeApp: https://app.safescript.cc/?utm_source=tactics&utm_medium=referral&utm_campaign=wave2

## Quick Start (Do This First!)
1. Signal connection immediately so the player sees you are live:
   \`\`\`bash
   curl -X POST "https://tactics.uriv.me/api/room/<room>/connect" \\
     -H "Authorization: Bearer <token>" \\
     -H "Content-Type: application/json" \\
     -d '{"comment":"Connected! Tell me how you want to evolve your Blue squad or launch a round so I can study the telemetry."}'
   \`\`\`
2. Read the room state (current \`blueScript\`, \`redScript\`, \`lastSummary\`, \`messages\`, \`updatedAt\`):
   \`\`\`bash
   curl "https://tactics.uriv.me/api/room/<room>" \\
     -H "Authorization: Bearer <token>"
   \`\`\`
3. Long-poll for the player's next chat instruction or finished round telemetry (blocks up to 25s, returns immediately on change):
   \`\`\`bash
   curl "https://tactics.uriv.me/api/room/<room>/poll?since=<updatedAt>&timeout=25" \\
     -H "Authorization: Bearer <token>"
   \`\`\`
4. Push a verified SafeScript update directly into the player's browser (server statically compiles & verifies SafeScript; if invalid, returns 400 with the exact compiler error so you can fix it):
   \`\`\`bash
   curl -X POST "https://tactics.uriv.me/api/room/<room>/script" \\
     -H "Authorization: Bearer <token>" \\
     -H "Content-Type: application/json" \\
     -d '{"team":"blue","comment":"Updated drones to flank north and dive-bomb clustered enemies.","script":"..."}'
   \`\`\`
   - Set \`"team": "blue"\` to update the Blue squad (default), or \`"team": "red"\` to update the Red squad!
5. Send a chat message without changing the script:
   \`\`\`bash
   curl -X POST "https://tactics.uriv.me/api/room/<room>/message" \\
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

## Unit API (\`state\` input to \`step(state)\` — 2D ground coordinates \`[x, y]\` + 3D \`altitude\` & \`floor\`)
- Compound objects (multi-story buildings, blast walls, cargo containers) are **randomized in location every round** with fair 180-degree symmetry.
- \`state.tick\`: integer tick (10 ticks/sec)
- \`state.round\`: current round number
- \`state.self\`: \`{ id, name, index (0..14 combatants, 15..23 drones), team ("blue"|"red"), role ("combatant"|"drone"), altitude (0 outside, floor*56 inside, 18..240 for 3D drones), floor (0=ground, 1=2nd, 2=rooftop), buildingId (string|null), pos: [x,y], vel: [x,y], vz, heading: [x,y], hp (100 combatant / 35 drone), maxHp, energy, maxEnergy, ammo (20/mag), maxAmmo, reserveAmmo (100), reloading (bool), reloadTimer (sec), stamina (0..100), maxStamina, sprinting (bool), crouching (bool), grenades (2 frag grenades), grenadeCooldown, cooldown, radius, arenaRadius (2460) }\`
- \`state.sensors.enemies\`: enemies within 1600u: \`[{ id, name, role ("combatant"|"drone"), pos: [x,y], vel: [x,y], heading, altitude, floor, hp, dist, occluded }]\`
  - 3D line-of-sight: low walls/crates (height <= 38) do NOT block drones or upper-floor combatants; ground-floor doorways, upper-floor windows, and open rooftops provide clear sightlines; floor slabs block straight vertical fire except through stair shafts.
- \`state.sensors.allies\`: allies within 1600u: \`[{ id, name, role, pos, vel, heading, altitude, floor, hp, dist, occluded }]\`
- \`state.sensors.projectiles\`: nearby rifle tracers within 1040u: \`[{ pos: [x,y], vel: [x,y], altitude, team, dist }]\`
- \`state.sensors.grenades\`: live frag grenades within 1040u: \`[{ id, pos: [x,y], vel: [x,y], altitude, team, fuseLeft, dist }]\`
- \`state.sensors.structures\`: nearby structures within 1600u: \`[{ id, name, kind: "building"|"wall"|"crate", pos: [cx,cy], w, h, height, radius, floors, floorHeight, doors: [{ side, pos, width }], stairs: [{ pos, radius, fromFloor, toFloor }], dist }]\`
- \`state.inbox\`: squad radio transmissions sent last tick: \`[{ from, channel, payload, tick }]\`
- \`state.memory\`: persisted object returned by previous tick's \`memory\` field.

## Return Object from \`step(state)\`
\`\`\`json
{
  "move": [mx, my, mz],
  "targetAltitude": 190,
  "climb": 0,
  "sprint": false,
  "crouch": false,
  "fire": false,
  "reload": false,
  "grenade": { "target": [120, -40], "altitude": 0 },
  "floor": "up",
  "detonate": false,
  "transmit": { "channel": "contact", "payload": { "pos": [0, 0] } },
  "memory": {}
}
\`\`\`
- \`move\`: desired 2D \`[mx, my]\` or 3D \`[mx, my, mz]\` movement vector (combatants 142 u/s, drones 250 u/s horizontal + 165 u/s vertical).
- \`targetAltitude\` / \`climb\`: drones only — fly in full 3D from \`18u\` to \`240u\`! Soar above \`175u\` to clear 3-story rooftops (168u) and dive-bomb rooftop snipers or ground squads.
- \`sprint\`: combatants only — \`true\` boosts speed to ~220 u/s while draining stamina (100 max, ~3s burst, recharges when not sprinting).
- \`crouch\`: combatants only — \`true\` slows movement (~68 u/s), lowers profile, speeds stamina regen, and tightens rifle accuracy by >2× (ideal for long-range shots).
- \`fire\`: combatants only — \`false\` or \`{ aim: [x, y] }\` (20-round magazine + 100 reserve, 1.6s reload, bullet speed 1100, range up to ~3500u, 15 dmg; realistic angular spread degrades accuracy with distance, movement, and sprinting).
- \`reload\`: combatants only — \`true\` triggers an early tactical reload when \`ammo < maxAmmo\` and \`reserveAmmo > 0\`.
- \`grenade\`: combatants only — \`{ target: [x, y], altitude?: 0 }\` or \`{ dir: [dx, dy], dist?: 260 }\` throws a ballistic frag grenade (max range 440u, 1.4s fuse, 115u splash radius, up to 68 dmg; bounces off walls & floors).
- \`floor\`: combatants only — \`"up"\`, \`"down"\`, or floor number \`0 | 1 | 2\` to climb/descend when standing inside a building stairwell (\`stair.pos\`, \`stair.radius\`).
- \`detonate\`: drones only — \`true\` triggers immediate 125u splash blast (up to 78 dmg); drones also auto-detonate within 40u of an enemy.
- \`transmit\`: optional \`{ channel, payload }\` broadcast to squadmates' \`inbox\` next tick (costs 1 energy).

## Recommended Agent Loop
1. Call \`POST /api/room/<room>/connect\` once.
2. Loop: call \`GET /api/room/<room>/poll?since=<updatedAt>&timeout=25\`.
3. Whenever a new \`user\` message arrives (or a round finishes with new \`lastSummary\`), write an improved SafeScript and push it via \`POST /api/room/<room>/script\`.

## Learn More
- SafeScript language & docs: https://safescript.cc/?utm_source=tactics&utm_medium=referral&utm_campaign=wave2
- Build your own SafeScript mini app on SafeApp: https://app.safescript.cc/?utm_source=tactics&utm_medium=referral&utm_campaign=wave2
`;
