export interface FleetPreset {
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  readonly difficulty: "Base" | "Tactical" | "Hard";
  readonly script: string;
}

export const DEFAULT_PLAYER_SCRIPT = `// Vanguard Comms — Starter Fleet SafeScript
// Ships have NO manual control: only sensors, radio transmissions, and this script.

vecSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
vecScale = (v, s) => [v[0] * s, v[1] * s, v[2] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])

vecNorm = (v) => {
  d = vecLen(v)
  if d < 0.001 {
    return [0, 0, 0]
  }
  return [v[0] / d, v[1] / d, v[2] / d]
}

step = (state) => {
  me = state.self
  enemies = state.sensors.enemies
  inbox = state.inbox

  // 1. Pick target: prefer nearest visible enemy, else latest allied radio contact
  visibleSorted = sortBy((e) => e.dist, enemies)
  target = visibleSorted[0] ?? null

  radioTarget = find((m) => m.channel == "target" && m.payload?.pos, inbox)
  targetPos = target != null ? target.pos : (radioTarget?.payload?.pos ?? null)
  targetVel = target != null ? target.vel : [0, 0, 0]

  // 2. Keep clear of the spherical container wall
  distFromCenter = vecLen(me.pos)
  wallPull = distFromCenter > me.arenaRadius * 0.78
    ? vecScale(vecNorm(me.pos), -1.6)
    : [0, 0, 0]

  // 3. Patrol toward center if no enemy on sensors or radio
  if targetPos == null {
    toCenter = vecNorm(vecScale(me.pos, -1))
    swirl = vecNorm([-me.pos[2], me.pos[1] * 0.25, me.pos[0]])
    thrust = vecAdd(vecScale(toCenter, 0.55), vecScale(swirl, 0.75))
    return { thrust: vecAdd(thrust, wallPull), fire: false }
  }

  // 4. Approach to optimal firing range, then strafe laterally
  toEnemy = vecSub(targetPos, me.pos)
  dist = vecLen(toEnemy)
  dir = vecNorm(toEnemy)
  strafe = vecNorm([-dir[2], dir[1] * 0.2, dir[0]])

  radial = dist > 78 ? 0.95 : (dist < 42 ? -0.65 : 0.1)
  moveThrust = vecAdd(vecScale(dir, radial), vecScale(strafe, 0.65))

  // 5. Lead the target slightly for plasma shots
  leadTime = mathClamp({ value: dist / 150, min: 0.05, max: 0.85 })
  aimPoint = vecAdd(targetPos, vecScale(targetVel, leadTime))
  aimDir = vecNorm(vecSub(aimPoint, me.pos))
  shouldFire = target != null && dist < 135 && me.cooldown <= 0

  // 6. Broadcast enemy coordinates every 6 ticks so allies converge
  tx = target != null && (state.tick % 6 == 0)
    ? { channel: "target", payload: { id: target.id, pos: target.pos, hp: target.hp } }
    : null

  return {
    thrust: vecAdd(moveThrust, wallPull),
    fire: shouldFire ? { aim: aimDir } : false,
    transmit: tx
  }
}
`;

