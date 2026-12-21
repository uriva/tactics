export interface FleetPreset {
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  readonly difficulty: "Base" | "Tactical" | "Hard";
  readonly script: string;
}

export const DEFAULT_PLAYER_SCRIPT = `// CT Breach Squad — Starter Tactical SafeScript
// No manual piloting: operatives only read sensors, compound cover, and squad radio.

vecSub = (a, b) => [a[0] - b[0], a[1] - b[1]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1]]
vecScale = (v, s) => [v[0] * s, v[1] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1])

vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0] : [v[0] / d, v[1] / d]
}

// Slide cleanly around buildings, blast walls, and cargo crates
avoidCover = (pos, structures, index) => {
  near = sortBy((s) => s.dist, structures)[0] ?? null
  if near == null || near.dist > 85 {
    return [0, 0]
  }
  away = vecNorm(vecSub(pos, near.pos))
  spin = (index % 2 == 0) ? 1 : -1
  slide = [-away[1] * spin, away[0] * spin]
  strength = mathClamp({ value: (85 - near.dist) / 40, min: 0.3, max: 2.0 })
  return vecAdd(vecScale(away, strength), vecScale(slide, 0.95))
}

step = (state) => {
  me = state.self
  enemies = state.sensors.enemies
  inbox = state.inbox

  // 1. Prioritize clear line-of-sight enemies, else spotted enemy, else radio callout
  clearEnemies = sortBy((e) => e.dist, filter((e) => !e.occluded, enemies))
  allSorted = sortBy((e) => e.dist, enemies)
  target = clearEnemies[0] ?? (allSorted[0] ?? null)

  radioTarget = find((m) => m.channel == "contact" && m.payload?.pos, inbox)
  targetPos = target != null ? target.pos : (radioTarget?.payload?.pos ?? null)
  targetVel = target != null ? target.vel : [0, 0]

  // 2. Keep inside perimeter and navigate cleanly around walls/buildings
  distFromCenter = vecLen(me.pos)
  wallPull = distFromCenter > me.arenaRadius * 0.85
    ? vecScale(vecNorm(me.pos), -1.6)
    : [0, 0]
  coverSlide = avoidCover(me.pos, state.sensors.structures, me.index)
  safety = vecAdd(wallPull, coverSlide)

  // 3. Squad lane assignment when advancing: index 1 goes North, 2 goes South, others push Mid
  if targetPos == null {
    laneY = me.index == 1 ? -340 : (me.index == 2 ? 340 : (me.index == 3 ? -80 : 80))
    waypoint = [me.team == "blue" ? 180 : -180, laneY]
    advance = vecNorm(vecSub(waypoint, me.pos))
    return { move: vecAdd(advance, safety), fire: false }
  }

  // 4. Hold effective rifle range (~340u) and flank wider if a wall blocks sightline
  toEnemy = vecSub(targetPos, me.pos)
  dist = vecLen(toEnemy)
  dir = vecNorm(toEnemy)
  flankSign = (me.index % 2 == 0) ? 1 : -1
  strafe = [-dir[1] * flankSign, dir[0] * flankSign]

  radial = dist > 380 ? 0.95 : (dist < 200 ? -0.65 : 0.1)
  strafeWeight = (target != null && target.occluded) ? 1.35 : 0.6
  moveVec = vecAdd(vecScale(dir, radial), vecScale(strafe, strafeWeight))

  // 5. Lead moving targets for rifle bursts (don't shoot into concrete walls)
  leadTime = mathClamp({ value: dist / 780, min: 0.02, max: 0.65 })
  aimPoint = vecAdd(targetPos, vecScale(targetVel, leadTime))
  aimDir = vecNorm(vecSub(aimPoint, me.pos))
  shouldFire = target != null && !target.occluded && dist < 740 && me.cooldown <= 0

  // 6. Radio enemy coordinates on #contact every 6 ticks
  tx = target != null && (state.tick % 6 == 0)
    ? { channel: "contact", payload: { id: target.id, pos: target.pos, hp: target.hp } }
    : null

  return {
    move: vecAdd(moveVec, safety),
    fire: shouldFire ? { aim: aimDir } : false,
    transmit: tx
  }
}
`;

