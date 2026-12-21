import {
  compileShipScript,
  runShipStep,
  type CompiledShipScript,
} from "../safescript/engine.ts";
import type {
  ArenaStructure,
  BattleSnapshot,
  BattleSummary,
  ExplosionEffect,
  ProjectileState,
  RadioPulseEffect,
  ShipState,
  TeamId,
  TeamTelemetry,
  TransmissionMessage,
  Vec2,
} from "./types.ts";

export const ARENA_RADIUS = 1100;
export const SENSOR_RANGE = 780;
export const COMBATANTS_PER_TEAM = 5;
export const DRONES_PER_TEAM = 3;
export const ROUND_DURATION_SEC = 90;
export const AI_TICK_INTERVAL = 0.1; // 10 Hz SafeScript evaluation

// Combatant (infantry) constants
const INFANTRY_MAX_SPEED = 142;
const INFANTRY_MAX_ACCEL = 420;
const INFANTRY_DRAG = 2.8;
const INFANTRY_RADIUS = 16;
const INFANTRY_MAX_HP = 100;

// Suicide Drone (FPV loitering munition) constants
const DRONE_ALTITUDE = 54; // flies over walls (36) & crates (34), weaves around tall buildings (95)
const DRONE_MAX_SPEED = 250;
const DRONE_MAX_ACCEL = 520;
const DRONE_DRAG = 1.65;
const DRONE_RADIUS = 14;
const DRONE_MAX_HP = 35;
const DRONE_DETONATE_TRIGGER = 40;
const DRONE_BLAST_RADIUS = 125;
const DRONE_BLAST_DAMAGE = 78;

const UNIT_MAX_ENERGY = 100;
const ENERGY_REGEN = 32;
const FIRE_ENERGY_COST = 12;
const FIRE_COOLDOWN = 0.28;
const TX_ENERGY_COST = 1;
const BULLET_SPEED = 800;
const BULLET_DAMAGE = 15;
const BULLET_MAX_AGE = 1.2;
const TRAIL_LENGTH = 16;

const vecLen = (v: Vec2): number => Math.hypot(v[0], v[1]);

const vecNorm = (v: Vec2): Vec2 => {
  const d = vecLen(v);
  if (d < 1e-5) return [0, 0];
  return [v[0] / d, v[1] / d];
};

const clampVec = (v: Vec2, maxLen: number): Vec2 => {
  const d = vecLen(v);
  if (d <= maxLen || d < 1e-5) return [v[0], v[1]];
  const s = maxLen / d;
  return [v[0] * s, v[1] * s];
};

const sanitizeVec2 = (raw: unknown): Vec2 | null => {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [x, y];
};

const sanitizeMemory = (raw: unknown): Record<string, unknown> => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  try {
    const serialized = JSON.stringify(raw);
    if (serialized.length > 4096) return {};
    return JSON.parse(serialized) as Record<string, unknown>;
  } catch {
    return {};
  }
};

const sanitizePayload = (raw: unknown): unknown => {
  if (raw === undefined || raw === null) return null;
  try {
    const serialized = JSON.stringify(raw);
    if (serialized.length > 512) return serialized.slice(0, 512);
    return JSON.parse(serialized);
  } catch {
    return String(raw).slice(0, 120);
  }
};

function makeStruct(
  id: string,
  name: string,
  kind: ArenaStructure["kind"],
  cx: number,
  cy: number,
  w: number,
  h: number,
  height: number,
): ArenaStructure {
  return {
    id,
    name,
    kind,
    pos: [cx, cy],
    w,
    h,
    height,
    radius: Math.round(Math.hypot(w / 2, h / 2)),
  };
}

