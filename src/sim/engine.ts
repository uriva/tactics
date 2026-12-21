import {
  compileShipScript,
  runShipStep,
  type CompiledShipScript,
} from "../safescript/engine.ts";
import type {
  BattleSnapshot,
  BattleSummary,
  ExplosionEffect,
  ProjectileState,
  RadioPulseEffect,
  ShipState,
  TeamId,
  TeamTelemetry,
  TransmissionMessage,
  Vec3,
} from "./types.ts";

export const ARENA_RADIUS = 160;
export const SENSOR_RANGE = 140;
export const SHIPS_PER_TEAM = 5;
export const ROUND_DURATION_SEC = 75;
export const AI_TICK_INTERVAL = 0.1; // 10 Hz SafeScript evaluation

const MAX_SPEED = 48;
const MAX_ACCEL = 58;
const DRAG = 0.42;
const SHIP_RADIUS = 3.2;
const SHIP_MAX_HP = 100;
const SHIP_MAX_ENERGY = 100;
const ENERGY_REGEN = 28;
const FIRE_ENERGY_COST = 16;
const FIRE_COOLDOWN = 0.42;
const TX_ENERGY_COST = 2;
const PROJECTILE_SPEED = 148;
const PROJECTILE_DAMAGE = 14;
const PROJECTILE_MAX_AGE = 1.35;
const TRAIL_LENGTH = 18;

const vecLen = (v: Vec3): number => Math.hypot(v[0], v[1], v[2]);

const vecNorm = (v: Vec3): Vec3 => {
  const d = vecLen(v);
  if (d < 1e-5) return [0, 0, 0];
  return [v[0] / d, v[1] / d, v[2] / d];
};

const clampVec = (v: Vec3, maxLen: number): Vec3 => {
  const d = vecLen(v);
  if (d <= maxLen || d < 1e-5) return [v[0], v[1], v[2]];
  const s = maxLen / d;
  return [v[0] * s, v[1] * s, v[2] * s];
};