export const COMPUTER_PRESETS: readonly FleetPreset[] = [
  {
    id: "base-sentinel",
    name: "Base Sentinel",
    tagline: "Default computer SafeScript — steady pursuit, wall safety, basic radio relay.",
    difficulty: "Base",
    script: `// Base Sentinel — Default Computer Opponent
vecSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
vecScale = (v, s) => [v[0] * s, v[1] * s, v[2] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0, 0] : [v[0] / d, v[1] / d, v[2] / d]
}

step = (state) => {
  me = state.self
  enemies = sortBy((e) => e.dist, state.sensors.enemies)
  target = enemies[0] ?? null
  radio = find((m) => m.channel == "contact" && m.payload?.pos, state.inbox)

  r = vecLen(me.pos)
  wallForce = r > me.arenaRadius * 0.76 ? vecScale(vecNorm(me.pos), -1.5) : [0, 0, 0]

  if target == null && radio == null {
    patrol = vecNorm([-me.pos[2] - me.pos[0] * 0.3, -me.pos[1] * 0.4, me.pos[0] - me.pos[2] * 0.3])
    return { thrust: vecAdd(patrol, wallForce), fire: false }
  }

  tPos = target != null ? target.pos : radio.payload.pos
  tVel = target != null ? target.vel : [0, 0, 0]
  delta = vecSub(tPos, me.pos)
  dist = vecLen(delta)
  dir = vecNorm(delta)

  // Steady engagement at ~65u
  push = dist > 72 ? 0.85 : (dist < 45 ? -0.5 : 0.05)
  orbit = vecNorm([dir[2], 0.15, -dir[0]])
  thrust = vecAdd(vecAdd(vecScale(dir, push), vecScale(orbit, 0.5)), wallForce)

  lead = vecAdd(tPos, vecScale(tVel, mathClamp({ value: dist / 160, min: 0.05, max: 0.6 })))
  aim = vecNorm(vecSub(lead, me.pos))

  tx = target != null && (state.tick % 8 == 0)
    ? { channel: "contact", payload: { pos: target.pos, hp: target.hp } }
    : null

  return {
    thrust: thrust,
    fire: target != null && dist < 128 && me.cooldown <= 0 ? { aim: aim } : false,
    transmit: tx
  }
}
`,
  },
  {
    id: "wolfpack-relay",
    name: "Wolfpack Relay",
    tagline: "Focus-fires the weakest enemy across the fleet via continuous radio target locks.",
    difficulty: "Tactical",
    script: `// Wolfpack Relay — Coordinated Focus-Fire Swarm
vecSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
vecScale = (v, s) => [v[0] * s, v[1] * s, v[2] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0, 0] : [v[0] / d, v[1] / d, v[2] / d]
}

step = (state) => {
  me = state.self
  // Sort enemies by lowest HP first, breaking ties by distance
  byWeakest = sortBy((e) => [e.hp, e.dist], state.sensors.enemies)
  weakest = byWeakest[0] ?? null

  // Check fleet-wide kill-order radio channel
  orders = filter((m) => m.channel == "kill" && m.payload?.pos, state.inbox)
  bestOrder = sortBy((m) => m.payload.hp ?? 999, orders)[0] ?? null

  // Pick whichever has lower HP: our sensor lock or fleet radio order
  useRadio = bestOrder != null && (weakest == null || (bestOrder.payload.hp ?? 999) + 15 < weakest.hp)
  tPos = useRadio ? bestOrder.payload.pos : (weakest?.pos ?? null)
  tVel = useRadio ? (bestOrder.payload.vel ?? [0, 0, 0]) : (weakest?.vel ?? [0, 0, 0])

  r = vecLen(me.pos)
  wall = r > me.arenaRadius * 0.78 ? vecScale(vecNorm(me.pos), -1.8) : [0, 0, 0]

  // Avoid clumping with allies
  nearestAlly = sortBy((a) => a.dist, state.sensors.allies)[0] ?? null
  sep = nearestAlly != null && nearestAlly.dist < 28
    ? vecScale(vecNorm(vecSub(me.pos, nearestAlly.pos)), 0.9)
    : [0, 0, 0]

  if tPos == null {
    sweep = vecNorm([-me.pos[2] - me.pos[0] * 0.4, mathSin(state.tick * 0.08 + me.index) * 0.5, me.pos[0] - me.pos[2] * 0.4])
    return { thrust: vecAdd(vecAdd(sweep, sep), wall), fire: false }
  }

  delta = vecSub(tPos, me.pos)
  dist = vecLen(delta)
  dir = vecNorm(delta)
  flankSign = (me.index % 2 == 0) ? 1 : -1
  flank = vecNorm([-dir[2] * flankSign, dir[0] * 0.25 * flankSign, dir[0] * flankSign])

  approach = dist > 62 ? 1.0 : (dist < 34 ? -0.7 : 0.25)
  thrust = vecAdd(vecAdd(vecAdd(vecScale(dir, approach), vecScale(flank, 0.72)), sep), wall)

  lead = vecAdd(tPos, vecScale(tVel, mathClamp({ value: dist / 145, min: 0.04, max: 0.8 })))
  aim = vecNorm(vecSub(lead, me.pos))

  // Broadcast weakest spotted enemy every 4 ticks
  tx = weakest != null && (state.tick % 4 == 0)
    ? { channel: "kill", payload: { id: weakest.id, pos: weakest.pos, vel: weakest.vel, hp: weakest.hp } }
    : null

  return {
    thrust: thrust,
    fire: weakest != null && dist < 138 && me.cooldown <= 0 ? { aim: aim } : false,
    transmit: tx
  }
}
`,
  },
  {
    id: "orbital-kiters",
    name: "Orbital Kiters",
    tagline: "Long-range snipers that dodge incoming fire and call SOS when damaged.",
    difficulty: "Hard",
    script: `// Orbital Kiters — Evasive Long-Range Doctrine
vecSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
vecScale = (v, s) => [v[0] * s, v[1] * s, v[2] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0, 0] : [v[0] / d, v[1] / d, v[2] / d]
}

step = (state) => {
  me = state.self
  enemies = sortBy((e) => e.dist, state.sensors.enemies)
  target = enemies[0] ?? null

  // Detect nearest incoming enemy projectile and dodge perpendicular to it
  threats = sortBy((p) => p.dist, filter((p) => p.team != me.team && p.dist < 60, state.sensors.projectiles))
  threat = threats[0] ?? null
  dodge = threat != null
    ? vecScale(vecNorm([-threat.vel[2], threat.vel[0] * 0.5, threat.vel[0]]), 1.5)
    : [0, 0, 0]

  // Stay well inside the spherical shell
  r = vecLen(me.pos)
  wall = r > me.arenaRadius * 0.74 ? vecScale(vecNorm(me.pos), -2.0) : [0, 0, 0]

  sos = find((m) => m.channel == "sos" && m.payload?.enemyPos, state.inbox)
  tPos = target != null ? target.pos : (sos?.payload?.enemyPos ?? null)
  tVel = target != null ? target.vel : [0, 0, 0]

  if tPos == null {
    cruise = vecNorm([-me.pos[2], mathCos(state.tick * 0.05 + me.index) * 0.4, me.pos[0]])
    return { thrust: vecAdd(vecAdd(cruise, dodge), wall), fire: false }
  }

  delta = vecSub(tPos, me.pos)
  dist = vecLen(delta)
  dir = vecNorm(delta)
  tangent = vecNorm([-dir[2], (me.index % 2 == 0 ? 0.35 : -0.35), dir[0]])

  // Kite at long range (90-120u); pull back if low HP
  desiredMin = me.hp < 45 ? 105 : 85
  radial = dist < desiredMin ? -0.95 : (dist > 125 ? 0.8 : 0.0)
  thrust = vecAdd(vecAdd(vecAdd(vecScale(dir, radial), vecScale(tangent, 0.9)), dodge), wall)

  lead = vecAdd(tPos, vecScale(tVel, mathClamp({ value: dist / 145, min: 0.05, max: 0.9 })))
  aim = vecNorm(vecSub(lead, me.pos))

  tx = target != null && me.hp < 55 && (state.tick % 5 == 0)
    ? { channel: "sos", payload: { enemyPos: target.pos, hp: me.hp } }
    : (target != null && (state.tick % 9 == 0)
      ? { channel: "sos", payload: { enemyPos: target.pos, hp: me.hp } }
      : null)

  return {
    thrust: thrust,
    fire: target != null && dist < 142 && me.cooldown <= 0 ? { aim: aim } : false,
    transmit: tx
  }
}
`,
  },
];