function createCompoundStructures(): ArenaStructure[] {
  // Modern urban compound on Earth:
  // Tall buildings (height 95-115) block both ground & drones;
  // Blast walls (36) & cargo crates (34) provide ground cover while FPV drones fly over them!
  return [
    makeStruct("b-mid-n", "Mid North Block", "building", 0, -155, 220, 110, 96),
    makeStruct("b-mid-s", "Mid South Block", "building", 0, 155, 220, 110, 96),
    makeStruct("b-north", "North Warehouse", "building", 0, -520, 340, 140, 110),
    makeStruct("b-south", "South Depot", "building", 0, 520, 340, 140, 110),
    makeStruct("w-ct-n", "West Wall North", "wall", -360, -290, 44, 210, 36),
    makeStruct("w-ct-s", "West Wall South", "wall", -360, 290, 44, 210, 36),
    makeStruct("w-t-n", "East Wall North", "wall", 360, -290, 44, 210, 36),
    makeStruct("w-t-s", "East Wall South", "wall", 360, 290, 44, 210, 36),
    makeStruct("c-mid-w", "West Container", "crate", -210, 0, 76, 116, 34),
    makeStruct("c-mid-e", "East Container", "crate", 210, 0, 76, 116, 34),
    makeStruct("c-flank-nw", "NW Crates", "crate", -460, -580, 120, 64, 32),
    makeStruct("c-flank-se", "SE Crates", "crate", 460, 580, 120, 64, 32),
    makeStruct("c-flank-sw", "SW Crates", "crate", -460, 580, 120, 64, 32),
    makeStruct("c-flank-ne", "NE Crates", "crate", 460, -580, 120, 64, 32),
  ];
}

function pointToRectDistance(px: number, py: number, st: ArenaStructure): number {
  const halfW = st.w / 2;
  const halfH = st.h / 2;
  const dx = Math.max(Math.abs(px - st.pos[0]) - halfW, 0);
  const dy = Math.max(Math.abs(py - st.pos[1]) - halfH, 0);
  return Math.hypot(dx, dy);
}

function pointInsideRect(
  px: number,
  py: number,
  st: ArenaStructure,
  pad = 0,
): boolean {
  return (
    Math.abs(px - st.pos[0]) <= st.w / 2 + pad &&
    Math.abs(py - st.pos[1]) <= st.h / 2 + pad
  );
}

function segmentHitsRect(a: Vec2, b: Vec2, st: ArenaStructure): boolean {
  const minX = st.pos[0] - st.w / 2;
  const maxX = st.pos[0] + st.w / 2;
  const minY = st.pos[1] - st.h / 2;
  const maxY = st.pos[1] + st.h / 2;

  const dx = b[0] - a[0];
  const dy = b[1] - a[1];

  let t0 = 0;
  let t1 = 1;

  const p = [-dx, dx, -dy, dy];
  const q = [a[0] - minX, maxX - a[0], a[1] - minY, maxY - a[1]];

  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-8) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

function resolveCircleRectCollision(
  pos: Vec2,
  vel: Vec2,
  radius: number,
  st: ArenaStructure,
): void {
  const halfW = st.w / 2;
  const halfH = st.h / 2;
  const closestX = Math.max(
    st.pos[0] - halfW,
    Math.min(pos[0], st.pos[0] + halfW),
  );
  const closestY = Math.max(
    st.pos[1] - halfH,
    Math.min(pos[1], st.pos[1] + halfH),
  );
  const dx = pos[0] - closestX;
  const dy = pos[1] - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= radius * radius) return;

  if (distSq > 1e-6) {
    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;
    const overlap = radius - dist;
    pos[0] += nx * overlap;
    pos[1] += ny * overlap;
    const vn = vel[0] * nx + vel[1] * ny;
    if (vn < 0) {
      vel[0] -= vn * nx;
      vel[1] -= vn * ny;
    }
  } else {
    const overlapX = halfW + radius - Math.abs(pos[0] - st.pos[0]);
    const overlapY = halfH + radius - Math.abs(pos[1] - st.pos[1]);
    if (overlapX < overlapY) {
      const sign = pos[0] >= st.pos[0] ? 1 : -1;
      pos[0] += sign * overlapX;
      if (vel[0] * sign < 0) vel[0] = 0;
    } else {
      const sign = pos[1] >= st.pos[1] ? 1 : -1;
      pos[1] += sign * overlapY;
      if (vel[1] * sign < 0) vel[1] = 0;
    }
  }
}

