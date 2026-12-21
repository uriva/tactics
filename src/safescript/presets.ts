export interface FleetPreset {
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  readonly difficulty: "Base" | "Tactical" | "Hard";
  readonly script: string;
}

export const DEFAULT_PLAYER_SCRIPT = `// Vanguard Comms — Asteroid-Aware Starter SafeScript
// Ships have NO manual control: only sensors, asteroids, radio transmissions, and this script.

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

// Compute smooth obstacle-avoidance + tangential slide around nearest asteroid
avoidAsteroids = (pos, structures) => {
  near = sortBy((s) => s.dist, structures)[0] ?? null
  if near == null || near.dist > 135 {
    return [0, 0, 0]
  }
  away = vecNorm(vecSub(pos, near.pos))
  tangent = vecNorm([-away[2], away[0] * 0.35, away[0]])
  strength = mathClamp({ value: (135 - near.dist) / 65, min: 0.25, max: 2.2 })
  return vecAdd(vecScale(away, strength), vecScale(tangent, 0.7))
}

step = (state) => {
  me = state.self
  enemies = state.sensors.enemies
  inbox = state.inbox

  // 1. Prefer nearest clear-LOS enemy, else nearest spotted enemy, else radio contact
  clearEnemies = sortBy((e) => e.dist, filter((e) => !e.occluded, enemies))
  allSorted = sortBy((e) => e.dist, enemies)
  target = clearEnemies[0] ?? (allSorted[0] ?? null)

  radioTarget = find((m) => m.channel == "target" && m.payload?.pos, inbox)
  targetPos = target != null ? target.pos : (radioTarget?.payload?.pos ?? null)
  targetVel = target != null ? target.vel : [0, 0, 0]

  // 2. Stay inside the spherical container and steer around rocky asteroids
  distFromCenter = vecLen(me.pos)
  wallPull = distFromCenter > me.arenaRadius * 0.8
    ? vecScale(vecNorm(me.pos), -1.8)
    : [0, 0, 0]
  rockAvoid = avoidAsteroids(me.pos, state.sensors.structures)
  safety = vecAdd(wallPull, rockAvoid)

  // 3. Sweep inward around the central asteroid if no enemy is in range
  if targetPos == null {
    toCenter = vecNorm(vecScale(me.pos, -1))
    swirl = vecNorm([-me.pos[2], me.pos[1] * 0.25, me.pos[0]])
    thrust = vecAdd(vecScale(toCenter, 0.65), vecScale(swirl, 0.75))
    return { thrust: vecAdd(thrust, safety), fire: false }
  }

  // 4. Close to engagement range, strafe around asteroids if enemy is occluded
  toEnemy = vecSub(targetPos, me.pos)
  dist = vecLen(toEnemy)
  dir = vecNorm(toEnemy)
  flankDir = (me.index % 2 == 0) ? 1 : -1
  strafe = vecNorm([-dir[2] * flankDir, dir[1] * 0.35 + 0.15 * flankDir, dir[0] * flankDir])

  radial = dist > 420 ? 0.95 : (dist < 220 ? -0.65 : 0.15)
  strafeWeight = (target != null && target.occluded) ? 1.25 : 0.65
  moveThrust = vecAdd(vecScale(dir, radial), vecScale(strafe, strafeWeight))

  // 5. Lead the target for plasma shots (skip firing into an asteroid)
  leadTime = mathClamp({ value: dist / 460, min: 0.05, max: 1.2 })
  aimPoint = vecAdd(targetPos, vecScale(targetVel, leadTime))
  aimDir = vecNorm(vecSub(aimPoint, me.pos))
  shouldFire = target != null && !target.occluded && dist < 740 && me.cooldown <= 0

  // 6. Broadcast enemy coordinates every 6 ticks so squadmates across the asteroid field converge
  tx = target != null && (state.tick % 6 == 0)
    ? { channel: "target", payload: { id: target.id, pos: target.pos, hp: target.hp } }
    : null

  return {
    thrust: vecAdd(moveThrust, safety),
    fire: shouldFire ? { aim: aimDir } : false,
    transmit: tx
  }
}
`;

