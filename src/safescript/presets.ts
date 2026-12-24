import type { EraId } from "../sim/types.ts";

export interface FleetPreset {
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  readonly difficulty: "Starter" | "Tactical" | "Hard";
  readonly era?: EraId;
  readonly script: string;
}

export const DEFAULT_PLAYER_SCRIPT = `// Combined-Arms Flagship — Tanks + Gun-Trucks + AT Rocket Troopers + 3D Drones + Infantry
vecSub = (a, b) => [a[0] - b[0], a[1] - b[1]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1]]
vecScale = (v, s) => [v[0] * s, v[1] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1])
vecDot = (a, b) => a[0] * b[0] + a[1] * b[1]
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0] : [v[0] / d, v[1] / d]
}

steerVehicle = (me, desiredDir, structures, wallPull, mem) => {
  dDir = vecNorm(desiredDir)
  spd = vecLen(me.vel)
  isTankVeh = me.role == "tank"
  prevStuck = mem?.stuckTicks ?? 0
  prevEvade = mem?.evadeTicks ?? 0
  prevSign = mem?.evadeSign ?? ((me.index % 2 == 0) ? 1 : -1)

  // Detect if vehicle is blocked/stalled while trying to drive
  stallThresh = isTankVeh ? 24 : 42
  isStalled = vecLen(desiredDir) > 0.25 && spd < stallThresh
  stuckTicks = isStalled ? (prevStuck + 1) : 0
  evadeTicks = stuckTicks >= 3 ? 28 : (prevEvade > 0 ? prevEvade - 1 : 0)
  evadeSign = (stuckTicks == 3 && prevEvade == 0) ? -prevSign : prevSign

  // Look far ahead (480u for fast trucks, 380u for tanks) and give thin 8u streetlights a wide 38u virtual clearance radius!
  lookRange = isTankVeh ? 380 : 490
  extraPad = isTankVeh ? 96 : 74
  nearBlockers = sortBy((s) => s.dist, filter((s) => s.dist < lookRange, structures))
  aheadBlocker = find((s) => {
    effR = s.radius < 38 ? 38 : s.radius
    toS = vecSub(s.pos, me.pos)
    distS = vecLen(toS)
    if distS < 1 { return true }
    // Check both desired direction AND current vehicle heading so fast trucks don't swing their nose into poles!
    fwdD = vecDot(toS, dDir)
    latD = mathAbs(toS[0] * (-dDir[1]) + toS[1] * dDir[0])
    fwdH = vecDot(toS, me.heading)
    latH = mathAbs(toS[0] * (-me.heading[1]) + toS[1] * me.heading[0])
    hitD = fwdD > -20 && fwdD < effR + (isTankVeh ? 310 : 420) && latD < (effR + me.radius + extraPad)
    hitH = fwdH > -20 && fwdH < effR + (isTankVeh ? 280 : 380) && latH < (effR + me.radius + extraPad * 0.85)
    return hitD || hitH
  }, nearBlockers)

  // Sum smooth repulsion across ALL close obstacles (buildings, trees, streetlights, wrecks)
  repPad = isTankVeh ? 210 : 185
  veryClose = filter((s) => s.dist < repPad, nearBlockers)
  allRepulse = reduce((acc, s) => {
    away = vecNorm(vecSub(me.pos, s.pos))
    w = mathClamp({ value: (repPad - s.dist) / 80, min: 0.4, max: 2.2 })
    return vecAdd(acc, vecScale(away, w))
  }, [0, 0], veryClose)

  nearest = nearBlockers[0] ?? null
  steer = dDir
  if evadeTicks > 0 {
    // 2-phase unstuck: first REVERSE cleanly (~140u back, guaranteed > 0.8*PI off heading so Ackermann reverse engages!),
    // then swing wide around the streetlight/wall!
    if evadeTicks > 12 {
      backDir = vecScale(me.heading, -2.2)
      sideDir = vecScale([-me.heading[1] * evadeSign, me.heading[0] * evadeSign], 0.55)
      steer = vecAdd(backDir, sideDir)
    } else if nearest != null {
      away = vecNorm(vecSub(me.pos, nearest.pos))
      slide = [-away[1] * evadeSign, away[0] * evadeSign]
      steer = vecAdd(vecScale(away, 0.9), vecScale(slide, 2.0))
    } else {
      steer = vecScale([-dDir[1] * evadeSign, dDir[0] * evadeSign], 1.6)
    }
  } else if aheadBlocker != null {
    // Smooth wide corner-rounding waypoint well outside the truck's 146u turning radius!
    effR = aheadBlocker.radius < 38 ? 38 : aheadBlocker.radius
    toB = vecSub(aheadBlocker.pos, me.pos)
    perpL = [-dDir[1], dDir[0]]
    sideDot = vecDot(toB, perpL)
    pickSign = mathAbs(sideDot) > 18 ? (sideDot > 0 ? -1 : 1) : evadeSign
    cornerPt = vecAdd(aheadBlocker.pos, vecScale(perpL, pickSign * (effR + me.radius + extraPad + 55)))
    steer = vecNorm(vecSub(cornerPt, me.pos))
  }

  return {
    move: vecAdd(vecAdd(steer, allRepulse), wallPull),
    memory: { stuckTicks: stuckTicks, evadeTicks: evadeTicks, evadeSign: evadeSign }
  }
}

avoidSolidCover = (pos, structures, index, blockAll, pad) => {
  blockers = blockAll ? structures : filter((s) => s.kind != "building", structures)
  near = sortBy((s) => s.dist, blockers)[0] ?? null
  if near == null || near.dist > pad {
    return [0, 0]
  }
  away = vecNorm(vecSub(pos, near.pos))
  spin = (index % 2 == 0) ? 1 : -1
  slide = [-away[1] * spin, away[0] * spin]
  strength = mathClamp({ value: (pad - near.dist) / (pad * 0.45), min: 0.4, max: 2.2 })
  return vecAdd(vecScale(away, strength), vecScale(slide, 1.05))
}

step = (state) => {
  me = state.self
  enemies = state.sensors.enemies
  allies = state.sensors.allies
  structures = state.sensors.structures
  inbox = state.inbox
  forwardX = me.team == "blue" ? 1 : -1

  distFromCenter = vecLen(me.pos)
  wallPull = distFromCenter > me.arenaRadius * 0.85
    ? vecScale(vecNorm(me.pos), -2.2)
    : [0, 0]
  isVehicle = me.role == "tank" || me.role == "truck"
  avoidPad = isVehicle ? 145 : 78
  coverAvoid = avoidSolidCover(me.pos, structures, me.index, me.role == "drone" || isVehicle, avoidPad)

  nearNades = sortBy((g) => g.dist, filter((g) => (g.dist < 230 || vecLen(vecSub(me.pos, g.impactPos ?? g.pos)) < 210) && mathAbs(g.altitude - me.altitude) < 90, state.sensors.grenades))
  liveNade = nearNades[0] ?? null
  nadeDodge = (!isVehicle && liveNade != null) ? vecScale(vecNorm(vecSub(me.pos, liveNade.impactPos ?? liveNade.pos)), 3.4) : [0, 0]

  incomingOrd = sortBy((p) => vecLen(vecSub(me.pos, p.impactPos ?? p.pos)), filter((p) => (p.kind == "shell" || p.kind == "rocket") && vecLen(vecSub(me.pos, p.impactPos ?? p.pos)) < ((p.blastRadius ?? 160) + 95), state.sensors.projectiles))
  ordThreat = incomingOrd[0] ?? null
  ordDodge = (!isVehicle && ordThreat != null) ? vecScale(vecNorm(vecSub(me.pos, ordThreat.impactPos ?? ordThreat.pos)), 3.4) : [0, 0]

  threats = sortBy((p) => p.dist, filter((p) => p.team != me.team && p.dist < 260 && mathAbs(p.altitude - (me.altitude + 18)) < 44, state.sensors.projectiles))
  threat = threats[0] ?? null
  bulletDodge = (!isVehicle && threat != null) ? vecScale(vecNorm([-threat.vel[1], threat.vel[0]]), 1.25) : [0, 0]

  safety = vecAdd(vecAdd(wallPull, coverAvoid), vecAdd(vecAdd(nadeDodge, ordDodge), bulletDodge))

  // ── 1 MAIN BATTLE TANK: Heavy Armor Hunter & 120mm Fire Support ──
  if me.role == "tank" {
    clearTanks = sortBy((e) => e.dist, filter((e) => e.role == "tank" && !e.occluded, enemies))
    clearTrucks = sortBy((e) => e.dist, filter((e) => e.role == "truck" && !e.occluded, enemies))
    clearInf = sortBy((e) => e.dist, filter((e) => e.role == "combatant" && !e.occluded, enemies))
    anyClear = sortBy((e) => e.dist, filter((e) => !e.occluded, enemies))
    target = clearTanks[0] ?? (clearTrucks[0] ?? (clearInf[0] ?? (anyClear[0] ?? (sortBy((e) => e.dist, enemies)[0] ?? null))))

    radio = find((m) => (m.channel == "armor" || m.channel == "recon" || m.channel == "contact") && m.payload?.pos, inbox)
    tPos = target != null ? target.pos : (radio?.payload?.pos ?? null)
    tVel = target != null ? target.vel : (radio?.payload?.vel ?? [0, 0])
    tAlt = target != null ? target.altitude : (radio?.payload?.alt ?? 0)

    moveVec = [forwardX * 0.85, 0]
    if tPos != null {
      toT = vecSub(tPos, me.pos)
      dT = vecLen(toT)
      dirT = vecNorm(toT)
      perpT = [-dirT[1], dirT[0]]
      if target != null && target.role == "tank" {
        radial = dT > 1250 ? 0.9 : (dT < 680 ? -0.5 : 0.15)
        moveVec = vecAdd(vecScale(dirT, radial), vecScale(perpT, 0.45))
      } else {
        radial = dT > 950 ? 0.95 : (dT < 420 ? -0.4 : 0.25)
        moveVec = vecAdd(vecScale(dirT, radial), vecScale(perpT, 0.35))
      }
    } else {
      moveVec = vecNorm(vecSub([forwardX * 1400, 0], me.pos))
    }

    // 2-pass ballistic intercept lead for moving trucks, tanks & sprinting troops (120mm shell = 980 u/s)
    dAim = tPos != null ? vecLen(vecSub(tPos, me.pos)) : 9999
    leadT1 = mathClamp({ value: dAim / 980, min: 0.02, max: 2.0 })
    aimPt1 = tPos != null ? vecAdd(tPos, vecScale(tVel, leadT1)) : me.pos
    dLead1 = tPos != null ? vecLen(vecSub(aimPt1, me.pos)) : 9999
    leadT2 = mathClamp({ value: dLead1 / 980, min: 0.02, max: 2.2 })
    aimPt = tPos != null ? vecAdd(tPos, vecScale(tVel, leadT2)) : me.pos
    dFinal = tPos != null ? vecLen(vecSub(aimPt, me.pos)) : 9999
    aimDir = vecNorm(vecSub(aimPt, me.pos))

    // Friendly-fire safety: avoid blasting allies near the predicted 120mm impact zone
    allyNearImpact = find((a) => vecLen(vecSub(a.pos, aimPt)) < 200, allies)
    // Keep passing fire aim even while reloading so the turret continuously pre-tracks the moving target!
    trackAndFire = target != null && !target.occluded && me.ammo > 0 && dFinal < 2350 && allyNearImpact == null

    txTank = target != null && (state.tick % 8 == 0)
      ? { channel: target.role == "tank" ? "armor" : "contact", payload: { id: target.id, role: target.role, pos: target.pos, vel: target.vel, hp: target.hp, alt: target.altitude } }
      : null

    nav = steerVehicle(me, moveVec, structures, wallPull, state.memory)
    // Tank friendly-safety: wide 280u forward cone + lateral avoidance so 60-ton tanks NEVER squash teammates!
    tankAllies = filter((a) => a.role == "combatant" && !a.mounted && a.dist < 300, allies)
    tankAllyAvoid = reduce((acc, a) => {
      away = vecNorm(vecSub(me.pos, a.pos))
      w = mathClamp({ value: (300 - a.dist) / 140, min: 0.4, max: 2.6 })
      return vecAdd(acc, vecScale(away, w))
    }, [0, 0], tankAllies)
    allyInFrontTank = find((a) => a.dist < 250 && vecDot(vecNorm(vecSub(a.pos, me.pos)), me.heading) > 0.35, tankAllies)
    tankMove = allyInFrontTank != null ? [0, 0] : vecAdd(nav.move, tankAllyAvoid)
    return {
      move: tankMove,
      memory: nav.memory,
      fire: trackAndFire ? { aim: aimDir, targetAltitude: tAlt + 18, targetDist: dFinal } : false,
      transmit: txTank
    }
  }

  // ── 2 FAST TROOP TRANSPORT TRUCKS: Radio-Coordinated Safe Pickup -> Flank Drop-Off -> Strict Anti-Friendly-Crush ──
  if me.role == "truck" {
    flankDir = (me.index % 2 == 0) ? -1 : 1
    mySpd = vecLen(me.vel)
    enemyTanks = sortBy((e) => e.dist, filter((e) => e.role == "tank", enemies))
    nearTank = enemyTanks[0] ?? null
    tankAvoid = nearTank != null && nearTank.dist < 1050
      ? vecScale(vecNorm(vecSub(me.pos, nearTank.pos)), 1.9)
      : [0, 0]

    enemyInf = sortBy((e) => e.dist, filter((e) => e.role == "combatant", enemies))
    nearestFoe = sortBy((e) => e.dist, enemies)[0] ?? null
    radio = find((m) => (m.channel == "armor" || m.channel == "recon" || m.channel == "contact") && m.payload?.pos, inbox)
    pickupCall = find((m) => m.channel == "pickup_req" && m.payload?.pos, inbox)
    contactPos = nearestFoe != null ? nearestFoe.pos : (radio?.payload?.pos ?? null)
    distToContact = contactPos != null ? vecLen(vecSub(contactPos, me.pos)) : 9999

    unmountedAllies = sortBy((a) => a.dist, filter((a) => a.role == "combatant" && !a.mounted, allies))
    nearbyBoarders = filter((a) => a.dist < 340, unmountedAllies)
    closeBoarders = filter((a) => a.dist < 145, unmountedAllies)

    // Wide-range friendly collision avoidance (accounts for full braking distance + 82u truck nose!)
    safeBrakeRange = mathClamp({ value: 160 + mySpd * 0.95, min: 160, max: 430 })
    closeFriendlies = filter((a) => a.dist < 420, unmountedAllies)
    allyAvoid = reduce((acc, a) => {
      toA = vecSub(a.pos, me.pos)
      away = vecNorm(vecSub(me.pos, a.pos))
      // Lateral swerve perpendicular to heading + radial push away from teammate
      latSign = (toA[0] * (-me.heading[1]) + toA[1] * me.heading[0]) >= 0 ? -1 : 1
      swerve = [-me.heading[1] * latSign, me.heading[0] * latSign]
      w = mathClamp({ value: (420 - a.dist) / 180, min: 0.35, max: 2.8 })
      return vecAdd(acc, vecAdd(vecScale(away, w), vecScale(swerve, w * 1.15)))
    }, [0, 0], closeFriendlies)
    allyDirectlyAhead = find((a) => {
      toA = vecSub(a.pos, me.pos)
      fwd = vecDot(toA, me.heading)
      lat = mathAbs(toA[0] * (-me.heading[1]) + toA[1] * me.heading[0])
      return fwd > -15 && fwd < safeBrakeRange && lat < 115
    }, closeFriendlies)

    wantMountMode = false
    wantUnload = false
    driveMove = [forwardX, 0]

    if me.passengerCount > 0 {
      // MISSION 2: Loaded with troops -> race to a flanking drop-off point, brake safely, and deploy!
      if me.passengerCount < 4 && state.tick < 36 && closeBoarders.length > 0 && distToContact > 1200 {
        wantMountMode = true
        driveMove = [0, 0]
      } else if (nearestFoe != null && nearestFoe.dist < 780) || distToContact < 740 || me.hp < 125 {
        // Brake completely to < 30 u/s BEFORE unloading so troops NEVER get bumped on dismount!
        if mySpd > 30 {
          wantMountMode = true
          driveMove = [0, 0]
        } else {
          wantUnload = true
          driveMove = vecNorm(vecSub(me.pos, contactPos ?? [0, 0]))
        }
      } else {
        dropTarget = contactPos != null
          ? vecAdd(contactPos, [forwardX * -520, flankDir * 680])
          : [forwardX * 1450, flankDir * 1400]
        driveMove = vecNorm(vecSub(dropTarget, me.pos))
      }
    } else if distToContact > 900 && (unmountedAllies.length > 0 || pickupCall != null) && (state.tick < 70 || (unmountedAllies[0] != null && unmountedAllies[0].dist < 750) || pickupCall != null) {
      // MISSION 1: Empty & far from combat -> stop early & BESIDE the squad so we never plow into boarders!
      pickupTarget = unmountedAllies[0] != null ? unmountedAllies[0].pos : pickupCall.payload.pos
      dPick = vecLen(vecSub(pickupTarget, me.pos))
      brakeDist = mathClamp({ value: 165 + mySpd * 0.85, min: 165, max: 360 })
      if dPick <= brakeDist || (nearbyBoarders.length >= 2 && dPick <= 210) {
        wantMountMode = true
        driveMove = [0, 0]
      } else {
        toPick = vecNorm(vecSub(pickupTarget, me.pos))
        pullUpSpot = vecAdd(pickupTarget, vecScale([-toPick[1], toPick[0]], flankDir * 135))
        driveMove = vecNorm(vecSub(pullUpSpot, me.pos))
      }
    } else if enemyInf[0] != null && enemyInf[0].dist < 1100 && (nearTank == null || nearTank.dist > 700) && closeFriendlies.length == 0 {
      // MISSION 3: Empty in combat -> charge exposed enemy infantry ONLY when completely clear of friendlies!
      prey = enemyInf[0]
      leadPt = vecAdd(prey.pos, vecScale(prey.vel, mathClamp({ value: prey.dist / 320, min: 0.05, max: 0.7 })))
      driveMove = vecNorm(vecSub(leadPt, me.pos))
    } else if contactPos != null {
      flankGoal = vecAdd(contactPos, [forwardX * -350, flankDir * 950])
      driveMove = vecNorm(vecSub(flankGoal, me.pos))
    } else {
      // Sweep wide along outer flank clear of friendly infantry spawn lanes
      driveMove = vecNorm(vecSub([forwardX * 1350, flankDir * 1550], me.pos))
    }

    // Strict emergency brake whenever ANY friendly soldier is inside our braking corridor!
    if !wantMountMode && allyDirectlyAhead != null {
      wantMountMode = true
      driveMove = [0, 0]
    }

    // Broadcast #truck_ready when parked for boarding, #truck_drop when unloading, or #contact/#armor
    txTruck = wantMountMode && me.passengerCount < 5 && (state.tick % 4 == 0)
      ? { channel: "truck_ready", payload: { id: me.id, pos: me.pos, seats: 5 - me.passengerCount } }
      : wantUnload
        ? { channel: "truck_drop", payload: { pos: me.pos } }
        : nearestFoe != null && (state.tick % 8 == 0)
          ? { channel: nearestFoe.role == "tank" ? "armor" : "contact", payload: { id: nearestFoe.id, role: nearestFoe.role, pos: nearestFoe.pos, vel: nearestFoe.vel, hp: nearestFoe.hp, alt: nearestFoe.altitude } }
          : null

    nav = wantMountMode
      ? { move: [0, 0], memory: { stuckTicks: 0, evadeTicks: 0, evadeSign: state.memory?.evadeSign ?? flankDir } }
      : steerVehicle(me, vecAdd(vecAdd(driveMove, tankAvoid), allyAvoid), structures, wallPull, state.memory)

    return {
      move: nav.move,
      memory: nav.memory,
      mountMode: wantMountMode,
      unload: wantUnload,
      transmit: txTruck
    }
  }

  // ── 9 SMART 3D FPV DRONES: Air-to-Air Interceptors + Armor/Cluster Kamikazes ──
  if me.role == "drone" {
    isInterceptor = (me.index % 3) == 0
    enemyArmor = sortBy((e) => [e.role == "tank" ? 0 : 1, e.dist], filter((e) => e.role == "tank" || e.role == "truck", enemies))
    enemyInfantry = filter((e) => e.role == "combatant", enemies)
    enemyDrones = sortBy((e) => e.dist, filter((e) => e.role == "drone", enemies))

    scoredInfantry = map((e) => {
      neighbors = filter((o) => vecLen(vecSub(o.pos, e.pos)) <= 125 && mathAbs(o.altitude - e.altitude) <= 55, enemyInfantry)
      return { foe: e, cluster: neighbors.length }
    }, enemyInfantry)
    bestCluster = sortBy((x) => [-x.cluster, x.foe.dist], scoredInfantry)[0] ?? null

    closeEnemyDrone = enemyDrones[0] != null && enemyDrones[0].dist < (isInterceptor ? 1150 : 260)
      ? enemyDrones[0]
      : null
    armorTarget = (!isInterceptor && enemyArmor[0] != null) ? enemyArmor[0] : null
    prey = closeEnemyDrone ?? (armorTarget ?? (bestCluster != null ? bestCluster.foe : (enemyDrones[0] ?? null)))

    radio = find((m) => (m.channel == "armor" || m.channel == "recon" || m.channel == "contact") && m.payload?.pos, inbox)
    targetPos = prey != null ? prey.pos : (radio?.payload?.pos ?? null)

    if targetPos == null {
      // No enemy in sensor range yet -> SURGE directly into enemy territory along staggered attack lanes (never patrol backwards!)
      laneY = ((me.index % 5) - 2) * 680
      sweepX = forwardX * 2600
      return {
        move: vecAdd(vecNorm(vecSub([sweepX, laneY], me.pos)), wallPull),
        targetAltitude: isInterceptor ? 115 : 135
      }
    }

    // Accurate fast-FPV intercept lead (520 u/s)
    leadPos = prey != null
      ? vecAdd(prey.pos, vecScale(prey.vel, mathClamp({ value: prey.dist / 500, min: 0.02, max: 0.32 })))
      : targetPos
    toPrey = vecSub(leadPos, me.pos)
    dPrey = vecLen(toPrey)
    diveDir = vecNorm(toPrey)

    preyAlt = prey != null ? (prey.role == "drone" ? prey.altitude : prey.altitude + 14) : 22
    // Start diving early (at 1150u!) so the drone is ALREADY down at kill altitude before arrival
    desiredAlt = (prey != null && prey.role == "drone") ? preyAlt : (dPrey < 1150 ? preyAlt : 125)

    // If nearly overhead but still too high, brake horizontally to plunge straight down onto the enemy!
    tooHighOverhead = dPrey < 190 && (me.altitude - preyAlt) > 34
    horizGain = tooHighOverhead ? 0.25 : 1.8

    // Only avoid tall structures that actually reach the drone's flight altitude (never let low walls/trees push drones away!)
    tallBlockers = filter((s) => (s.baseAlt + s.height) > (me.altitude - 8) && s.dist < 90, structures)
    tallAvoid = (dPrey > 320 && tallBlockers.length > 0)
      ? vecScale(vecNorm(vecSub(me.pos, tallBlockers[0].pos)), 1.1)
      : [0, 0]

    // Relentless terminal kamikaze commit (zero juking or running away within 620u!)
    juke = dPrey < 620 ? [0, 0] : vecScale([-diveDir[1], diveDir[0]], mathSin(state.tick * 0.45 + me.index * 1.7) * 0.22)

    inBlastNow = filter((e) => {
      eAlt = e.role == "drone" ? e.altitude : e.altitude + 16
      return vecLen(vecSub(e.pos, me.pos)) <= 125 && mathAbs(eAlt - me.altitude) <= 68
    }, enemies)
    hitTrigger = (prey != null && (prey.role == "tank" || prey.role == "truck")) ? 105 : 74
    shouldDetonate = inBlastNow.length >= 2 || (prey != null && prey.dist < hitTrigger && mathAbs(me.altitude - preyAlt) < 66)

    txDrone = prey != null && prey.role != "drone" && (state.tick % 6 == 0)
      ? { channel: prey.role == "tank" ? "armor" : "recon", payload: { id: prey.id, role: prey.role, pos: prey.pos, vel: prey.vel, hp: prey.hp, alt: prey.altitude } }
      : null

    return {
      move: vecAdd(vecAdd(vecScale(diveDir, horizGain), juke), vecAdd(tallAvoid, wallPull)),
      targetAltitude: desiredAlt,
      detonate: shouldDetonate,
      transmit: txDrone
    }
  }

  // ── 15 GROUND COMBATANTS (3 AT Rocket Specialists + 12 Riflemen): Truck Mounting + Armor Hunt + Crouch-Aim ──
  roleGroup = me.index % 3
  flankSide = roleGroup == 0 ? -1 : (roleGroup == 1 ? 1 : ((me.index % 2) == 0 ? -1 : 1))

  // If mounted inside a fast transport truck, dismount when reaching combat range or if carrier is damaged
  if me.mounted {
    nearFoe = sortBy((e) => e.dist, enemies)[0] ?? null
    carrier = find((a) => a.id == me.mountedInId, allies)
    shouldDismount = (nearFoe != null && nearFoe.dist < 850) || (carrier != null && carrier.hp < 130)
    return { dismount: shouldDismount }
  }

  // Board any nearby friendly transport truck waiting in stationary mount mode when no enemies are close
  closeEnemy = sortBy((e) => e.dist, enemies)[0] ?? null
  openTrucks = sortBy((a) => a.dist, filter((a) => a.role == "truck" && a.mountMode && a.passengerCount < a.capacity && a.hp > 140 && a.dist < 420, allies))
  rideTruck = (closeEnemy == null || closeEnemy.dist > 950) ? (openTrucks[0] ?? null) : null
  if rideTruck != null {
    if rideTruck.dist <= 118 {
      return { mount: rideTruck.id }
    }
    return {
      move: vecAdd(vecNorm(vecSub(rideTruck.pos, me.pos)), safety),
      sprint: me.stamina > 30
    }
  }

  // Anti-Tank Rocket targeting (1 in 5 soldiers carries 3 AT rockets!)
  clearArmor = sortBy((e) => [e.role == "tank" ? 0 : 1, e.dist], filter((e) => (e.role == "tank" || e.role == "truck") && !e.occluded && e.dist < 1750, enemies))
  atTarget = me.rockets > 0 && me.rocketCooldown <= 0 ? (clearArmor[0] ?? null) : null
  rocketCmd = null
  if atTarget != null {
    rDist = atTarget.dist
    rLead = mathClamp({ value: rDist / 780, min: 0.02, max: 1.8 })
    rAimPt = vecAdd(atTarget.pos, vecScale(atTarget.vel, rLead))
    rocketCmd = {
      aim: vecNorm(vecSub(rAimPt, me.pos)),
      targetAltitude: atTarget.altitude + 24
    }
  }

  incomingDrones = sortBy((e) => e.dist, filter((e) => e.role == "drone" && !e.occluded && e.dist < 680, enemies))
  clearSoft = sortBy((e) => [e.hp < 45 ? 0 : 1, e.dist], filter((e) => !e.occluded && e.role != "tank", enemies))
  clearEnemies = sortBy((e) => [e.hp < 45 ? 0 : 1, e.dist], filter((e) => !e.occluded, enemies))
  allEnemies = sortBy((e) => e.dist, enemies)
  target = incomingDrones[0] ?? (clearSoft[0] ?? (clearEnemies[0] ?? (allEnemies[0] ?? null)))

  radioContact = find((m) => (m.channel == "armor" || m.channel == "recon" || m.channel == "contact") && m.payload?.pos, inbox)
  targetPos = atTarget != null ? atTarget.pos : (target != null ? target.pos : (radioContact?.payload?.pos ?? null))
  targetVel = atTarget != null ? atTarget.vel : (target != null ? target.vel : (radioContact?.payload?.vel ?? [0, 0]))
  targetAlt = atTarget != null ? atTarget.altitude : (target != null ? target.altitude : (radioContact?.payload?.alt ?? 0))

  nearAlly = sortBy((a) => a.dist, filter((a) => a.role == "combatant" && a.floor == me.floor, allies))[0] ?? null
  sep = nearAlly != null && nearAlly.dist < 115
    ? vecScale(vecNorm(vecSub(me.pos, nearAlly.pos)), 0.95)
    : [0, 0]

  nearbyAllies = filter((a) => a.role == "combatant" && a.dist < 480, allies)
  enemyInfantry = filter((e) => e.role == "combatant", enemies)
  targetGroup = targetPos != null
    ? filter((e) => vecLen(vecSub(e.pos, targetPos)) < 420, enemyInfantry)
    : []
  isSolo = nearbyAllies.length == 0
  isOutnumbered = (nearbyAllies.length + 1) < targetGroup.length
  hidingMode = (isSolo && (targetGroup.length >= 2 || enemyInfantry.length >= 2)) || (isOutnumbered && targetGroup.length >= 3)

  buildings = sortBy((s) => s.dist, filter((s) => s.kind == "building" && s.floors >= 2, structures))
  myBuilding = me.buildingId != null ? find((s) => s.id == me.buildingId, structures) : null

  candBldg = buildings[0] ?? null
  candBldgEnemies = candBldg != null
    ? filter((e) => mathAbs(e.pos[0] - candBldg.pos[0]) <= candBldg.w * 0.65 && mathAbs(e.pos[1] - candBldg.pos[1]) <= candBldg.h * 0.65, enemyInfantry).length
    : 0
  safeToEnterBldg = candBldg != null && candBldg.dist < 900 && !(isSolo && candBldgEnemies >= 2) && !hidingMode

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
    away = vecNorm(vecSub(me.pos, targetPos))
    coverOpts = sortBy((s) => s.dist, filter((s) => s.kind != "building" && s.dist < 520, structures))
    hideCover = coverOpts[0] ?? null
    if hideCover != null {
      hideSpot = vecAdd(hideCover.pos, vecScale(away, hideCover.radius + 26))
      toHide = vecSub(hideSpot, me.pos)
      baseMove = vecLen(toHide) > 22 ? vecNorm(toHide) : [0, 0]
    } else if dist < 560 {
      baseMove = vecAdd(vecScale(away, 1.0), [-forwardX * 0.35, 0])
    } else {
      baseMove = [0, 0]
    }
  } else if buildingMove != null {
    baseMove = vecScale(buildingMove, 1.15)
  } else if targetPos == null {
    flankY = roleGroup == 0 ? -2050 : (roleGroup == 1 ? 2050 : 0)
    flankX = (mathAbs(me.pos[1]) > 1400 || roleGroup == 2) ? forwardX * 1850 : forwardX * 350
    baseMove = vecNorm(vecSub([flankX, flankY], me.pos))
  } else {
    dir = vecNorm(vecSub(targetPos, me.pos))
    flankPerp = [-dir[1] * flankSide, dir[0] * flankSide]
    isFlanker = roleGroup != 2
    radial = dist > 560 ? 0.88 : (dist < 220 ? -0.55 : 0.15)
    flankWeight = (target != null && target.occluded) ? 1.45 : (isFlanker ? 1.15 : 0.6)
    baseMove = vecAdd(vecScale(dir, radial), vecScale(flankPerp, flankWeight))
  }

  hidingInPlace = hidingMode && vecLen(baseMove) < 0.2
  wantCrouch = hidingInPlace || (target != null && !target.occluded && dist > 420 && dist < 1300 && !isDroneThreat && liveNade == null && me.ammo > 0 && !me.reloading && (roleGroup == 2 || dist < 1000))
  wantSprint = !wantCrouch && (liveNade != null || ordThreat != null || isDroneThreat || (hidingMode && vecLen(baseMove) > 0.5) || (roleGroup != 2 && dist > 480) || (buildingMove != null && myBuilding == null)) && me.stamina > 25

  mySpeed = vecLen(me.vel)
  totalAmmo = me.ammo + me.reserveAmmo
  isSteady = me.crouching || mySpeed < 50
  canTakeShot = rocketCmd == null && target != null && !target.occluded && target.role != "tank" && me.cooldown <= 0 && me.ammo > 0 && !me.reloading && !wantSprint
  goodShot = target != null && (
    (target.role == "drone" && dist < 680) ||
    (hidingMode ? dist <= 340 : (
      dist <= 520 ||
      (dist <= 1050 && isSteady && (totalAmmo > 24 || dist <= 680)) ||
      (dist <= 1450 && me.crouching && mySpeed < 35 && me.reserveAmmo >= 40)
    ))
  )
  shouldFire = canTakeShot && goodShot

  leadTime = mathClamp({ value: dist / 1100, min: 0.02, max: 1.3 })
  aimPoint = targetPos != null ? vecAdd(targetPos, vecScale(targetVel, leadTime)) : me.pos
  aimDir = vecNorm(vecSub(aimPoint, me.pos))

  nadeTarget = sortBy((e) => [e.occluded ? 0 : 1, e.dist], filter((e) => e.role == "combatant" && e.dist > 105 && e.dist < 435, enemies))[0] ?? null
  throwGrenade = nadeTarget != null && me.grenades > 0 && me.grenadeCooldown <= 0
    ? {
        target: vecAdd(nadeTarget.pos, vecScale(nadeTarget.vel, 0.55)),
        altitude: nadeTarget.altitude
      }
    : null

  // Radio-coordinated truck boarding + proactive sprinting dodge away from moving friendly vehicles!
  movingFriendlyVeh = sortBy((a) => a.dist, filter((a) => (a.role == "truck" || a.role == "tank") && a.dist < 390 && vecLen(a.vel) > 28, allies))[0] ?? null
  vehDodge = [0, 0]
  inVehDanger = false
  if movingFriendlyVeh != null {
    vDir = vecNorm(movingFriendlyVeh.vel)
    toMe = vecSub(me.pos, movingFriendlyVeh.pos)
    fwdDist = vecDot(toMe, vDir)
    latDist = mathAbs(toMe[0] * (-vDir[1]) + toMe[1] * vDir[0])
    if (fwdDist > -30 && fwdDist < 360 && latDist < 140) || movingFriendlyVeh.dist < 165 {
      inVehDanger = true
      sideSign = (toMe[0] * (-vDir[1]) + toMe[1] * vDir[0]) >= 0 ? 1 : -1
      vehDodge = vecAdd(vecScale([-vDir[1] * sideSign, vDir[0] * sideSign], 3.2), vecScale(vecNorm(toMe), 1.4))
    }
  }

  readyTruck = sortBy((a) => a.dist, filter((a) => a.role == "truck" && a.mountMode && a.passengerCount < 5 && a.dist < 380 && vecLen(a.vel) < 28, allies))[0] ?? null
  truckReadyMsg = find((m) => m.channel == "truck_ready" && m.payload?.pos, inbox)
  wantRide = !me.mounted && myBuilding == null && dist > 900 && !isDroneThreat && liveNade == null
  mountTargetId = (wantRide && readyTruck != null && readyTruck.dist < 120) ? readyTruck.id : null
  rideMove = (wantRide && readyTruck != null)
    ? vecNorm(vecSub(readyTruck.pos, me.pos))
    : (wantRide && truckReadyMsg != null && vecLen(vecSub(truckReadyMsg.payload.pos, me.pos)) < 480)
      ? vecNorm(vecSub(truckReadyMsg.payload.pos, me.pos))
      : null

  wantReload = !me.reloading && me.ammo <= 5 && me.reserveAmmo > 0 && (target == null || target.occluded || dist > 680)

  tx = (atTarget ?? target) != null && (state.tick % 8 == 0)
    ? { channel: atTarget != null ? "armor" : "contact", payload: { id: (atTarget ?? target).id, role: (atTarget ?? target).role, pos: (atTarget ?? target).pos, vel: (atTarget ?? target).vel, hp: (atTarget ?? target).hp, alt: (atTarget ?? target).altitude } }
    : (wantRide && readyTruck == null && (state.tick % 10 == (me.index % 10)))
      ? { channel: "pickup_req", payload: { pos: me.pos } }
      : null

  finalInfMove = inVehDanger
    ? vecAdd(vehDodge, safety)
    : rideMove != null
      ? vecAdd(vecAdd(rideMove, vehDodge), safety)
      : vecAdd(vecAdd(vecAdd(baseMove, sep), vehDodge), safety)

  return {
    move: finalInfMove,
    sprint: inVehDanger || wantSprint || (rideMove != null && me.stamina > 25),
    crouch: (inVehDanger || rideMove != null) ? false : wantCrouch,
    mount: mountTargetId,
    fire: shouldFire ? { aim: aimDir, targetAltitude: targetAlt + 18 } : false,
    rocket: rocketCmd,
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
vecDot = (a, b) => a[0] * b[0] + a[1] * b[1]
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0] : [v[0] / d, v[1] / d]
}

steerVehicle = (me, desiredDir, structures, wallPull, mem) => {
  dDir = vecNorm(desiredDir)
  spd = vecLen(me.vel)
  isTankVeh = me.role == "tank"
  prevStuck = mem?.stuckTicks ?? 0
  prevEvade = mem?.evadeTicks ?? 0
  prevSign = mem?.evadeSign ?? ((me.index % 2 == 0) ? 1 : -1)

  // Detect if vehicle is blocked/stalled while trying to drive
  stallThresh = isTankVeh ? 24 : 42
  isStalled = vecLen(desiredDir) > 0.25 && spd < stallThresh
  stuckTicks = isStalled ? (prevStuck + 1) : 0
  evadeTicks = stuckTicks >= 3 ? 28 : (prevEvade > 0 ? prevEvade - 1 : 0)
  evadeSign = (stuckTicks == 3 && prevEvade == 0) ? -prevSign : prevSign

  // Look far ahead (480u for fast trucks, 380u for tanks) and give thin 8u streetlights a wide 38u virtual clearance radius!
  lookRange = isTankVeh ? 380 : 490
  extraPad = isTankVeh ? 96 : 74
  nearBlockers = sortBy((s) => s.dist, filter((s) => s.dist < lookRange, structures))
  aheadBlocker = find((s) => {
    effR = s.radius < 38 ? 38 : s.radius
    toS = vecSub(s.pos, me.pos)
    distS = vecLen(toS)
    if distS < 1 { return true }
    // Check both desired direction AND current vehicle heading so fast trucks don't swing their nose into poles!
    fwdD = vecDot(toS, dDir)
    latD = mathAbs(toS[0] * (-dDir[1]) + toS[1] * dDir[0])
    fwdH = vecDot(toS, me.heading)
    latH = mathAbs(toS[0] * (-me.heading[1]) + toS[1] * me.heading[0])
    hitD = fwdD > -20 && fwdD < effR + (isTankVeh ? 310 : 420) && latD < (effR + me.radius + extraPad)
    hitH = fwdH > -20 && fwdH < effR + (isTankVeh ? 280 : 380) && latH < (effR + me.radius + extraPad * 0.85)
    return hitD || hitH
  }, nearBlockers)

  // Sum smooth repulsion across ALL close obstacles (buildings, trees, streetlights, wrecks)
  repPad = isTankVeh ? 210 : 185
  veryClose = filter((s) => s.dist < repPad, nearBlockers)
  allRepulse = reduce((acc, s) => {
    away = vecNorm(vecSub(me.pos, s.pos))
    w = mathClamp({ value: (repPad - s.dist) / 80, min: 0.4, max: 2.2 })
    return vecAdd(acc, vecScale(away, w))
  }, [0, 0], veryClose)

  nearest = nearBlockers[0] ?? null
  steer = dDir
  if evadeTicks > 0 {
    // 2-phase unstuck: first REVERSE cleanly (~140u back, guaranteed > 0.8*PI off heading so Ackermann reverse engages!),
    // then swing wide around the streetlight/wall!
    if evadeTicks > 12 {
      backDir = vecScale(me.heading, -2.2)
      sideDir = vecScale([-me.heading[1] * evadeSign, me.heading[0] * evadeSign], 0.55)
      steer = vecAdd(backDir, sideDir)
    } else if nearest != null {
      away = vecNorm(vecSub(me.pos, nearest.pos))
      slide = [-away[1] * evadeSign, away[0] * evadeSign]
      steer = vecAdd(vecScale(away, 0.9), vecScale(slide, 2.0))
    } else {
      steer = vecScale([-dDir[1] * evadeSign, dDir[0] * evadeSign], 1.6)
    }
  } else if aheadBlocker != null {
    // Smooth wide corner-rounding waypoint well outside the truck's 146u turning radius!
    effR = aheadBlocker.radius < 38 ? 38 : aheadBlocker.radius
    toB = vecSub(aheadBlocker.pos, me.pos)
    perpL = [-dDir[1], dDir[0]]
    sideDot = vecDot(toB, perpL)
    pickSign = mathAbs(sideDot) > 18 ? (sideDot > 0 ? -1 : 1) : evadeSign
    cornerPt = vecAdd(aheadBlocker.pos, vecScale(perpL, pickSign * (effR + me.radius + extraPad + 55)))
    steer = vecNorm(vecSub(cornerPt, me.pos))
  }

  return {
    move: vecAdd(vecAdd(steer, allRepulse), wallPull),
    memory: { stuckTicks: stuckTicks, evadeTicks: evadeTicks, evadeSign: evadeSign }
  }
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
vecDot = (a, b) => a[0] * b[0] + a[1] * b[1]
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0] : [v[0] / d, v[1] / d]
}

steerVehicle = (me, desiredDir, structures, wallPull, mem) => {
  dDir = vecNorm(desiredDir)
  spd = vecLen(me.vel)
  isTankVeh = me.role == "tank"
  prevStuck = mem?.stuckTicks ?? 0
  prevEvade = mem?.evadeTicks ?? 0
  prevSign = mem?.evadeSign ?? ((me.index % 2 == 0) ? 1 : -1)

  // Detect if vehicle is blocked/stalled while trying to drive
  stallThresh = isTankVeh ? 24 : 42
  isStalled = vecLen(desiredDir) > 0.25 && spd < stallThresh
  stuckTicks = isStalled ? (prevStuck + 1) : 0
  evadeTicks = stuckTicks >= 3 ? 28 : (prevEvade > 0 ? prevEvade - 1 : 0)
  evadeSign = (stuckTicks == 3 && prevEvade == 0) ? -prevSign : prevSign

  // Look far ahead (480u for fast trucks, 380u for tanks) and give thin 8u streetlights a wide 38u virtual clearance radius!
  lookRange = isTankVeh ? 380 : 490
  extraPad = isTankVeh ? 96 : 74
  nearBlockers = sortBy((s) => s.dist, filter((s) => s.dist < lookRange, structures))
  aheadBlocker = find((s) => {
    effR = s.radius < 38 ? 38 : s.radius
    toS = vecSub(s.pos, me.pos)
    distS = vecLen(toS)
    if distS < 1 { return true }
    // Check both desired direction AND current vehicle heading so fast trucks don't swing their nose into poles!
    fwdD = vecDot(toS, dDir)
    latD = mathAbs(toS[0] * (-dDir[1]) + toS[1] * dDir[0])
    fwdH = vecDot(toS, me.heading)
    latH = mathAbs(toS[0] * (-me.heading[1]) + toS[1] * me.heading[0])
    hitD = fwdD > -20 && fwdD < effR + (isTankVeh ? 310 : 420) && latD < (effR + me.radius + extraPad)
    hitH = fwdH > -20 && fwdH < effR + (isTankVeh ? 280 : 380) && latH < (effR + me.radius + extraPad * 0.85)
    return hitD || hitH
  }, nearBlockers)

  // Sum smooth repulsion across ALL close obstacles (buildings, trees, streetlights, wrecks)
  repPad = isTankVeh ? 210 : 185
  veryClose = filter((s) => s.dist < repPad, nearBlockers)
  allRepulse = reduce((acc, s) => {
    away = vecNorm(vecSub(me.pos, s.pos))
    w = mathClamp({ value: (repPad - s.dist) / 80, min: 0.4, max: 2.2 })
    return vecAdd(acc, vecScale(away, w))
  }, [0, 0], veryClose)

  nearest = nearBlockers[0] ?? null
  steer = dDir
  if evadeTicks > 0 {
    // 2-phase unstuck: first REVERSE cleanly (~140u back, guaranteed > 0.8*PI off heading so Ackermann reverse engages!),
    // then swing wide around the streetlight/wall!
    if evadeTicks > 12 {
      backDir = vecScale(me.heading, -2.2)
      sideDir = vecScale([-me.heading[1] * evadeSign, me.heading[0] * evadeSign], 0.55)
      steer = vecAdd(backDir, sideDir)
    } else if nearest != null {
      away = vecNorm(vecSub(me.pos, nearest.pos))
      slide = [-away[1] * evadeSign, away[0] * evadeSign]
      steer = vecAdd(vecScale(away, 0.9), vecScale(slide, 2.0))
    } else {
      steer = vecScale([-dDir[1] * evadeSign, dDir[0] * evadeSign], 1.6)
    }
  } else if aheadBlocker != null {
    // Smooth wide corner-rounding waypoint well outside the truck's 146u turning radius!
    effR = aheadBlocker.radius < 38 ? 38 : aheadBlocker.radius
    toB = vecSub(aheadBlocker.pos, me.pos)
    perpL = [-dDir[1], dDir[0]]
    sideDot = vecDot(toB, perpL)
    pickSign = mathAbs(sideDot) > 18 ? (sideDot > 0 ? -1 : 1) : evadeSign
    cornerPt = vecAdd(aheadBlocker.pos, vecScale(perpL, pickSign * (effR + me.radius + extraPad + 55)))
    steer = vecNorm(vecSub(cornerPt, me.pos))
  }

  return {
    move: vecAdd(vecAdd(steer, allRepulse), wallPull),
    memory: { stuckTicks: stuckTicks, evadeTicks: evadeTicks, evadeSign: evadeSign }
  }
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
vecDot = (a, b) => a[0] * b[0] + a[1] * b[1]
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0] : [v[0] / d, v[1] / d]
}

steerVehicle = (me, desiredDir, structures, wallPull, mem) => {
  dDir = vecNorm(desiredDir)
  spd = vecLen(me.vel)
  isTankVeh = me.role == "tank"
  prevStuck = mem?.stuckTicks ?? 0
  prevEvade = mem?.evadeTicks ?? 0
  prevSign = mem?.evadeSign ?? ((me.index % 2 == 0) ? 1 : -1)

  // Detect if vehicle is blocked/stalled while trying to drive
  stallThresh = isTankVeh ? 24 : 42
  isStalled = vecLen(desiredDir) > 0.25 && spd < stallThresh
  stuckTicks = isStalled ? (prevStuck + 1) : 0
  evadeTicks = stuckTicks >= 3 ? 28 : (prevEvade > 0 ? prevEvade - 1 : 0)
  evadeSign = (stuckTicks == 3 && prevEvade == 0) ? -prevSign : prevSign

  // Look far ahead (480u for fast trucks, 380u for tanks) and give thin 8u streetlights a wide 38u virtual clearance radius!
  lookRange = isTankVeh ? 380 : 490
  extraPad = isTankVeh ? 96 : 74
  nearBlockers = sortBy((s) => s.dist, filter((s) => s.dist < lookRange, structures))
  aheadBlocker = find((s) => {
    effR = s.radius < 38 ? 38 : s.radius
    toS = vecSub(s.pos, me.pos)
    distS = vecLen(toS)
    if distS < 1 { return true }
    // Check both desired direction AND current vehicle heading so fast trucks don't swing their nose into poles!
    fwdD = vecDot(toS, dDir)
    latD = mathAbs(toS[0] * (-dDir[1]) + toS[1] * dDir[0])
    fwdH = vecDot(toS, me.heading)
    latH = mathAbs(toS[0] * (-me.heading[1]) + toS[1] * me.heading[0])
    hitD = fwdD > -20 && fwdD < effR + (isTankVeh ? 310 : 420) && latD < (effR + me.radius + extraPad)
    hitH = fwdH > -20 && fwdH < effR + (isTankVeh ? 280 : 380) && latH < (effR + me.radius + extraPad * 0.85)
    return hitD || hitH
  }, nearBlockers)

  // Sum smooth repulsion across ALL close obstacles (buildings, trees, streetlights, wrecks)
  repPad = isTankVeh ? 210 : 185
  veryClose = filter((s) => s.dist < repPad, nearBlockers)
  allRepulse = reduce((acc, s) => {
    away = vecNorm(vecSub(me.pos, s.pos))
    w = mathClamp({ value: (repPad - s.dist) / 80, min: 0.4, max: 2.2 })
    return vecAdd(acc, vecScale(away, w))
  }, [0, 0], veryClose)

  nearest = nearBlockers[0] ?? null
  steer = dDir
  if evadeTicks > 0 {
    // 2-phase unstuck: first REVERSE cleanly (~140u back, guaranteed > 0.8*PI off heading so Ackermann reverse engages!),
    // then swing wide around the streetlight/wall!
    if evadeTicks > 12 {
      backDir = vecScale(me.heading, -2.2)
      sideDir = vecScale([-me.heading[1] * evadeSign, me.heading[0] * evadeSign], 0.55)
      steer = vecAdd(backDir, sideDir)
    } else if nearest != null {
      away = vecNorm(vecSub(me.pos, nearest.pos))
      slide = [-away[1] * evadeSign, away[0] * evadeSign]
      steer = vecAdd(vecScale(away, 0.9), vecScale(slide, 2.0))
    } else {
      steer = vecScale([-dDir[1] * evadeSign, dDir[0] * evadeSign], 1.6)
    }
  } else if aheadBlocker != null {
    // Smooth wide corner-rounding waypoint well outside the truck's 146u turning radius!
    effR = aheadBlocker.radius < 38 ? 38 : aheadBlocker.radius
    toB = vecSub(aheadBlocker.pos, me.pos)
    perpL = [-dDir[1], dDir[0]]
    sideDot = vecDot(toB, perpL)
    pickSign = mathAbs(sideDot) > 18 ? (sideDot > 0 ? -1 : 1) : evadeSign
    cornerPt = vecAdd(aheadBlocker.pos, vecScale(perpL, pickSign * (effR + me.radius + extraPad + 55)))
    steer = vecNorm(vecSub(cornerPt, me.pos))
  }

  return {
    move: vecAdd(vecAdd(steer, allRepulse), wallPull),
    memory: { stuckTicks: stuckTicks, evadeTicks: evadeTicks, evadeSign: evadeSign }
  }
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

export const MEDIEVAL_FLAGSHIP_SCRIPT = `// Medieval Flagship — Knights Vanguard + Longbow Archers + Heavy Cavalry + Siege Catapults + War Hawks
vecSub = (a, b) => [a[0] - b[0], a[1] - b[1]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1]]
vecScale = (v, s) => [v[0] * s, v[1] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1])
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0] : [v[0] / d, v[1] / d]
}

