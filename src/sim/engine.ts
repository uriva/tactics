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

export const ARENA_RADIUS = 1200;
export const SENSOR_RANGE = 760;
export const SHIPS_PER_TEAM = 5;
export const ROUND_DURATION_SEC = 90;
export const AI_TICK_INTERVAL = 0.1; // 10 Hz SafeScript evaluation

const MAX_SPEED = 170;
const MAX_ACCEL = 195;
const DRAG = 0.36;
const SHIP_RADIUS = 15;
const SHIP_MAX_HP = 100;
const SHIP_MAX_ENERGY = 100;
const ENERGY_REGEN = 28;
const FIRE_ENERGY_COST = 15;
const FIRE_COOLDOWN = 0.38;
const TX_ENERGY_COST = 2;
const PROJECTILE_SPEED = 480;
const PROJECTILE_DAMAGE = 14;
const PROJECTILE_MAX_AGE = 1.9;
const TRAIL_LENGTH = 26;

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

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createArenaStructures(): ArenaStructure[] {
  // Symmetric 2D rocky asteroid field inside the R=1200 circular arena.
  const rand = seededRandom(71823);
  const asteroids: ArenaStructure[] = [
    {
      id: "ast-0",
      name: "Titan Rock",
      kind: "asteroid",
      pos: [0, 0],
      radius: 115,
      seed: 101,
    },
  ];

  const spawnPoints: Vec2[] = [
    [-700, 0],
    [700, 0],
  ];

  let idx = 1;
  for (let pair = 0; pair < 10; pair++) {
    const u = rand();
    const radius = Math.round(44 + Math.pow(u, 2.0) * 76);

    for (let attempt = 0; attempt < 50; attempt++) {
      const r = 250 + rand() * (ARENA_RADIUS - radius - 220);
      const angle = rand() * Math.PI * 2;
      const x = Math.round(r * Math.cos(angle));
      const y = Math.round(r * Math.sin(angle));
      const p1: Vec2 = [x, y];
      const p2: Vec2 = [-x, -y];

      const clearOfSpawns = spawnPoints.every(
        (sp) =>
          Math.hypot(p1[0] - sp[0], p1[1] - sp[1]) > radius + 210 &&
          Math.hypot(p2[0] - sp[0], p2[1] - sp[1]) > radius + 210,
      );
      if (!clearOfSpawns) continue;

      const clearOfOthers = asteroids.every(
        (a) =>
          Math.hypot(p1[0] - a.pos[0], p1[1] - a.pos[1]) >
            radius + a.radius + 95 &&
          Math.hypot(p2[0] - a.pos[0], p2[1] - a.pos[1]) >
            radius + a.radius + 95,
      );
      if (!clearOfOthers) continue;

      if (Math.hypot(p1[0] - p2[0], p1[1] - p2[1]) < radius * 2 + 100) {
        continue;
      }

      asteroids.push({
        id: `ast-${idx}`,
        name: `Asteroid-${String(idx).padStart(2, "0")}`,
        kind: "asteroid",
        pos: p1,
        radius,
        seed: 200 + idx * 37,
      });
      idx += 1;
      asteroids.push({
        id: `ast-${idx}`,
        name: `Asteroid-${String(idx).padStart(2, "0")}`,
        kind: "asteroid",
        pos: p2,
        radius,
        seed: 200 + idx * 37,
      });
      idx += 1;
      break;
    }
  }

  return asteroids;
}

function segmentHitsCircle(a: Vec2, b: Vec2, center: Vec2, radius: number): boolean {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq < 1e-6) return false;
  const acx = center[0] - a[0];
  const acy = center[1] - a[1];
  const t = Math.max(0, Math.min(1, (acx * abx + acy * aby) / abLenSq));
  const px = a[0] + abx * t;
  const py = a[1] + aby * t;
  const dx = px - center[0];
  const dy = py - center[1];
  return dx * dx + dy * dy <= radius * radius;
}