function spawnTeamUnits(team: TeamId): ShipState[] {
  const sign = team === "blue" ? -1 : 1;
  const prefix = team === "blue" ? "CT" : "T";

  // 5 ground combatants
  const combatantOffsets: Vec2[] = [
    [0, 0],
    [-35 * sign, -120],
    [-35 * sign, 120],
    [35 * sign, -65],
    [35 * sign, 65],
  ];

  // 3 aerial FPV suicide drones hovering behind/flanking the squad
  const droneOffsets: Vec2[] = [
    [-95 * sign, -165],
    [-95 * sign, 0],
    [-95 * sign, 165],
  ];

  const combatants: ShipState[] = combatantOffsets.map((off, index) => {
    const pos: Vec2 = [sign * 720 + off[0], off[1]];
    return {
      id: `${team}-c${index + 1}`,
      name: `${prefix}-${index + 1}`,
      index,
      team,
      role: "combatant",
      altitude: 0,
      pos,
      vel: [0, 0],
      heading: [-sign, 0],
      thrust: [0, 0],
      hp: INFANTRY_MAX_HP,
      maxHp: INFANTRY_MAX_HP,
      energy: UNIT_MAX_ENERGY,
      maxEnergy: UNIT_MAX_ENERGY,
      cooldown: 0.2 + index * 0.05,
      alive: true,
      radius: INFANTRY_RADIUS,
      memory: {},
      trail: [pos],
      lastError: null,
      lastSensorEnemies: 0,
      lastInboxCount: 0,
      lastTxChannel: null,
      kills: 0,
      damageDealt: 0,
      shotsFired: 0,
      shotsHit: 0,
      transmissionsSent: 0,
    };
  });

  const drones: ShipState[] = droneOffsets.map((off, i) => {
    const pos: Vec2 = [sign * 720 + off[0], off[1]];
    return {
      id: `${team}-d${i + 1}`,
      name: `${prefix}-D${i + 1}`,
      index: COMBATANTS_PER_TEAM + i,
      team,
      role: "drone",
      altitude: DRONE_ALTITUDE,
      pos,
      vel: [-sign * 40, 0],
      heading: [-sign, 0],
      thrust: [0, 0],
      hp: DRONE_MAX_HP,
      maxHp: DRONE_MAX_HP,
      energy: UNIT_MAX_ENERGY,
      maxEnergy: UNIT_MAX_ENERGY,
      cooldown: 0,
      alive: true,
      radius: DRONE_RADIUS,
      memory: {},
      trail: [pos],
      lastError: null,
      lastSensorEnemies: 0,
      lastInboxCount: 0,
      lastTxChannel: null,
      kills: 0,
      damageDealt: 0,
      shotsFired: 0,
      shotsHit: 0,
      transmissionsSent: 0,
    };
  });

  return [...combatants, ...drones];
}

export class BattleSimulation {
  status: "idle" | "running" | "paused" | "finished" = "idle";
  round = 1;
  elapsed = 0;
  tick = 0;
  private aiAccum = 0;
  private aiBusy = false;
  private nextId = 1;

  structures: ArenaStructure[] = createCompoundStructures();
  ships: ShipState[] = [];
  projectiles: ProjectileState[] = [];
  explosions: ExplosionEffect[] = [];
  radioPulses: RadioPulseEffect[] = [];
  recentTransmissions: TransmissionMessage[] = [];
  private inboxByTeam: Record<TeamId, TransmissionMessage[]> = {
    blue: [],
    red: [],
  };

  private compiledBlue: CompiledShipScript | null = null;
  private compiledRed: CompiledShipScript | null = null;
  private scriptErrors: Record<TeamId, number> = { blue: 0, red: 0 };
  summary: BattleSummary | null = null;