step = (state) => {
  me = state.self
  enemies = state.sensors.enemies
  allies = state.sensors.allies
  structures = state.sensors.structures
  forwardX = me.team == "blue" ? 1 : -1

  // Perimeter pull & solid cover avoidance
  wallPull = vecLen(me.pos) > me.arenaRadius * 0.86 ? vecScale(vecNorm(me.pos), -2.2) : [0, 0]
  nearObs = sortBy((s) => s.dist, filter((s) => s.dist < 110, structures))[0] ?? null
  obsAvoid = nearObs != null
    ? vecAdd(vecScale(vecNorm(vecSub(me.pos, nearObs.pos)), 1.6), vecScale([-vecNorm(vecSub(me.pos, nearObs.pos))[1], vecNorm(vecSub(me.pos, nearObs.pos))[0]], 0.9))
    : [0, 0]

  // Scatter away from incoming flaming catapult boulders!
  boulders = sortBy((p) => vecLen(vecSub(me.pos, p.impactPos ?? p.pos)), filter((p) => p.kind == "boulder" && vecLen(vecSub(me.pos, p.impactPos ?? p.pos)) < 260, state.sensors.projectiles))
  boulderThreat = boulders[0] ?? null
  boulderDodge = (me.unitClass != "catapult" && boulderThreat != null)
    ? vecScale(vecNorm(vecSub(me.pos, boulderThreat.impactPos ?? boulderThreat.pos)), 3.6)
    : [0, 0]

  safety = vecAdd(vecAdd(wallPull, obsAvoid), boulderDodge)

  // ── WAR HAWKS: Aerial Dive-Strikers hunting enemy Archers & Catapults ──
  if me.unitClass == "hawk" || me.role == "drone" {
    archers = sortBy((e) => e.dist, filter((e) => e.unitClass == "archer" || e.unitClass == "catapult", enemies))
    prey = archers[0] ?? (sortBy((e) => e.dist, enemies)[0] ?? null)
    if prey == null {
      patrolY = (me.index % 3 - 1) * 900
      return { move: vecAdd(vecNorm(vecSub([forwardX * 1400, patrolY], me.pos)), wallPull), targetAltitude: me.groundAlt + 240 }
    }
    diveDir = vecNorm(vecSub(vecAdd(prey.pos, vecScale(prey.vel, 0.25)), me.pos))
    desiredAlt = prey.dist < 520 ? (prey.altitude + 18) : (me.groundAlt + 230)
    return {
      move: vecAdd(vecScale(diveDir, 1.5), wallPull),
      targetAltitude: desiredAlt,
      detonate: prey.dist < 76 && mathAbs(me.altitude - prey.altitude) < 62
    }
  }

  // ── SIEGE CATAPULTS: Flaming Boulder Artillery against enemy clusters & catapults ──
  if me.unitClass == "catapult" || me.role == "tank" {
    enemyCats = sortBy((e) => e.dist, filter((e) => e.unitClass == "catapult", enemies))
    enemyArch = sortBy((e) => e.dist, filter((e) => e.unitClass == "archer" || e.unitClass == "knight", enemies))
    target = enemyCats[0] ?? (enemyArch[0] ?? (sortBy((e) => e.dist, enemies)[0] ?? null))
    if target == null {
      return { move: vecAdd(vecNorm(vecSub([forwardX * 900, (me.index % 2 == 0 ? -420 : 420)], me.pos)), safety) }
    }
    leadT = mathClamp({ value: target.dist / 820, min: 0.05, max: 2.4 })
    aimPt = vecAdd(target.pos, vecScale(target.vel, leadT))
    dAim = vecLen(vecSub(aimPt, me.pos))
    allyNear = find((a) => vecLen(vecSub(a.pos, aimPt)) < 200, allies)
    moveVec = target.dist > 1850 ? vecNorm(vecSub(target.pos, me.pos)) : (target.dist < 780 ? vecNorm(vecSub(me.pos, target.pos)) : [0, 0])
    return {
      move: vecAdd(moveVec, safety),
      fire: me.ammo > 0 && dAim < 2350 && allyNear == null ? { aim: vecNorm(vecSub(aimPt, me.pos)), targetAltitude: target.altitude + 10, targetDist: dAim } : false
    }
  }

  // ── HEAVY CAVALRY: Fast Wide-Flank Lance Charge & Trample! ──
  if me.unitClass == "cavalry" || me.role == "truck" {
    flankSide = (me.index % 2 == 0) ? -1 : 1
    softTargets = sortBy((e) => e.dist, filter((e) => e.unitClass == "archer" || e.unitClass == "catapult", enemies))
    target = softTargets[0] ?? (sortBy((e) => e.dist, enemies)[0] ?? null)
    if target == null {
      flankGoal = [forwardX * 1500, flankSide * 1650]
      return { move: vecAdd(vecNorm(vecSub(flankGoal, me.pos)), safety) }
    }
    toT = vecSub(target.pos, me.pos)
    dir = vecNorm(toT)
    flankCurve = target.dist > 620 ? [-dir[1] * flankSide * 0.55, dir[0] * flankSide * 0.55] : [0, 0]
    chargeMove = vecAdd(vecAdd(dir, flankCurve), safety)
    return {
      move: chargeMove,
      fire: target.dist < 155 ? { aim: dir } : false
    }
  }

  // ── LONGBOW ARCHERS: Plant feet to draw & loose limited parabolic arrows, kite if rushed! ──
  if me.unitClass == "archer" {
    nearFoes = sortBy((e) => e.dist, filter((e) => !e.occluded, enemies))
    target = nearFoes[0] ?? (sortBy((e) => e.dist, enemies)[0] ?? null)
    if target == null {
      return { move: vecAdd(vecNorm(vecSub([forwardX * 1100, (me.index % 4 - 1.5) * 420], me.pos)), safety) }
    }
    dir = vecNorm(vecSub(target.pos, me.pos))
    inVolleyBand = !target.occluded && target.dist >= 380 && target.dist <= 1650 && me.ammo > 0 && boulderThreat == null
    // Archers cannot shoot while walking: halt & plant feet when ready to draw/loose an arrow!
    readyToLoose = inVolleyBand && !me.reloading && me.cooldown <= 0
    kiting = (me.ammo == 0 || target.dist < 380)
      ? vecScale(dir, -1.25)
      : (target.dist > 1500 ? vecScale(dir, 0.85) : (readyToLoose ? [0, 0] : [-dir[1] * 0.35, dir[0] * 0.35]))
    leadT = mathClamp({ value: target.dist / 780, min: 0.04, max: 2.0 })
    aimPt = vecAdd(target.pos, vecScale(target.vel, leadT))
    dAim = vecLen(vecSub(aimPt, me.pos))
    return {
      move: readyToLoose ? [0, 0] : vecAdd(kiting, safety),
      sprint: (target.dist < 320 || boulderThreat != null) && me.stamina > 20,
      fire: readyToLoose && vecLen(me.vel) <= 24 ? { aim: vecNorm(vecSub(aimPt, me.pos)), targetAltitude: target.altitude + 18, targetDist: dAim } : false
    }
  }

  // ── KNIGHTS: Armored Shield Wall & Melee Sword Charge ──
  groundFoes = sortBy((e) => e.dist, filter((e) => e.role != "drone", enemies))
  target = groundFoes[0] ?? (sortBy((e) => e.dist, enemies)[0] ?? null)
  nearAlly = sortBy((a) => a.dist, filter((a) => a.unitClass == "knight", allies))[0] ?? null
  sep = nearAlly != null && nearAlly.dist < 85 ? vecScale(vecNorm(vecSub(me.pos, nearAlly.pos)), 0.85) : [0, 0]
  if target == null {
    return {
      move: vecAdd(vecAdd(vecNorm(vecSub([forwardX * 1600, (me.index % 5 - 2) * 320], me.pos)), sep), safety),
      sprint: me.stamina > 45
    }
  }
  dir = vecNorm(vecSub(target.pos, me.pos))
  return {
    move: vecAdd(vecAdd(dir, sep), safety),
    sprint: (target.dist > 130 || boulderThreat != null) && me.stamina > 25,
    fire: target.dist < 135 ? { aim: dir } : false
  }
}
`;

export const SPACE_FLAGSHIP_SCRIPT = `// Space 3D Flagship — Full 3D Zero-G Orbital Dogfighting (Starfighters, Bombers, Frigates, Battlecruisers)
vecSub = (a, b) => [a[0] - b[0], a[1] - b[1]]
vecAdd = (a, b) => [a[0] + b[0], a[1] + b[1]]
vecScale = (v, s) => [v[0] * s, v[1] * s]
vecLen = (v) => mathSqrt(v[0] * v[0] + v[1] * v[1])
vecNorm = (v) => {
  d = vecLen(v)
  return d < 0.001 ? [0, 0] : [v[0] / d, v[1] / d]
}