function spawnTeamShips(team: TeamId): ShipState[] {
  const sign = team === "blue" ? -1 : 1;
  const prefix = team === "blue" ? "Alpha" : "Omega";
  const offsets: Vec2[] = [
    [0, 0],
    [-40 * sign, -110],
    [-40 * sign, 110],
    [35 * sign, -60],
    [35 * sign, 60],
  ];

  return offsets.map((off, index) => {
    const pos: Vec2 = [sign * 700 + off[0], off[1]];
    const heading: Vec2 = [-sign, 0];
    return {
      id: `${team}-${index + 1}`,
      name: `${prefix}-${index + 1}`,
      index,
      team,
      pos,
      vel: [-sign * 32, 0],
      heading,
      thrust: [0, 0],
      hp: SHIP_MAX_HP,
      maxHp: SHIP_MAX_HP,
      energy: SHIP_MAX_ENERGY,
      maxEnergy: SHIP_MAX_ENERGY,
      cooldown: 0.25 + index * 0.05,
      alive: true,
      radius: SHIP_RADIUS,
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
}

export class BattleSimulation {
  status: "idle" | "running" | "paused" | "finished" = "idle";
  round = 1;
  elapsed = 0;
  tick = 0;
  private aiAccum = 0;
  private aiBusy = false;
  private nextId = 1;

  structures: ArenaStructure[] = createArenaStructures();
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
    this.ships = [...spawnTeamShips("blue"), ...spawnTeamShips("red")];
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

  stepFrame(dtRaw: number, triggerAi = true): void {
    if (this.status !== "running") return;
    const dt = Math.min(Math.max(dtRaw, 0.001), 0.05);
    this.elapsed += dt;
    this.aiAccum += dt;

    // 1. Update ships physics
    for (const ship of this.ships) {
      if (!ship.alive) continue;

      ship.cooldown = Math.max(0, ship.cooldown - dt);
      ship.energy = Math.min(ship.maxEnergy, ship.energy + ENERGY_REGEN * dt);

      const accel = clampVec(ship.thrust, 1);
      ship.vel[0] += accel[0] * MAX_ACCEL * dt;
      ship.vel[1] += accel[1] * MAX_ACCEL * dt;

      const damping = Math.exp(-DRAG * dt);
      ship.vel[0] *= damping;
      ship.vel[1] *= damping;

      ship.vel = clampVec(ship.vel, MAX_SPEED);
      ship.pos[0] += ship.vel[0] * dt;
      ship.pos[1] += ship.vel[1] * dt;

      // Circular arena boundary rebound
      const distFromOrigin = vecLen(ship.pos);
      const maxR = ARENA_RADIUS - ship.radius;
      if (distFromOrigin > maxR) {
        const n: Vec2 = [
          ship.pos[0] / distFromOrigin,
          ship.pos[1] / distFromOrigin,
        ];
        ship.pos = [n[0] * maxR, n[1] * maxR];
        const radialVel = ship.vel[0] * n[0] + ship.vel[1] * n[1];
        if (radialVel > 0) {
          const bounce = 1.55 * radialVel;
          ship.vel[0] -= bounce * n[0];
          ship.vel[1] -= bounce * n[1];
        }
      }

      // 2D asteroid collision & rebound
      for (const st of this.structures) {
        const dx = ship.pos[0] - st.pos[0];
        const dy = ship.pos[1] - st.pos[1];
        const dist = Math.hypot(dx, dy);
        const minDist = st.radius + ship.radius;
        if (dist < minDist) {
          const n: Vec2 = dist > 1e-4 ? [dx / dist, dy / dist] : [1, 0];
          ship.pos = [
            st.pos[0] + n[0] * minDist,
            st.pos[1] + n[1] * minDist,
          ];
          const intoWall = ship.vel[0] * n[0] + ship.vel[1] * n[1];
          if (intoWall < 0) {
            const bounce = 1.45 * intoWall;
            ship.vel[0] -= bounce * n[0];
            ship.vel[1] -= bounce * n[1];
            if (-intoWall > 55) {
              ship.hp = Math.max(1, ship.hp - 3);
              this.explosions.push({
                id: `exp-${this.nextId++}`,
                pos: [ship.pos[0], ship.pos[1]],
                team: ship.team,
                age: 0,
                maxAge: 0.25,
                scale: 18,
              });
            }
          }
        }
      }

      const speed = vecLen(ship.vel);
      if (speed > 0.5) {
        ship.heading = [ship.vel[0] / speed, ship.vel[1] / speed];
      }

      const last = ship.trail[ship.trail.length - 1];
      if (
        !last ||
        Math.hypot(ship.pos[0] - last[0], ship.pos[1] - last[1]) > 14
      ) {
        ship.trail.push([ship.pos[0], ship.pos[1]]);
        if (ship.trail.length > TRAIL_LENGTH) ship.trail.shift();
      }
    }

    // 2. Update projectiles & hit detection
    const survivingProjectiles: ProjectileState[] = [];
    for (const p of this.projectiles) {
      p.age += dt;
      if (p.age >= p.maxAge) continue;

      p.pos[0] += p.vel[0] * dt;
      p.pos[1] += p.vel[1] * dt;

      if (vecLen(p.pos) > ARENA_RADIUS) continue;

      // Blocked by asteroids
      let blocked = false;
      for (const st of this.structures) {
        const d = Math.hypot(p.pos[0] - st.pos[0], p.pos[1] - st.pos[1]);
        if (d <= st.radius + 3.0) {
          blocked = true;
          this.explosions.push({
            id: `exp-${this.nextId++}`,
            pos: [p.pos[0], p.pos[1]],
            team: p.team,
            age: 0,
            maxAge: 0.22,
            scale: 14,
          });
          break;
        }
      }
      if (blocked) continue;

      let hit = false;
      for (const ship of this.ships) {
        if (!ship.alive || ship.team === p.team) continue;
        const d = Math.hypot(ship.pos[0] - p.pos[0], ship.pos[1] - p.pos[1]);
        if (d <= ship.radius + 6.5) {
          hit = true;
          ship.hp = Math.max(0, ship.hp - PROJECTILE_DAMAGE);
          const owner = this.ships.find((s) => s.id === p.ownerId);
          if (owner) {
            owner.shotsHit += 1;
            owner.damageDealt += PROJECTILE_DAMAGE;
          }
          this.explosions.push({
            id: `exp-${this.nextId++}`,
            pos: [p.pos[0], p.pos[1]],
            team: p.team,
            age: 0,
            maxAge: ship.hp <= 0 ? 0.9 : 0.3,
            scale: ship.hp <= 0 ? 64 : 18,
          });

          if (ship.hp <= 0) {
            ship.alive = false;
            if (owner) owner.kills += 1;
          }
          break;
        }
      }

      if (!hit) survivingProjectiles.push(p);
    }
    this.projectiles = survivingProjectiles;

    // 3. Age visual effects
    this.explosions = this.explosions.filter((e) => {
      e.age += dt;
      return e.age < e.maxAge;
    });
    this.radioPulses = this.radioPulses.filter((r) => {
      r.age += dt;
      return r.age < r.maxAge;
    });

    // 4. Check win / timeout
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

      const livingShips = this.ships.filter((s) => s.alive);

      await Promise.all(
        livingShips.map(async (ship) => {
          const script =
            ship.team === "blue" ? this.compiledBlue : this.compiledRed;
          if (!script) return;

          const enemies: Array<Record<string, unknown>> = [];
          const allies: Array<Record<string, unknown>> = [];
          for (const other of livingShips) {
            if (other.id === ship.id) continue;
            const dist = Math.hypot(
              other.pos[0] - ship.pos[0],
              other.pos[1] - ship.pos[1],
            );
            if (dist > SENSOR_RANGE) continue;
            const occluded = this.structures.some((st) =>
              segmentHitsCircle(ship.pos, other.pos, st.pos, st.radius),
            );
            const entry = {
              id: other.id,
              name: other.name,
              pos: [other.pos[0], other.pos[1]],
              vel: [other.vel[0], other.vel[1]],
              heading: [other.heading[0], other.heading[1]],
              hp: other.hp,
              dist,
              occluded,
            };
            if (other.team === ship.team) allies.push(entry);
            else enemies.push(entry);
          }

          const sensedProjectiles: Array<Record<string, unknown>> = [];
          for (const proj of this.projectiles) {
            const dist = Math.hypot(
              proj.pos[0] - ship.pos[0],
              proj.pos[1] - ship.pos[1],
            );
            if (dist > SENSOR_RANGE * 0.7) continue;
            sensedProjectiles.push({
              pos: [proj.pos[0], proj.pos[1]],
              vel: [proj.vel[0], proj.vel[1]],
              team: proj.team,
              dist,
            });
          }

          const sensedStructures = this.structures
            .map((st) => {
              const centerDist = Math.hypot(
                st.pos[0] - ship.pos[0],
                st.pos[1] - ship.pos[1],
              );
              return {
                id: st.id,
                name: st.name,
                kind: st.kind,
                pos: [st.pos[0], st.pos[1]],
                radius: st.radius,
                dist: Math.max(0, centerDist - st.radius),
              };
            })
            .filter((st) => st.dist <= SENSOR_RANGE);

          const inbox = currentInbox[ship.team]
            .filter((m) => m.from !== ship.name)
            .map((m) => ({
              from: m.from,
              channel: m.channel,
              payload: m.payload,
              tick: m.tick,
            }));

          ship.lastSensorEnemies = enemies.length;
          ship.lastInboxCount = inbox.length;

          const stateInput = {
            tick: this.tick,
            round: this.round,
            self: {
              id: ship.id,
              name: ship.name,
              index: ship.index,
              team: ship.team,
              pos: [ship.pos[0], ship.pos[1]],
              vel: [ship.vel[0], ship.vel[1]],
              heading: [ship.heading[0], ship.heading[1]],
              hp: ship.hp,
              maxHp: ship.maxHp,
              energy: ship.energy,
              maxEnergy: ship.maxEnergy,
              cooldown: ship.cooldown,
              radius: ship.radius,
              arenaRadius: ARENA_RADIUS,
            },
            sensors: {
              enemies,
              allies,
              projectiles: sensedProjectiles,
              structures: sensedStructures,
            },
            inbox,
            memory: ship.memory,
          };

          const { output, error } = await runShipStep(script, stateInput);
          if (error) {
            ship.lastError = error;
            this.scriptErrors[ship.team] += 1;
            return;
          }
          ship.lastError = null;

          if (!output || typeof output !== "object" || Array.isArray(output)) {
            return;
          }
          const cmd = output as Record<string, unknown>;

          const thrustVec = sanitizeVec2(cmd.thrust);
          if (thrustVec) {
            ship.thrust = clampVec(thrustVec, 1);
          }

          if (cmd.memory !== undefined) {
            ship.memory = sanitizeMemory(cmd.memory);
          }

          if (
            cmd.fire &&
            ship.cooldown <= 0 &&
            ship.energy >= FIRE_ENERGY_COST
          ) {
            let aimDir: Vec2 = ship.heading;
            if (typeof cmd.fire === "object" && cmd.fire !== null) {
              const customAim = sanitizeVec2(
                (cmd.fire as Record<string, unknown>).aim,
              );
              if (customAim && vecLen(customAim) > 0.001) {
                aimDir = vecNorm(customAim);
              }
            }
            ship.energy -= FIRE_ENERGY_COST;
            ship.cooldown = FIRE_COOLDOWN;
            ship.shotsFired += 1;
            ship.heading = aimDir;

            this.projectiles.push({
              id: `proj-${this.nextId++}`,
              ownerId: ship.id,
              team: ship.team,
              pos: [
                ship.pos[0] + aimDir[0] * (ship.radius + 4),
                ship.pos[1] + aimDir[1] * (ship.radius + 4),
              ],
              vel: [
                aimDir[0] * PROJECTILE_SPEED + ship.vel[0] * 0.25,
                aimDir[1] * PROJECTILE_SPEED + ship.vel[1] * 0.25,
              ],
              age: 0,
              maxAge: PROJECTILE_MAX_AGE,
            });
          }

          if (
            cmd.transmit &&
            typeof cmd.transmit === "object" &&
            !Array.isArray(cmd.transmit) &&
            ship.energy >= TX_ENERGY_COST
          ) {
            const txObj = cmd.transmit as Record<string, unknown>;
            const channel =
              typeof txObj.channel === "string" && txObj.channel.trim()
                ? txObj.channel.trim().slice(0, 24)
                : "broadcast";
            const payload = sanitizePayload(txObj.payload);
            ship.energy -= TX_ENERGY_COST;
            ship.transmissionsSent += 1;
            ship.lastTxChannel = channel;

            const msg: TransmissionMessage = {
              id: `tx-${this.nextId++}`,
              from: ship.name,
              team: ship.team,
              channel,
              payload,
              tick: this.tick,
              origin: [ship.pos[0], ship.pos[1]],
              createdAt: this.elapsed,
            };

            this.inboxByTeam[ship.team].push(msg);
            this.recentTransmissions.unshift(msg);
            if (this.recentTransmissions.length > 40) {
              this.recentTransmissions.pop();
            }

            this.radioPulses.push({
              id: `pulse-${this.nextId++}`,
              pos: [ship.pos[0], ship.pos[1]],
              team: ship.team,
              channel,
              age: 0,
              maxAge: 0.75,
            });
          }
        }),
      );
    } finally {
      this.aiBusy = false;
    }
  }

  getTeamTelemetry(team: TeamId): TeamTelemetry {
    const teamShips = this.ships.filter((s) => s.team === team);
    return {
      team,
      alive: teamShips.filter((s) => s.alive).length,
      total: teamShips.length,
      totalHp: Math.round(teamShips.reduce((acc, s) => acc + s.hp, 0)),
      damageDealt: Math.round(
        teamShips.reduce((acc, s) => acc + s.damageDealt, 0),
      ),
      shotsFired: teamShips.reduce((acc, s) => acc + s.shotsFired, 0),
      shotsHit: teamShips.reduce((acc, s) => acc + s.shotsHit, 0),
      transmissionsSent: teamShips.reduce(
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
    if (blue.alive !== red.alive) {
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
