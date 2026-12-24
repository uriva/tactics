import type { MapId } from "./maps.ts";

export type TeamId = "blue" | "red";
export type EraId = "modern" | "medieval" | "space";
export type UnitRole = "combatant" | "drone" | "tank" | "truck";
export type UnitClass =
  | "trooper"
  | "at_trooper"
  | "drone"
  | "tank"
  | "truck"
  | "knight"
  | "archer"
  | "cavalry"
  | "catapult"
  | "hawk"
  | "fighter"
  | "bomber"
  | "cruiser"
  | "frigate";

export type Vec2 = [number, number];

export interface TransmissionMessage {
  readonly id: string;
  readonly from: string;
  readonly team: TeamId;
  readonly channel: string;
  readonly payload: unknown;
  readonly tick: number;
  readonly origin: Vec2;
  readonly createdAt: number;
}

export interface BuildingOpening {
  readonly side: "north" | "south" | "east" | "west";
  readonly offset: number; // offset along the wall from center
  readonly width: number;
}

export interface BuildingStair {
  readonly pos: Vec2; // world [cx, cy] center of stairwell
  readonly radius: number;
  readonly fromFloor: number;
  readonly toFloor: number;
}

export interface TerrainFeature {
  readonly id: string;
  readonly cx: number;
  readonly cy: number;
  readonly w: number;
  readonly h: number;
  readonly elevation: number; // positive = plateau/high ground, negative = sunken pit/underpass
  readonly blend: number; // smooth ramp/edge transition width
  readonly rampDir?: "north" | "south" | "east" | "west";
}

export interface ArenaTree {
  readonly id: string;
  readonly pos: Vec2;
  readonly radius: number;
  readonly height: number;
  readonly baseAlt: number;
  readonly style: "oak" | "cypress" | "pine" | "olive" | "palm";
  readonly scale: number;
}

export interface ArenaStreetlight {
  readonly id: string;
  readonly pos: Vec2;
  readonly radius: number;
  readonly height: number;
  readonly baseAlt: number;
  readonly rotY: number;
}

export interface WallBreach {
  readonly side: "north" | "south" | "east" | "west";
  readonly offset: number;
  readonly width: number;
  readonly floor: number;
}

export interface ArenaStructure {
  readonly id: string;
  readonly name: string;
  readonly kind: "building" | "wall" | "crate";
  readonly pos: Vec2; // center [cx, cy] on Earth ground plane
  readonly w: number;
  readonly h: number;
  height: number; // 3D vertical height above baseAlt (drops when collapsed into rubble)
  readonly baseAlt?: number; // local ground elevation under this structure
  readonly radius: number;
  // Multi-floor enterable building metadata (present when kind === "building")
  readonly floors?: number;
  readonly floorHeight?: number;
  readonly wallThickness?: number;
  readonly doors?: readonly BuildingOpening[];
  readonly stairs?: readonly BuildingStair[];
  hp?: number;
  maxHp?: number;
  collapsed?: boolean;
  breaches?: WallBreach[];
}

export interface ShipState {
  id: string;
  name: string;
  index: number;
  team: TeamId;
  role: UnitRole;
  unitClass?: UnitClass;
  altitude: number; // 0 for ground combatants outside, floor * floorHeight inside, ~54+ for FPV drones
  floor: number; // 0 = ground, 1 = 2nd floor, 2 = 3rd floor/rooftop
  buildingId: string | null; // id of building unit is currently inside, or null
  stairCooldown: number;
  pos: Vec2;
  vel: Vec2;
  vz: number;
  heading: Vec2;
  thrust: Vec2;
  climbThrust: number;
  targetAltitude: number | null;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  ammo: number;
  maxAmmo: number;
  reserveAmmo: number;
  reloadTimer: number;
  stamina: number;
  maxStamina: number;
  sprinting: boolean;
  sprintExhausted: boolean;
  crouching: boolean;
  grenades: number;
  grenadeCooldown: number;
  rockets: number;
  rocketCooldown: number;
  cooldown: number;
  alive: boolean;
  detonated?: boolean;
  mountedInId?: string | null;
  passengers?: string[];
  mountMode?: boolean;
  steerAngle?: number;
  radius: number;
  memory: Record<string, unknown>;
  trail: Vec2[];
  lastError: string | null;
  lastSensorEnemies: number;
  lastInboxCount: number;
  lastTxChannel: string | null;
  kills: number;
  damageDealt: number;
  shotsFired: number;
  shotsHit: number;
  grenadesThrown: number;
  transmissionsSent: number;
  turretHeading?: Vec2; // tanks only: independent world-space turret & 120mm cannon heading
  turretAim?: Vec2; // tanks only: target aim vector the turret is slewing toward
  killedByBlast?: boolean; // true when killed by grenade, tank shell, AT rocket, or suicide drone blast
  blastImpulse?: [number, number, number]; // [vx, vy, vz] outward blast/bumper launch vector for ragdoll/obliteration VFX
  deathStyle?: "normal" | "blast" | "launch" | "squashed"; // controls visual death physics (collapse, blow up, bumper launch/bounce, or squashed flat)
}

export interface ProjectileState {
  id: string;
  ownerId: string;
  team: TeamId;
  kind?: "bullet" | "rocket" | "shell" | "arrow" | "boulder" | "laser" | "torpedo";
  damage?: number;
  blastRadius?: number;
  pos: Vec2;
  vel: Vec2;
  altitude: number;
  vz: number;
  age: number;
  maxAge: number;
}

export interface GrenadeState {
  id: string;
  ownerId: string;
  team: TeamId;
  pos: Vec2;
  vel: Vec2;
  altitude: number;
  vz: number;
  age: number;
  fuse: number;
}

export interface ExplosionEffect {
  id: string;
  pos: Vec2;
  altitude: number;
  team: TeamId;
  age: number;
  maxAge: number;
  scale: number;
  isBlast?: boolean;
}

export interface RadioPulseEffect {
  id: string;
  pos: Vec2;
  team: TeamId;
  channel: string;
  age: number;
  maxAge: number;
}

export interface TeamTelemetry {
  team: TeamId;
  alive: number;
  combatantsAlive: number;
  dronesAlive: number;
  tanksAlive: number;
  trucksAlive: number;
  total: number;
  totalHp: number;
  damageDealt: number;
  shotsFired: number;
  shotsHit: number;
  grenadesThrown: number;
  transmissionsSent: number;
  scriptErrors: number;
}

export interface BattleSummary {
  round: number;
  winner: TeamId | "draw";
  stalemate?: boolean;
  durationSec: number;
  ticks: number;
  blue: TeamTelemetry;
  red: TeamTelemetry;
  sampleTransmissions: Array<{
    from: string;
    team: TeamId;
    channel: string;
    payload: unknown;
    tick: number;
  }>;
}

export interface BattleSnapshot {
  status: "idle" | "running" | "paused" | "finished";
  era: EraId;
  mapId: MapId;
  round: number;
  elapsed: number;
  duration: number;
  tick: number;
  arenaRadius: number;
  sensorRange: number;
  terrainFeatures: TerrainFeature[];
  structures: ArenaStructure[];
  trees: ArenaTree[];
  streetlights: ArenaStreetlight[];
  ships: ShipState[];
  projectiles: ProjectileState[];
  grenades: GrenadeState[];
  explosions: ExplosionEffect[];
  radioPulses: RadioPulseEffect[];
  recentTransmissions: TransmissionMessage[];
  blueStats: TeamTelemetry;
  redStats: TeamTelemetry;
  summary: BattleSummary | null;
}
