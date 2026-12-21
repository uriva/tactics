export interface FleetPreset {
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  readonly difficulty: "Starter" | "Tactical" | "Hard";
  readonly script: string;
}

export const DEFAULT_PLAYER_SCRIPT = `// Blue Squad — 15 Combatants + 9 FPV Suicide Drones
// No manual control: units only read sensors, compound cover, and squad radio.

vecSub = (a, b) => [a[0] - b[0], a[1] - b[1]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1]]
vecScale = (v, s) => [v[0] * s, v[1] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1])

vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0] : [v[0] / d, v[1] / d]
}

avoidCover = (pos, structures, index, isDrone) => {
  blockers = isDrone ? structures : filter((s) => s.kind != "building", structures)
  near = sortBy((s) => s.dist, blockers)[0] ?? null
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

  distFromCenter = vecLen(me.pos)
  wallPull = distFromCenter > me.arenaRadius * 0.85
    ? vecScale(vecNorm(me.pos), -1.6)
    : [0, 0]
  coverSlide = avoidCover(me.pos, state.sensors.structures, me.index, me.role == "drone")
  liveNade = sortBy((g) => g.dist, filter((g) => g.dist < 165, state.sensors.grenades))[0] ?? null
  nadeDodge = liveNade != null ? vecScale(vecNorm(vecSub(me.pos, liveNade.pos)), 2.2) : [0, 0]
  safety = vecAdd(vecAdd(wallPull, coverSlide), nadeDodge)

  // ── FPV SUICIDE DRONE DOCTRINE (flies over walls/crates, hunts enemy combatants) ──
  if me.role == "drone" {
    enemyInfantry = sortBy((e) => e.dist, filter((e) => e.role == "combatant", enemies))
    anyEnemy = sortBy((e) => e.dist, enemies)
    prey = enemyInfantry[0] ?? (anyEnemy[0] ?? null)
    radio = find((m) => m.channel == "contact" && m.payload?.pos, inbox)
    preyPos = prey != null ? prey.pos : (radio?.payload?.pos ?? null)

    if preyPos == null {
      // Sweep high over buildings (alt 195) on North, Mid, and South lanes to scout for the squad
      lane = me.index % 3
      laneY = lane == 0 ? -900 : (lane == 2 ? 900 : 0)
      sweep = vecNorm(vecSub([me.team == "blue" ? 950 : -950, laneY], me.pos))
      return { move: vecAdd(sweep, safety), targetAltitude: 195, fire: false }
    }

    // Relay spotted enemy position to ground squad, then dive in 3D to detonate!
    dive = vecNorm(vecSub(preyPos, me.pos))
    preyAlt = prey != null ? prey.altitude + 18 : 24
    cruiseAlt = prey != null && prey.dist > 260 ? 195 : preyAlt
    tx = prey != null && (state.tick % 6 == 0)
      ? { channel: "contact", payload: { id: prey.id, pos: prey.pos, hp: prey.hp } }
      : null

    return {
      move: vecAdd(vecScale(dive, 1.2), safety),
      targetAltitude: cruiseAlt,
      detonate: prey != null && prey.dist < 48 && mathAbs(me.altitude - preyAlt) < 42,
      transmit: tx
    }
  }

  // ── GROUND COMBATANT DOCTRINE (anti-drone defense + cover fire) ──
  // 1. Shoot down incoming suicide drones first!
  incomingDrones = sortBy((e) => e.dist, filter((e) => e.role == "drone" && !e.occluded && e.dist < 420, enemies))
  clearEnemies = sortBy((e) => e.dist, filter((e) => !e.occluded, enemies))
  allSorted = sortBy((e) => e.dist, enemies)
  target = incomingDrones[0] ?? (clearEnemies[0] ?? (allSorted[0] ?? null))

  radioTarget = find((m) => m.channel == "contact" && m.payload?.pos, inbox)
  targetPos = target != null ? target.pos : (radioTarget?.payload?.pos ?? null)
  targetVel = target != null ? target.vel : [0, 0]

  if targetPos == null {
    lane = me.index % 5
    laneY = lane == 0 ? -900 : (lane == 1 ? -450 : (lane == 2 ? 0 : (lane == 3 ? 450 : 900)))
    waypoint = [me.team == "blue" ? 420 : -420, laneY]
    return { move: vecAdd(vecNorm(vecSub(waypoint, me.pos)), safety), fire: false }
  }

  toEnemy = vecSub(targetPos, me.pos)
  dist = vecLen(toEnemy)
  dir = vecNorm(toEnemy)
  flankSign = (me.index % 2 == 0) ? 1 : -1
  strafe = [-dir[1] * flankSign, dir[0] * flankSign]

  // Backpedal hard if a suicide drone is rushing us!
  isDroneThreat = target != null && target.role == "drone" && dist < 280
  radial = isDroneThreat ? -1.1 : (dist > 380 ? 0.9 : (dist < 200 ? -0.6 : 0.1))
  strafeWeight = (target != null && target.occluded) ? 1.35 : 0.6
  moveVec = vecAdd(vecScale(dir, radial), vecScale(strafe, strafeWeight))

  leadTime = mathClamp({ value: dist / 1100, min: 0.02, max: 1.2 })
  aimPoint = vecAdd(targetPos, vecScale(targetVel, leadTime))
  aimDir = vecNorm(vecSub(aimPoint, me.pos))
  shouldFire = target != null && !target.occluded && dist < 2400 && me.cooldown <= 0 && me.ammo > 0 && !me.reloading

  // Throw frag grenade at enemy combatants within 120..410u (great for flushing cover!)
  throwGrenade = target != null && target.role == "combatant" && me.grenades > 0 && me.grenadeCooldown <= 0 && dist > 120 && dist < 410 && (target.occluded || dist < 300)
    ? { target: target.pos, altitude: target.altitude }
    : null

  // Tactical reload when low on ammo and no clear shot
  wantReload = !me.reloading && me.ammo <= 3 && me.reserveAmmo > 0 && (target == null || target.occluded)

  // Climb to high ground if inside a multi-story building near stairs
  wantFloor = me.buildingId != null && me.floor == 0 ? "up" : null

  // Crouch for steady, high-accuracy long-range shots when not dodging threats
  wantCrouch = target != null && !target.occluded && dist > 480 && !isDroneThreat && liveNade == null && me.ammo > 0 && !me.reloading

  // Sprint to dodge grenades, evade rushing drones, or close long distance
  wantSprint = !wantCrouch && (liveNade != null || isDroneThreat || dist > 560) && me.stamina > 25

  tx = target != null && (state.tick % 8 == 0)
    ? { channel: "contact", payload: { id: target.id, pos: target.pos, hp: target.hp } }
    : null

  return {
    move: vecAdd(moveVec, safety),
    sprint: wantSprint,
    crouch: wantCrouch,
    fire: shouldFire ? { aim: aimDir } : false,
    grenade: throwGrenade,
    reload: wantReload,
    floor: wantFloor,
    transmit: tx
  }
}
`;