export const COMPUTER_PRESETS: readonly FleetPreset[] = [
  {
    id: "base-insurgents",
    name: "Base Insurgents",
    tagline: "Default T-side SafeScript — pushes mid & side lanes, relays #contact, steady rifle fire.",
    difficulty: "Base",
    script: `// Base Insurgents — Default T-Side Opponent
vecSub = (a, b) => [a[0] - b[0], a[1] - b[1]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1]]
vecScale = (v, s) => [v[0] * s, v[1] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1])
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0] : [v[0] / d, v[1] / d]
}

avoidCover = (pos, structures) => {
  near = sortBy((s) => s.dist, structures)[0] ?? null
  if near == null || near.dist > 80 {
    return [0, 0]
  }
  away = vecNorm(vecSub(pos, near.pos))
  slide = [away[1], -away[0]]
  return vecAdd(vecScale(away, 1.5), vecScale(slide, 0.9))
}

step = (state) => {
  me = state.self
  enemies = sortBy((e) => [e.occluded ? 1 : 0, e.dist], state.sensors.enemies)
  target = enemies[0] ?? null
  radio = find((m) => m.channel == "contact" && m.payload?.pos, state.inbox)

  r = vecLen(me.pos)
  wallForce = r > me.arenaRadius * 0.85 ? vecScale(vecNorm(me.pos), -1.6) : [0, 0]
  safety = vecAdd(wallForce, avoidCover(me.pos, state.sensors.structures))

  if target == null && radio == null {
    laneY = me.index == 1 ? -340 : (me.index == 2 ? 340 : 0)
    wp = [me.team == "red" ? -180 : 180, laneY]
    return { move: vecAdd(vecNorm(vecSub(wp, me.pos)), safety), fire: false }
  }

  tPos = target != null ? target.pos : radio.payload.pos
  tVel = target != null ? target.vel : [0, 0]
  delta = vecSub(tPos, me.pos)
  dist = vecLen(delta)
  dir = vecNorm(delta)

  push = dist > 380 ? 0.9 : (dist < 210 ? -0.55 : 0.1)
  strafe = [dir[1], -dir[0]]
  moveVec = vecAdd(vecAdd(vecScale(dir, push), vecScale(strafe, 0.65)), safety)

  lead = vecAdd(tPos, vecScale(tVel, mathClamp({ value: dist / 780, min: 0.02, max: 0.6 })))
  aim = vecNorm(vecSub(lead, me.pos))

  tx = target != null && (state.tick % 8 == 0)
    ? { channel: "contact", payload: { pos: target.pos, hp: target.hp } }
    : null

  return {
    move: moveVec,
    fire: target != null && !target.occluded && dist < 720 && me.cooldown <= 0 ? { aim: aim } : false,
    transmit: tx
  }
}
`,
  },
  {
    id: "crossfire-breach",
    name: "Crossfire Breach",
    tagline: "Focus-fires the weakest visible CT across the compound via #kill radio callouts.",
    difficulty: "Tactical",
    script: `// Crossfire Breach — Coordinated Focus-Fire Squad
vecSub = (a, b) => [a[0] - b[0], a[1] - b[1]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1]]
vecScale = (v, s) => [v[0] * s, v[1] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1])
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0] : [v[0] / d, v[1] / d]
}

avoidCover = (pos, structures, index) => {
  near = sortBy((s) => s.dist, structures)[0] ?? null
  if near == null || near.dist > 88 {
    return [0, 0]
  }
  away = vecNorm(vecSub(pos, near.pos))
  spin = (index % 2 == 0) ? 1 : -1
  slide = [-away[1] * spin, away[0] * spin]
  return vecAdd(vecScale(away, 1.7), vecScale(slide, 1.0))
}

step = (state) => {
  me = state.self
  byWeakest = sortBy((e) => [e.occluded ? 1 : 0, e.hp, e.dist], state.sensors.enemies)
  weakest = byWeakest[0] ?? null

  orders = filter((m) => m.channel == "kill" && m.payload?.pos, state.inbox)
  bestOrder = sortBy((m) => m.payload.hp ?? 999, orders)[0] ?? null

  useRadio = bestOrder != null && (weakest == null || (bestOrder.payload.hp ?? 999) + 15 < weakest.hp)
  tPos = useRadio ? bestOrder.payload.pos : (weakest?.pos ?? null)
  tVel = useRadio ? (bestOrder.payload.vel ?? [0, 0]) : (weakest?.vel ?? [0, 0])

  r = vecLen(me.pos)
  wall = r > me.arenaRadius * 0.85 ? vecScale(vecNorm(me.pos), -1.8) : [0, 0]
  cover = avoidCover(me.pos, state.sensors.structures, me.index)

  nearestAlly = sortBy((a) => a.dist, state.sensors.allies)[0] ?? null
  sep = nearestAlly != null && nearestAlly.dist < 105
    ? vecScale(vecNorm(vecSub(me.pos, nearestAlly.pos)), 0.85)
    : [0, 0]

  safety = vecAdd(vecAdd(wall, cover), sep)

  if tPos == null {
    laneY = me.index == 1 ? -420 : (me.index == 2 ? 420 : (me.index == 3 ? -120 : 120))
    wp = [me.team == "red" ? -240 : 240, laneY]
    return { move: vecAdd(vecNorm(vecSub(wp, me.pos)), safety), fire: false }
  }

  delta = vecSub(tPos, me.pos)
  dist = vecLen(delta)
  dir = vecNorm(delta)
  flankSign = (me.index % 2 == 0) ? 1 : -1
  flank = [-dir[1] * flankSign, dir[0] * flankSign]

  approach = dist > 330 ? 1.0 : (dist < 180 ? -0.7 : 0.2)
  moveVec = vecAdd(vecAdd(vecScale(dir, approach), vecScale(flank, 0.9)), safety)

  lead = vecAdd(tPos, vecScale(tVel, mathClamp({ value: dist / 780, min: 0.02, max: 0.65 })))
  aim = vecNorm(vecSub(lead, me.pos))

  tx = weakest != null && (state.tick % 4 == 0)
    ? { channel: "kill", payload: { id: weakest.id, pos: weakest.pos, vel: weakest.vel, hp: weakest.hp } }
    : null

  return {
    move: moveVec,
    fire: weakest != null && !weakest.occluded && dist < 740 && me.cooldown <= 0 ? { aim: aim } : false,
    transmit: tx
  }
}
`,
  },
  {
    id: "corner-ambush",
    name: "Corner Ambush",
    tagline: "Long-range sharpshooters that sidestep tracers, hold cover angles, and radio #sos.",
    difficulty: "Hard",
    script: `// Corner Ambush — Evasive Marksman & Cover Doctrine
vecSub = (a, b) => [a[0] - b[0], a[1] - b[1]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1]]
vecScale = (v, s) => [v[0] * s, v[1] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1])
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0] : [v[0] / d, v[1] / d]
}

avoidCover = (pos, structures) => {
  near = sortBy((s) => s.dist, structures)[0] ?? null
  if near == null || near.dist > 85 {
    return [0, 0]
  }
  away = vecNorm(vecSub(pos, near.pos))
  slide = [-away[1], away[0]]
  return vecAdd(vecScale(away, 1.6), vecScale(slide, 0.95))
}

step = (state) => {
  me = state.self
  enemies = sortBy((e) => [e.occluded ? 1 : 0, e.dist], state.sensors.enemies)
  target = enemies[0] ?? null

  // Sidestep incoming enemy tracer rounds
  threats = sortBy((p) => p.dist, filter((p) => p.team != me.team && p.dist < 240, state.sensors.projectiles))
  threat = threats[0] ?? null
  dodge = threat != null
    ? vecScale(vecNorm([-threat.vel[1], threat.vel[0]]), 1.55)
    : [0, 0]

  r = vecLen(me.pos)
  wall = r > me.arenaRadius * 0.85 ? vecScale(vecNorm(me.pos), -1.8) : [0, 0]
  cover = avoidCover(me.pos, state.sensors.structures)
  safety = vecAdd(vecAdd(wall, cover), dodge)

  sos = find((m) => m.channel == "sos" && m.payload?.enemyPos, state.inbox)
  tPos = target != null ? target.pos : (sos?.payload?.enemyPos ?? null)
  tVel = target != null ? target.vel : [0, 0]

  if tPos == null {
    laneY = me.index == 1 ? -320 : (me.index == 2 ? 320 : (me.index == 3 ? -60 : 60))
    wp = [me.team == "red" ? 120 : -120, laneY]
    return { move: vecAdd(vecNorm(vecSub(wp, me.pos)), safety), fire: false }
  }

  delta = vecSub(tPos, me.pos)
  dist = vecLen(delta)
  dir = vecNorm(delta)
  tangent = (me.index % 2 == 0) ? [-dir[1], dir[0]] : [dir[1], -dir[0]]

  desiredMin = me.hp < 45 ? 520 : 410
  radial = dist < desiredMin ? -0.95 : (dist > 600 ? 0.8 : 0.0)
  moveVec = vecAdd(vecAdd(vecScale(dir, radial), vecScale(tangent, 0.95)), safety)

  lead = vecAdd(tPos, vecScale(tVel, mathClamp({ value: dist / 780, min: 0.02, max: 0.65 })))
  aim = vecNorm(vecSub(lead, me.pos))

  tx = target != null && me.hp < 55 && (state.tick % 5 == 0)
    ? { channel: "sos", payload: { enemyPos: target.pos, hp: me.hp } }
    : (target != null && (state.tick % 9 == 0)
      ? { channel: "sos", payload: { enemyPos: target.pos, hp: me.hp } }
      : null)

  return {
    move: moveVec,
    fire: target != null && !target.occluded && dist < 760 && me.cooldown <= 0 ? { aim: aim } : false,
    transmit: tx
  }
}
`,
  },
];