  constructor(blueSource: string, redSource: string) {
    this.setScripts(blueSource, redSource);
    this.reset(1);
  }

  setScripts(
    blueSource: string,
    redSource: string,
  ): { blueError?: string; redError?: string } {
    const b = compileShipScript(blueSource);
    const r = compileShipScript(redSource);
    if (b.ok && b.compiled) this.compiledBlue = b.compiled;
    if (r.ok && r.compiled) this.compiledRed = r.compiled;
    return {
      blueError: b.ok ? undefined : b.error,
      redError: r.ok ? undefined : r.error,
    };
  }

  reset(roundNumber = this.round): void {
    this.round = roundNumber;
    this.elapsed = 0;
    this.tick = 0;
    this.aiAccum = 0;
    this.aiBusy = false;
    this.ships = [...spawnTeamUnits("blue"), ...spawnTeamUnits("red")];
    this.projectiles = [];
    this.explosions = [];
    this.radioPulses = [];
    this.recentTransmissions = [];
    this.inboxByTeam = { blue: [], red: [] };
    this.scriptErrors = { blue: 0, red: 0 };
    this.summary = null;
    this.status = "idle";
  }

  start(): void {
    if (this.status === "finished") {
      this.reset(this.round + 1);
    }
    this.status = "running";
  }

  pause(): void {
    if (this.status === "running") this.status = "paused";
  }

  resume(): void {
    if (this.status === "paused") this.status = "running";
  }

  private detonateDrone(drone: ShipState): void {
    if (!drone.alive || drone.role !== "drone") return;
    drone.alive = false;
    drone.hp = 0;

    this.explosions.push({
      id: `blast-${this.nextId++}`,
      pos: [drone.pos[0], drone.pos[1]],
      altitude: 16,
      team: drone.team,
      age: 0,
      maxAge: 0.75,
      scale: DRONE_BLAST_RADIUS,
      isBlast: true,
    });

    // Apply splash damage to all enemy units within DRONE_BLAST_RADIUS
    for (const target of this.ships) {
      if (!target.alive || target.team === drone.team) continue;
      const d = Math.hypot(
        target.pos[0] - drone.pos[0],
        target.pos[1] - drone.pos[1],
      );
      if (d <= DRONE_BLAST_RADIUS) {
        const falloff = 1 - (d / DRONE_BLAST_RADIUS) * 0.55;
        const dmg = Math.round(DRONE_BLAST_DAMAGE * falloff);
        target.hp = Math.max(0, target.hp - dmg);
        drone.damageDealt += dmg;
        drone.shotsHit += 1;
        if (target.hp <= 0) {
          target.alive = false;
          drone.kills += 1;
        }
      }
    }
  }