export const COMPUTER_PRESETS: readonly FleetPreset[] = [
  {
    id: "red-standard",
    name: "Red Standard",
    tagline: "Default Red squad — 15 infantry + 9 FPV suicide drones pushing mid & flanks.",
    difficulty: "Starter",
    script: `// Red Standard — Default Red Opponent (15 Combatants + 9 Suicide Drones)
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
  r = vecLen(me.pos)
  wallForce = r > me.arenaRadius * 0.85 ? vecScale(vecNorm(me.pos), -1.6) : [0, 0]
  safety = vecAdd(wallForce, avoidCover(me.pos, state.sensors.structures))

  if me.role == "drone" {
    foes = sortBy((e) => e.dist, filter((e) => e.role == "combatant", state.sensors.enemies))
    prey = foes[0] ?? (sortBy((e) => e.dist, state.sensors.enemies)[0] ?? null)
    if prey == null {
      lane = me.index % 3
      laneY = lane == 0 ? -850 : (lane == 2 ? 850 : 0)
      return { move: vecAdd(vecNorm(vecSub([-950, laneY], me.pos)), safety) }
    }
    return {
      move: vecAdd(vecScale(vecNorm(vecSub(prey.pos, me.pos)), 1.2), safety),
      detonate: prey.dist < 44
    }
  }

  drones = sortBy((e) => e.dist, filter((e) => e.role == "drone" && !e.occluded && e.dist < 380, state.sensors.enemies))
  enemies = sortBy((e) => [e.occluded ? 1 : 0, e.dist], state.sensors.enemies)
  target = drones[0] ?? (enemies[0] ?? null)
  radio = find((m) => m.channel == "contact" && m.payload?.pos, state.inbox)

  if target == null && radio == null {
    lane = me.index % 3
    laneY = lane == 0 ? -750 : (lane == 2 ? 750 : 0)
    return { move: vecAdd(vecNorm(vecSub([-420, laneY], me.pos)), safety), fire: false }
  }

  tPos = target != null ? target.pos : radio.payload.pos
  tVel = target != null ? target.vel : [0, 0]
  delta = vecSub(tPos, me.pos)
  dist = vecLen(delta)
  dir = vecNorm(delta)

  push = dist > 380 ? 0.9 : (dist < 210 ? -0.55 : 0.1)
  strafe = [dir[1], -dir[0]]
  moveVec = vecAdd(vecAdd(vecScale(dir, push), vecScale(strafe, 0.65)), safety)

  lead = vecAdd(tPos, vecScale(tVel, mathClamp({ value: dist / 1100, min: 0.02, max: 1.2 })))
  aim = vecNorm(vecSub(lead, me.pos))

  tx = target != null && (state.tick % 9 == 0)
    ? { channel: "contact", payload: { pos: target.pos, hp: target.hp } }
    : null

  return {
    move: moveVec,
    fire: target != null && !target.occluded && dist < 2200 && me.cooldown <= 0 ? { aim: aim } : false,
    transmit: tx
  }
}
`,
  },
  {
    id: "drone-swarm-breach",
    name: "Drone Swarm Breach",
    tagline: "FPV drones flank wide to ambush Blue while infantry focus-fire the weakest target.",
    difficulty: "Tactical",
    script: `// Drone Swarm Breach — Coordinated FPV Ambush + Focus-Fire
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
  r = vecLen(me.pos)
  wall = r > me.arenaRadius * 0.85 ? vecScale(vecNorm(me.pos), -1.8) : [0, 0]
  cover = avoidCover(me.pos, state.sensors.structures, me.index)
  safety = vecAdd(wall, cover)

  if me.role == "drone" {
    // Hunt highest-HP enemy combatant to maximize blast impact
    infantry = sortBy((e) => [-e.hp, e.dist], filter((e) => e.role == "combatant", state.sensors.enemies))
    prey = infantry[0] ?? (sortBy((e) => e.dist, state.sensors.enemies)[0] ?? null)
    if prey == null {
      lane = me.index % 3
      laneY = lane == 0 ? -1200 : (lane == 2 ? 1200 : -200)
      return { move: vecAdd(vecNorm(vecSub([-1100, laneY], me.pos)), safety) }
    }
    dir = vecNorm(vecSub(prey.pos, me.pos))
    zig = vecScale([-dir[1], dir[0]], mathSin(state.tick * 0.35 + me.index) * 0.45)
    tx = (state.tick % 5 == 0) ? { channel: "kill", payload: { pos: prey.pos, hp: prey.hp } } : null
    return {
      move: vecAdd(vecAdd(dir, zig), safety),
      detonate: prey.dist < 50,
      transmit: tx
    }
  }

  drones = sortBy((e) => e.dist, filter((e) => e.role == "drone" && !e.occluded && e.dist < 430, state.sensors.enemies))
  byWeakest = sortBy((e) => [e.occluded ? 1 : 0, e.hp, e.dist], state.sensors.enemies)
  target = drones[0] ?? (byWeakest[0] ?? null)

  orders = filter((m) => m.channel == "kill" && m.payload?.pos, state.inbox)
  bestOrder = sortBy((m) => m.payload.hp ?? 999, orders)[0] ?? null
  tPos = target != null ? target.pos : (bestOrder?.payload?.pos ?? null)
  tVel = target != null ? target.vel : [0, 0]

  nearestAlly = sortBy((a) => a.dist, state.sensors.allies)[0] ?? null
  sep = nearestAlly != null && nearestAlly.dist < 105
    ? vecScale(vecNorm(vecSub(me.pos, nearestAlly.pos)), 0.85)
    : [0, 0]

  if tPos == null {
    lane = me.index % 5
    laneY = lane == 0 ? -950 : (lane == 1 ? -450 : (lane == 2 ? 0 : (lane == 3 ? 450 : 950)))
    return { move: vecAdd(vecNorm(vecSub([-520, laneY], me.pos)), vecAdd(safety, sep)), fire: false }
  }

  delta = vecSub(tPos, me.pos)
  dist = vecLen(delta)
  dir = vecNorm(delta)
  flankSign = (me.index % 2 == 0) ? 1 : -1
  flank = [-dir[1] * flankSign, dir[0] * flankSign]

  approach = (target != null && target.role == "drone" && dist < 300) ? -1.0 : (dist > 340 ? 0.95 : (dist < 190 ? -0.65 : 0.2))
  moveVec = vecAdd(vecAdd(vecScale(dir, approach), vecScale(flank, 0.85)), vecAdd(safety, sep))

  lead = vecAdd(tPos, vecScale(tVel, mathClamp({ value: dist / 1100, min: 0.02, max: 1.2 })))
  aim = vecNorm(vecSub(lead, me.pos))

  return {
    move: moveVec,
    fire: target != null && !target.occluded && dist < 2400 && me.cooldown <= 0 ? { aim: aim } : false
  }
}
`,
  },
  {
    id: "iron-overwatch",
    name: "Iron Overwatch",
    tagline: "Long-range sharpshooters that dodge tracers while holding drones in reserve for counter-strikes.",
    difficulty: "Hard",
    script: `// Iron Overwatch — Marksman Defense + Counter-Strike FPV Drones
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
  r = vecLen(me.pos)
  wall = r > me.arenaRadius * 0.85 ? vecScale(vecNorm(me.pos), -1.8) : [0, 0]
  cover = avoidCover(me.pos, state.sensors.structures)
  safety = vecAdd(wall, cover)

  if me.role == "drone" {
    sos = find((m) => m.channel == "sos" && m.payload?.enemyPos, state.inbox)
    foes = sortBy((e) => e.dist, filter((e) => e.role == "combatant", state.sensors.enemies))
    prey = foes[0] ?? null
    targetPos = prey != null ? prey.pos : (sos?.payload?.enemyPos ?? null)
    if targetPos == null {
      lane = me.index % 3
      orbitPos = [520, lane == 0 ? -820 : (lane == 2 ? 820 : 0)]
      return { move: vecAdd(vecNorm(vecSub(orbitPos, me.pos)), safety) }
    }
    return {
      move: vecAdd(vecScale(vecNorm(vecSub(targetPos, me.pos)), 1.2), safety),
      detonate: prey != null && prey.dist < 48
    }
  }

  drones = sortBy((e) => e.dist, filter((e) => e.role == "drone" && !e.occluded && e.dist < 460, state.sensors.enemies))
  enemies = sortBy((e) => [e.occluded ? 1 : 0, e.dist], state.sensors.enemies)
  target = drones[0] ?? (enemies[0] ?? null)

  threats = sortBy((p) => p.dist, filter((p) => p.team != me.team && p.dist < 240, state.sensors.projectiles))
  threat = threats[0] ?? null
  dodge = threat != null ? vecScale(vecNorm([-threat.vel[1], threat.vel[0]]), 1.5) : [0, 0]

  if target == null {
    lane = me.index % 5
    laneY = lane == 0 ? -820 : (lane == 1 ? -400 : (lane == 2 ? 0 : (lane == 3 ? 400 : 820)))
    return { move: vecAdd(vecNorm(vecSub([320, laneY], me.pos)), vecAdd(safety, dodge)), fire: false }
  }

  delta = vecSub(target.pos, me.pos)
  dist = vecLen(delta)
  dir = vecNorm(delta)
  tangent = (me.index % 2 == 0) ? [-dir[1], dir[0]] : [dir[1], -dir[0]]

  desiredMin = target.role == "drone" ? 420 : (me.hp < 50 ? 500 : 390)
  radial = dist < desiredMin ? -0.95 : (dist > 580 ? 0.8 : 0.0)
  moveVec = vecAdd(vecAdd(vecScale(dir, radial), vecScale(tangent, 0.9)), vecAdd(safety, dodge))

  lead = vecAdd(target.pos, vecScale(target.vel, mathClamp({ value: dist / 1100, min: 0.02, max: 1.2 })))
  aim = vecNorm(vecSub(lead, me.pos))

  tx = target.role == "combatant" && (state.tick % 6 == 0)
    ? { channel: "sos", payload: { enemyPos: target.pos, hp: me.hp } }
    : null

  return {
    move: moveVec,
    fire: !target.occluded && dist < 2500 && me.cooldown <= 0 ? { aim: aim } : false,
    transmit: tx
  }
}
`,
  },
];