step = (state) => {
  me = state.self
  enemies = state.sensors.enemies
  allies = state.sensors.allies
  structures = state.sensors.structures
  forwardX = me.team == "blue" ? 1 : -1

  // 3D Orbital Boundary & Asteroid Avoidance
  wallPull = vecLen(me.pos) > me.arenaRadius * 0.84 ? vecScale(vecNorm(me.pos), -2.4) : [0, 0]
  nearAst = sortBy((s) => s.dist, filter((s) => s.dist < 220 && mathAbs(me.altitude - (s.baseAlt + s.height * 0.5)) < s.height * 0.75, structures))[0] ?? null
  astAvoid = nearAst != null ? vecScale(vecNorm(vecSub(me.pos, nearAst.pos)), 2.2) : [0, 0]

  // Evade incoming Plasma Torpedoes in full 3D!
  torps = sortBy((p) => vecLen(vecSub(me.pos, p.impactPos ?? p.pos)), filter((p) => p.kind == "torpedo" && p.team != me.team && p.dist < 480 && mathAbs(p.altitude - me.altitude) < 260, state.sensors.projectiles))
  torpThreat = torps[0] ?? null
  torpDodge = torpThreat != null ? vecScale(vecNorm([-torpThreat.vel[1], torpThreat.vel[0]]), 2.8) : [0, 0]
  torpAltKick = torpThreat != null ? (me.altitude >= torpThreat.altitude ? 280 : -280) : 0

  safety = vecAdd(vecAdd(wallPull, astAvoid), torpDodge)

  // ── TORPEDO BOMBERS: 3D Antimatter Strike Runs on Enemy Battlecruisers ──
  if me.unitClass == "bomber" || me.role == "drone" {
    cruisers = sortBy((e) => e.dist, filter((e) => e.unitClass == "cruiser" || e.unitClass == "frigate", enemies))
    prey = cruisers[0] ?? (sortBy((e) => e.dist, enemies)[0] ?? null)
    if prey == null {
      patrolAlt = ((me.index % 3) - 1) * 480
      return { move: vecAdd(vecNorm(vecSub([forwardX * 1500, (me.index % 3 - 1) * 850], me.pos)), safety), targetAltitude: patrolAlt }
    }
    leadPos = vecAdd(prey.pos, vecScale(prey.vel, mathClamp({ value: prey.dist / 540, min: 0.05, max: 1.0 })))
    dir = vecNorm(vecSub(leadPos, me.pos))
    jink = prey.dist > 340 ? [-dir[1] * ((me.index % 2 == 0) ? 0.35 : -0.35), dir[0] * ((me.index % 2 == 0) ? 0.35 : -0.35)] : [0, 0]
    return {
      move: vecAdd(vecAdd(vecScale(dir, 1.45), jink), safety),
      targetAltitude: prey.altitude + torpAltKick,
      detonate: prey.dist < 105 && mathAbs(me.altitude - prey.altitude) < 88
    }
  }

  // ── HEAVY BATTLECRUISERS: 3D Capital Broadsides & Plasma Torpedoes ──
  if me.unitClass == "cruiser" || me.role == "tank" {
    capitals = sortBy((e) => e.dist, filter((e) => (e.unitClass == "cruiser" || e.unitClass == "frigate") && !e.occluded, enemies))
    target = capitals[0] ?? (sortBy((e) => [e.occluded ? 1 : 0, e.dist], enemies)[0] ?? null)
    if target == null {
      return { move: vecAdd(vecNorm(vecSub([forwardX * 1100, (me.index % 2 == 0 ? -500 : 500)], me.pos)), safety), targetAltitude: me.index % 2 == 0 ? 260 : -260 }
    }
    toT = vecSub(target.pos, me.pos)
    dir = vecNorm(toT)
    perp = [-dir[1], dir[0]]
    radial = target.dist > 1450 ? 0.85 : (target.dist < 760 ? -0.45 : 0.1)
    leadT = mathClamp({ value: target.dist / 1140, min: 0.04, max: 1.8 })
    aimPt = vecAdd(target.pos, vecScale(target.vel, leadT))
    dAim = vecLen(vecSub(aimPt, me.pos))
    return {
      move: vecAdd(vecAdd(vecScale(dir, radial), vecScale(perp, 0.5)), safety),
      targetAltitude: target.altitude * 0.65 + (me.index % 2 == 0 ? 160 : -160) + torpAltKick,
      fire: !target.occluded && me.ammo > 0 && dAim < 2450 ? { aim: vecNorm(vecSub(aimPt, me.pos)), targetAltitude: target.altitude, targetDist: dAim } : false
    }
  }

  // ── ASSAULT FRIGATES: Fast 3D Escort & Twin-Laser Flanking ──
  if me.unitClass == "frigate" || me.role == "truck" {
    flankSign = (me.index % 2 == 0) ? 1 : -1
    bombers = sortBy((e) => e.dist, filter((e) => e.unitClass == "bomber" && !e.occluded && e.dist < 1500, enemies))
    target = bombers[0] ?? (sortBy((e) => [e.occluded ? 1 : 0, e.dist], enemies)[0] ?? null)
    if target == null {
      return { move: vecAdd(vecNorm(vecSub([forwardX * 1350, flankSign * 920], me.pos)), safety), targetAltitude: flankSign * 360 }
    }
    dir = vecNorm(vecSub(target.pos, me.pos))
    perp = [-dir[1] * flankSign, dir[0] * flankSign]
    radial = target.dist > 950 ? 0.85 : (target.dist < 420 ? -0.55 : 0.15)
    leadT = mathClamp({ value: target.dist / 1560, min: 0.02, max: 1.2 })
    aimPt = vecAdd(target.pos, vecScale(target.vel, leadT))
    return {
      move: vecAdd(vecAdd(vecScale(dir, radial), vecScale(perp, 0.85)), safety),
      targetAltitude: target.altitude + flankSign * 140 + torpAltKick,
      fire: !target.occluded && target.dist < 1850 && me.ammo > 0 ? { aim: vecNorm(vecSub(aimPt, me.pos)), targetAltitude: target.altitude, targetDist: target.dist } : false
    }
  }

  // ── STARFIGHTERS: Agile 3D Dogfighters & Interceptor Swarms ──
  layerSign = (me.index % 3) - 1
  nearAlly = sortBy((a) => a.dist, filter((a) => a.unitClass == "fighter", allies))[0] ?? null
  sep = nearAlly != null && nearAlly.dist < 130 ? vecScale(vecNorm(vecSub(me.pos, nearAlly.pos)), 0.9) : [0, 0]
  target = sortBy((e) => [e.occluded ? 1 : 0, e.unitClass == "bomber" ? 0 : 1, e.dist], enemies)[0] ?? null
  if target == null {
    return {
      move: vecAdd(vecAdd(vecNorm(vecSub([forwardX * 1650, layerSign * 1100], me.pos)), sep), safety),
      targetAltitude: layerSign * 520
    }
  }
  dir = vecNorm(vecSub(target.pos, me.pos))
  orbitSide = (me.index % 2 == 0) ? 1 : -1
  perp = [-dir[1] * orbitSide, dir[0] * orbitSide]
  radial = target.dist > 680 ? 0.95 : (target.dist < 260 ? -0.65 : 0.2)
  leadT = mathClamp({ value: target.dist / 1560, min: 0.02, max: 1.1 })
  aimPt = vecAdd(target.pos, vecScale(target.vel, leadT))
  waveAlt = mathSin(state.tick * 0.14 + me.index) * 260
  return {
    move: vecAdd(vecAdd(vecAdd(vecScale(dir, radial), vecScale(perp, 0.95)), sep), safety),
    targetAltitude: target.altitude + waveAlt + torpAltKick,
    fire: !target.occluded && target.dist < 1650 && me.ammo > 0 ? { aim: vecNorm(vecSub(aimPt, me.pos)), targetAltitude: target.altitude, targetDist: target.dist } : false
  }
}
`;

export function getDefaultScriptForEra(era: EraId): string {
  if (era === "medieval") return MEDIEVAL_FLAGSHIP_SCRIPT;
  if (era === "space") return SPACE_FLAGSHIP_SCRIPT;
  return DEFAULT_PLAYER_SCRIPT;
}