  stepFrame(dtRaw: number, triggerAi = true): void {
    if (this.status !== "running") return;
    const dt = Math.min(Math.max(dtRaw, 0.001), 0.05);
    this.elapsed += dt;
    this.aiAccum += dt;

    // 1. Update combatants & suicide drones
    for (const unit of this.ships) {
      if (!unit.alive) continue;

      const isDrone = unit.role === "drone";
      const maxAccel = isDrone ? DRONE_MAX_ACCEL : INFANTRY_MAX_ACCEL;
      const maxSpeed = isDrone ? DRONE_MAX_SPEED : INFANTRY_MAX_SPEED;
      const drag = isDrone ? DRONE_DRAG : INFANTRY_DRAG;

      unit.cooldown = Math.max(0, unit.cooldown - dt);
      unit.energy = Math.min(unit.maxEnergy, unit.energy + ENERGY_REGEN * dt);

      const accel = clampVec(unit.thrust, 1);
      unit.vel[0] += accel[0] * maxAccel * dt;
      unit.vel[1] += accel[1] * maxAccel * dt;

      const damping = Math.exp(-drag * dt);
      unit.vel[0] *= damping;
      unit.vel[1] *= damping;

      unit.vel = clampVec(unit.vel, maxSpeed);
      unit.pos[0] += unit.vel[0] * dt;
      unit.pos[1] += unit.vel[1] * dt;

      // Circular perimeter containment
      const distFromOrigin = vecLen(unit.pos);
      const maxR = ARENA_RADIUS - unit.radius;
      if (distFromOrigin > maxR) {
        const n: Vec2 = [
          unit.pos[0] / distFromOrigin,
          unit.pos[1] / distFromOrigin,
        ];
        unit.pos = [n[0] * maxR, n[1] * maxR];
        const radialVel = unit.vel[0] * n[0] + unit.vel[1] * n[1];
        if (radialVel > 0) {
          unit.vel[0] -= radialVel * n[0];
          unit.vel[1] -= radialVel * n[1];
        }
      }

      // Collision: combatants collide with ALL structures; drones fly over low walls/crates!
      for (const st of this.structures) {
        if (isDrone && st.height < unit.altitude) continue;
        resolveCircleRectCollision(unit.pos, unit.vel, unit.radius, st);
      }

      const speed = vecLen(unit.vel);
      if (speed > 8) {
        unit.heading = [unit.vel[0] / speed, unit.vel[1] / speed];
      }

      const last = unit.trail[unit.trail.length - 1];
      if (
        !last ||
        Math.hypot(unit.pos[0] - last[0], unit.pos[1] - last[1]) > 14
      ) {
        unit.trail.push([unit.pos[0], unit.pos[1]]);
        if (unit.trail.length > TRAIL_LENGTH) unit.trail.shift();
      }

      // Proximity detonation for suicide drones
      if (isDrone) {
        const nearEnemy = this.ships.find(
          (other) =>
            other.alive &&
            other.team !== unit.team &&
            Math.hypot(other.pos[0] - unit.pos[0], other.pos[1] - unit.pos[1]) <=
              DRONE_DETONATE_TRIGGER,
        );
        if (nearEnemy) {
          this.detonateDrone(unit);
        }
      }
    }

    // 2. Update rifle tracer rounds & hit detection (can hit both infantry & drones!)
    const survivingProjectiles: ProjectileState[] = [];
    for (const p of this.projectiles) {
      p.age += dt;
      if (p.age >= p.maxAge) continue;

      const prevPos: Vec2 = [p.pos[0], p.pos[1]];
      p.pos[0] += p.vel[0] * dt;
      p.pos[1] += p.vel[1] * dt;

      if (vecLen(p.pos) > ARENA_RADIUS) continue;

      let blocked = false;
      for (const st of this.structures) {
        if (
          pointInsideRect(p.pos[0], p.pos[1], st, 1.5) ||
          segmentHitsRect(prevPos, p.pos, st)
        ) {
          blocked = true;
          this.explosions.push({
            id: `exp-${this.nextId++}`,
            pos: [p.pos[0], p.pos[1]],
            altitude: 18,
            team: p.team,
            age: 0,
            maxAge: 0.16,
            scale: 12,
          });
          break;
        }
      }
      if (blocked) continue;

      let hit = false;
      for (const unit of this.ships) {
        if (!unit.alive || unit.team === p.team) continue;
        const d = Math.hypot(unit.pos[0] - p.pos[0], unit.pos[1] - p.pos[1]);
        if (d <= unit.radius + 7) {
          hit = true;
          unit.hp = Math.max(0, unit.hp - BULLET_DAMAGE);
          const owner = this.ships.find((s) => s.id === p.ownerId);
          if (owner) {
            owner.shotsHit += 1;
            owner.damageDealt += BULLET_DAMAGE;
          }
          this.explosions.push({
            id: `exp-${this.nextId++}`,
            pos: [p.pos[0], p.pos[1]],
            altitude: unit.role === "drone" ? DRONE_ALTITUDE : 18,
            team: p.team,
            age: 0,
            maxAge: unit.hp <= 0 ? 0.65 : 0.22,
            scale: unit.hp <= 0 ? 44 : 15,
          });

          if (unit.hp <= 0) {
            unit.alive = false;
            if (owner) owner.kills += 1;
          }
          break;
        }
      }

      if (!hit) survivingProjectiles.push(p);
    }
    this.projectiles = survivingProjectiles;

    // 3. Age effects
    this.explosions = this.explosions.filter((e) => {
      e.age += dt;
      return e.age < e.maxAge;
    });
    this.radioPulses = this.radioPulses.filter((r) => {
      r.age += dt;
      return r.age < r.maxAge;
    });

    // 4. Win check (round ends if all units on a side are eliminated, or all combatants on a side + no drones)
    const blueAlive = this.ships.filter((s) => s.team === "blue" && s.alive).length;
    const redAlive = this.ships.filter((s) => s.team === "red" && s.alive).length;

    if (blueAlive === 0 || redAlive === 0 || this.elapsed >= ROUND_DURATION_SEC) {
      this.finishRound();
      return;
    }

    // 5. Trigger SafeScript AI tick at 10 Hz
    if (triggerAi && this.aiAccum >= AI_TICK_INTERVAL && !this.aiBusy) {
      this.aiAccum -= AI_TICK_INTERVAL;
      void this.runAiTick();
    }
  }