export const COMPUTER_PRESETS: readonly FleetPreset[] = [
  {
    id: "base-sentinel",
    name: "Base Sentinel",
    tagline: "Default computer SafeScript — navigates the asteroid belt, relays contacts, steady fire.",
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

avoidRocks = (pos, structures) => {
  near = sortBy((s) => s.dist, structures)[0] ?? null
  if near == null || near.dist > 125 {
    return [0, 0, 0]
  }
  away = vecNorm(vecSub(pos, near.pos))
  slide = vecNorm([away[2], 0.25, -away[0]])
  return vecAdd(vecScale(away, 1.6), vecScale(slide, 0.7))
}

step = (state) => {
  me = state.self
  enemies = sortBy((e) => [e.occluded ? 1 : 0, e.dist], state.sensors.enemies)
  target = enemies[0] ?? null
  radio = find((m) => m.channel == "contact" && m.payload?.pos, state.inbox)

  r = vecLen(me.pos)
  wallForce = r > me.arenaRadius * 0.78 ? vecScale(vecNorm(me.pos), -1.7) : [0, 0, 0]
  safety = vecAdd(wallForce, avoidRocks(me.pos, state.sensors.structures))

  if target == null && radio == null {
    patrol = vecNorm([-me.pos[2] - me.pos[0] * 0.45, -me.pos[1] * 0.35, me.pos[0] - me.pos[2] * 0.45])
    return { thrust: vecAdd(patrol, safety), fire: false }
  }

  tPos = target != null ? target.pos : radio.payload.pos
  tVel = target != null ? target.vel : [0, 0, 0]
  delta = vecSub(tPos, me.pos)
  dist = vecLen(delta)
  dir = vecNorm(delta)

  push = dist > 410 ? 0.9 : (dist < 220 ? -0.55 : 0.1)
  orbit = vecNorm([dir[2], 0.2, -dir[0]])
  thrust = vecAdd(vecAdd(vecScale(dir, push), vecScale(orbit, 0.6)), safety)

  lead = vecAdd(tPos, vecScale(tVel, mathClamp({ value: dist / 460, min: 0.05, max: 1.0 })))
  aim = vecNorm(vecSub(lead, me.pos))

  tx = target != null && (state.tick % 8 == 0)
    ? { channel: "contact", payload: { pos: target.pos, hp: target.hp } }
    : null

  return {
    thrust: thrust,
    fire: target != null && !target.occluded && dist < 720 && me.cooldown <= 0 ? { aim: aim } : false,
    transmit: tx
  }
}
`,
  },
  {
    id: "wolfpack-relay",
    name: "Wolfpack Relay",
    tagline: "Focus-fires the weakest enemy across the asteroid field via continuous radio kill-orders.",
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

avoidRocks = (pos, structures) => {
  near = sortBy((s) => s.dist, structures)[0] ?? null
  if near == null || near.dist > 140 {
    return [0, 0, 0]
  }
  away = vecNorm(vecSub(pos, near.pos))
  slide = vecNorm([-away[2], away[1] * 0.4, away[0]])
  return vecAdd(vecScale(away, 1.8), vecScale(slide, 0.85))
}

step = (state) => {
  me = state.self
  byWeakest = sortBy((e) => [e.occluded ? 1 : 0, e.hp, e.dist], state.sensors.enemies)
  weakest = byWeakest[0] ?? null

  orders = filter((m) => m.channel == "kill" && m.payload?.pos, state.inbox)
  bestOrder = sortBy((m) => m.payload.hp ?? 999, orders)[0] ?? null

  useRadio = bestOrder != null && (weakest == null || (bestOrder.payload.hp ?? 999) + 15 < weakest.hp)
  tPos = useRadio ? bestOrder.payload.pos : (weakest?.pos ?? null)
  tVel = useRadio ? (bestOrder.payload.vel ?? [0, 0, 0]) : (weakest?.vel ?? [0, 0, 0])

  r = vecLen(me.pos)
  wall = r > me.arenaRadius * 0.8 ? vecScale(vecNorm(me.pos), -2.0) : [0, 0, 0]
  rocks = avoidRocks(me.pos, state.sensors.structures)

  nearestAlly = sortBy((a) => a.dist, state.sensors.allies)[0] ?? null
  sep = nearestAlly != null && nearestAlly.dist < 110
    ? vecScale(vecNorm(vecSub(me.pos, nearestAlly.pos)), 0.85)
    : [0, 0, 0]

  safety = vecAdd(vecAdd(wall, rocks), sep)

  if tPos == null {
    sweep = vecNorm([-me.pos[2] - me.pos[0] * 0.5, mathSin(state.tick * 0.06 + me.index) * 0.5, me.pos[0] - me.pos[2] * 0.5])
    return { thrust: vecAdd(sweep, safety), fire: false }
  }

  delta = vecSub(tPos, me.pos)
  dist = vecLen(delta)
  dir = vecNorm(delta)
  flankSign = (me.index % 2 == 0) ? 1 : -1
  flank = vecNorm([-dir[2] * flankSign, dir[0] * 0.3 * flankSign, dir[0] * flankSign])

  approach = dist > 360 ? 1.0 : (dist < 190 ? -0.7 : 0.25)
  thrust = vecAdd(vecAdd(vecScale(dir, approach), vecScale(flank, 0.85)), safety)

  lead = vecAdd(tPos, vecScale(tVel, mathClamp({ value: dist / 460, min: 0.04, max: 1.1 })))
  aim = vecNorm(vecSub(lead, me.pos))

  tx = weakest != null && (state.tick % 4 == 0)
    ? { channel: "kill", payload: { id: weakest.id, pos: weakest.pos, vel: weakest.vel, hp: weakest.hp } }
    : null

  return {
    thrust: thrust,
    fire: weakest != null && !weakest.occluded && dist < 740 && me.cooldown <= 0 ? { aim: aim } : false,
    transmit: tx
  }
}
`,
  },
  {
    id: "orbital-kiters",
    name: "Orbital Kiters",
    tagline: "Long-range snipers that dodge incoming fire, duck behind asteroids, and broadcast SOS.",
    difficulty: "Hard",
    script: `// Orbital Kiters — Evasive Long-Range Asteroid Doctrine
vecSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
vecScale = (v, s) => [v[0] * s, v[1] * s, v[2] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0, 0] : [v[0] / d, v[1] / d, v[2] / d]
}

avoidRocks = (pos, structures) => {
  near = sortBy((s) => s.dist, structures)[0] ?? null
  if near == null || near.dist > 145 {
    return [0, 0, 0]
  }
  away = vecNorm(vecSub(pos, near.pos))
  slide = vecNorm([-away[2], 0.35, away[0]])
  return vecAdd(vecScale(away, 1.9), vecScale(slide, 0.9))
}

step = (state) => {
  me = state.self
  enemies = sortBy((e) => [e.occluded ? 1 : 0, e.dist], state.sensors.enemies)
  target = enemies[0] ?? null

  // Dodge nearest incoming enemy plasma bolt
  threats = sortBy((p) => p.dist, filter((p) => p.team != me.team && p.dist < 260, state.sensors.projectiles))
  threat = threats[0] ?? null
  dodge = threat != null
    ? vecScale(vecNorm([-threat.vel[2], threat.vel[0] * 0.5, threat.vel[0]]), 1.55)
    : [0, 0, 0]

  r = vecLen(me.pos)
  wall = r > me.arenaRadius * 0.78 ? vecScale(vecNorm(me.pos), -2.0) : [0, 0, 0]
  rocks = avoidRocks(me.pos, state.sensors.structures)
  safety = vecAdd(vecAdd(wall, rocks), dodge)

  sos = find((m) => m.channel == "sos" && m.payload?.enemyPos, state.inbox)
  tPos = target != null ? target.pos : (sos?.payload?.enemyPos ?? null)
  tVel = target != null ? target.vel : [0, 0, 0]

  if tPos == null {
    cruise = vecNorm([-me.pos[2] - me.pos[0] * 0.35, mathCos(state.tick * 0.05 + me.index) * 0.4, me.pos[0] - me.pos[2] * 0.35])
    return { thrust: vecAdd(cruise, safety), fire: false }
  }

  delta = vecSub(tPos, me.pos)
  dist = vecLen(delta)
  dir = vecNorm(delta)
  tangent = vecNorm([-dir[2], (me.index % 2 == 0 ? 0.35 : -0.35), dir[0]])

  desiredMin = me.hp < 45 ? 560 : 440
  radial = dist < desiredMin ? -0.95 : (dist > 640 ? 0.85 : 0.0)
  thrust = vecAdd(vecAdd(vecScale(dir, radial), vecScale(tangent, 0.95)), safety)

  lead = vecAdd(tPos, vecScale(tVel, mathClamp({ value: dist / 460, min: 0.05, max: 1.2 })))
  aim = vecNorm(vecSub(lead, me.pos))

  tx = target != null && me.hp < 55 && (state.tick % 5 == 0)
    ? { channel: "sos", payload: { enemyPos: target.pos, hp: me.hp } }
    : (target != null && (state.tick % 9 == 0)
      ? { channel: "sos", payload: { enemyPos: target.pos, hp: me.hp } }
      : null)

  return {
    thrust: thrust,
    fire: target != null && !target.occluded && dist < 760 && me.cooldown <= 0 ? { aim: aim } : false,
    transmit: tx
  }
}
`,
  },
];
