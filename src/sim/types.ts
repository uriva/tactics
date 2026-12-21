export type TeamId = "blue" | "red";

export type Vec3 = [number, number, number];

export interface TransmissionMessage {
  readonly id: string;
  readonly from: string;
  readonly team: TeamId;
  readonly channel: string;
  readonly payload: unknown;
  readonly tick: number;
  readonly origin: Vec3;
  readonly createdAt: number;
}

export interface ShipState {
  id: string;
  name: string;
  index: number;
  team: TeamId;
  pos: Vec3;
  vel: Vec3;
  heading: Vec3;
  thrust: Vec3;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  cooldown: number;
  alive: boolean;
  radius: number;
  memory: Record<string, unknown>;
  trail: Vec3[];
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
  pos: Vec3;
  vel: Vec3;
  age: number;
  maxAge: number;
}

export interface ExplosionEffect {
  id: string;
  pos: Vec3;
  team: TeamId;
  age: number;
  maxAge: number;
  scale: number;
}

export interface RadioPulseEffect {
  id: string;
  pos: Vec3;
  team: TeamId;
  channel: string;
  age: number;
  maxAge: number;
}

export interface TeamTelemetry {
  team: TeamId;
  alive: number;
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

export interface ArenaStructure {
  readonly id: string;
  readonly name: string;
  readonly kind: "asteroid";
  readonly pos: Vec3;
  readonly radius: number;
  readonly seed: number;
}

export interface BattleSnapshot {
  status: "idle" | "running" | "paused" | "finished";
  round: number;
  elapsed: number;
  duration: number;
  tick: number;
  arenaRadius: number;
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