  async runAiTick(): Promise<void> {
    if (this.aiBusy || this.status !== "running") return;
    this.aiBusy = true;
    try {
      this.tick += 1;

      const currentInbox: Record<TeamId, TransmissionMessage[]> = {
        blue: this.inboxByTeam.blue,
        red: this.inboxByTeam.red,
      };
      this.inboxByTeam = { blue: [], red: [] };

      const livingUnits = this.ships.filter((s) => s.alive);

      await Promise.all(
        livingUnits.map(async (unit) => {
          const script =
            unit.team === "blue" ? this.compiledBlue : this.compiledRed;
          if (!script) return;

          const isDrone = unit.role === "drone";
          const enemies: Array<Record<string, unknown>> = [];
          const allies: Array<Record<string, unknown>> = [];

          for (const other of livingUnits) {
            if (other.id === unit.id) continue;
            const dist = Math.hypot(
              other.pos[0] - unit.pos[0],
              other.pos[1] - unit.pos[1],
            );
            if (dist > SENSOR_RANGE) continue;

            // Drones see over low walls/crates; only tall buildings occlude aerial view
            const occluded = this.structures.some((st) => {
              if ((isDrone || other.role === "drone") && st.height < DRONE_ALTITUDE) {
                return false;
              }
              return segmentHitsRect(unit.pos, other.pos, st);
            });

            const entry = {
              id: other.id,
              name: other.name,
              role: other.role,
              pos: [other.pos[0], other.pos[1]],
              vel: [other.vel[0], other.vel[1]],
              heading: [other.heading[0], other.heading[1]],
              hp: other.hp,
              dist,
              occluded,
            };
            if (other.team === unit.team) allies.push(entry);
            else enemies.push(entry);
          }

          const sensedProjectiles: Array<Record<string, unknown>> = [];
          for (const proj of this.projectiles) {
            const dist = Math.hypot(
              proj.pos[0] - unit.pos[0],
              proj.pos[1] - unit.pos[1],
            );
            if (dist > SENSOR_RANGE * 0.65) continue;
            sensedProjectiles.push({
              pos: [proj.pos[0], proj.pos[1]],
              vel: [proj.vel[0], proj.vel[1]],
              team: proj.team,
              dist,
            });
          }

          const sensedStructures = this.structures
            .filter((st) => !isDrone || st.height >= DRONE_ALTITUDE)
            .map((st) => ({
              id: st.id,
              name: st.name,
              kind: st.kind,
              pos: [st.pos[0], st.pos[1]],
              w: st.w,
              h: st.h,
              height: st.height,
              radius: st.radius,
              dist: pointToRectDistance(unit.pos[0], unit.pos[1], st),
            }))
            .filter((st) => st.dist <= SENSOR_RANGE);

          const inbox = currentInbox[unit.team]
            .filter((m) => m.from !== unit.name)
            .map((m) => ({
              from: m.from,
              channel: m.channel,
              payload: m.payload,
              tick: m.tick,
            }));

          unit.lastSensorEnemies = enemies.length;
          unit.lastInboxCount = inbox.length;

          const stateInput = {
            tick: this.tick,
            round: this.round,
            self: {
              id: unit.id,
              name: unit.name,
              index: unit.index,
              team: unit.team,
              role: unit.role,
              altitude: unit.altitude,
              pos: [unit.pos[0], unit.pos[1]],
              vel: [unit.vel[0], unit.vel[1]],
              heading: [unit.heading[0], unit.heading[1]],
              hp: unit.hp,
              maxHp: unit.maxHp,
              energy: unit.energy,
              maxEnergy: unit.maxEnergy,
              cooldown: unit.cooldown,
              radius: unit.radius,
              arenaRadius: ARENA_RADIUS,
            },
            sensors: {
              enemies,
              allies,
              projectiles: sensedProjectiles,
              structures: sensedStructures,
            },
            inbox,
            memory: unit.memory,
          };

          const { output, error } = await runShipStep(script, stateInput);
          if (error) {
            unit.lastError = error;
            this.scriptErrors[unit.team] += 1;
            return;
          }
          unit.lastError = null;

          if (!output || typeof output !== "object" || Array.isArray(output)) {
            return;
          }
          const cmd = output as Record<string, unknown>;

          const moveVec = sanitizeVec2(cmd.move ?? cmd.thrust);
          if (moveVec) {
            unit.thrust = clampVec(moveVec, 1);
          }

          if (cmd.memory !== undefined) {
            unit.memory = sanitizeMemory(cmd.memory);
          }

          // Drones can trigger remote detonation early via `{ detonate: true }`
          if (isDrone && cmd.detonate === true) {
            this.detonateDrone(unit);
            return;
          }

          // Combatants fire rifles (drones do not carry rifles; they are suicide drones)
          if (
            !isDrone &&
            cmd.fire &&
            unit.cooldown <= 0 &&
            unit.energy >= FIRE_ENERGY_COST
          ) {
            let aimDir: Vec2 = unit.heading;
            if (typeof cmd.fire === "object" && cmd.fire !== null) {
              const customAim = sanitizeVec2(
                (cmd.fire as Record<string, unknown>).aim,
              );
              if (customAim && vecLen(customAim) > 0.001) {
                aimDir = vecNorm(customAim);
              }
            }
            unit.energy -= FIRE_ENERGY_COST;
            unit.cooldown = FIRE_COOLDOWN;
            unit.shotsFired += 1;
            unit.heading = aimDir;

            this.projectiles.push({
              id: `proj-${this.nextId++}`,
              ownerId: unit.id,
              team: unit.team,
              pos: [
                unit.pos[0] + aimDir[0] * (unit.radius + 5),
                unit.pos[1] + aimDir[1] * (unit.radius + 5),
              ],
              vel: [aimDir[0] * BULLET_SPEED, aimDir[1] * BULLET_SPEED],
              altitude: 22,
              age: 0,
              maxAge: BULLET_MAX_AGE,
            });
          }

          // Squad radio transmissions (both combatants and scout drones can transmit!)
          if (
            cmd.transmit &&
            typeof cmd.transmit === "object" &&
            !Array.isArray(cmd.transmit) &&
            unit.energy >= TX_ENERGY_COST
          ) {
            const txObj = cmd.transmit as Record<string, unknown>;
            const channel =
              typeof txObj.channel === "string" && txObj.channel.trim()
                ? txObj.channel.trim().slice(0, 24)
                : "radio";
            const payload = sanitizePayload(txObj.payload);
            unit.energy -= TX_ENERGY_COST;
            unit.transmissionsSent += 1;
            unit.lastTxChannel = channel;

            const msg: TransmissionMessage = {
              id: `tx-${this.nextId++}`,
              from: unit.name,
              team: unit.team,
              channel,
              payload,
              tick: this.tick,
              origin: [unit.pos[0], unit.pos[1]],
              createdAt: this.elapsed,
            };

            this.inboxByTeam[unit.team].push(msg);
            this.recentTransmissions.unshift(msg);
            if (this.recentTransmissions.length > 40) {
              this.recentTransmissions.pop();
            }

            this.radioPulses.push({
              id: `pulse-${this.nextId++}`,
              pos: [unit.pos[0], unit.pos[1]],
              team: unit.team,
              channel,
              age: 0,
              maxAge: 0.45,
            });
          }
        }),
      );
    } finally {
      this.aiBusy = false;
    }
  }

