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

## Unit Rosters & Index Ranges
- Arena radius: \`4920\` (\`state.self.arenaRadius\`). Sensor range: \`2600u\`. Round limit: \`180s\` at \`10 ticks/sec\`.
- **Modern era (default — 27 units/side):**
  - \`0..14\`: \`15\` combatants (\`role: "combatant"\`; \`unitClass: "at_trooper"\` when \`index % 5 == 0\` [indices 0, 5, 10] with \`3\` anti-tank rockets, \`"trooper"\` otherwise; 100 HP, radius 16)
  - \`15..23\`: \`9\` FPV suicide drones (\`role: "drone"\`, \`unitClass: "drone"\`; 55 HP, radius 14)
  - \`24\`: \`1\` Main Battle Tank (\`role: "tank"\`, \`unitClass: "tank"\`; 800 HP, radius 58, 8× 120mm shells)
  - \`25..26\`: \`2\` fast troop transport trucks (\`role: "truck"\`, \`unitClass: "truck"\`; 280 HP, radius 44, unarmed, \`capacity: 5\` soldiers)
- **Medieval era (27 units/side):** \`0..9\` Knights (\`role: "combatant"\`, \`unitClass: "knight"\`, 155 HP melee), \`10..17\` Longbow Archers (\`"combatant"\`/\`"archer"\`, 85 HP, 18 arrows, must be stationary \`<= 24 u/s\` to shoot), \`18..20\` War Hawks (\`"drone"\`/\`"hawk"\`, 55 HP), \`21..22\` Siege Catapults (\`"tank"\`/\`"catapult"\`, 650 HP, 10 boulders), \`23..26\` Heavy Cavalry (\`"truck"\`/\`"cavalry"\`, 220 HP melee).
- **Space 3D era (22 units/side, zero-G altitude \`-1400..1400\`):** \`0..9\` Starfighters (\`"combatant"\`/\`"fighter"\`, 105 HP, 40/200 laser + 2 rockets), \`10..15\` Torpedo Bombers (\`"drone"\`/\`"bomber"\`, 75 HP), \`16..17\` Heavy Battlecruisers (\`"tank"\`/\`"cruiser"\`, 1100 HP, 12 plasma torpedoes), \`18..21\` Assault Frigates (\`"truck"\`/\`"frigate"\`, 320 HP, 45/180 twin lasers).

## Unit API (\`state\` input to \`step(state)\` — 2D ground coordinates \`[x, y]\` + 3D \`altitude\` & \`floor\`)
- Compound objects (multi-story buildings, blast walls, cargo containers) use named biome maps (Casbah, City, Desert Dunes, Forest) or **randomized 180-degree symmetric layouts** every round.
- \`state.tick\`: integer tick (10 ticks/sec)
- \`state.round\`: current round number
- \`state.self\`: \`{ id, name, index, team ("blue"|"red"), era ("modern"|"medieval"|"space"), role ("combatant"|"drone"|"tank"|"truck"), unitClass, altitude (groundAlt outside, groundAlt + floor*56 inside, groundAlt + 18..240 for Modern drones, -1400..1400 in Space), groundAlt, floor (0=ground, 1=2nd, 2=rooftop), buildingId (string|null), pos: [x,y], vel: [x,y], vz, heading: [x,y], hp, maxHp, energy (0..100), maxEnergy, ammo (20/mag combatant, 8 shells tank), maxAmmo, reserveAmmo (100 combatant), reloading (bool), reloadTimer (sec), stamina (0..100), maxStamina, sprinting (bool), crouching (bool), grenades (2 frag grenades), grenadeCooldown, rockets (3 on AT troopers), rocketCooldown, hasRocketLauncher (bool), mounted (bool), mountedInId (string|null), mountMode (bool), passengers (string[]), passengerCount, capacity (5 for trucks, 0 otherwise), cooldown, radius, arenaRadius (4920) }\`
- \`state.sensors.enemies\`: enemies within 2600u: \`[{ id, name, role, unitClass, pos: [x,y], vel: [x,y], heading, altitude, floor, crouching, hp, dist, occluded, mounted, mountMode, passengerCount, capacity }]\`
  - 3D line-of-sight: terrain slopes, walls/crates, building slabs, and vehicle hulls occlude sight & bullets; low walls/crates (height <= 38) do NOT block drones or upper-floor combatants; doorways, upper-floor windows, and open rooftops provide clear sightlines.
- \`state.sensors.allies\`: allies within 2600u: same fields as \`enemies\`.
- \`state.sensors.projectiles\`: heavy ordnance (\`"shell"\`, \`"rocket"\`, \`"boulder"\`, \`"torpedo"\`) within 2600u and small arms (\`"bullet"\`, \`"arrow"\`, \`"laser"\`) within 1690u: \`[{ id, kind, pos: [x,y], vel: [x,y], vz, altitude, blastRadius, impactPos: [x,y], eta, team, dist }]\`
- \`state.sensors.grenades\`: live frag grenades within 1950u: \`[{ id, pos: [x,y], vel: [x,y], vz, altitude, blastRadius, impactPos: [x,y], team, fuseLeft, dist }]\`
- \`state.sensors.structures\`: nearby buildings, walls, crates, trees, streetlights, and vehicle wrecks within 2600u: \`[{ id, name, kind: "building"|"wall"|"crate", pos: [cx,cy], w, h, height, baseAlt, radius, floors, floorHeight, doors: [{ side, pos, width }], stairs: [{ pos, radius, fromFloor, toFloor }], dist }]\`
- \`state.inbox\`: squad radio transmissions sent last tick: \`[{ from, channel, payload, tick }]\`
- \`state.memory\`: persisted object returned by previous tick's \`memory\` field (max 4 KB JSON).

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
  "rocket": { "aim": [1, 0] },
  "grenade": { "target": [120, -40], "altitude": 0 },
  "floor": "up",
  "mount": false,
  "dismount": false,
  "mountMode": false,
  "unload": false,
  "detonate": false,
  "transmit": { "channel": "contact", "payload": { "pos": [0, 0] } },
  "memory": {}
}
\`\`\`
- \`move\`: desired 2D \`[mx, my]\` or 3D \`[mx, my, mz]\` movement vector (Modern speeds: combatants \`142 u/s\`, tanks \`112 u/s\`, trucks \`320 u/s\`, FPV drones \`520 u/s\` horizontal + \`380 u/s\` vertical).
- \`targetAltitude\` / \`climb\`: drones (Modern/Medieval) and all Space 3D units — Modern drones fly \`18..240u\` above local terrain (\`groundAlt\`); soar above \`groundAlt + 175u\` to clear 3-story rooftops (168u) and dive-bomb rooftop snipers or ground squads.
- \`sprint\`: combatants only — \`true\` boosts speed to \`~220 u/s\` while draining stamina (100 max, ~3.1s burst, recharges when not sprinting).
- \`crouch\`: combatants only — \`true\` slows movement (\`~68 u/s\`), lowers profile, speeds stamina regen, and tightens rifle accuracy by >2× (ideal for long-range shots).
- \`fire\`: unmounted combatants, tanks/catapults/cruisers, space frigates, and medieval cavalry — \`false\` or \`{ aim: [x, y], targetAltitude?, targetDist? }\`:
  - Modern infantry rifle: 20-round magazine + 100 reserve, 1.6s reload, bullet speed \`1100 u/s\`, \`15\` dmg, up to ~5060u range; angular spread degrades with movement and sprinting.
  - Modern tank 120mm cannon: 8 ready-rack shells, \`5.5s\` reload after each shot, parabolic shell speed \`980 u/s\`, \`520\` dmg, \`185u\` blast radius; turret slews independently toward \`fire.aim\` and fires once aligned.
- \`reload\`: unmounted combatants — \`true\` triggers an early tactical reload when \`ammo < maxAmmo\` and \`reserveAmmo > 0\`.
- \`rocket\`: unmounted AT combatants (\`hasRocketLauncher && rockets > 0\`) — \`{ aim: [x, y] }\` or \`{ target: [x, y], altitude? }\` fires an anti-tank rocket (3 rockets, \`2.8s\` cooldown, speed \`780 u/s\`, \`260\` dmg, \`115u\` blast radius).
- \`grenade\`: unmounted combatants — \`{ target: [x, y], altitude?: 0 }\` or \`{ dir: [dx, dy], dist?: 260 }\` throws a ballistic frag grenade (2 grenades, \`2.0s\` cooldown, max range \`440u\`, \`1.4s\` fuse, \`115u\` splash radius, up to \`68\` dmg; bounces off walls & floors, shrapnel blocked by walls).
- \`floor\`: combatants inside a building stairwell (\`stair.pos\`, \`stair.radius\`) — \`"up"\`, \`"down"\`, or floor number \`0 | 1 | 2\`.
- \`mount\` / \`dismount\` / \`mountMode\` / \`unload\`: Modern troop transport trucks (capacity 5, unarmed) — truck stops and sets \`mountMode: true\` (speed \`<= 22 u/s\`), friendly combatants within \`125u\` return \`mount: true\` or \`mount: "<truckId>"\`; dismount via \`dismount: true\` (combatant) or \`unload: true\` (truck). Fast-moving vehicles (\`>= 45 u/s\`) crush unmounted infantry on impact!
- \`detonate\`: drones only — \`true\` triggers immediate \`155u\` splash blast (up to \`165\` dmg); drones also auto-detonate within \`56u\` of an enemy.
- \`transmit\`: optional \`{ channel, payload }\` broadcast to squadmates' \`inbox\` next tick (costs \`1\` energy).

## Recommended Agent Loop
1. Call \`POST /api/room/<room>/connect\` once.
2. Loop: call \`GET /api/room/<room>/poll?since=<updatedAt>&timeout=25\`.
3. Whenever a new \`user\` message arrives (or a round finishes with new \`lastSummary\`), write an improved SafeScript and push it via \`POST /api/room/<room>/script\`.

## Learn More
- SafeScript language & docs: https://safescript.cc/?utm_source=tactics&utm_medium=referral&utm_campaign=wave2
- Build your own SafeScript mini app on SafeApp: https://app.safescript.cc/?utm_source=tactics&utm_medium=referral&utm_campaign=wave2
`;
