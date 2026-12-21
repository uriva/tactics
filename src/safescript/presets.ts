export interface FleetPreset {
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  readonly difficulty: "Starter" | "Tactical" | "Hard";
  readonly script: string;
}

export const DEFAULT_PLAYER_SCRIPT = `// Air-Superiority & Cluster-Hunter 3D Drones + Fire Discipline + Crouch-Aim + Buildings + Frags
vecSub = (a, b) => [a[0] - b[0], a[1] - b[1]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1]]
vecScale = (v, s) => [v[0] * s, v[1] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1])
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0] : [v[0] / d, v[1] / d]
}

avoidSolidCover = (pos, structures, index, isDrone) => {
  blockers = isDrone ? structures : filter((s) => s.kind != "building", structures)
  near = sortBy((s) => s.dist, blockers)[0] ?? null
  if near == null || near.dist > 78 {
    return [0, 0]
  }
  away = vecNorm(vecSub(pos, near.pos))
  spin = (index % 2 == 0) ? 1 : -1
  slide = [-away[1] * spin, away[0] * spin]
  strength = mathClamp({ value: (78 - near.dist) / 36, min: 0.35, max: 2.0 })
  return vecAdd(vecScale(away, strength), vecScale(slide, 0.95))
}

step = (state) => {
  me = state.self
  enemies = state.sensors.enemies
  allies = state.sensors.allies
  structures = state.sensors.structures
  inbox = state.inbox
  forwardX = me.team == "blue" ? 1 : -1

  distFromCenter = vecLen(me.pos)
  wallPull = distFromCenter > me.arenaRadius * 0.84
    ? vecScale(vecNorm(me.pos), -2.2)
    : [0, 0]
  coverAvoid = avoidSolidCover(me.pos, structures, me.index, me.role == "drone")

  nearNades = sortBy((g) => g.dist, filter((g) => g.dist < 180 && mathAbs(g.altitude - me.altitude) < 50, state.sensors.grenades))
  liveNade = nearNades[0] ?? null
  nadeDodge = liveNade != null ? vecScale(vecNorm(vecSub(me.pos, liveNade.pos)), 2.8) : [0, 0]

  threats = sortBy((p) => p.dist, filter((p) => p.team != me.team && p.dist < 240 && mathAbs(p.altitude - (me.altitude + 18)) < 40, state.sensors.projectiles))
  threat = threats[0] ?? null
  bulletDodge = threat != null ? vecScale(vecNorm([-threat.vel[1], threat.vel[0]]), 1.25) : [0, 0]

  safety = vecAdd(vecAdd(wallPull, coverAvoid), vecAdd(nadeDodge, bulletDodge))

  // ── 9 SMART 3D FPV DRONES: Air-to-Air Interceptors + Cluster-Hunting Kamikazes ──
  if me.role == "drone" {
    isInterceptor = (me.index % 3) == 0
    enemyInfantry = filter((e) => e.role == "combatant", enemies)
    enemyDrones = sortBy((e) => e.dist, filter((e) => e.role == "drone", enemies))

    // Score enemy soldier clusters (number of enemies within 125u blast radius)
    scoredInfantry = map((e) => {
      neighbors = filter((o) => vecLen(vecSub(o.pos, e.pos)) <= 125 && mathAbs(o.altitude - e.altitude) <= 55, enemyInfantry)
      return { foe: e, cluster: neighbors.length }
    }, enemyInfantry)
    bestCluster = sortBy((x) => [-x.cluster, x.foe.dist], scoredInfantry)[0] ?? null

    // Interceptors prioritize incoming enemy drones (within 900u); strike drones prioritize infantry clusters,
    // OR air-burst any enemy drone that gets close (< 260u) so no drone ever ignores a free mid-air kill!
    closeEnemyDrone = enemyDrones[0] != null && enemyDrones[0].dist < (isInterceptor ? 950 : 240)
      ? enemyDrones[0]
      : null
    prey = closeEnemyDrone ?? (bestCluster != null ? bestCluster.foe : (enemyDrones[0] ?? null))

    radio = find((m) => (m.channel == "recon" || m.channel == "contact") && m.payload?.pos, inbox)
    targetPos = prey != null ? prey.pos : (radio?.payload?.pos ?? null)

    if targetPos == null {
      // Active figure-8 / sweeping search across the central battlefield (NEVER flies off to map edge!)
      phase = state.tick * 0.045 + me.index * 1.15
      patrolX = mathCos(phase) * 950
      patrolY = mathSin(phase * 1.3) * 900
      return {
        move: vecAdd(vecNorm(vecSub([patrolX, patrolY], me.pos)), safety),
        targetAltitude: isInterceptor ? 160 : 205
      }
    }

    leadPos = prey != null
      ? vecAdd(prey.pos, vecScale(prey.vel, mathClamp({ value: prey.dist / 260, min: 0.03, max: 0.42 })))
      : targetPos
    toPrey = vecSub(leadPos, me.pos)
    dPrey = vecLen(toPrey)
    diveDir = vecNorm(toPrey)

    terminalCommit = dPrey < 230
    juke = terminalCommit ? [0, 0] : vecScale([-diveDir[1], diveDir[0]], mathSin(state.tick * 0.55 + me.index * 1.7) * 0.35)
    droneSafety = terminalCommit ? wallPull : safety

    preyAlt = prey != null ? (prey.role == "drone" ? prey.altitude : prey.altitude + 18) : 24
    desiredAlt = (prey != null && prey.role == "drone") ? preyAlt : (dPrey < 480 ? preyAlt : 205)

    // Detonate when 2+ enemies are in blast radius, OR direct 3D hit on infantry OR enemy drone!
    inBlastNow = filter((e) => {
      eAlt = e.role == "drone" ? e.altitude : e.altitude + 18
      return vecLen(vecSub(e.pos, me.pos)) <= 108 && mathAbs(eAlt - me.altitude) <= 52
    }, enemies)
    shouldDetonate = inBlastNow.length >= 2 || (prey != null && prey.dist < 52 && mathAbs(me.altitude - preyAlt) < 46)

    txDrone = prey != null && prey.role == "combatant" && (state.tick % 6 == 0)
      ? { channel: "recon", payload: { id: prey.id, pos: prey.pos, vel: prey.vel, hp: prey.hp, alt: prey.altitude } }
      : null

    return {
      move: vecAdd(vecAdd(vecScale(diveDir, 1.45), juke), droneSafety),
      targetAltitude: desiredAlt,
      detonate: shouldDetonate,
      transmit: txDrone
    }
  }

  // ── 15 GROUND COMBATANTS: Disciplined Ammo + Crouch-Aim + Double Flanking + Buildings + Frags ──
  roleGroup = me.index % 3
  flankSide = roleGroup == 0 ? -1 : (roleGroup == 1 ? 1 : ((me.index % 2) == 0 ? -1 : 1))

  incomingDrones = sortBy((e) => e.dist, filter((e) => e.role == "drone" && !e.occluded && e.dist < 640, enemies))
  clearEnemies = sortBy((e) => [e.hp < 45 ? 0 : 1, e.dist], filter((e) => !e.occluded, enemies))
  allEnemies = sortBy((e) => e.dist, enemies)
  target = incomingDrones[0] ?? (clearEnemies[0] ?? (allEnemies[0] ?? null))

  radioContact = find((m) => (m.channel == "recon" || m.channel == "contact") && m.payload?.pos, inbox)
  targetPos = target != null ? target.pos : (radioContact?.payload?.pos ?? null)
  targetVel = target != null ? target.vel : (radioContact?.payload?.vel ?? [0, 0])
  targetAlt = target != null ? target.altitude : (radioContact?.payload?.alt ?? 0)

  nearAlly = sortBy((a) => a.dist, filter((a) => a.role == "combatant" && a.floor == me.floor, allies))[0] ?? null
  sep = nearAlly != null && nearAlly.dist < 115
    ? vecScale(vecNorm(vecSub(me.pos, nearAlly.pos)), 0.95)
    : [0, 0]

  // Outnumbered / solo ambush detection: never charge alone into an enemy group or occupied building!
  nearbyAllies = filter((a) => a.role == "combatant" && a.dist < 440, allies)
  enemyInfantry = filter((e) => e.role == "combatant", enemies)
  targetGroup = targetPos != null
    ? filter((e) => vecLen(vecSub(e.pos, targetPos)) < 380, enemyInfantry)
    : []
  isSolo = nearbyAllies.length == 0
  isOutnumbered = (nearbyAllies.length + 1) < targetGroup.length
  hidingMode = (isSolo && (targetGroup.length >= 2 || enemyInfantry.length >= 2)) || (isOutnumbered && targetGroup.length >= 3)

  buildings = sortBy((s) => s.dist, filter((s) => s.kind == "building" && s.floors >= 2, structures))
  myBuilding = me.buildingId != null ? find((s) => s.id == me.buildingId, structures) : null

  // Check if the nearest building is occupied by an enemy group
  candBldg = buildings[0] ?? null
  candBldgEnemies = candBldg != null
    ? filter((e) => mathAbs(e.pos[0] - candBldg.pos[0]) <= candBldg.w * 0.65 && mathAbs(e.pos[1] - candBldg.pos[1]) <= candBldg.h * 0.65, enemyInfantry).length
    : 0
  safeToEnterBldg = candBldg != null && candBldg.dist < 750 && !(isSolo && candBldgEnemies >= 2) && !hidingMode

  wantFloor = null
  buildingMove = null

  if myBuilding != null {
    desiredFloor = myBuilding.floors - 1
    if liveNade != null && me.floor > 0 {
      downStair = find((s) => s.toFloor == me.floor, myBuilding.stairs)
      if downStair != null {
        buildingMove = vecNorm(vecSub(downStair.pos, me.pos))
        wantFloor = "down"
      }
    } else if me.floor < desiredFloor {
      upStair = sortBy((s) => vecLen(vecSub(s.pos, me.pos)), filter((s) => s.fromFloor == me.floor, myBuilding.stairs))[0] ?? null
      if upStair != null {
        buildingMove = vecNorm(vecSub(upStair.pos, me.pos))
        wantFloor = "up"
      }
    } else if targetPos != null && !hidingMode {
      toT = vecNorm(vecSub(targetPos, myBuilding.pos))
      vantage = [
        myBuilding.pos[0] + toT[0] * (myBuilding.w * 0.34),
        myBuilding.pos[1] + toT[1] * (myBuilding.h * 0.34)
      ]
      buildingMove = vecNorm(vecSub(vantage, me.pos))
    }
  } else if roleGroup == 2 && safeToEnterBldg && candBldg != null {
    nearDoor = sortBy((d) => vecLen(vecSub(d.pos, me.pos)), candBldg.doors)[0] ?? null
    if nearDoor != null {
      doorDist = vecLen(vecSub(nearDoor.pos, me.pos))
      entryTarget = doorDist < 42 ? candBldg.pos : nearDoor.pos
      buildingMove = vecNorm(vecSub(entryTarget, me.pos))
    }
  }

  dist = targetPos != null ? vecLen(vecSub(targetPos, me.pos)) : 9999
  isDroneThreat = target != null && target.role == "drone" && dist < 310
  baseMove = [0, 0]

  if isDroneThreat {
    baseMove = vecScale(vecNorm(vecSub(me.pos, targetPos)), 1.4)
  } else if hidingMode && targetPos != null {
    // Hiding & Ambush Mode: tuck behind nearest cover away from the enemy group, hold position & call backup!
    away = vecNorm(vecSub(me.pos, targetPos))
    coverOpts = sortBy((s) => s.dist, filter((s) => s.kind != "building" && s.dist < 420, structures))
    hideCover = coverOpts[0] ?? null
    if hideCover != null {
      hideSpot = vecAdd(hideCover.pos, vecScale(away, hideCover.radius + 26))
      toHide = vecSub(hideSpot, me.pos)
      baseMove = vecLen(toHide) > 22 ? vecNorm(toHide) : [0, 0]
    } else if dist < 520 {
      // Fall back out of close range toward friendly side
      baseMove = vecAdd(vecScale(away, 1.0), [-forwardX * 0.35, 0])
    } else {
      // Hold still in ambush!
      baseMove = [0, 0]
    }
  } else if buildingMove != null {
    baseMove = vecScale(buildingMove, 1.15)
  } else if targetPos == null {
    flankY = roleGroup == 0 ? -1150 : (roleGroup == 1 ? 1150 : 0)
    flankX = (mathAbs(me.pos[1]) > 750 || roleGroup == 2) ? forwardX * 950 : forwardX * 150
    baseMove = vecNorm(vecSub([flankX, flankY], me.pos))
  } else {
    dir = vecNorm(vecSub(targetPos, me.pos))
    flankPerp = [-dir[1] * flankSide, dir[0] * flankSide]
    isFlanker = roleGroup != 2
    radial = dist > 460 ? 0.85 : (dist < 200 ? -0.55 : 0.15)
    flankWeight = (target != null && target.occluded) ? 1.45 : (isFlanker ? 1.15 : 0.6)
    baseMove = vecAdd(vecScale(dir, radial), vecScale(flankPerp, flankWeight))
  }

  hidingInPlace = hidingMode && vecLen(baseMove) < 0.2
  wantCrouch = hidingInPlace || (target != null && !target.occluded && dist > 420 && dist < 1200 && !isDroneThreat && liveNade == null && me.ammo > 0 && !me.reloading && (roleGroup == 2 || dist < 950))
  wantSprint = !wantCrouch && (liveNade != null || isDroneThreat || (hidingMode && vecLen(baseMove) > 0.5) || (roleGroup != 2 && dist > 450) || (buildingMove != null && myBuilding == null)) && me.stamina > 25

  mySpeed = vecLen(me.vel)
  totalAmmo = me.ammo + me.reserveAmmo
  isSteady = me.crouching || mySpeed < 50
  canTakeShot = target != null && !target.occluded && me.cooldown <= 0 && me.ammo > 0 && !me.reloading && !wantSprint
  goodShot = target != null && (
    (target.role == "drone" && dist < 640) ||
    (hidingMode ? dist <= 340 : (
      dist <= 480 ||
      (dist <= 950 && isSteady && (totalAmmo > 24 || dist <= 650)) ||
      (dist <= 1350 && me.crouching && mySpeed < 35 && me.reserveAmmo >= 40)
    ))
  )
  shouldFire = canTakeShot && goodShot

  leadTime = mathClamp({ value: dist / 1100, min: 0.02, max: 1.2 })
  aimPoint = targetPos != null ? vecAdd(targetPos, vecScale(targetVel, leadTime)) : me.pos
  aimDir = vecNorm(vecSub(aimPoint, me.pos))

  nadeTarget = sortBy((e) => [e.occluded ? 0 : 1, e.dist], filter((e) => e.role == "combatant" && e.dist > 105 && e.dist < 435, enemies))[0] ?? null
  throwGrenade = nadeTarget != null && me.grenades > 0 && me.grenadeCooldown <= 0
    ? {
        target: vecAdd(nadeTarget.pos, vecScale(nadeTarget.vel, 0.55)),
        altitude: nadeTarget.altitude
      }
    : null

  wantReload = !me.reloading && me.ammo <= 5 && me.reserveAmmo > 0 && (target == null || target.occluded || dist > 650)

  tx = target != null && (state.tick % 8 == 0)
    ? { channel: "contact", payload: { id: target.id, pos: target.pos, vel: target.vel, hp: target.hp, alt: target.altitude } }
    : null

  return {
    move: vecAdd(vecAdd(baseMove, sep), safety),
    sprint: wantSprint,
    crouch: wantCrouch,
    fire: shouldFire ? { aim: aimDir, targetAltitude: targetAlt + 18 } : false,
    grenade: throwGrenade,
    reload: wantReload,
    floor: wantFloor,
    transmit: tx
  }
}
`;

export const COMPUTER_PRESETS: readonly FleetPreset[] = [
  {
    id: "flagship-v3",
    name: "Flagship Tactics",
    tagline: "Best brain so far — 3D air-superiority & cluster-hunter drones, solo ambush hiding, crouch-aim, buildings & frags.",
    difficulty: "Hard",
    script: DEFAULT_PLAYER_SCRIPT,
  },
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