  getTeamTelemetry(team: TeamId): TeamTelemetry {
    const teamUnits = this.ships.filter((s) => s.team === team);
    return {
      team,
      alive: teamUnits.filter((s) => s.alive).length,
      combatantsAlive: teamUnits.filter(
        (s) => s.alive && s.role === "combatant",
      ).length,
      dronesAlive: teamUnits.filter((s) => s.alive && s.role === "drone").length,
      total: teamUnits.length,
      totalHp: Math.round(teamUnits.reduce((acc, s) => acc + s.hp, 0)),
      damageDealt: Math.round(
        teamUnits.reduce((acc, s) => acc + s.damageDealt, 0),
      ),
      shotsFired: teamUnits.reduce((acc, s) => acc + s.shotsFired, 0),
      shotsHit: teamUnits.reduce((acc, s) => acc + s.shotsHit, 0),
      transmissionsSent: teamUnits.reduce(
        (acc, s) => acc + s.transmissionsSent,
        0,
      ),
      scriptErrors: this.scriptErrors[team],
    };
  }

  private finishRound(): void {
    this.status = "finished";
    const blue = this.getTeamTelemetry("blue");
    const red = this.getTeamTelemetry("red");

    let winner: TeamId | "draw" = "draw";
    if (blue.combatantsAlive !== red.combatantsAlive) {
      winner = blue.combatantsAlive > red.combatantsAlive ? "blue" : "red";
    } else if (blue.alive !== red.alive) {
      winner = blue.alive > red.alive ? "blue" : "red";
    } else if (blue.totalHp !== red.totalHp) {
      winner = blue.totalHp > red.totalHp ? "blue" : "red";
    } else if (blue.damageDealt !== red.damageDealt) {
      winner = blue.damageDealt > red.damageDealt ? "blue" : "red";
    }

    this.summary = {
      round: this.round,
      winner,
      durationSec: Math.round(this.elapsed * 10) / 10,
      ticks: this.tick,
      blue,
      red,
      sampleTransmissions: this.recentTransmissions.slice(0, 8).map((m) => ({
        from: m.from,
        team: m.team,
        channel: m.channel,
        payload: m.payload,
        tick: m.tick,
      })),
    };
  }

  getSnapshot(): BattleSnapshot {
    return {
      status: this.status,
      round: this.round,
      elapsed: this.elapsed,
      duration: ROUND_DURATION_SEC,
      tick: this.tick,
      arenaRadius: ARENA_RADIUS,
      sensorRange: SENSOR_RANGE,
      structures: this.structures,
      ships: this.ships,
      projectiles: this.projectiles,
      explosions: this.explosions,
      radioPulses: this.radioPulses,
      recentTransmissions: this.recentTransmissions,
      blueStats: this.getTeamTelemetry("blue"),
      redStats: this.getTeamTelemetry("red"),
      summary: this.summary,
    };
  }
}