const sanitizeVec3 = (raw: unknown): Vec3 | null => {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  const z = Number(raw[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return null;
  }
  return [x, y, z];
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

function spawnTeamShips(team: TeamId): ShipState[] {
  const sign = team === "blue" ? -1 : 1;
  const prefix = team === "blue" ? "Alpha" : "Omega";
  const offsets: Vec3[] = [
    [0, 0, 0],
    [0, 26, 22],
    [0, -26, 22],
    [0, 22, -26],
    [0, -22, -26],
  ];

  return offsets.map((off, index) => {
    const pos: Vec3 = [sign * 92 + off[0], off[1], off[2]];
    const heading: Vec3 = [-sign, 0, 0];
    return {
      id: `${team}-${index + 1}`,
      name: `${prefix}-${index + 1}`,
      index,
      team,
      pos,
      vel: [-sign * 8, 0, 0],
      heading,
      thrust: [0, 0, 0],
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

  /**
   * Advance physics by `dt` seconds (clamped for stability) and trigger
   * SafeScript AI ticks at 10 Hz.
   */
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
      ship.vel[2] += accel[2] * MAX_ACCEL * dt;

      // Subtle inertial damping for crisp 3D dogfighting
      const damping = Math.exp(-DRAG * dt);
      ship.vel[0] *= damping;
      ship.vel[1] *= damping;
      ship.vel[2] *= damping;

      ship.vel = clampVec(ship.vel, MAX_SPEED);
      ship.pos[0] += ship.vel[0] * dt;
      ship.pos[1] += ship.vel[1] * dt;
      ship.pos[2] += ship.vel[2] * dt;

      // Spherical container boundary rebound
      const distFromOrigin = vecLen(ship.pos);
      const maxR = ARENA_RADIUS - ship.radius;
      if (distFromOrigin > maxR) {
        const n: Vec3 = [
          ship.pos[0] / distFromOrigin,
          ship.pos[1] / distFromOrigin,
          ship.pos[2] / distFromOrigin,
        ];
        ship.pos = [n[0] * maxR, n[1] * maxR, n[2] * maxR];
        const radialVel =
          ship.vel[0] * n[0] + ship.vel[1] * n[1] + ship.vel[2] * n[2];
        if (radialVel > 0) {
          const bounce = 1.55 * radialVel;
          ship.vel[0] -= bounce * n[0];
          ship.vel[1] -= bounce * n[1];
          ship.vel[2] -= bounce * n[2];
        }
      }

      const speed = vecLen(ship.vel);
      if (speed > 0.5) {
        ship.heading = [
          ship.vel[0] / speed,
          ship.vel[1] / speed,
          ship.vel[2] / speed,
        ];
      }

      if (this.tick % 1 === 0) {
        const last = ship.trail[ship.trail.length - 1];
        if (
          !last ||
          Math.hypot(
            ship.pos[0] - last[0],
            ship.pos[1] - last[1],
            ship.pos[2] - last[2],
          ) > 2.2
        ) {
          ship.trail.push([ship.pos[0], ship.pos[1], ship.pos[2]]);
          if (ship.trail.length > TRAIL_LENGTH) ship.trail.shift();
        }
      }
    }

    // 2. Update projectiles & hit detection
    const survivingProjectiles: ProjectileState[] = [];
    for (const p of this.projectiles) {
      p.age += dt;
      if (p.age >= p.maxAge) continue;

      p.pos[0] += p.vel[0] * dt;
      p.pos[1] += p.vel[1] * dt;
      p.pos[2] += p.vel[2] * dt;

      if (vecLen(p.pos) > ARENA_RADIUS) continue;

      let hit = false;
      for (const ship of this.ships) {
        if (!ship.alive || ship.team === p.team) continue;
        const d = Math.hypot(
          ship.pos[0] - p.pos[0],
          ship.pos[1] - p.pos[1],
          ship.pos[2] - p.pos[2],
        );
        if (d <= ship.radius + 1.8) {
          hit = true;
          ship.hp = Math.max(0, ship.hp - PROJECTILE_DAMAGE);
          const owner = this.ships.find((s) => s.id === p.ownerId);
          if (owner) {
            owner.shotsHit += 1;
            owner.damageDealt += PROJECTILE_DAMAGE;
          }
          this.explosions.push({
            id: `exp-${this.nextId++}`,
            pos: [p.pos[0], p.pos[1], p.pos[2]],
            team: p.team,
            age: 0,
            maxAge: ship.hp <= 0 ? 0.85 : 0.28,
            scale: ship.hp <= 0 ? 14 : 4.2,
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

    // 4. Check win / timeout condition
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

  /**
   * Synchronous-friendly async tick for headless testing or real-time browser loop.
   */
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

        // Build sensor snapshot within SENSOR_RANGE
        const enemies: Array<Record<string, unknown>> = [];
        const allies: Array<Record<string, unknown>> = [];
        for (const other of livingShips) {
          if (other.id === ship.id) continue;
          const dist = Math.hypot(
            other.pos[0] - ship.pos[0],
            other.pos[1] - ship.pos[1],
            other.pos[2] - ship.pos[2],
          );
          if (dist > SENSOR_RANGE) continue;
          const entry = {
            id: other.id,
            name: other.name,
            pos: [other.pos[0], other.pos[1], other.pos[2]],
            vel: [other.vel[0], other.vel[1], other.vel[2]],
            heading: [other.heading[0], other.heading[1], other.heading[2]],
            hp: other.hp,
            dist,
          };
          if (other.team === ship.team) allies.push(entry);
          else enemies.push(entry);
        }

        const sensedProjectiles: Array<Record<string, unknown>> = [];
        for (const proj of this.projectiles) {
          const dist = Math.hypot(
            proj.pos[0] - ship.pos[0],
            proj.pos[1] - ship.pos[1],
            proj.pos[2] - ship.pos[2],
          );
          if (dist > SENSOR_RANGE * 0.75) continue;
          sensedProjectiles.push({
            pos: [proj.pos[0], proj.pos[1], proj.pos[2]],
            vel: [proj.vel[0], proj.vel[1], proj.vel[2]],
            team: proj.team,
            dist,
          });
        }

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
            pos: [ship.pos[0], ship.pos[1], ship.pos[2]],
            vel: [ship.vel[0], ship.vel[1], ship.vel[2]],
            heading: [ship.heading[0], ship.heading[1], ship.heading[2]],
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

        // Apply thrust
        const thrustVec = sanitizeVec3(cmd.thrust);
        if (thrustVec) {
          ship.thrust = clampVec(thrustVec, 1);
        }

        // Persist optional memory
        if (cmd.memory !== undefined) {
          ship.memory = sanitizeMemory(cmd.memory);
        }

        // Fire plasma bolt
        if (
          cmd.fire &&
          ship.cooldown <= 0 &&
          ship.energy >= FIRE_ENERGY_COST
        ) {
          let aimDir: Vec3 = ship.heading;
          if (typeof cmd.fire === "object" && cmd.fire !== null) {
            const customAim = sanitizeVec3(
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
              ship.pos[0] + aimDir[0] * (ship.radius + 1.5),
              ship.pos[1] + aimDir[1] * (ship.radius + 1.5),
              ship.pos[2] + aimDir[2] * (ship.radius + 1.5),
            ],
            vel: [
              aimDir[0] * PROJECTILE_SPEED + ship.vel[0] * 0.25,
              aimDir[1] * PROJECTILE_SPEED + ship.vel[1] * 0.25,
              aimDir[2] * PROJECTILE_SPEED + ship.vel[2] * 0.25,
            ],
            age: 0,
            maxAge: PROJECTILE_MAX_AGE,
          });
        }

        // Radio transmission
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
            origin: [ship.pos[0], ship.pos[1], ship.pos[2]],
            createdAt: this.elapsed,
          };

          this.inboxByTeam[ship.team].push(msg);
          this.recentTransmissions.unshift(msg);
          if (this.recentTransmissions.length > 40) {
            this.recentTransmissions.pop();
          }

          this.radioPulses.push({
            id: `pulse-${this.nextId++}`,
            pos: [ship.pos[0], ship.pos[1], ship.pos[2]],
            team: ship.team,
            channel,
            age: 0,
            maxAge: 0.7,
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
