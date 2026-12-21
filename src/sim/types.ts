export type TeamId = "blue" | "red";
export type UnitRole = "combatant" | "drone";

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

export interface ArenaStructure {
  readonly id: string;
  readonly name: string;
  readonly kind: "building" | "wall" | "crate";
  readonly pos: Vec2; // center [cx, cy] on Earth ground plane
  readonly w: number;
  readonly h: number;
  readonly height: number; // 3D vertical height (drones fly over low cover)
  readonly radius: number;
}

export interface ShipState {
  id: string;
  name: string;
  index: number;
  team: TeamId;
  role: UnitRole;
  altitude: number; // 0 for ground combatants, ~52 for FPV suicide drones
  pos: Vec2;
  vel: Vec2;
  heading: Vec2;
  thrust: Vec2;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  cooldown: number;
  alive: boolean;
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
  transmissionsSent: number;
}

export interface ProjectileState {
  id: string;
  ownerId: string;
  team: TeamId;
  pos: Vec2;
  vel: Vec2;
  altitude: number;
  age: number;
  maxAge: number;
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
  total: number;
  totalHp: number;
  damageDealt: number;
  shotsFired: number;
  shotsHit: number;
  transmissionsSent: number;
  scriptErrors: number;
}

export interface BattleSummary {
  round: number;
  winner: TeamId | "draw";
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
  round: number;
  elapsed: number;
  duration: number;
  tick: number;
  arenaRadius: number;
  sensorRange: number;
  structures: ArenaStructure[];
  ships: ShipState[];
  projectiles: ProjectileState[];
  explosions: ExplosionEffect[];
  radioPulses: RadioPulseEffect[];
  recentTransmissions: TransmissionMessage[];
  blueStats: TeamTelemetry;
  redStats: TeamTelemetry;
  summary: BattleSummary | null;
}
