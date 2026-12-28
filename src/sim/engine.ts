import {
  compileShipScript,
  runShipStep,
  type CompiledShipScript,
} from "../safescript/engine.ts";
import {
  MAP_PRESETS,
  createNamedMapStructures,
  createNamedMapTerrain,
  createRandomTerrainFeatures,
  sampleTerrainHeight,
  type MapId,
} from "./maps.ts";
export { MAP_PRESETS, sampleTerrainHeight, type MapId };
import type {
  ArenaStreetlight,
  ArenaStructure,
  ArenaTree,
  BattleSnapshot,
  BattleSummary,
  BuildingOpening,
  BuildingStair,
  EraId,
  ExplosionEffect,
  GrenadeState,
  ProjectileState,
  RadioPulseEffect,
  ShipState,
  TeamId,
  TeamTelemetry,
  TerrainFeature,
  TransmissionMessage,
  UnitClass,
  Vec2,
} from "./types.ts";
export type { EraId, UnitClass };

export const ARENA_RADIUS = 4920; // 2x linear scale (4x area) for combined-arms tank & truck combat
export const SENSOR_RANGE = 2600;
export const COMBATANTS_PER_TEAM = 15;
export const DRONES_PER_TEAM = 9;
export const TANKS_PER_TEAM = 1;
export const TRUCKS_PER_TEAM = 2;
export const ROUND_DURATION_SEC = 180;
export const AI_TICK_INTERVAL = 0.1; // 10 Hz SafeScript evaluation
const STALEMATE_MIN_ELAPSED_SEC = 25;
const STALEMATE_NO_ACTION_SEC = 20; // end if no shots/grenades/damage for 20s
const STALEMATE_CAMPING_SEC = 14; // end even sooner if no damage for 14s and units barely moving

// Building & multi-floor constants (1m ≈ 19.4u; combatant height ≈ 35u)
export const FLOOR_HEIGHT = 56;
export const BUILDING_WALL_THICKNESS = 14;
export const DOOR_WIDTH = 68;
export const STAIR_RADIUS = 38;
const STAIR_COOLDOWN = 0.85;
const CLIMB_SPEED = 200;

// Combatant (infantry) constants
const INFANTRY_MAX_SPEED = 142;
const INFANTRY_MAX_ACCEL = 420;
const INFANTRY_DRAG = 2.8;
const INFANTRY_RADIUS = 16;
const INFANTRY_MAX_HP = 100;
const INFANTRY_EYE_HEIGHT = 24;
const INFANTRY_CROUCH_EYE_HEIGHT = 15;
export const INFANTRY_MAX_STAMINA = 100;
const SPRINT_SPEED_MULT = 1.55;
const SPRINT_ACCEL_MULT = 1.45;
const CROUCH_SPEED_MULT = 0.48;
const CROUCH_ACCEL_MULT = 0.65;
const CROUCH_AIM_SPREAD_MULT = 0.42; // >2x tighter rifle accuracy while crouched
const STAMINA_DRAIN_RATE = 32; // ~3.1s continuous sprint
const STAMINA_REGEN_RATE = 18;
const STAMINA_RECOVER_THRESHOLD = 25;

// Limited ammo, frag grenades & anti-tank rockets (1 in 5 combatants carries 3 AT rockets)
export const MAG_SIZE = 20;
export const RESERVE_AMMO = 100;
export const RELOAD_DURATION = 1.6;
export const GRENADES_PER_COMBATANT = 2;
export const ROCKETS_PER_AT_SOLDIER = 3;
const ROCKET_COOLDOWN = 2.8;
const ROCKET_SPEED = 780;
const ROCKET_DAMAGE = 260;
const ROCKET_BLAST_RADIUS = 115;
const ROCKET_MAX_AGE = 3.8;
const GRENADE_COOLDOWN = 2.0;
const GRENADE_MAX_RANGE = 440;
const GRENADE_FUSE = 1.4;
const GRENADE_GRAVITY = 380;
const GRENADE_BLAST_RADIUS = 115;
const GRENADE_BLAST_DAMAGE = 68;

// Main Battle Tank constants (1 per side — heavy 60-ton armor with realistic tracked acceleration & braking)
const TANK_MAX_SPEED = 112;
const TANK_MAX_ACCEL = 85;
const TANK_BRAKE_DECEL = 115;
const TANK_DRAG = 0.45;
const TANK_RADIUS = 58;
const TANK_HALF_LEN = 112; // asymmetric OBB (shifted +20u forward) covers rear hull (-92u) to 120mm cannon muzzle (+132u)!
const TANK_FWD_OFFSET = 20;
const TANK_HALF_W = 42; // matches 3D tracks + armored skirts extent
const TANK_MAX_HP = 800;
const TANK_AMMO = 8; // realistic limited 120mm ready-rack shells
const TANK_RELOAD_TIME = 5.5; // realistic 5.5s breech reload after every 120mm shot
const TANK_FIRE_COOLDOWN = 0.6;
const TANK_SHELL_SPEED = 980;
const TANK_SHELL_GRAVITY = 420;
const TANK_SHELL_DAMAGE = 520; // devastating 120mm shell: 1-shots trucks & personnel, 2-shots enemy tanks
const TANK_SHELL_BLAST_RADIUS = 185;
const TANK_SHELL_MAX_AGE = 5.0;

// Fast Military Troop Transport Truck constants (2 per side — unarmed fast transport, 5-soldier capacity)
const TRUCK_MAX_SPEED = 320;
const TRUCK_MAX_ACCEL = 260;
const TRUCK_BRAKE_DECEL = 265;
const TRUCK_COAST_DECEL = 85;
const TRUCK_DRAG = 0.48;
const TRUCK_RADIUS = 44;
const TRUCK_HALF_LEN = 82; // matches 3D cab + front bullbar bumper & rear bed extent
const TRUCK_HALF_W = 32; // matches 3D 6x6 chassis + tires extent
const TRUCK_MAX_HP = 280;
export const TRUCK_CAPACITY = 5;
const TRUCK_MOUNT_RANGE = 125;
const TRUCK_MOUNT_MAX_SPEED = 22;
const VEHICLE_CRUSH_MIN_SPEED = 45;

// Suicide Drone (FPV loitering munition) constants — high-speed 3D flight!
const DRONE_ALTITUDE = 54; // default cruise altitude (flies over walls & crates)
export const DRONE_MIN_ALTITUDE = 18;
export const DRONE_MAX_ALTITUDE = 240; // can soar over 3-story rooftops (168u) and dive-bomb!
const DRONE_MAX_SPEED = 520; // realistic high-speed FPV quadcopter (~130 km/h, much faster than trucks)
const DRONE_MAX_ACCEL = 1150;
const DRONE_DRAG = 1.85;
const DRONE_MAX_VZ = 380;
const DRONE_MAX_VACCEL = 1050;
const DRONE_VDRAG = 2.4;
const DRONE_RADIUS = 14;
const DRONE_MAX_HP = 55;
const DRONE_DETONATE_TRIGGER = 56;
const DRONE_BLAST_RADIUS = 155;
const DRONE_BLAST_DAMAGE = 165; // lethal RPG/PG-7V warhead: reliably kills nearby personnel!

const UNIT_MAX_ENERGY = 100;
const ENERGY_REGEN = 32;
const FIRE_ENERGY_COST = 10;
const FIRE_COOLDOWN = 0.28;
const TX_ENERGY_COST = 1;
const BULLET_SPEED = 1100;
const BULLET_DAMAGE = 15;
const BULLET_MAX_AGE = 4.6; // carries across the 2x combined-arms battlefield
const BASE_AIM_SPREAD_RAD = 0.024; // ~1.4 deg natural rifle dispersion (accuracy degrades naturally with distance)
const MOVE_AIM_SPREAD_RAD = 0.036; // extra spread while moving
const SPRINT_AIM_SPREAD_RAD = 0.075; // heavy spread while sprinting
const TRAIL_LENGTH = 16;

interface Rect2D {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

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
  extra?: {
    baseAlt?: number;
    floors?: number;
    floorHeight?: number;
    wallThickness?: number;
    doors?: BuildingOpening[];
    stairs?: BuildingStair[];
  },
): ArenaStructure {
  return {
    id,
    name,
    kind,
    pos: [Math.round(cx), Math.round(cy)],
    w: Math.round(w),
    h: Math.round(h),
    height: Math.round(height),
    radius: Math.round(Math.hypot(w / 2, h / 2)),
    ...extra,
  };
}

function makeBuilding(
  id: string,
  name: string,
  cx: number,
  cy: number,
  w: number,
  h: number,
  floors: number,
  baseAlt = 0,
): ArenaStructure {
  const height = floors * FLOOR_HEIGHT;
  const doors: BuildingOpening[] = [
    { side: "north", offset: 0, width: DOOR_WIDTH },
    { side: "south", offset: 0, width: DOOR_WIDTH },
    { side: "east", offset: 0, width: DOOR_WIDTH },
    { side: "west", offset: 0, width: DOOR_WIDTH },
  ];

  // Interior stairwells placed clear of exterior walls & center doorways
  const insetX = Math.max(48, w / 2 - 58);
  const insetY = Math.max(44, h / 2 - 52);
  const stairs: BuildingStair[] = [];

  if (floors >= 2) {
    // Two opposite corner stairwells between Floor 0 and Floor 1
    stairs.push({
      pos: [Math.round(cx - insetX), Math.round(cy - insetY)],
      radius: STAIR_RADIUS,
      fromFloor: 0,
      toFloor: 1,
    });
    stairs.push({
      pos: [Math.round(cx + insetX), Math.round(cy + insetY)],
      radius: STAIR_RADIUS,
      fromFloor: 0,
      toFloor: 1,
    });
  }
  if (floors >= 3) {
    // Opposite corners for Floor 1 -> Floor 2 (rooftop)
    stairs.push({
      pos: [Math.round(cx + insetX), Math.round(cy - insetY)],
      radius: STAIR_RADIUS,
      fromFloor: 1,
      toFloor: 2,
    });
    stairs.push({
      pos: [Math.round(cx - insetX), Math.round(cy + insetY)],
      radius: STAIR_RADIUS,
      fromFloor: 1,
      toFloor: 2,
    });
  }

  return makeStruct(id, name, "building", cx, cy, w, h, height, {
    baseAlt: Math.round(baseAlt),
    floors,
    floorHeight: FLOOR_HEIGHT,
    wallThickness: BUILDING_WALL_THICKNESS,
    doors,
    stairs,
  });
}

function rectsOverlapWithGap(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  gap: number,
): boolean {
  return (
    Math.abs(ax - bx) < (aw + bw) / 2 + gap &&
    Math.abs(ay - by) < (ah + bh) / 2 + gap
  );
}

function rectInsideArena(cx: number, cy: number, w: number, h: number, margin: number): boolean {
  const maxX = Math.abs(cx) + w / 2;
  const maxY = Math.abs(cy) + h / 2;
  return Math.hypot(maxX, maxY) <= ARENA_RADIUS - margin;
}

function rectClearOfRoads(
  cx: number,
  cy: number,
  w: number,
  h: number,
  kind: ArenaStructure["kind"],
): boolean {
  // Keep random buildings & cover cleanly off the E-W (y=0) & N-S (x=0) avenues and inside the perimeter ring road
  const roadHalfW = 104;
  const pad = kind === "building" ? 36 : 18;
  const overlapsEW = Math.abs(cy) < roadHalfW + h / 2 + pad;
  const overlapsNS = Math.abs(cx) < roadHalfW + w / 2 + pad;
  if (overlapsEW || overlapsNS) return false;
  // Also stay inside the inner edge of the perimeter ring road
  const maxCornerR = Math.hypot(Math.abs(cx) + w / 2, Math.abs(cy) + h / 2);
  if (maxCornerR > ARENA_RADIUS - 270) return false;
  return true;
}

function rectClearOfSpawns(
  cx: number,
  cy: number,
  w: number,
  h: number,
  spawns: readonly ShipState[],
  clearance: number,
): boolean {
  const halfW = w / 2;
  const halfH = h / 2;
  for (const unit of spawns) {
    const dx = Math.max(Math.abs(unit.pos[0] - cx) - halfW, 0);
    const dy = Math.max(Math.abs(unit.pos[1] - cy) - halfH, 0);
    if (Math.hypot(dx, dy) < clearance) return false;
  }
  return true;
}

interface StructurePairSpec {
  idA: string;
  nameA: string;
  idB: string;
  nameB: string;
  kind: ArenaStructure["kind"];
  w: number;
  h: number;
  height: number;
  floors?: number;
  minRadius: number;
  maxRadius: number;
}

const PAIR_SPECS: readonly StructurePairSpec[] = [
  // Realistic multi-story enterable tactical buildings (4x 3-story + 4x 2-story)
  {
    idA: "b-tower-1a",
    nameA: "North Operations Block",
    idB: "b-tower-1b",
    nameB: "South Operations Block",
    kind: "building",
    w: 340,
    h: 230,
    height: 3 * FLOOR_HEIGHT,
    floors: 3,
    minRadius: 240,
    maxRadius: 1150,
  },
  {
    idA: "b-tower-2a",
    nameA: "West Command Tower",
    idB: "b-tower-2b",
    nameB: "East Command Tower",
    kind: "building",
    w: 320,
    h: 220,
    height: 3 * FLOOR_HEIGHT,
    floors: 3,
    minRadius: 650,
    maxRadius: 1650,
  },
  {
    idA: "b-house-1a",
    nameA: "Inner Tactical House A",
    idB: "b-house-1b",
    nameB: "Inner Tactical House B",
    kind: "building",
    w: 260,
    h: 190,
    height: 2 * FLOOR_HEIGHT,
    floors: 2,
    minRadius: 200,
    maxRadius: 1200,
  },
  {
    idA: "b-house-2a",
    nameA: "Outer Tactical House A",
    idB: "b-house-2b",
    nameB: "Outer Tactical House B",
    kind: "building",
    w: 250,
    h: 185,
    height: 2 * FLOOR_HEIGHT,
    floors: 2,
    minRadius: 750,
    maxRadius: 1850,
  },
  // Concrete blast walls (8 total)
  {
    idA: "w-barricade-1a",
    nameA: "Blast Wall Alpha",
    idB: "w-barricade-1b",
    nameB: "Blast Wall Bravo",
    kind: "wall",
    w: 38,
    h: 210,
    height: 38,
    minRadius: 160,
    maxRadius: 1200,
  },
  {
    idA: "w-barricade-2a",
    nameA: "Blast Wall Charlie",
    idB: "w-barricade-2b",
    nameB: "Blast Wall Delta",
    kind: "wall",
    w: 38,
    h: 195,
    height: 38,
    minRadius: 420,
    maxRadius: 1550,
  },
  {
    idA: "w-barricade-3a",
    nameA: "Blast Wall Echo",
    idB: "w-barricade-3b",
    nameB: "Blast Wall Foxtrot",
    kind: "wall",
    w: 38,
    h: 190,
    height: 38,
    minRadius: 750,
    maxRadius: 1900,
  },
  {
    idA: "w-barricade-4a",
    nameA: "Blast Wall Golf",
    idB: "w-barricade-4b",
    nameB: "Blast Wall Hotel",
    kind: "wall",
    w: 38,
    h: 185,
    height: 38,
    minRadius: 950,
    maxRadius: 2050,
  },
  // Realistic shipping containers & supply crates (12 total)
  {
    idA: "c-container-1a",
    nameA: "Cargo Container 1A",
    idB: "c-container-1b",
    nameB: "Cargo Container 1B",
    kind: "crate",
    w: 80,
    h: 145,
    height: 34,
    minRadius: 140,
    maxRadius: 1100,
  },
  {
    idA: "c-container-2a",
    nameA: "Cargo Container 2A",
    idB: "c-container-2b",
    nameB: "Cargo Container 2B",
    kind: "crate",
    w: 80,
    h: 140,
    height: 34,
    minRadius: 450,
    maxRadius: 1500,
  },
  {
    idA: "c-container-3a",
    nameA: "Supply Crates 3A",
    idB: "c-container-3b",
    nameB: "Supply Crates 3B",
    kind: "crate",
    w: 120,
    h: 72,
    height: 32,
    minRadius: 260,
    maxRadius: 1400,
  },
  {
    idA: "c-container-4a",
    nameA: "Supply Crates 4A",
    idB: "c-container-4b",
    nameB: "Supply Crates 4B",
    kind: "crate",
    w: 120,
    h: 72,
    height: 32,
    minRadius: 700,
    maxRadius: 1850,
  },
  {
    idA: "c-container-5a",
    nameA: "Flank Crates 5A",
    idB: "c-container-5b",
    nameB: "Flank Crates 5B",
    kind: "crate",
    w: 110,
    h: 68,
    height: 32,
    minRadius: 950,
    maxRadius: 2050,
  },
  {
    idA: "c-container-6a",
    nameA: "Flank Crates 6A",
    idB: "c-container-6b",
    nameB: "Flank Crates 6B",
    kind: "crate",
    w: 110,
    h: 68,
    height: 32,
    minRadius: 1150,
    maxRadius: 2100,
  },
];

export function createCompoundStructures(
  spawns: readonly ShipState[] = [],
  rng: () => number = Math.random,
  terrainFeatures: readonly TerrainFeature[] = [],
): ArenaStructure[] {
  // Randomized fair 180-degree rotationally symmetric layout every round:
  // Every pair (A, B) is placed at (cx, cy) and (-cx, -cy) with random orientation,
  // guaranteed inside the arena, clear of spawns, and separated by navigable streets.
  const placed: ArenaStructure[] = [];

  for (const spec of PAIR_SPECS) {
    let added = false;
    const gaps = [88, 68, 52];

    for (const minGap of gaps) {
      if (added) break;
      for (let attempt = 0; attempt < 90; attempt++) {
        const swap = rng() < 0.5;
        const w = swap ? spec.h : spec.w;
        const h = swap ? spec.w : spec.h;

        const angle = rng() * Math.PI * 2;
        const r =
          (spec.minRadius + Math.sqrt(rng()) * (spec.maxRadius - spec.minRadius)) * 2;
        const cx = Math.cos(angle) * r;
        const cy = Math.sin(angle) * r;
        const bx = -cx;
        const by = -cy;

        // 1. Both A and B must fit inside the arena perimeter and sit cleanly off the road corridors
        if (
          !rectInsideArena(cx, cy, w, h, 72) ||
          !rectInsideArena(bx, by, w, h, 72) ||
          !rectClearOfRoads(cx, cy, w, h, spec.kind) ||
          !rectClearOfRoads(bx, by, w, h, spec.kind)
        ) {
          continue;
        }

        // 2. A and B must not overlap each other
        if (rectsOverlapWithGap(cx, cy, w, h, bx, by, w, h, minGap)) {
          continue;
        }

        // 3. Clear of all spawned units
        if (
          spawns.length > 0 &&
          (!rectClearOfSpawns(cx, cy, w, h, spawns, 86) ||
            !rectClearOfSpawns(bx, by, w, h, spawns, 86))
        ) {
          continue;
        }

        // 4. Clear of all previously placed structures
        let overlapsExisting = false;
        for (const existing of placed) {
          if (
            rectsOverlapWithGap(
              cx,
              cy,
              w,
              h,
              existing.pos[0],
              existing.pos[1],
              existing.w,
              existing.h,
              minGap,
            ) ||
            rectsOverlapWithGap(
              bx,
              by,
              w,
              h,
              existing.pos[0],
              existing.pos[1],
              existing.w,
              existing.h,
              minGap,
            )
          ) {
            overlapsExisting = true;
            break;
          }
        }
        if (overlapsExisting) continue;

        const altA = sampleTerrainHeight(cx, cy, terrainFeatures, ARENA_RADIUS);
        const altB = sampleTerrainHeight(bx, by, terrainFeatures, ARENA_RADIUS);
        if (spec.kind === "building") {
          const floors = spec.floors ?? 2;
          placed.push(makeBuilding(spec.idA, spec.nameA, cx, cy, w, h, floors, altA));
          placed.push(makeBuilding(spec.idB, spec.nameB, bx, by, w, h, floors, altB));
        } else {
          placed.push(
            makeStruct(spec.idA, spec.nameA, spec.kind, cx, cy, w, h, spec.height, {
              baseAlt: Math.round(altA),
            }),
          );
          placed.push(
            makeStruct(spec.idB, spec.nameB, spec.kind, bx, by, w, h, spec.height, {
              baseAlt: Math.round(altB),
            }),
          );
        }
        added = true;
        break;
      }
    }
  }

  return placed;
}

/**
 * Compute solid 2D wall segments for an enterable building on a given floor.
 * - `forSightOrBullet === false`: movement collision (doors open on floor 0; closed parapet containment on upper floors).
 * - `forSightOrBullet === true`: LOS / bullet blocking (doors open on floor 0; wide windows open on interior upper floors; open rooftop above parapet).
 */
export function getBuildingWallSegments(
  st: ArenaStructure,
  floor: number,
  forSightOrBullet: boolean,
): Rect2D[] {
  const t = st.wallThickness ?? BUILDING_WALL_THICKNESS;
  const cx = st.pos[0];
  const cy = st.pos[1];
  const w = st.w;
  const h = st.h;
  const halfW = w / 2;
  const halfH = h / 2;
  const floors = st.floors ?? 1;

  // Collapsed building has no standing walls (just a low rubble pile)
  if (st.collapsed) {
    return [];
  }

  // On the open rooftop (top floor), waist-high parapets don't block standing LOS/bullets
  if (forSightOrBullet && floor >= floors - 1 && floors >= 2) {
    return [];
  }

  const segments: Rect2D[] = [];

  // Subtract 1+ openings (doorways + blast breach holes) from a wall span [minEdge, maxEdge]
  const carveSpans = (
    minEdge: number,
    maxEdge: number,
    openings: Array<[number, number]>,
  ): Array<[number, number]> => {
    let spans: Array<[number, number]> = [[minEdge, maxEdge]];
    for (const [oMin, oMax] of openings) {
      const next: Array<[number, number]> = [];
      for (const [a, b] of spans) {
        if (oMax <= a || oMin >= b) {
          next.push([a, b]);
        } else {
          if (oMin - a > 2) next.push([a, oMin]);
          if (b - oMax > 2) next.push([oMax, b]);
        }
      }
      spans = next;
    }
    return spans;
  };

  const getBreachOpenings = (
    side: "north" | "south" | "east" | "west",
    center: number,
    minEdge: number,
    maxEdge: number,
  ): Array<[number, number]> => {
    if (!st.breaches || st.breaches.length === 0) return [];
    const out: Array<[number, number]> = [];
    for (const br of st.breaches) {
      if (br.side === side && br.floor === floor) {
        out.push([
          Math.max(minEdge, center + br.offset - br.width / 2),
          Math.min(maxEdge, center + br.offset + br.width / 2),
        ]);
      }
    }
    return out;
  };

  const addHorizontalWall = (
    side: "north" | "south",
    wallY: number,
    openWidth: number,
    openOffset = 0,
  ) => {
    const leftEdge = cx - halfW;
    const rightEdge = cx + halfW;
    const openings = getBreachOpenings(side, cx, leftEdge, rightEdge);
    if (openWidth > 0) {
      openings.push([
        Math.max(leftEdge, cx + openOffset - openWidth / 2),
        Math.min(rightEdge, cx + openOffset + openWidth / 2),
      ]);
    }
    for (const [a, b] of carveSpans(leftEdge, rightEdge, openings)) {
      segments.push({ cx: (a + b) / 2, cy: wallY, w: b - a, h: t });
    }
  };

  const addVerticalWall = (
    side: "west" | "east",
    wallX: number,
    openWidth: number,
    openOffset = 0,
  ) => {
    const topEdge = cy - halfH;
    const botEdge = cy + halfH;
    const openings = getBreachOpenings(side, cy, topEdge, botEdge);
    if (openWidth > 0) {
      openings.push([
        Math.max(topEdge, cy + openOffset - openWidth / 2),
        Math.min(botEdge, cy + openOffset + openWidth / 2),
      ]);
    }
    for (const [a, b] of carveSpans(topEdge, botEdge, openings)) {
      segments.push({ cx: wallX, cy: (a + b) / 2, w: t, h: b - a });
    }
  };

  if (floor === 0) {
    const northDoor = st.doors?.find((d) => d.side === "north");
    const southDoor = st.doors?.find((d) => d.side === "south");
    const westDoor = st.doors?.find((d) => d.side === "west");
    const eastDoor = st.doors?.find((d) => d.side === "east");

    addHorizontalWall("north", cy - halfH + t / 2, northDoor?.width ?? 0, northDoor?.offset ?? 0);
    addHorizontalWall("south", cy + halfH - t / 2, southDoor?.width ?? 0, southDoor?.offset ?? 0);
    addVerticalWall("west", cx - halfW + t / 2, westDoor?.width ?? 0, westDoor?.offset ?? 0);
    addVerticalWall("east", cx + halfW - t / 2, eastDoor?.width ?? 0, eastDoor?.offset ?? 0);
  } else if (forSightOrBullet) {
    // Upper interior floors have wide tactical window openings (middle 56% open)
    const winW = w * 0.56;
    const winH = h * 0.56;
    addHorizontalWall("north", cy - halfH + t / 2, winW, 0);
    addHorizontalWall("south", cy + halfH - t / 2, winW, 0);
    addVerticalWall("west", cx - halfW + t / 2, winH, 0);
    addVerticalWall("east", cx + halfW - t / 2, winH, 0);
  } else {
    // Upper floor movement containment (parapets / window sills keep soldiers inside unless wall is breached!)
    addHorizontalWall("north", cy - halfH + t / 2, 0);
    addHorizontalWall("south", cy + halfH - t / 2, 0);
    addVerticalWall("west", cx - halfW + t / 2, 0);
    addVerticalWall("east", cx + halfW - t / 2, 0);
  }

  return segments;
}

function pointToRectDistance(px: number, py: number, st: ArenaStructure): number {
  const halfW = st.w / 2;
  const halfH = st.h / 2;
  const dx = Math.max(Math.abs(px - st.pos[0]) - halfW, 0);
  const dy = Math.max(Math.abs(py - st.pos[1]) - halfH, 0);
  return Math.hypot(dx, dy);
}

function pointInsideRect2D(
  px: number,
  py: number,
  rect: Rect2D,
  pad = 0,
): boolean {
  return (
    Math.abs(px - rect.cx) <= rect.w / 2 + pad &&
    Math.abs(py - rect.cy) <= rect.h / 2 + pad
  );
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

function segmentRectInterval(
  a: Vec2,
  b: Vec2,
  rect: Rect2D,
): [number, number] | null {
  const minX = rect.cx - rect.w / 2;
  const maxX = rect.cx + rect.w / 2;
  const minY = rect.cy - rect.h / 2;
  const maxY = rect.cy + rect.h / 2;

  const dx = b[0] - a[0];
  const dy = b[1] - a[1];

  let t0 = 0;
  let t1 = 1;

  const p = [-dx, dx, -dy, dy];
  const q = [a[0] - minX, maxX - a[0], a[1] - minY, maxY - a[1]];

  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-8) {
      if (q[i] < 0) return null;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return null;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return null;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1 ? [t0, t1] : null;
}

function segmentBlockedByTerrain(
  a: Vec2,
  az: number,
  b: Vec2,
  bz: number,
  features: readonly TerrainFeature[],
): boolean {
  if (features.length === 0) return false;
  const dist2d = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const steps = Math.min(28, Math.max(8, Math.ceil(dist2d / 55)));
  for (let i = 1; i <= steps; i++) {
    const t = i / (steps + 1);
    const x = a[0] + (b[0] - a[0]) * t;
    const y = a[1] + (b[1] - a[1]) * t;
    const z = az + (bz - az) * t;
    if (z < sampleTerrainHeight(x, y, features, ARENA_RADIUS) + 1) {
      return true;
    }
  }
  return false;
}

export function segmentBlockedByStructure3D(
  a: Vec2,
  az: number,
  b: Vec2,
  bz: number,
  st: ArenaStructure,
): boolean {
  const outer: Rect2D = { cx: st.pos[0], cy: st.pos[1], w: st.w, h: st.h };
  const outerHit = segmentRectInterval(a, b, outer);
  if (!outerHit) return false;

  const baseAlt = st.baseAlt ?? 0;
  const relAz = az - baseAlt;
  const relBz = bz - baseAlt;

  const [t0, t1] = outerHit;
  const z0 = relAz + (relBz - relAz) * t0;
  const z1 = relAz + (relBz - relAz) * t1;
  const minZ = Math.min(z0, z1);
  const maxZ = Math.max(z0, z1);

  // If the entire segment through the footprint is above the structure or below its base, it's clear
  if (minZ > st.height || maxZ < -6) return false;

  if (st.kind !== "building") {
    // Solid wall or crate blocks if segment passes below its height
    return minZ <= st.height;
  }

  const floors = st.floors ?? 1;
  const fh = st.floorHeight ?? FLOOR_HEIGHT;

  // 1. Check horizontal floor slabs between floors (e.g. relZ = 56, 112)
  const dz = relBz - relAz;
  if (Math.abs(dz) > 1e-4) {
    for (let f = 1; f < floors; f++) {
      const slabZ = f * fh;
      const t = (slabZ - relAz) / dz;
      if (t > 0.001 && t < 0.999) {
        const hx = a[0] + (b[0] - a[0]) * t;
        const hy = a[1] + (b[1] - a[1]) * t;
        if (pointInsideRect(hx, hy, st, -2)) {
          // Stairwell openings allow LOS/fire through the stair shaft
          const inStairShaft = st.stairs?.some(
            (s) =>
              s.toFloor === f &&
              Math.hypot(hx - s.pos[0], hy - s.pos[1]) <= s.radius * 0.9,
          );
          if (!inStairShaft) return true;
        }
      }
    }
  }

  // 2. Check exterior wall segments at each floor level the segment passes through
  const minFloor = Math.max(0, Math.floor(Math.min(z0, z1) / fh));
  const maxFloor = Math.min(floors - 1, Math.floor(Math.max(z0, z1) / fh));

  for (let f = minFloor; f <= maxFloor; f++) {
    const wallSegs = getBuildingWallSegments(st, f, true);
    for (const seg of wallSegs) {
      const hit = segmentRectInterval(a, b, seg);
      if (!hit) continue;
      const hz = relAz + (relBz - relAz) * ((hit[0] + hit[1]) * 0.5);
      if (hz >= f * fh - 2 && hz <= (f + 1) * fh + 2) {
        return true;
      }
    }
  }

  return false;
}

function resolveCircleRect2DCollision(
  pos: Vec2,
  vel: Vec2,
  radius: number,
  rect: Rect2D,
  bounce = 0,
): boolean {
  const halfW = rect.w / 2;
  const halfH = rect.h / 2;
  const closestX = Math.max(
    rect.cx - halfW,
    Math.min(pos[0], rect.cx + halfW),
  );
  const closestY = Math.max(
    rect.cy - halfH,
    Math.min(pos[1], rect.cy + halfH),
  );
  const dx = pos[0] - closestX;
  const dy = pos[1] - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= radius * radius) return false;

  if (distSq > 1e-6) {
    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;
    const overlap = radius - dist;
    pos[0] += nx * overlap;
    pos[1] += ny * overlap;
    const vn = vel[0] * nx + vel[1] * ny;
    if (vn < 0) {
      vel[0] -= (1 + bounce) * vn * nx;
      vel[1] -= (1 + bounce) * vn * ny;
    }
  } else {
    const overlapX = halfW + radius - Math.abs(pos[0] - rect.cx);
    const overlapY = halfH + radius - Math.abs(pos[1] - rect.cy);
    if (overlapX < overlapY) {
      const sign = pos[0] >= rect.cx ? 1 : -1;
      pos[0] += sign * overlapX;
      if (vel[0] * sign < 0) vel[0] = -vel[0] * bounce;
    } else {
      const sign = pos[1] >= rect.cy ? 1 : -1;
      pos[1] += sign * overlapY;
      if (vel[1] * sign < 0) vel[1] = -vel[1] * bounce;
    }
  }
  return true;
}

/** Exact 2D Oriented Bounding Box vs Axis-Aligned Rect (SAT) so long vehicles (trucks/tanks)
 *  stop flush at bumpers & side panels instead of clipping halfway inside buildings! */
function resolveObbRect2DCollision(
  pos: Vec2,
  vel: Vec2,
  heading: Vec2,
  halfLen: number,
  halfW: number,
  rect: Rect2D,
  bounce = 0,
): boolean {
  const rhw = rect.w * 0.5;
  const rhh = rect.h * 0.5;
  const dx = pos[0] - rect.cx;
  const dy = pos[1] - rect.cy;

  // Quick broadphase circle-AABB reject
  const maxExt = halfLen + halfW;
  if (Math.abs(dx) >= rhw + maxExt || Math.abs(dy) >= rhh + maxExt) {
    return false;
  }

  const hLen = Math.hypot(heading[0], heading[1]);
  const hx = hLen > 1e-6 ? heading[0] / hLen : 1;
  const hy = hLen > 1e-6 ? heading[1] / hLen : 0;
  const rx = -hy;
  const ry = hx;

  let minOverlap = Infinity;
  let bestNx = 1;
  let bestNy = 0;

  // Test the 4 SAT separating axes: World X, World Z, OBB Forward, OBB Right
  const axes: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [hx, hy],
    [rx, ry],
  ];

  for (let i = 0; i < 4; i++) {
    const ax = axes[i][0];
    const ay = axes[i][1];
    const projObb =
      Math.abs(ax * hx + ay * hy) * halfLen +
      Math.abs(ax * rx + ay * ry) * halfW;
    const projRect = Math.abs(ax) * rhw + Math.abs(ay) * rhh;
    const dist = dx * ax + dy * ay;
    const overlap = projObb + projRect - Math.abs(dist);
    if (overlap <= 0) return false;
    if (overlap < minOverlap) {
      minOverlap = overlap;
      const sign = dist >= 0 ? 1 : -1;
      bestNx = ax * sign;
      bestNy = ay * sign;
    }
  }

  pos[0] += bestNx * minOverlap;
  pos[1] += bestNy * minOverlap;
  const vn = vel[0] * bestNx + vel[1] * bestNy;
  if (vn < 0) {
    vel[0] -= (1 + bounce) * vn * bestNx;
    vel[1] -= (1 + bounce) * vn * bestNy;
  }
  return true;
}

/** Exact 2D OBB vs Circle collision for vehicles hitting tree trunks */
function resolveObbCircle2DCollision(
  pos: Vec2,
  vel: Vec2,
  heading: Vec2,
  halfLen: number,
  halfW: number,
  cx: number,
  cy: number,
  cr: number,
  bounce = 0,
): { hit: boolean; nx: number; ny: number; impactSpeed: number } {
  const dx = cx - pos[0];
  const dy = cy - pos[1];
  const maxR = halfLen + cr + 4;
  if (dx * dx + dy * dy >= maxR * maxR) {
    return { hit: false, nx: 0, ny: 0, impactSpeed: 0 };
  }

  const hLen = Math.hypot(heading[0], heading[1]);
  const hx = hLen > 1e-6 ? heading[0] / hLen : 1;
  const hy = hLen > 1e-6 ? heading[1] / hLen : 0;
  const rx = -hy;
  const ry = hx;

  // Circle center in vehicle local coordinates
  const lx = dx * hx + dy * hy;
  const ly = dx * rx + dy * ry;
  const clx = Math.max(-halfLen, Math.min(halfLen, lx));
  const cly = Math.max(-halfW, Math.min(halfW, ly));
  const dlx = lx - clx;
  const dly = ly - cly;
  const distSq = dlx * dlx + dly * dly;
  if (distSq >= cr * cr) {
    return { hit: false, nx: 0, ny: 0, impactSpeed: 0 };
  }

  let lnx = 0;
  let lny = 0;
  let overlap = 0;
  if (distSq > 1e-6) {
    const dist = Math.sqrt(distSq);
    // Normal pointing from circle toward vehicle center
    lnx = -dlx / dist;
    lny = -dly / dist;
    overlap = cr - dist;
  } else {
    const ox = halfLen - Math.abs(lx) + cr;
    const oy = halfW - Math.abs(ly) + cr;
    if (ox < oy) {
      lnx = lx >= 0 ? -1 : 1;
      overlap = ox;
    } else {
      lny = ly >= 0 ? -1 : 1;
      overlap = oy;
    }
  }

  // Convert local normal back to world coordinates
  const nx = lnx * hx + lny * rx;
  const ny = lnx * hy + lny * ry;
  pos[0] += nx * overlap;
  pos[1] += ny * overlap;

  const vn = vel[0] * nx + vel[1] * ny;
  let impactSpeed = 0;
  if (vn < 0) {
    impactSpeed = -vn;
    vel[0] -= (1 + bounce) * vn * nx;
    vel[1] -= (1 + bounce) * vn * ny;
  }
  return { hit: true, nx, ny, impactSpeed };
}

/** Exact 2D OBB vs OBB SAT overlap test (returns normal pointing from A -> B and overlap) */
function testObbObb2D(
  posA: Vec2,
  headA: Vec2,
  hlA: number,
  hwA: number,
  posB: Vec2,
  headB: Vec2,
  hlB: number,
  hwB: number,
): { hit: boolean; nx: number; ny: number; overlap: number } {
  const dx = posB[0] - posA[0];
  const dy = posB[1] - posA[1];
  const maxD = hlA + hlB + hwA + hwB;
  if (dx * dx + dy * dy >= maxD * maxD) {
    return { hit: false, nx: 0, ny: 0, overlap: 0 };
  }

  const haLen = Math.hypot(headA[0], headA[1]);
  const hax = haLen > 1e-6 ? headA[0] / haLen : 1;
  const hay = haLen > 1e-6 ? headA[1] / haLen : 0;
  const rax = -hay;
  const ray = hax;

  const hbLen = Math.hypot(headB[0], headB[1]);
  const hbx = hbLen > 1e-6 ? headB[0] / hbLen : 1;
  const hby = hbLen > 1e-6 ? headB[1] / hbLen : 0;
  const rbx = -hby;
  const rby = hbx;

  const axes: Array<[number, number]> = [
    [hax, hay],
    [rax, ray],
    [hbx, hby],
    [rbx, rby],
  ];

  let minOverlap = Infinity;
  let bestNx = 1;
  let bestNy = 0;

  for (let i = 0; i < 4; i++) {
    const ax = axes[i][0];
    const ay = axes[i][1];
    const projA =
      Math.abs(ax * hax + ay * hay) * hlA + Math.abs(ax * rax + ay * ray) * hwA;
    const projB =
      Math.abs(ax * hbx + ay * hby) * hlB + Math.abs(ax * rbx + ay * rby) * hwB;
    const dist = dx * ax + dy * ay;
    const overlap = projA + projB - Math.abs(dist);
    if (overlap <= 0) return { hit: false, nx: 0, ny: 0, overlap: 0 };
    if (overlap < minOverlap) {
      minOverlap = overlap;
      const sign = dist >= 0 ? 1 : -1;
      bestNx = ax * sign;
      bestNy = ay * sign;
    }
  }

  return { hit: true, nx: bestNx, ny: bestNy, overlap: minOverlap };
}

const SPACE_MIN_ALT = -1400;
const SPACE_MAX_ALT = 1400;
const ARROW_SPEED = 780;
const ARROW_GRAVITY = 310;
const ARROW_DAMAGE = 24;
const BOULDER_SPEED = 820;
const BOULDER_GRAVITY = 420;
const BOULDER_DAMAGE = 480;
const BOULDER_BLAST_RADIUS = 175;
const LASER_SPEED = 1560;
const LASER_DAMAGE = 24;
const TORPEDO_SPEED = 1140;
const TORPEDO_DAMAGE = 440;
const TORPEDO_BLAST_RADIUS = 195;

function createMedievalCastleTerrain(): TerrainFeature[] {
  return [
    {
      id: "castle-hill",
      cx: 0,
      cy: 0,
      w: 2100,
      h: 2100,
      elevation: 54,
      blend: 520,
    },
    {
      id: "west-ridge",
      cx: -2350,
      cy: -980,
      w: 880,
      h: 720,
      elevation: 38,
      blend: 360,
    },
    {
      id: "east-ridge",
      cx: 2350,
      cy: 980,
      w: 880,
      h: 720,
      elevation: 38,
      blend: 360,
    },
    {
      id: "north-knoll",
      cx: 0,
      cy: -2250,
      w: 820,
      h: 640,
      elevation: 44,
      blend: 340,
    },
    {
      id: "south-knoll",
      cx: 0,
      cy: 2250,
      w: 820,
      h: 640,
      elevation: 44,
      blend: 340,
    },
  ];
}

function createMedievalCastleStructures(
  terrainFeatures: readonly TerrainFeature[],
): ArenaStructure[] {
  const structures: ArenaStructure[] = [];
  const gAlt = (x: number, y: number) =>
    sampleTerrainHeight(x, y, terrainFeatures, ARENA_RADIUS);

  // 1. Central 3-story Grand Castle Keep (enterable with 4 gates & interior stairs)
  const keepW = 290;
  const keepH = 290;
  structures.push({
    id: "castle-keep",
    name: "Grand Castle Keep",
    pos: [0, 0],
    w: keepW,
    h: keepH,
    height: 3 * FLOOR_HEIGHT,
    baseAlt: gAlt(0, 0),
    radius: Math.hypot(keepW, keepH) * 0.5,
    kind: "building",
    floors: 3,
    floorHeight: FLOOR_HEIGHT,
    wallThickness: BUILDING_WALL_THICKNESS,
    doors: [
      { side: "west", offset: 0, width: DOOR_WIDTH + 14 },
      { side: "east", offset: 0, width: DOOR_WIDTH + 14 },
      { side: "north", offset: 0, width: DOOR_WIDTH },
      { side: "south", offset: 0, width: DOOR_WIDTH },
    ],
    stairs: [
      { pos: [-72, -72], fromFloor: 0, toFloor: 1, radius: STAIR_RADIUS },
      { pos: [72, 72], fromFloor: 1, toFloor: 2, radius: STAIR_RADIUS },
    ],
  });

  // 2. 4 Corner Bastion Watchtowers (2-story enterable towers framing the castle courtyard)
  const bastionCoords: Array<[string, string, number, number]> = [
    ["bastion-nw", "NW Bastion Tower", -680, -680],
    ["bastion-ne", "NE Bastion Tower", 680, -680],
    ["bastion-sw", "SW Bastion Tower", -680, 680],
    ["bastion-se", "SE Bastion Tower", 680, 680],
  ];
  for (const [id, name, bx, by] of bastionCoords) {
    structures.push({
      id,
      name,
      pos: [bx, by],
      w: 170,
      h: 170,
      height: 2 * FLOOR_HEIGHT,
      baseAlt: gAlt(bx, by),
      radius: Math.hypot(170, 170) * 0.5,
      kind: "building",
      floors: 2,
      floorHeight: FLOOR_HEIGHT,
      wallThickness: BUILDING_WALL_THICKNESS,
      doors: [
        { side: bx < 0 ? "east" : "west", offset: 0, width: DOOR_WIDTH },
        { side: by < 0 ? "south" : "north", offset: 0, width: DOOR_WIDTH },
      ],
      stairs: [
        { pos: [bx, by], fromFloor: 0, toFloor: 1, radius: STAIR_RADIUS },
      ],
    });
  }

  // 3. Stone Curtain Walls with wide East, West, North & South Castle Gates (340u wide!)
  const curtainWalls: Array<[string, string, number, number, number, number]> = [
    ["wall-n-w", "North Curtain Wall", -360, -680, 380, 32],
    ["wall-n-e", "North Curtain Wall", 360, -680, 380, 32],
    ["wall-s-w", "South Curtain Wall", -360, 680, 380, 32],
    ["wall-s-e", "South Curtain Wall", 360, 680, 380, 32],
    ["wall-w-n", "West Gatehouse Wall", -680, -360, 32, 380],
    ["wall-w-s", "West Gatehouse Wall", -680, 360, 32, 380],
    ["wall-e-n", "East Gatehouse Wall", 680, -360, 32, 380],
    ["wall-e-s", "East Gatehouse Wall", 680, 360, 32, 380],
  ];
  for (const [id, name, wx, wy, w, h] of curtainWalls) {
    structures.push({
      id,
      name,
      pos: [wx, wy],
      w,
      h,
      height: 68,
      baseAlt: gAlt(wx, wy),
      radius: Math.hypot(w, h) * 0.5,
      kind: "wall",
    });
  }

  // 4. Outer Siege Barricades & Timber Stockades on West & East approaches
  const barricades: Array<[string, number, number, number, number]> = [
    ["barricade-w1", -1550, -340, 34, 170],
    ["barricade-w2", -1550, 340, 34, 170],
    ["barricade-e1", 1550, -340, 34, 170],
    ["barricade-e2", 1550, 340, 34, 170],
    ["barricade-n", 0, -1480, 190, 34],
    ["barricade-s", 0, 1480, 190, 34],
  ];
  for (const [id, bx, by, w, h] of barricades) {
    structures.push({
      id,
      name: "Siege Barricade",
      pos: [bx, by],
      w,
      h,
      height: 44,
      baseAlt: gAlt(bx, by),
      radius: Math.hypot(w, h) * 0.5,
      kind: "wall",
    });
  }

  return structures;
}

function createSpaceAsteroids(): ArenaStructure[] {
  const specs: Array<[number, number, number, number]> = [
    [0, 0, 80, 290],
    [-950, -680, 320, 240],
    [950, 680, -280, 240],
    [-980, 740, -360, 220],
    [980, -740, 340, 220],
    [-1950, -320, -180, 250],
    [1950, 320, 220, 250],
    [-1880, 1150, 440, 210],
    [1880, -1150, -420, 210],
    [0, -1480, 260, 260],
    [0, 1480, -240, 260],
    [-620, -1850, -480, 200],
    [620, 1850, 460, 200],
    [0, 0, -680, 220],
  ];
  return specs.map(([x, y, z, size], i) => ({
    id: `ast-${i + 1}`,
    name: `Asteroid ${i + 1}`,
    pos: [x, y],
    w: size,
    h: size,
    height: size,
    radius: size * 0.5,
    baseAlt: z - size * 0.5,
    kind: "crate",
  }));
}

function spawnTeamUnits(team: TeamId, era: EraId = "modern"): ShipState[] {
  const sign = team === "blue" ? -1 : 1;
  const prefix = team === "blue" ? "B" : "R";

  if (era === "medieval") {
    const units: ShipState[] = [];
    let idx = 0;

    // 10 Knights (frontline heavy melee & shields)
    for (let i = 0; i < 10; i++) {
      const row = Math.floor(i / 5);
      const col = i % 5;
      const pos: Vec2 = [sign * (2950 + row * 125), (col - 2) * 320];
      units.push({
        id: `${team}-k${i + 1}`,
        name: `${prefix}-KNT${i + 1}`,
        index: idx++,
        team,
        role: "combatant",
        unitClass: "knight",
        altitude: 0,
        floor: 0,
        buildingId: null,
        stairCooldown: 0,
        pos,
        vel: [0, 0],
        vz: 0,
        heading: [-sign, 0],
        thrust: [0, 0],
        climbThrust: 0,
        targetAltitude: null,
        hp: 155,
        maxHp: 155,
        energy: UNIT_MAX_ENERGY,
        maxEnergy: UNIT_MAX_ENERGY,
        ammo: 999,
        maxAmmo: 999,
        reserveAmmo: 0,
        reloadTimer: 0,
        stamina: INFANTRY_MAX_STAMINA,
        maxStamina: INFANTRY_MAX_STAMINA,
        sprinting: false,
        sprintExhausted: false,
        crouching: false,
        grenades: 0,
        grenadeCooldown: 0,
        rockets: 0,
        rocketCooldown: 0,
        cooldown: 0.15 + i * 0.03,
        alive: true,
        radius: 18,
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
        grenadesThrown: 0,
        transmissionsSent: 0,
      });
    }

    // 8 Longbow Archers (ranged parabolic arrow volleys)
    for (let i = 0; i < 8; i++) {
      const pos: Vec2 = [sign * 3360, (i - 3.5) * 260];
      units.push({
        id: `${team}-a${i + 1}`,
        name: `${prefix}-ARC${i + 1}`,
        index: idx++,
        team,
        role: "combatant",
        unitClass: "archer",
        altitude: 0,
        floor: 0,
        buildingId: null,
        stairCooldown: 0,
        pos,
        vel: [0, 0],
        vz: 0,
        heading: [-sign, 0],
        thrust: [0, 0],
        climbThrust: 0,
        targetAltitude: null,
        hp: 85,
        maxHp: 85,
        energy: UNIT_MAX_ENERGY,
        maxEnergy: UNIT_MAX_ENERGY,
        ammo: 18,
        maxAmmo: 18,
        reserveAmmo: 0,
        reloadTimer: 0,
        stamina: INFANTRY_MAX_STAMINA,
        maxStamina: INFANTRY_MAX_STAMINA,
        sprinting: false,
        sprintExhausted: false,
        crouching: false,
        grenades: 0,
        grenadeCooldown: 0,
        rockets: 0,
        rocketCooldown: 0,
        cooldown: 0.25 + i * 0.04,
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
        grenadesThrown: 0,
        transmissionsSent: 0,
      });
    }

    // 3 War Hawks (aerial scouts & dive strikers)
    for (let i = 0; i < 3; i++) {
      const pos: Vec2 = [sign * 3200, (i - 1) * 760];
      units.push({
        id: `${team}-h${i + 1}`,
        name: `${prefix}-HWK${i + 1}`,
        index: idx++,
        team,
        role: "drone",
        unitClass: "hawk",
        altitude: DRONE_ALTITUDE + 40,
        floor: 0,
        buildingId: null,
        stairCooldown: 0,
        pos,
        vel: [-sign * 50, 0],
        vz: 0,
        heading: [-sign, 0],
        thrust: [0, 0],
        climbThrust: 0,
        targetAltitude: null,
        hp: 55,
        maxHp: 55,
        energy: UNIT_MAX_ENERGY,
        maxEnergy: UNIT_MAX_ENERGY,
        ammo: 0,
        maxAmmo: 0,
        reserveAmmo: 0,
        reloadTimer: 0,
        stamina: 0,
        maxStamina: 0,
        sprinting: false,
        sprintExhausted: false,
        crouching: false,
        grenades: 0,
        grenadeCooldown: 0,
        rockets: 0,
        rocketCooldown: 0,
        cooldown: 0,
        alive: true,
        radius: 15,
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
        grenadesThrown: 0,
        transmissionsSent: 0,
      });
    }

    // 2 Siege Catapults (flaming boulder artillery)
    for (let i = 0; i < 2; i++) {
      const pos: Vec2 = [sign * 3660, (i === 0 ? -1 : 1) * 440];
      units.push({
        id: `${team}-cat${i + 1}`,
        name: `${prefix}-CAT${i + 1}`,
        index: idx++,
        team,
        role: "tank",
        unitClass: "catapult",
        altitude: 0,
        floor: 0,
        buildingId: null,
        stairCooldown: 0,
        pos,
        vel: [0, 0],
        vz: 0,
        heading: [-sign, 0],
        thrust: [0, 0],
        climbThrust: 0,
        targetAltitude: null,
        hp: 650,
        maxHp: 650,
        energy: UNIT_MAX_ENERGY,
        maxEnergy: UNIT_MAX_ENERGY,
        ammo: 10,
        maxAmmo: 10,
        reserveAmmo: 0,
        reloadTimer: 0,
        stamina: 0,
        maxStamina: 0,
        sprinting: false,
        sprintExhausted: false,
        crouching: false,
        grenades: 0,
        grenadeCooldown: 0,
        rockets: 0,
        rocketCooldown: 0,
        cooldown: 0.4,
        alive: true,
        radius: TANK_RADIUS,
        turretHeading: [-sign, 0],
        turretAim: [-sign, 0],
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
        grenadesThrown: 0,
        transmissionsSent: 0,
      });
    }

    // 4 Heavy Cavalry Lancers (fast flanking charge & trample)
    const cavOffsets: Vec2[] = [
      [sign * 3160, -1180],
      [sign * 3160, -940],
      [sign * 3160, 940],
      [sign * 3160, 1180],
    ];
    for (let i = 0; i < cavOffsets.length; i++) {
      const pos = cavOffsets[i];
      units.push({
        id: `${team}-cav${i + 1}`,
        name: `${prefix}-CAV${i + 1}`,
        index: idx++,
        team,
        role: "truck",
        unitClass: "cavalry",
        altitude: 0,
        floor: 0,
        buildingId: null,
        stairCooldown: 0,
        pos,
        vel: [0, 0],
        vz: 0,
        heading: [-sign, 0],
        thrust: [0, 0],
        climbThrust: 0,
        targetAltitude: null,
        hp: 220,
        maxHp: 220,
        energy: UNIT_MAX_ENERGY,
        maxEnergy: UNIT_MAX_ENERGY,
        ammo: 999,
        maxAmmo: 999,
        reserveAmmo: 0,
        reloadTimer: 0,
        stamina: 0,
        maxStamina: 0,
        sprinting: false,
        sprintExhausted: false,
        crouching: false,
        grenades: 0,
        grenadeCooldown: 0,
        rockets: 0,
        rocketCooldown: 0,
        cooldown: 0.2 + i * 0.05,
        alive: true,
        passengers: [],
        mountMode: false,
        radius: 32,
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
        grenadesThrown: 0,
        transmissionsSent: 0,
      });
    }
    return units;
  }

  if (era === "space") {
    const units: ShipState[] = [];
    let idx = 0;

    // 10 Starfighters (fast 3D zero-G interceptors spread across 3D altitude layers!)
    for (let i = 0; i < 10; i++) {
      const layer = (i % 3) - 1; // -1, 0, +1 altitude tiers
      const pos: Vec2 = [sign * (2900 + (i % 2) * 240), (i - 4.5) * 260];
      const alt = layer * 420;
      units.push({
        id: `${team}-f${i + 1}`,
        name: `${prefix}-FTR${i + 1}`,
        index: idx++,
        team,
        role: "combatant",
        unitClass: "fighter",
        altitude: alt,
        floor: 0,
        buildingId: null,
        stairCooldown: 0,
        pos,
        vel: [-sign * 90, 0],
        vz: 0,
        heading: [-sign, 0],
        thrust: [0, 0],
        climbThrust: 0,
        targetAltitude: alt,
        hp: 105,
        maxHp: 105,
        energy: UNIT_MAX_ENERGY,
        maxEnergy: UNIT_MAX_ENERGY,
        ammo: 40,
        maxAmmo: 40,
        reserveAmmo: 200,
        reloadTimer: 0,
        stamina: INFANTRY_MAX_STAMINA,
        maxStamina: INFANTRY_MAX_STAMINA,
        sprinting: false,
        sprintExhausted: false,
        crouching: false,
        grenades: 0,
        grenadeCooldown: 0,
        rockets: 2,
        rocketCooldown: 0,
        cooldown: 0.15 + i * 0.03,
        alive: true,
        radius: 24,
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
        grenadesThrown: 0,
        transmissionsSent: 0,
      });
    }

    // 6 Torpedo Bombers (3D antimatter strike craft)
    for (let i = 0; i < 6; i++) {
      const alt = (i % 2 === 0 ? 1 : -1) * (320 + (i % 3) * 180);
      const pos: Vec2 = [sign * 3320, (i - 2.5) * 440];
      units.push({
        id: `${team}-b${i + 1}`,
        name: `${prefix}-BMR${i + 1}`,
        index: idx++,
        team,
        role: "drone",
        unitClass: "bomber",
        altitude: alt,
        floor: 0,
        buildingId: null,
        stairCooldown: 0,
        pos,
        vel: [-sign * 110, 0],
        vz: 0,
        heading: [-sign, 0],
        thrust: [0, 0],
        climbThrust: 0,
        targetAltitude: alt,
        hp: 75,
        maxHp: 75,
        energy: UNIT_MAX_ENERGY,
        maxEnergy: UNIT_MAX_ENERGY,
        ammo: 0,
        maxAmmo: 0,
        reserveAmmo: 0,
        reloadTimer: 0,
        stamina: 0,
        maxStamina: 0,
        sprinting: false,
        sprintExhausted: false,
        crouching: false,
        grenades: 0,
        grenadeCooldown: 0,
        rockets: 0,
        rocketCooldown: 0,
        cooldown: 0,
        alive: true,
        radius: 22,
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
        grenadesThrown: 0,
        transmissionsSent: 0,
      });
    }

    // 2 Heavy Battlecruisers (capital ships with 3D dorsal plasma torpedoes)
    for (let i = 0; i < 2; i++) {
      const alt = i === 0 ? 220 : -220;
      const pos: Vec2 = [sign * 3620, (i === 0 ? -1 : 1) * 520];
      units.push({
        id: `${team}-cr${i + 1}`,
        name: `${prefix}-CRS${i + 1}`,
        index: idx++,
        team,
        role: "tank",
        unitClass: "cruiser",
        altitude: alt,
        floor: 0,
        buildingId: null,
        stairCooldown: 0,
        pos,
        vel: [-sign * 40, 0],
        vz: 0,
        heading: [-sign, 0],
        thrust: [0, 0],
        climbThrust: 0,
        targetAltitude: alt,
        hp: 1100,
        maxHp: 1100,
        energy: UNIT_MAX_ENERGY,
        maxEnergy: UNIT_MAX_ENERGY,
        ammo: 12,
        maxAmmo: 12,
        reserveAmmo: 0,
        reloadTimer: 0,
        stamina: 0,
        maxStamina: 0,
        sprinting: false,
        sprintExhausted: false,
        crouching: false,
        grenades: 0,
        grenadeCooldown: 0,
        rockets: 0,
        rocketCooldown: 0,
        cooldown: 0.4,
        alive: true,
        radius: 68,
        turretHeading: [-sign, 0],
        turretAim: [-sign, 0],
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
        grenadesThrown: 0,
        transmissionsSent: 0,
      });
    }

    // 4 Assault Frigates (fast twin-laser 3D escorts)
    const frigSpecs: Array<[Vec2, number]> = [
      [[sign * 3240, -980], 340],
      [[sign * 3240, -480], -320],
      [[sign * 3240, 480], 320],
      [[sign * 3240, 980], -340],
    ];
    for (let i = 0; i < frigSpecs.length; i++) {
      const [pos, alt] = frigSpecs[i];
      units.push({
        id: `${team}-fr${i + 1}`,
        name: `${prefix}-FRG${i + 1}`,
        index: idx++,
        team,
        role: "truck",
        unitClass: "frigate",
        altitude: alt,
        floor: 0,
        buildingId: null,
        stairCooldown: 0,
        pos,
        vel: [-sign * 70, 0],
        vz: 0,
        heading: [-sign, 0],
        thrust: [0, 0],
        climbThrust: 0,
        targetAltitude: alt,
        hp: 320,
        maxHp: 320,
        energy: UNIT_MAX_ENERGY,
        maxEnergy: UNIT_MAX_ENERGY,
        ammo: 45,
        maxAmmo: 45,
        reserveAmmo: 180,
        reloadTimer: 0,
        stamina: 0,
        maxStamina: 0,
        sprinting: false,
        sprintExhausted: false,
        crouching: false,
        grenades: 0,
        grenadeCooldown: 0,
        rockets: 0,
        rocketCooldown: 0,
        cooldown: 0.2 + i * 0.05,
        alive: true,
        passengers: [],
        mountMode: false,
        radius: 42,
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
        grenadesThrown: 0,
        transmissionsSent: 0,
      });
    }
    return units;
  }

  // Modern era (default)

  // 15 ground combatants arranged in 3 tactical fireteams (Center, North flank, South flank) on 2x map
  const fireteamCenters: Vec2[] = [
    [sign * 3300, 0],
    [sign * 3000, -1040],
    [sign * 3000, 1040],
  ];
  const localSquad: Vec2[] = [
    [0, 0],
    [-55 * sign, -135],
    [-55 * sign, 135],
    [55 * sign, -75],
    [55 * sign, 75],
  ];
  const combatantPositions: Vec2[] = [];
  for (const [fx, fy] of fireteamCenters) {
    for (const [ox, oy] of localSquad) {
      combatantPositions.push([fx + ox, fy + oy]);
    }
  }

  // 9 aerial FPV suicide drones in 3 flights hovering behind/flanking the fireteams
  const dronePositions: Vec2[] = [];
  for (const [fx, fy] of fireteamCenters) {
    for (const dy of [-175, 0, 175]) {
      dronePositions.push([fx - 135 * sign, fy + dy]);
    }
  }

  const combatants: ShipState[] = combatantPositions.map((pos, index) => {
    const isAtSpecialist = index % 5 === 0; // 1 in 5 soldiers carries an anti-tank rocket launcher
    return {
      id: `${team}-c${index + 1}`,
      name: isAtSpecialist ? `${prefix}-${index + 1} AT` : `${prefix}-${index + 1}`,
      index,
      team,
      role: "combatant",
      unitClass: isAtSpecialist ? "at_trooper" : "trooper",
      altitude: 0,
      floor: 0,
      buildingId: null,
      stairCooldown: 0,
      pos,
      vel: [0, 0],
      vz: 0,
      heading: [-sign, 0],
      thrust: [0, 0],
      climbThrust: 0,
      targetAltitude: null,
      hp: INFANTRY_MAX_HP,
      maxHp: INFANTRY_MAX_HP,
      energy: UNIT_MAX_ENERGY,
      maxEnergy: UNIT_MAX_ENERGY,
      ammo: MAG_SIZE,
      maxAmmo: MAG_SIZE,
      reserveAmmo: RESERVE_AMMO,
      reloadTimer: 0,
      stamina: INFANTRY_MAX_STAMINA,
      maxStamina: INFANTRY_MAX_STAMINA,
      sprinting: false,
      sprintExhausted: false,
      crouching: false,
      grenades: GRENADES_PER_COMBATANT,
      grenadeCooldown: 0,
      rockets: isAtSpecialist ? ROCKETS_PER_AT_SOLDIER : 0,
      rocketCooldown: 0,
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
      grenadesThrown: 0,
      transmissionsSent: 0,
    };
  });

  const drones: ShipState[] = dronePositions.map((pos, i) => {
    return {
      id: `${team}-d${i + 1}`,
      name: `${prefix}-D${i + 1}`,
      index: COMBATANTS_PER_TEAM + i,
      team,
      role: "drone",
      unitClass: "drone",
      altitude: DRONE_ALTITUDE,
      floor: 0,
      buildingId: null,
      stairCooldown: 0,
      pos,
      vel: [-sign * 40, 0],
      vz: 0,
      heading: [-sign, 0],
      thrust: [0, 0],
      climbThrust: 0,
      targetAltitude: null,
      hp: DRONE_MAX_HP,
      maxHp: DRONE_MAX_HP,
      energy: UNIT_MAX_ENERGY,
      maxEnergy: UNIT_MAX_ENERGY,
      ammo: 0,
      maxAmmo: 0,
      reserveAmmo: 0,
      reloadTimer: 0,
      stamina: 0,
      maxStamina: 0,
      sprinting: false,
      sprintExhausted: false,
      crouching: false,
      grenades: 0,
      grenadeCooldown: 0,
      rockets: 0,
      rocketCooldown: 0,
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
      grenadesThrown: 0,
      transmissionsSent: 0,
    };
  });

  // 1 Main Battle Tank per side (center staging behind center fireteam)
  const tankPos: Vec2 = [sign * 3560, 0];
  const tanks: ShipState[] = [
    {
      id: `${team}-t1`,
      name: `${prefix}-TANK`,
      index: COMBATANTS_PER_TEAM + DRONES_PER_TEAM,
      team,
      role: "tank",
      unitClass: "tank",
      altitude: 0,
      floor: 0,
      buildingId: null,
      stairCooldown: 0,
      pos: tankPos,
      vel: [0, 0],
      vz: 0,
      heading: [-sign, 0],
      thrust: [0, 0],
      climbThrust: 0,
      targetAltitude: null,
      hp: TANK_MAX_HP,
      maxHp: TANK_MAX_HP,
      energy: UNIT_MAX_ENERGY,
      maxEnergy: UNIT_MAX_ENERGY,
      ammo: TANK_AMMO,
      maxAmmo: TANK_AMMO,
      reserveAmmo: 0,
      reloadTimer: 0,
      stamina: 0,
      maxStamina: 0,
      sprinting: false,
      sprintExhausted: false,
      crouching: false,
      grenades: 0,
      grenadeCooldown: 0,
      rockets: 0,
      rocketCooldown: 0,
      cooldown: 0.4,
      alive: true,
      radius: TANK_RADIUS,
      turretHeading: [-sign, 0],
      turretAim: [-sign, 0],
      memory: {},
      trail: [tankPos],
      lastError: null,
      lastSensorEnemies: 0,
      lastInboxCount: 0,
      lastTxChannel: null,
      kills: 0,
      damageDealt: 0,
      shotsFired: 0,
      shotsHit: 0,
      grenadesThrown: 0,
      transmissionsSent: 0,
    },
  ];

  // 2 Military Gun-Trucks per side (North & South flank support)
  const truckPositions: Vec2[] = [
    [sign * 3260, -760],
    [sign * 3260, 760],
  ];
  const trucks: ShipState[] = truckPositions.map((pos, i) => ({
    id: `${team}-v${i + 1}`,
    name: `${prefix}-TRK${i + 1}`,
    index: COMBATANTS_PER_TEAM + DRONES_PER_TEAM + TANKS_PER_TEAM + i,
    team,
    role: "truck",
    unitClass: "truck",
    altitude: 0,
    floor: 0,
    buildingId: null,
    stairCooldown: 0,
    pos,
    vel: [0, 0],
    vz: 0,
    heading: [-sign, 0],
    thrust: [0, 0],
    climbThrust: 0,
    targetAltitude: null,
    hp: TRUCK_MAX_HP,
    maxHp: TRUCK_MAX_HP,
    energy: UNIT_MAX_ENERGY,
    maxEnergy: UNIT_MAX_ENERGY,
    ammo: 0,
    maxAmmo: 0,
    reserveAmmo: 0,
    reloadTimer: 0,
    stamina: 0,
    maxStamina: 0,
    sprinting: false,
    sprintExhausted: false,
    crouching: false,
    grenades: 0,
    grenadeCooldown: 0,
    rockets: 0,
    rocketCooldown: 0,
    cooldown: 0.25 + i * 0.1,
    alive: true,
    passengers: [],
    mountMode: false,
    radius: TRUCK_RADIUS,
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
    grenadesThrown: 0,
    transmissionsSent: 0,
  }));

  return [...combatants, ...drones, ...tanks, ...trucks];
}

function createArenaTrees(
  mapId: MapId,
  terrainFeatures: readonly TerrainFeature[],
  structures: readonly ArenaStructure[],
  spawns: readonly ShipState[],
): ArenaTree[] {
  const trees: ArenaTree[] = [];
  const buildings = structures.filter((s) => s.kind === "building");
  const roadHalfW = 92;
  const ringMidR = ARENA_RADIUS - 135;
  const rInner = ringMidR - 92;
  const drawEW =
    mapId !== "dunes" &&
    mapId !== "forest" &&
    !buildings.some((b) => Math.abs(b.pos[1]) < roadHalfW + b.h * 0.5 + 10);
  const drawNS =
    mapId !== "dunes" &&
    mapId !== "forest" &&
    !buildings.some((b) => Math.abs(b.pos[0]) < roadHalfW + b.w * 0.5 + 10);

  let seed = 918273;
  for (let i = 0; i < mapId.length; i++) {
    seed = (seed * 31 + mapId.charCodeAt(i)) >>> 0;
  }
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const styles: ArenaTree["style"][] =
    mapId === "dunes"
      ? ["palm", "palm", "palm", "olive"]
      : mapId === "casbah"
        ? ["palm", "olive", "cypress"]
        : mapId === "forest"
          ? ["pine", "pine", "oak", "oak", "cypress"]
          : mapId === "city"
            ? ["oak", "cypress", "olive"]
            : ["palm", "oak", "cypress", "pine"];

  const targetTreeCount =
    mapId === "forest" ? 86 : mapId === "dunes" ? 14 : mapId === "casbah" ? 18 : 26;
  const minTreeSpacing = mapId === "forest" ? 165 : 240;
  const maxAttempts = mapId === "forest" ? 520 : 180;

  for (let attempt = 0; attempt < maxAttempts && trees.length < targetTreeCount; attempt++) {
    const a = rand() * Math.PI * 2;
    const r = (mapId === "forest" ? 260 : 380) + rand() * (rInner - (mapId === "forest" ? 360 : 460));
    const tx = Math.round(Math.cos(a) * r);
    const tz = Math.round(Math.sin(a) * r);

    if ((drawNS && Math.abs(tx) <= roadHalfW + 52) || (drawEW && Math.abs(tz) <= roadHalfW + 52)) {
      continue;
    }
    let nearStruct = false;
    for (const st of structures) {
      if (
        Math.abs(tx - st.pos[0]) <= st.w * 0.5 + 95 &&
        Math.abs(tz - st.pos[1]) <= st.h * 0.5 + 95
      ) {
        nearStruct = true;
        break;
      }
    }
    if (nearStruct) continue;

    let nearSpawn = false;
    for (const u of spawns) {
      if (Math.hypot(tx - u.pos[0], tz - u.pos[1]) < 150) {
        nearSpawn = true;
        break;
      }
    }
    if (nearSpawn) continue;

    if (trees.some((t) => Math.hypot(tx - t.pos[0], tz - t.pos[1]) < minTreeSpacing)) {
      continue;
    }

    const scale = Math.round((0.88 + rand() * 0.42) * 100) / 100;
    const style = styles[Math.floor(rand() * styles.length)];
    trees.push({
      id: `tree-${trees.length + 1}`,
      pos: [tx, tz],
      radius: Math.round(14 * scale),
      height: Math.round(92 * scale),
      baseAlt: Math.round(sampleTerrainHeight(tx, tz, terrainFeatures, ARENA_RADIUS)),
      style,
      scale,
    });
  }

  return trees;
}

function createArenaStreetlights(
  mapId: MapId,
  terrainFeatures: readonly TerrainFeature[],
  structures: readonly ArenaStructure[],
): ArenaStreetlight[] {
  const poles: ArenaStreetlight[] = [];
  // Open wilderness maps (Desert Dunes & Forest) have no urban streetlights!
  if (mapId === "dunes" || mapId === "forest") return poles;
  const buildings = structures.filter((s) => s.kind === "building");
  const roadHalfW = 92;
  const ringMidR = ARENA_RADIUS - 135;
  const rInner = ringMidR - 92;
  const rOuter = ringMidR + 92;
  const drawEW = !buildings.some((b) => Math.abs(b.pos[1]) < roadHalfW + b.h * 0.5 + 10);
  const drawNS = !buildings.some((b) => Math.abs(b.pos[0]) < roadHalfW + b.w * 0.5 + 10);

  const nearStruct = (x: number, z: number, pad: number): boolean =>
    structures.some(
      (st) =>
        Math.abs(x - st.pos[0]) <= st.w * 0.5 + pad &&
        Math.abs(z - st.pos[1]) <= st.h * 0.5 + pad,
    );

  // Avenue sidewalk streetlights
  for (let p = -3600; p <= 3600; p += 640) {
    if (Math.abs(p) < roadHalfW + 90) continue;
    const spots: Array<[number, number, number]> = [];
    if (drawEW) {
      spots.push([p, -(roadHalfW + 24), -Math.PI / 2], [p, roadHalfW + 24, Math.PI / 2]);
    }
    if (drawNS) {
      spots.push([-(roadHalfW + 24), p, 0], [roadHalfW + 24, p, Math.PI]);
    }
    for (const [lx, lz, rotY] of spots) {
      if (Math.hypot(lx, lz) > rInner - 35) continue;
      if (nearStruct(lx, lz, 28)) continue;
      poles.push({
        id: `lamp-${poles.length + 1}`,
        pos: [lx, lz],
        radius: 8,
        height: 118,
        baseAlt: Math.round(sampleTerrainHeight(lx, lz, terrainFeatures, ARENA_RADIUS)),
        rotY,
      });
    }
  }

  // Perimeter ring-road outer streetlights
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + 0.14;
    const lx = Math.cos(a) * (rOuter + 24);
    const lz = Math.sin(a) * (rOuter + 24);
    poles.push({
      id: `lamp-${poles.length + 1}`,
      pos: [lx, lz],
      radius: 8,
      height: 118,
      baseAlt: 0,
      rotY: Math.atan2(-lz, -lx),
    });
  }

  return poles;
}

export class BattleSimulation {
  status: "idle" | "running" | "paused" | "finished" = "idle";
  era: EraId = "modern";
  mapId: MapId = "random";
  round = 1;
  elapsed = 0;
  tick = 0;
  private aiAccum = 0;
  private aiBusy = false;
  private nextId = 1;
  private lastActionSec = 0;
  private lastDamageSec = 0;
  private lowMovementSec = 0;

  terrainFeatures: TerrainFeature[] = [];
  structures: ArenaStructure[] = [];
  structureVersion = 0;
  trees: ArenaTree[] = [];
  streetlights: ArenaStreetlight[] = [];
  ships: ShipState[] = [];
  projectiles: ProjectileState[] = [];
  grenades: GrenadeState[] = [];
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

  setEra(era: EraId): void {
    this.era = era;
    this.reset(1);
  }

  setMap(mapId: MapId): void {
    this.mapId = mapId;
    this.reset(1);
  }

  getGroundHeight(x: number, y: number): number {
    if (this.era === "space") return 0;
    return sampleTerrainHeight(x, y, this.terrainFeatures, ARENA_RADIUS);
  }

  reset(roundNumber = this.round): void {
    this.round = roundNumber;
    this.elapsed = 0;
    this.tick = 0;
    this.aiAccum = 0;
    this.aiBusy = false;
    this.lastActionSec = 0;
    this.lastDamageSec = 0;
    this.lowMovementSec = 0;
    this.ships = [
      ...spawnTeamUnits("blue", this.era),
      ...spawnTeamUnits("red", this.era),
    ];
    this.structureVersion = 0;

    if (this.era === "space") {
      this.terrainFeatures = [];
      this.structures = createSpaceAsteroids();
      this.trees = [];
      this.streetlights = [];
    } else if (this.era === "medieval") {
      this.terrainFeatures = createMedievalCastleTerrain();
      for (const unit of this.ships) {
        const groundZ = this.getGroundHeight(unit.pos[0], unit.pos[1]);
        unit.altitude =
          unit.role === "drone" ? groundZ + DRONE_ALTITUDE : groundZ;
      }
      this.structures = createMedievalCastleStructures(this.terrainFeatures);
      this.trees = createArenaTrees(
        "forest",
        this.terrainFeatures,
        this.structures,
        this.ships,
      );
      this.streetlights = [];
    } else {
      this.terrainFeatures =
        this.mapId === "random"
          ? createRandomTerrainFeatures()
          : createNamedMapTerrain(this.mapId);
      for (const unit of this.ships) {
        const groundZ = this.getGroundHeight(unit.pos[0], unit.pos[1]);
        unit.altitude =
          unit.role === "drone" ? groundZ + DRONE_ALTITUDE : groundZ;
      }
      this.structures =
        this.mapId === "random"
          ? createCompoundStructures(this.ships, Math.random, this.terrainFeatures)
          : createNamedMapStructures(this.mapId, this.terrainFeatures);
      this.trees = createArenaTrees(
        this.mapId,
        this.terrainFeatures,
        this.structures,
        this.ships,
      );
      this.streetlights = createArenaStreetlights(
        this.mapId,
        this.terrainFeatures,
        this.structures,
      );
    }
    this.projectiles = [];
    this.grenades = [];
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

  private segmentBlockedByVehicle(
    a: Vec2,
    az: number,
    b: Vec2,
    bz: number,
    veh: ShipState,
  ): boolean {
    if (veh.role !== "tank" && veh.role !== "truck") return false;
    if (this.era === "medieval" && veh.unitClass === "cavalry") return false;
    const hLen = veh.role === "tank" ? TANK_HALF_LEN : TRUCK_HALF_LEN;
    const hWid = veh.role === "tank" ? TANK_HALF_W : TRUCK_HALF_W;
    const vehH = veh.role === "tank" ? 56 : 58;
    const baseAlt = veh.altitude;
    const hx = veh.heading[0];
    const hy = veh.heading[1];
    const rx = -hy;
    const ry = hx;
    // Transform segment endpoints into the vehicle's local OBB space
    const dax = a[0] - veh.pos[0];
    const day = a[1] - veh.pos[1];
    const dbx = b[0] - veh.pos[0];
    const dby = b[1] - veh.pos[1];
    const la: Vec2 = [dax * hx + day * hy, dax * rx + day * ry];
    const lb: Vec2 = [dbx * hx + dby * hy, dbx * rx + dby * ry];
    const hit = segmentRectInterval(la, lb, { cx: 0, cy: 0, w: hLen * 2, h: hWid * 2 });
    if (!hit) return false;
    const [t0, t1] = hit;
    const z0 = az + (bz - az) * t0;
    const z1 = az + (bz - az) * t1;
    const minZ = Math.min(z0, z1);
    const maxZ = Math.max(z0, z1);
    return maxZ >= baseAlt - 4 && minZ <= baseAlt + vehH;
  }

  private isBlastBlocked(
    origin: Vec2,
    originAlt: number,
    target: ShipState,
  ): boolean {
    const targetAlt =
      target.role === "drone"
        ? target.altitude
        : target.altitude + (target.crouching ? 12 : 18);
    if (
      segmentBlockedByTerrain(
        origin,
        originAlt,
        target.pos,
        targetAlt,
        this.terrainFeatures,
      )
    ) {
      return true;
    }
    if (
      this.structures.some((st) =>
        segmentBlockedByStructure3D(origin, originAlt, target.pos, targetAlt, st),
      )
    ) {
      return true;
    }
    // Tanks & trucks (both active and burned-out wrecks) shield units behind them from blast waves!
    return this.ships.some(
      (veh) =>
        veh.id !== target.id &&
        (veh.role === "tank" || veh.role === "truck") &&
        this.segmentBlockedByVehicle(origin, originAlt, target.pos, targetAlt, veh),
    );
  }

  private dismountUnit(unit: ShipState, truck: ShipState, slotIdx = 0, crashDamage = 0): void {
    unit.mountedInId = null;
    if (truck.passengers) {
      truck.passengers = truck.passengers.filter((id) => id !== unit.id);
    }
    const ang =
      Math.atan2(truck.heading[1], truck.heading[0]) +
      Math.PI * 0.5 * (slotIdx % 2 === 0 ? 1 : -1) +
      slotIdx * 0.35;
    const dist = truck.radius + unit.radius + 12;
    unit.pos = [
      truck.pos[0] + Math.cos(ang) * dist,
      truck.pos[1] + Math.sin(ang) * dist,
    ];
    const r = vecLen(unit.pos);
    const maxR = ARENA_RADIUS - unit.radius;
    if (r > maxR) {
      unit.pos[0] = (unit.pos[0] / r) * maxR;
      unit.pos[1] = (unit.pos[1] / r) * maxR;
    }
    unit.vel = [truck.vel[0] * 0.35, truck.vel[1] * 0.35];
    unit.altitude = this.getGroundHeight(unit.pos[0], unit.pos[1]);
    unit.floor = 0;
    unit.buildingId = null;
    if (crashDamage > 0 && unit.alive) {
      unit.hp = Math.max(0, unit.hp - crashDamage);
      if (unit.hp <= 0) unit.alive = false;
    }
  }

  private ejectAllPassengers(truck: ShipState, crashDamage = 0): void {
    const ids = [...(truck.passengers ?? [])];
    ids.forEach((pid, idx) => {
      const passenger = this.ships.find((s) => s.id === pid);
      if (passenger && passenger.mountedInId === truck.id) {
        this.dismountUnit(passenger, truck, idx, crashDamage);
      }
    });
    truck.passengers = [];
  }

  private onUnitKilled(unit: ShipState, killer?: ShipState): void {
    unit.alive = false;
    if (killer && killer.team !== unit.team) killer.kills += 1;
    if (unit.role === "truck" && (unit.passengers?.length ?? 0) > 0) {
      this.ejectAllPassengers(unit, 35);
    }
    if (unit.role === "tank" || unit.role === "truck") {
      unit.vel = [0, 0];
      const byText = killer ? ` by ${killer.name}` : "";
      const unitLabel =
        unit.unitClass === "cruiser"
          ? "Battlecruiser"
          : unit.unitClass === "frigate"
            ? "Frigate"
            : unit.unitClass === "catapult"
              ? "Catapult"
              : unit.unitClass === "cavalry"
                ? "Cavalry"
                : unit.role === "tank"
                  ? "Tank"
                  : "Truck";
      this.recentTransmissions.push({
        id: `evt-${this.nextId++}`,
        from: unit.name,
        team: unit.team,
        channel: "event",
        origin: [unit.pos[0], unit.pos[1]],
        payload: {
          text: `${unitLabel} destroyed${byText}!`,
        },
        tick: this.tick,
        createdAt: this.elapsed,
      });
      if (this.recentTransmissions.length > 36) this.recentTransmissions.shift();
      // Dramatic fiery vehicle kill detonation (never on living cavalry horses!)
      if (unit.unitClass !== "cavalry") {
        this.explosions.push({
          id: `vkill-${this.nextId++}`,
          pos: [unit.pos[0], unit.pos[1]],
          altitude: unit.altitude + 26,
          team: unit.team,
          age: 0,
          maxAge: 0.95,
          scale: unit.role === "tank" ? 130 : 95,
          isBlast: true,
        });
      }
    }
  }

  private applyVehicleImpact(
    vehicle: ShipState,
    impactSpeed: number,
    impactPos: Vec2,
    damageMult = 1,
  ): void {
    const threshold = vehicle.role === "tank" ? 55 : 48;
    if (impactSpeed <= threshold || !vehicle.alive) return;
    const rate = vehicle.role === "tank" ? 0.14 : 0.24;
    const dmg = Math.max(2, Math.round((impactSpeed - threshold) * rate * damageMult));
    vehicle.hp = Math.max(0, vehicle.hp - dmg);
    this.lastActionSec = this.elapsed;
    this.lastDamageSec = this.elapsed;
    this.explosions.push({
      id: `crash-${this.nextId++}`,
      pos: [impactPos[0], impactPos[1]],
      altitude: vehicle.altitude + 16,
      team: vehicle.team,
      age: 0,
      maxAge: 0.28,
      scale: Math.min(40, 14 + dmg * 0.4),
    });
    if (vehicle.hp <= 0) {
      this.onUnitKilled(vehicle);
    }
  }

  private isCivilianCar(st: ArenaStructure): boolean {
    if (st.kind !== "crate") return false;
    const n = st.name.toLowerCase();
    return n.includes("car") || n.includes("van") || n.includes("truck");
  }

  /** Secondary fuel-tank explosion when a civilian car/van/truck is destroyed! */
  private detonateCivilianCar(st: ArenaStructure, team: TeamId): void {
    const carAlt = (st.baseAlt ?? 0) + 18;
    const blastR = 140;
    const baseDmg = 145;
    this.recentTransmissions.push({
      id: `evt-${this.nextId++}`,
      from: st.name,
      team,
      channel: "event",
      origin: [st.pos[0], st.pos[1]],
      payload: { text: `${st.name} exploded!` },
      tick: this.tick,
      createdAt: this.elapsed,
    });
    if (this.recentTransmissions.length > 36) this.recentTransmissions.shift();
    this.explosions.push({
      id: `vkill-car-${this.nextId++}`,
      pos: [st.pos[0], st.pos[1]],
      altitude: carAlt,
      team,
      age: 0,
      maxAge: 0.95,
      scale: blastR,
      isBlast: true,
    });
    for (const target of this.ships) {
      if (!target.alive || target.mountedInId) continue;
      const d = Math.hypot(target.pos[0] - st.pos[0], target.pos[1] - st.pos[1]);
      if (d > blastR) continue;
      const falloff = 1 - (d / blastR) * 0.55;
      const armorMult = target.role === "tank" ? 0.25 : 1.0;
      const dmg = Math.round(baseDmg * falloff * armorMult);
      target.hp = Math.max(0, target.hp - dmg);
      if (target.hp <= 0) {
        if (target.role === "combatant") {
          const away = vecNorm([target.pos[0] - st.pos[0], target.pos[1] - st.pos[1]]);
          target.killedByBlast = true;
          target.blastImpulse = [away[0] * 240, away[1] * 240, 175];
        }
        this.onUnitKilled(target);
      }
    }
  }

  /** Apply explosive structural damage: blow holes into building walls, blow up civilian cars, and collapse buildings! */
  private applyBlastStructureDamage(
    blastPos: Vec2,
    blastAlt: number,
    blastRadius: number,
    baseDmg: number,
    team: TeamId,
  ): void {
    const reach = blastRadius + 28;
    for (const st of this.structures) {
      if (st.collapsed) continue;
      const dist = pointToRectDistance(blastPos[0], blastPos[1], st);
      if (dist > reach) continue;

      const isCar = this.isCivilianCar(st);
      if (st.maxHp === undefined || st.hp === undefined) {
        const floors = st.floors ?? 1;
        st.maxHp = isCar ? 110 : st.kind === "building" ? 850 * floors : st.kind === "wall" ? 380 : 320;
        st.hp = st.maxHp;
      }

      const falloff = Math.max(0.25, 1 - dist / (reach + 20));
      const dmg = Math.round(baseDmg * falloff);
      st.hp = Math.max(0, st.hp - dmg);

      if (st.hp <= 0) {
        st.collapsed = true;
        st.height = 14;
        this.structureVersion += 1;
        if (isCar) {
          this.detonateCivilianCar(st, team);
          continue;
        }
        if (st.kind === "building") {
          this.recentTransmissions.push({
            id: `evt-${this.nextId++}`,
            from: st.name,
            team,
            channel: "event",
            origin: [st.pos[0], st.pos[1]],
            payload: { text: `${st.name} collapsed!` },
            tick: this.tick,
            createdAt: this.elapsed,
          });
          if (this.recentTransmissions.length > 36) this.recentTransmissions.shift();
        }
        this.explosions.push({
          id: `collapse-${this.nextId++}`,
          pos: [st.pos[0], st.pos[1]],
          altitude: (st.baseAlt ?? 0) + 28,
          team,
          age: 0,
          maxAge: 1.25,
          scale: Math.max(st.w, st.h) * 0.72,
          isBlast: true,
        });
        if (st.kind === "building") {
          for (const u of this.ships) {
            if (!u.alive || u.buildingId !== st.id) continue;
            u.hp = 0;
            u.killedByBlast = true;
            u.blastImpulse = [
              (Math.random() - 0.5) * 140,
              (Math.random() - 0.5) * 140,
              90,
            ];
            u.buildingId = null;
            u.floor = 0;
            this.onUnitKilled(u);
          }
        }
        continue;
      }

      if (st.kind === "building" && baseDmg >= 75) {
        const halfW = st.w * 0.5;
        const halfH = st.h * 0.5;
        const dx = blastPos[0] - st.pos[0];
        const dy = blastPos[1] - st.pos[1];
        const distN = Math.abs(dy + halfH);
        const distS = Math.abs(dy - halfH);
        const distW = Math.abs(dx + halfW);
        const distE = Math.abs(dx - halfW);
        const minFace = Math.min(distN, distS, distW, distE);
        const side: "north" | "south" | "west" | "east" =
          minFace === distN
            ? "north"
            : minFace === distS
              ? "south"
              : minFace === distW
                ? "west"
                : "east";
        const spanHalf = side === "north" || side === "south" ? halfW - 22 : halfH - 22;
        const rawOff = side === "north" || side === "south" ? dx : dy;
        const offset = Math.max(-spanHalf, Math.min(spanHalf, rawOff));
        const fh = st.floorHeight ?? FLOOR_HEIGHT;
        const maxFl = Math.max(0, (st.floors ?? 1) - 1);
        const floor = Math.max(
          0,
          Math.min(maxFl, Math.floor((blastAlt - (st.baseAlt ?? 0)) / fh)),
        );
        const width = baseDmg >= 300 ? 76 : baseDmg >= 140 ? 58 : 44;
        if (!st.breaches) st.breaches = [];
        const dup = st.breaches.some(
          (b) => b.side === side && b.floor === floor && Math.abs(b.offset - offset) < 34,
        );
        if (!dup && st.breaches.length < 12) {
          st.breaches.push({ side, offset, width, floor });
          this.structureVersion += 1;
        }
      }
    }
  }

  private detonateDrone(drone: ShipState): void {
    if (!drone.alive || drone.role !== "drone") return;
    drone.alive = false;
    drone.detonated = true;
    drone.hp = 0;

    this.explosions.push({
      id: `blast-${this.nextId++}`,
      pos: [drone.pos[0], drone.pos[1]],
      altitude: Math.max(16, drone.altitude),
      team: drone.team,
      age: 0,
      maxAge: 0.85,
      scale: DRONE_BLAST_RADIUS,
      isBlast: true,
    });
    this.applyBlastStructureDamage(
      drone.pos,
      drone.altitude,
      DRONE_BLAST_RADIUS,
      DRONE_BLAST_DAMAGE,
      drone.team,
    );

    for (const target of this.ships) {
      if (!target.alive || target.id === drone.id || target.mountedInId) continue;
      const d2d = Math.hypot(
        target.pos[0] - drone.pos[0],
        target.pos[1] - drone.pos[1],
      );
      const targetAlt =
        target.role === "drone" ? target.altitude : target.altitude + 18;
      const dz = Math.abs(targetAlt - drone.altitude);
      const d = Math.hypot(d2d, dz * 0.8);
      if (d <= DRONE_BLAST_RADIUS) {
        if (this.isBlastBlocked(drone.pos, drone.altitude, target)) continue;
        const falloff = 1 - (d / DRONE_BLAST_RADIUS) * 0.55;
        // Shaped-charge anti-armor FPV warhead: exact/direct hit 1-shots tanks (~890 dmg) & trucks (~360 dmg)!
        const armorMult =
          target.role === "tank" ? 5.8 : target.role === "truck" ? 2.4 : 1.0;
        const dmg = Math.round(DRONE_BLAST_DAMAGE * falloff * armorMult);
        target.hp = Math.max(0, target.hp - dmg);
        if (target.team !== drone.team) {
          drone.damageDealt += dmg;
          drone.shotsHit += 1;
        }
        this.lastActionSec = this.elapsed;
        this.lastDamageSec = this.elapsed;
        if (target.hp <= 0) {
          if (target.role === "combatant") {
            const away = vecNorm([target.pos[0] - drone.pos[0], target.pos[1] - drone.pos[1]]);
            const force = 160 + falloff * 210;
            target.killedByBlast = true;
            target.blastImpulse = [away[0] * force, away[1] * force, 120 + falloff * 140];
          }
          this.onUnitKilled(target, drone);
        }
      }
    }
  }

  private detonateGrenade(g: GrenadeState): void {
    this.explosions.push({
      id: `frag-${this.nextId++}`,
      pos: [g.pos[0], g.pos[1]],
      altitude: g.altitude + 10,
      team: g.team,
      age: 0,
      maxAge: 0.65,
      scale: GRENADE_BLAST_RADIUS,
      isBlast: true,
    });
    this.applyBlastStructureDamage(
      g.pos,
      g.altitude + 8,
      GRENADE_BLAST_RADIUS,
      GRENADE_BLAST_DAMAGE,
      g.team,
    );

    const owner = this.ships.find((s) => s.id === g.ownerId);
    for (const target of this.ships) {
      if (!target.alive || target.mountedInId) continue;
      const d2d = Math.hypot(
        target.pos[0] - g.pos[0],
        target.pos[1] - g.pos[1],
      );
      const dz = Math.abs(target.altitude + 16 - g.altitude);
      const d3d = Math.hypot(d2d, dz * 1.35);
      if (d3d <= GRENADE_BLAST_RADIUS) {
        if (this.isBlastBlocked(g.pos, g.altitude + 6, target)) continue;
        const falloff = 1 - (d3d / GRENADE_BLAST_RADIUS) * 0.6;
        const armorMult =
          target.role === "tank" ? 0.05 : target.role === "truck" ? 0.3 : 1.0;
        const dmg = Math.round(GRENADE_BLAST_DAMAGE * falloff * armorMult);
        target.hp = Math.max(0, target.hp - dmg);
        this.lastActionSec = this.elapsed;
        this.lastDamageSec = this.elapsed;
        if (owner && target.team !== g.team) {
          owner.damageDealt += dmg;
          owner.shotsHit += 1;
        }
        if (target.hp <= 0) {
          if (target.role === "combatant") {
            const away = vecNorm([target.pos[0] - g.pos[0], target.pos[1] - g.pos[1]]);
            const force = 130 + falloff * 190;
            target.killedByBlast = true;
            target.blastImpulse = [away[0] * force, away[1] * force, 110 + falloff * 130];
          }
          this.onUnitKilled(target, owner);
        }
      }
    }
  }

  private detonateExplosiveProjectile(
    p: ProjectileState,
    hitPos: Vec2,
    hitAlt: number,
  ): void {
    const blastR = p.blastRadius ?? 110;
    const baseDmg = p.damage ?? 150;
    this.explosions.push({
      id: `${p.kind ?? "blast"}-${this.nextId++}`,
      pos: [hitPos[0], hitPos[1]],
      altitude: Math.max(8, hitAlt),
      team: p.team,
      age: 0,
      maxAge: 0.78,
      scale: blastR,
      isBlast: true,
    });
    this.applyBlastStructureDamage(
      hitPos,
      hitAlt,
      blastR,
      baseDmg,
      p.team,
    );

    const owner = this.ships.find((s) => s.id === p.ownerId);
    for (const target of this.ships) {
      if (!target.alive || target.mountedInId) continue;
      const d2d = Math.hypot(
        target.pos[0] - hitPos[0],
        target.pos[1] - hitPos[1],
      );
      const targetCenterAlt =
        target.role === "drone"
          ? target.altitude
          : target.role === "tank" || target.role === "truck"
            ? target.altitude + 24
            : target.altitude + 16;
      const dz = Math.abs(targetCenterAlt - hitAlt);
      const d3d = Math.hypot(Math.max(0, d2d - target.radius * 0.6), dz * 1.1);
      if (d3d <= blastR) {
        if (this.isBlastBlocked(hitPos, hitAlt + 4, target)) continue;
        const falloff = 1 - (d3d / blastR) * 0.55;
        const dmg = Math.round(baseDmg * falloff);
        target.hp = Math.max(0, target.hp - dmg);
        this.lastActionSec = this.elapsed;
        this.lastDamageSec = this.elapsed;
        if (owner && target.team !== p.team) {
          owner.damageDealt += dmg;
          owner.shotsHit += 1;
        }
        if (target.hp <= 0) {
          if (target.role === "combatant") {
            const away = vecNorm([target.pos[0] - hitPos[0], target.pos[1] - hitPos[1]]);
            const force = 220 + falloff * 260;
            target.killedByBlast = true;
            target.blastImpulse = [away[0] * force, away[1] * force, 150 + falloff * 180];
          }
          this.onUnitKilled(target, owner);
        }
      }
    }
  }

  stepFrame(dtRaw: number, triggerAi = true): void {
    if (this.status !== "running") return;
    const dt = Math.min(Math.max(dtRaw, 0.001), 0.05);
    this.elapsed += dt;
    this.aiAccum += dt;

    // 1. Update combatants & suicide drones (plus ballistic crash fall for shot-down drones!)
    for (const unit of this.ships) {
      if (!unit.alive) {
        if (this.era === "space") {
          // Dead starships drift slowly in zero-G space
          const spaceDrift = Math.exp(-0.85 * dt);
          unit.vel[0] *= spaceDrift;
          unit.vel[1] *= spaceDrift;
          unit.vz *= spaceDrift;
          unit.pos[0] += unit.vel[0] * dt;
          unit.pos[1] += unit.vel[1] * dt;
          unit.altitude += unit.vz * dt;
          continue;
        }
        if (unit.role === "drone" && !unit.detonated) {
          const crashGround = this.getGroundHeight(unit.pos[0], unit.pos[1]) + 3.2;
          if (unit.altitude > crashGround) {
            unit.vz -= 420 * dt;
            const airDrag = Math.exp(-1.1 * dt);
            unit.vel[0] *= airDrag;
            unit.vel[1] *= airDrag;
            unit.pos[0] += unit.vel[0] * dt;
            unit.pos[1] += unit.vel[1] * dt;
            unit.altitude += unit.vz * dt;
            if (unit.altitude <= crashGround) {
              unit.altitude = crashGround;
              unit.vel = [0, 0];
              unit.vz = 0;
              this.explosions.push({
                id: `crash-${this.nextId++}`,
                pos: [unit.pos[0], unit.pos[1]],
                altitude: crashGround + 4,
                team: unit.team,
                age: 0,
                maxAge: 0.32,
                scale: 22,
              });
            }
          }
        }
        continue;
      }

      // Mounted infantry ride inside their friendly transport truck
      if (unit.mountedInId) {
        const carrier = this.ships.find((s) => s.id === unit.mountedInId);
        if (!carrier || !carrier.alive) {
          unit.mountedInId = null;
        } else {
          unit.pos = [carrier.pos[0], carrier.pos[1]];
          unit.vel = [carrier.vel[0], carrier.vel[1]];
          unit.altitude = carrier.altitude + 22;
          unit.heading = [carrier.heading[0], carrier.heading[1]];
          unit.cooldown = Math.max(0, unit.cooldown - dt);
          unit.grenadeCooldown = Math.max(0, unit.grenadeCooldown - dt);
          unit.rocketCooldown = Math.max(0, unit.rocketCooldown - dt);
          unit.stamina = Math.min(unit.maxStamina, unit.stamina + STAMINA_REGEN_RATE * 1.5 * dt);
          unit.energy = Math.min(unit.maxEnergy, unit.energy + ENERGY_REGEN * dt);
          continue;
        }
      }

      const isDrone = unit.role === "drone";
      const isTank = unit.role === "tank";
      const isTruck = unit.role === "truck";
      const isVehicle = isTank || isTruck;
      const isCombatant = unit.role === "combatant";
      const isMovingIntent = vecLen(unit.thrust) > 0.1;
      const isCrouching = isCombatant && unit.crouching;
      const activelySprinting =
        isCombatant &&
        !isCrouching &&
        unit.sprinting &&
        !unit.sprintExhausted &&
        isMovingIntent &&
        unit.stamina > 0;

      if (isCombatant) {
        if (activelySprinting) {
          unit.stamina = Math.max(0, unit.stamina - STAMINA_DRAIN_RATE * dt);
          if (unit.stamina <= 0) {
            unit.sprintExhausted = true;
            unit.sprinting = false;
          }
        } else {
          const regen = isCrouching ? STAMINA_REGEN_RATE * 1.25 : STAMINA_REGEN_RATE;
          unit.stamina = Math.min(unit.maxStamina, unit.stamina + regen * dt);
          if (unit.sprintExhausted && unit.stamina >= STAMINA_RECOVER_THRESHOLD) {
            unit.sprintExhausted = false;
          }
        }
      }

      const speedMult = activelySprinting
        ? SPRINT_SPEED_MULT
        : isCrouching
          ? CROUCH_SPEED_MULT
          : 1;
      const accelMult = activelySprinting
        ? SPRINT_ACCEL_MULT
        : isCrouching
          ? CROUCH_ACCEL_MULT
          : 1;

      const isSpace = this.era === "space";
      const isCavalry = unit.unitClass === "cavalry";
      const isCatapult = unit.unitClass === "catapult";
      const isSpaceCruiser = unit.unitClass === "cruiser";
      const isSpaceFrigate = unit.unitClass === "frigate";
      const isSpaceFighter = unit.unitClass === "fighter";

      const maxAccel = isSpace
        ? isDrone
          ? 760
          : isSpaceFighter
            ? 680
            : isSpaceFrigate
              ? 440
              : 240
        : isCavalry
          ? 520
          : isCatapult
            ? 140
            : isDrone
              ? DRONE_MAX_ACCEL
              : isTank
                ? TANK_MAX_ACCEL
                : isTruck
                  ? TRUCK_MAX_ACCEL
                  : INFANTRY_MAX_ACCEL * accelMult;
      const maxSpeed = isSpace
        ? isDrone
          ? 560
          : isSpaceFighter
            ? 470
            : isSpaceFrigate
              ? 350
              : 205
        : isCavalry
          ? 345
          : isCatapult
            ? 90
            : isDrone
              ? DRONE_MAX_SPEED
              : isTank
                ? TANK_MAX_SPEED
                : isTruck
                  ? TRUCK_MAX_SPEED
                  : INFANTRY_MAX_SPEED * speedMult;
      const drag = isSpace
        ? isSpaceCruiser
          ? 1.15
          : 1.45
        : isCavalry
          ? 1.85
          : isDrone
            ? DRONE_DRAG
            : isTank
              ? TANK_DRAG
              : isTruck
                ? TRUCK_DRAG
                : INFANTRY_DRAG;

      unit.cooldown = Math.max(0, unit.cooldown - dt);
      unit.stairCooldown = Math.max(0, unit.stairCooldown - dt);
      unit.grenadeCooldown = Math.max(0, unit.grenadeCooldown - dt);
      unit.rocketCooldown = Math.max(0, unit.rocketCooldown - dt);
      unit.energy = Math.min(unit.maxEnergy, unit.energy + ENERGY_REGEN * dt);

      // Magazine reload timer for combatants, space frigates & heavy cannon/catapult/cruiser breech
      if (isCombatant || isSpaceFrigate) {
        if (unit.reloadTimer > 0) {
          unit.reloadTimer = Math.max(0, unit.reloadTimer - dt);
          if (unit.reloadTimer === 0 && unit.reserveAmmo > 0) {
            const needed = unit.maxAmmo - unit.ammo;
            const load = Math.min(needed, unit.reserveAmmo);
            unit.ammo += load;
            unit.reserveAmmo -= load;
          }
        } else if (unit.ammo === 0 && unit.reserveAmmo > 0) {
          unit.reloadTimer = RELOAD_DURATION;
        }
      } else if (isTank && unit.reloadTimer > 0) {
        unit.reloadTimer = Math.max(0, unit.reloadTimer - dt);
      }

      // Smoothly slew tank turret & 120mm cannon independently toward its target aim direction
      // while physically blocking the barrel from swinging through trees, poles, or building walls!
      if (isTank) {
        const barrelBlockedAt = (ang: number): boolean => {
          const bx = Math.cos(ang);
          const by = Math.sin(ang);
          const barrelAlt = unit.altitude + 42;
          for (const dist of [52, 88, 126]) {
            const px = unit.pos[0] + bx * dist;
            const py = unit.pos[1] + by * dist;
            for (const tree of this.trees) {
              if (barrelAlt > tree.baseAlt + tree.height + 6) continue;
              const r = tree.radius + 9;
              const dx = px - tree.pos[0];
              const dy = py - tree.pos[1];
              if (dx * dx + dy * dy < r * r) return true;
            }
            for (const pole of this.streetlights) {
              if (barrelAlt > pole.baseAlt + pole.height + 4) continue;
              const r = pole.radius + 7;
              const dx = px - pole.pos[0];
              const dy = py - pole.pos[1];
              if (dx * dx + dy * dy < r * r) return true;
            }
            for (const st of this.structures) {
              if (barrelAlt > (st.baseAlt ?? 0) + st.height + 4) continue;
              if (
                Math.abs(px - st.pos[0]) < st.w * 0.5 + 6 &&
                Math.abs(py - st.pos[1]) < st.h * 0.5 + 6
              ) {
                return true;
              }
            }
          }
          return false;
        };

        const curTh = unit.turretHeading ?? unit.heading;
        const tgtTh = unit.turretAim ?? unit.heading;
        const curAng = Math.atan2(curTh[1], curTh[0]);
        const tgtAng = Math.atan2(tgtTh[1], tgtTh[0]);
        let dAng = tgtAng - curAng;
        while (dAng > Math.PI) dAng -= Math.PI * 2;
        while (dAng < -Math.PI) dAng += Math.PI * 2;
        const maxTurretStep = 3.4 * dt;
        const step = Math.max(-maxTurretStep, Math.min(maxTurretStep, dAng));
        const candAng = curAng + step;
        if (!barrelBlockedAt(candAng)) {
          unit.turretHeading = [Math.cos(candAng), Math.sin(candAng)];
        } else if (barrelBlockedAt(curAng)) {
          // If hull drove the barrel close to an obstacle, slew away toward the clearer side
          const altPos = curAng + maxTurretStep;
          const altNeg = curAng - maxTurretStep;
          if (!barrelBlockedAt(altPos)) {
            unit.turretHeading = [Math.cos(altPos), Math.sin(altPos)];
          } else if (!barrelBlockedAt(altNeg)) {
            unit.turretHeading = [Math.cos(altNeg), Math.sin(altNeg)];
          }
        }
      }

      if (isSpace) {
        // Full zero-gravity 3D orbital thrusters for ALL ships!
        const accel = clampVec(unit.thrust, 1);
        unit.vel[0] += accel[0] * maxAccel * dt;
        unit.vel[1] += accel[1] * maxAccel * dt;
        const damping = Math.exp(-drag * dt);
        unit.vel[0] *= damping;
        unit.vel[1] *= damping;
        unit.vel = clampVec(unit.vel, maxSpeed);
        unit.pos[0] += unit.vel[0] * dt;
        unit.pos[1] += unit.vel[1] * dt;

        // Smooth ship nose yaw toward velocity
        const spd2d = vecLen(unit.vel);
        if (spd2d > 18) {
          const desAng = Math.atan2(unit.vel[1], unit.vel[0]);
          const curAng = Math.atan2(unit.heading[1], unit.heading[0]);
          let dAng = desAng - curAng;
          while (dAng > Math.PI) dAng -= Math.PI * 2;
          while (dAng < -Math.PI) dAng += Math.PI * 2;
          const turnCap = (isSpaceCruiser ? 1.5 : isSpaceFrigate ? 2.6 : 4.6) * dt;
          const nextAng = curAng + Math.max(-turnCap, Math.min(turnCap, dAng));
          unit.heading = [Math.cos(nextAng), Math.sin(nextAng)];
        }
      } else if (isTruck && !isCavalry) {
        // Real Ackermann / bicycle-model wheeled kinematics: trucks CANNOT rotate in place!
        const hAng = Math.atan2(unit.heading[1], unit.heading[0]);
        let fwdSpeed = unit.vel[0] * unit.heading[0] + unit.vel[1] * unit.heading[1];
        const thrustMag = vecLen(unit.thrust);
        let desiredSteer = 0;
        let throttle = 0;

        if (!unit.mountMode && thrustMag > 0.05) {
          const desAng = Math.atan2(unit.thrust[1], unit.thrust[0]);
          let diff = desAng - hAng;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;

          if (Math.abs(diff) > Math.PI * 0.72 && fwdSpeed < 65) {
            // Reverse + counter-steer to back out of tight spots
            throttle = -0.65;
            desiredSteer = Math.max(-0.62, Math.min(0.62, -Math.sign(diff) * 0.58));
          } else {
            throttle = Math.min(1, thrustMag);
            desiredSteer = Math.max(-0.62, Math.min(0.62, diff));
          }
        }

        const prevSteer = unit.steerAngle ?? 0;
        unit.steerAngle = prevSteer + (desiredSteer - prevSteer) * Math.min(1, dt * 7.5);

        // Realistic heavy 6x6 acceleration, braking & coasting (cannot start or stop instantaneously!)
        if (unit.mountMode) {
          // Smooth service braking to a halt for boarding
          const decel = TRUCK_BRAKE_DECEL * dt;
          if (Math.abs(fwdSpeed) <= decel) {
            fwdSpeed = 0;
          } else {
            fwdSpeed -= Math.sign(fwdSpeed) * decel;
          }
        } else if (Math.abs(throttle) > 0.02) {
          const brakingAgainstVel =
            (throttle > 0 && fwdSpeed < -5) || (throttle < 0 && fwdSpeed > 5);
          const rate = brakingAgainstVel ? TRUCK_BRAKE_DECEL : maxAccel;
          fwdSpeed += throttle * rate * dt;
          fwdSpeed *= Math.exp(-drag * dt);
        } else {
          // Gentle coasting deceleration
          const coast = TRUCK_COAST_DECEL * dt;
          if (Math.abs(fwdSpeed) <= coast) {
            fwdSpeed = 0;
          } else {
            fwdSpeed -= Math.sign(fwdSpeed) * coast;
          }
          fwdSpeed *= Math.exp(-drag * dt);
        }
        fwdSpeed = Math.max(-135, Math.min(maxSpeed, fwdSpeed));

        // Heading only rotates proportionally to forward/reverse wheel travel (zero spin when stationary!)
        const wheelbase = 104;
        const turnRate = (fwdSpeed / wheelbase) * Math.tan(unit.steerAngle);
        const nextAng = hAng + turnRate * dt;
        unit.heading = [Math.cos(nextAng), Math.sin(nextAng)];
        unit.vel = [unit.heading[0] * fwdSpeed, unit.heading[1] * fwdSpeed];
        unit.pos[0] += unit.vel[0] * dt;
        unit.pos[1] += unit.vel[1] * dt;
      } else if (isTank) {
        // Realistic 60-ton tracked tank kinematics: smooth acceleration, braking & neutral-steer hull rotation
        const hAng = Math.atan2(unit.heading[1], unit.heading[0]);
        let fwdSpeed = unit.vel[0] * unit.heading[0] + unit.vel[1] * unit.heading[1];
        const thrustMag = vecLen(unit.thrust);
        let nextAng = hAng;
        let throttle = 0;

        if (thrustMag > 0.05) {
          const desAng = Math.atan2(unit.thrust[1], unit.thrust[0]);
          let diff = desAng - hAng;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;

          // Tanks can neutral-steer their hull smoothly, then drive along hull heading
          const maxHullTurn = 1.35 * dt;
          nextAng = hAng + Math.max(-maxHullTurn, Math.min(maxHullTurn, diff));
          if (Math.abs(diff) > Math.PI * 0.75) {
            throttle = -Math.min(0.65, thrustMag);
          } else {
            throttle = Math.min(1, thrustMag) * Math.max(0, Math.cos(diff));
          }
        }

        if (Math.abs(throttle) > 0.02) {
          const brakingAgainstVel =
            (throttle > 0 && fwdSpeed < -4) || (throttle < 0 && fwdSpeed > 4);
          const rate = brakingAgainstVel ? TANK_BRAKE_DECEL : maxAccel;
          fwdSpeed += throttle * rate * dt;
          fwdSpeed *= Math.exp(-drag * dt);
        } else {
          // Tracked rolling brake deceleration (takes ~1s to halt from full speed)
          const decel = TANK_BRAKE_DECEL * 0.78 * dt;
          if (Math.abs(fwdSpeed) <= decel) {
            fwdSpeed = 0;
          } else {
            fwdSpeed -= Math.sign(fwdSpeed) * decel;
          }
        }
        fwdSpeed = Math.max(-68, Math.min(maxSpeed, fwdSpeed));

        unit.heading = [Math.cos(nextAng), Math.sin(nextAng)];
        unit.vel = [unit.heading[0] * fwdSpeed, unit.heading[1] * fwdSpeed];
        unit.pos[0] += unit.vel[0] * dt;
        unit.pos[1] += unit.vel[1] * dt;
      } else {
        const accel = clampVec(unit.thrust, 1);
        unit.vel[0] += accel[0] * maxAccel * dt;
        unit.vel[1] += accel[1] * maxAccel * dt;

        const damping = Math.exp(-drag * dt);
        unit.vel[0] *= damping;
        unit.vel[1] *= damping;

        unit.vel = clampVec(unit.vel, maxSpeed);
        unit.pos[0] += unit.vel[0] * dt;
        unit.pos[1] += unit.vel[1] * dt;
      }

      // Full 3D vertical flight physics for FPV drones & ALL Space 3D ships!
      if (isSpace) {
        const minAlt = SPACE_MIN_ALT;
        const maxAlt = SPACE_MAX_ALT;
        let vCmd = unit.climbThrust;
        if (unit.targetAltitude !== null) {
          const clampedTarget = Math.max(minAlt, Math.min(maxAlt, unit.targetAltitude));
          const diff = clampedTarget - unit.altitude;
          vCmd = Math.max(-1, Math.min(1, diff / 45));
        }
        const maxVAccel = isSpaceCruiser ? 220 : isSpaceFrigate ? 360 : 580;
        const maxVz = isSpaceCruiser ? 165 : isSpaceFrigate ? 280 : 420;
        unit.vz += Math.max(-1, Math.min(1, vCmd)) * maxVAccel * dt;
        unit.vz *= Math.exp(-1.5 * dt);
        unit.vz = Math.max(-maxVz, Math.min(maxVz, unit.vz));
        unit.altitude = Math.max(minAlt, Math.min(maxAlt, unit.altitude + unit.vz * dt));
        if ((unit.altitude <= minAlt && unit.vz < 0) || (unit.altitude >= maxAlt && unit.vz > 0)) {
          unit.vz = 0;
        }
      } else if (isDrone) {
        const groundZ = this.getGroundHeight(unit.pos[0], unit.pos[1]);
        const minDroneAlt = groundZ + DRONE_MIN_ALTITUDE;
        const maxDroneAlt = Math.max(DRONE_MAX_ALTITUDE, groundZ + DRONE_MAX_ALTITUDE);
        let vCmd = unit.climbThrust;
        if (unit.targetAltitude !== null) {
          const clampedTarget = Math.max(
            minDroneAlt,
            Math.min(maxDroneAlt, unit.targetAltitude),
          );
          const diff = clampedTarget - unit.altitude;
          vCmd = Math.max(-1, Math.min(1, diff / 22));
        }
        unit.vz += Math.max(-1, Math.min(1, vCmd)) * DRONE_MAX_VACCEL * dt;
        unit.vz *= Math.exp(-DRONE_VDRAG * dt);
        unit.vz = Math.max(-DRONE_MAX_VZ, Math.min(DRONE_MAX_VZ, unit.vz));
        unit.altitude = Math.max(
          minDroneAlt,
          Math.min(maxDroneAlt, unit.altitude + unit.vz * dt),
        );
        if (
          (unit.altitude <= minDroneAlt && unit.vz < 0) ||
          (unit.altitude >= maxDroneAlt && unit.vz > 0)
        ) {
          unit.vz = 0;
        }
      }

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

      // Collision:
      // - Combatants walk through ground-floor doorways and stay contained on upper floors.
      // - Drones fly in full 3D: rooftops above (floors - 1) * FLOOR_HEIGHT are OPEN AIR so drones can dive-bomb rooftop snipers!
      for (const st of this.structures) {
        const baseAlt = st.baseAlt ?? 0;
        if (st.kind === "building") {
          if (isVehicle) {
            // Tanks & trucks use exact 2D OBB footprints (including tank cannon muzzle!) so nothing clips inside buildings!
            const preVx = unit.vel[0];
            const preVy = unit.vel[1];
            const bounce = isTank ? 0.28 : 0.42;
            const vHalfLen = isTank ? TANK_HALF_LEN : TRUCK_HALF_LEN;
            const vHalfW = isTank ? TANK_HALF_W : TRUCK_HALF_W;
            const fwdOff = isTank ? TANK_FWD_OFFSET : 0;
            const obbPos: Vec2 = [
              unit.pos[0] + unit.heading[0] * fwdOff,
              unit.pos[1] + unit.heading[1] * fwdOff,
            ];
            const hit = resolveObbRect2DCollision(
              obbPos,
              unit.vel,
              unit.heading,
              vHalfLen,
              vHalfW,
              {
                cx: st.pos[0],
                cy: st.pos[1],
                w: st.w,
                h: st.h,
              },
              bounce,
            );
            if (hit) {
              unit.pos[0] = obbPos[0] - unit.heading[0] * fwdOff;
              unit.pos[1] = obbPos[1] - unit.heading[1] * fwdOff;
              const dv = Math.hypot(unit.vel[0] - preVx, unit.vel[1] - preVy);
              const impactSpd = dv / (1 + bounce);
              this.applyVehicleImpact(unit, impactSpd, unit.pos);
              if (!unit.mountMode && vecLen(unit.thrust) > 0.25 && vecLen(unit.vel) < 40) {
                const away = vecNorm([unit.pos[0] - st.pos[0], unit.pos[1] - st.pos[1]]);
                const tangA: Vec2 = [-away[1], away[0]];
                const tangB: Vec2 = [away[1], -away[0]];
                const dotA = tangA[0] * unit.thrust[0] + tangA[1] * unit.thrust[1];
                const dotB = tangB[0] * unit.thrust[0] + tangB[1] * unit.thrust[1];
                const slide = dotA > dotB + 0.05 ? tangA : dotB > dotA + 0.05 ? tangB : unit.index % 2 === 0 ? tangA : tangB;
                unit.vel[0] += slide[0] * maxAccel * 0.55 * dt;
                unit.vel[1] += slide[1] * maxAccel * 0.55 * dt;
              }
            }
          } else if (isDrone) {
            const floors = st.floors ?? 1;
            const fh = st.floorHeight ?? FLOOR_HEIGHT;
            const enclosedTop =
              baseAlt + (floors >= 2 ? (floors - 1) * fh + 6 : st.height + 6);
            if (unit.altitude <= enclosedTop) {
              resolveCircleRect2DCollision(unit.pos, unit.vel, unit.radius, {
                cx: st.pos[0],
                cy: st.pos[1],
                w: st.w,
                h: st.h,
              });
            }
          } else {
            const wallSegs = getBuildingWallSegments(st, unit.floor, false);
            for (const seg of wallSegs) {
              resolveCircleRect2DCollision(unit.pos, unit.vel, unit.radius, seg);
            }
          }
        } else {
          if (unit.altitude >= baseAlt + st.height) continue;
          const preVx = unit.vel[0];
          const preVy = unit.vel[1];
          const bounce = isVehicle ? (isTank ? 0.28 : 0.42) : 0;
          let hit = false;
          if (isVehicle) {
            const fwdOff = isTank ? TANK_FWD_OFFSET : 0;
            const obbPos: Vec2 = [
              unit.pos[0] + unit.heading[0] * fwdOff,
              unit.pos[1] + unit.heading[1] * fwdOff,
            ];
            hit = resolveObbRect2DCollision(
              obbPos,
              unit.vel,
              unit.heading,
              isTank ? TANK_HALF_LEN : TRUCK_HALF_LEN,
              isTank ? TANK_HALF_W : TRUCK_HALF_W,
              {
                cx: st.pos[0],
                cy: st.pos[1],
                w: st.w,
                h: st.h,
              },
              bounce,
            );
            if (hit) {
              unit.pos[0] = obbPos[0] - unit.heading[0] * fwdOff;
              unit.pos[1] = obbPos[1] - unit.heading[1] * fwdOff;
            }
          } else {
            hit = resolveCircleRect2DCollision(
              unit.pos,
              unit.vel,
              unit.radius,
              {
                cx: st.pos[0],
                cy: st.pos[1],
                w: st.w,
                h: st.h,
              },
              bounce,
            );
          }
          if (hit && isVehicle) {
            const dv = Math.hypot(unit.vel[0] - preVx, unit.vel[1] - preVy);
            this.applyVehicleImpact(unit, dv / (1 + bounce), unit.pos);
          }
        }
      }

      // Solid collision with tree trunks & streetlight poles so trucks, tanks & soldiers never pass through them!
      if (!isDrone) {
        const vHalfLen = isTank ? TANK_HALF_LEN : TRUCK_HALF_LEN;
        const vHalfW = isTank ? TANK_HALF_W : TRUCK_HALF_W;
        const fwdOff = isTank ? TANK_FWD_OFFSET : 0;
        const checkSolidCylinders = (
          items: ReadonlyArray<{ pos: Vec2; radius: number }>,
          dmgMult: number,
        ) => {
          for (const obj of items) {
            if (isVehicle) {
              const bounce = isTank ? 0.28 : 0.42;
              const obbPos: Vec2 = [
                unit.pos[0] + unit.heading[0] * fwdOff,
                unit.pos[1] + unit.heading[1] * fwdOff,
              ];
              const res = resolveObbCircle2DCollision(
                obbPos,
                unit.vel,
                unit.heading,
                vHalfLen,
                vHalfW,
                obj.pos[0],
                obj.pos[1],
                obj.radius,
                bounce,
              );
              if (!res.hit) continue;
              unit.pos[0] = obbPos[0] - unit.heading[0] * fwdOff;
              unit.pos[1] = obbPos[1] - unit.heading[1] * fwdOff;
              if (res.impactSpeed > 0) {
                this.applyVehicleImpact(unit, res.impactSpeed, obj.pos, dmgMult);
              }
              if (!unit.mountMode && vecLen(unit.thrust) > 0.2 && vecLen(unit.vel) < 45) {
                const tangA: Vec2 = [-res.ny, res.nx];
                const tangB: Vec2 = [res.ny, -res.nx];
                const dotA = tangA[0] * unit.thrust[0] + tangA[1] * unit.thrust[1];
                const dotB = tangB[0] * unit.thrust[0] + tangB[1] * unit.thrust[1];
                const slide = dotA >= dotB ? tangA : tangB;
                unit.vel[0] += slide[0] * maxAccel * 0.45 * dt;
                unit.vel[1] += slide[1] * maxAccel * 0.45 * dt;
              }
            } else {
              const minDist = unit.radius + obj.radius;
              const dx = unit.pos[0] - obj.pos[0];
              const dy = unit.pos[1] - obj.pos[1];
              const distSq = dx * dx + dy * dy;
              if (distSq >= minDist * minDist) continue;
              const dist = distSq > 1e-5 ? Math.sqrt(distSq) : 1;
              const nx = distSq > 1e-5 ? dx / dist : 1;
              const ny = distSq > 1e-5 ? dy / dist : 0;
              const overlap = minDist - dist;
              unit.pos[0] += nx * overlap;
              unit.pos[1] += ny * overlap;
              const vn = unit.vel[0] * nx + unit.vel[1] * ny;
              if (vn < 0) {
                unit.vel[0] -= vn * nx;
                unit.vel[1] -= vn * ny;
              }
            }
          }
        };
        checkSolidCylinders(this.trees, 0.85);
        checkSolidCylinders(this.streetlights, 0.75);
      }

      // Track current building & smoothly follow ground terrain or building floor elevation
      if (isSpace) {
        unit.buildingId = null;
        unit.floor = 0;
      } else if (isVehicle) {
        unit.buildingId = null;
        unit.floor = 0;
        unit.altitude = this.getGroundHeight(unit.pos[0], unit.pos[1]);
      } else if (!isDrone) {
        let insideBuilding: ArenaStructure | null = null;
        for (const st of this.structures) {
          if (st.kind === "building" && pointInsideRect(unit.pos[0], unit.pos[1], st, 0)) {
            insideBuilding = st;
            break;
          }
        }
        unit.buildingId = insideBuilding ? insideBuilding.id : null;
        if (!insideBuilding && unit.floor > 0) {
          unit.floor = 0;
        }
        const targetAlt = insideBuilding
          ? (insideBuilding.baseAlt ?? 0) +
            unit.floor * (insideBuilding.floorHeight ?? FLOOR_HEIGHT)
          : this.getGroundHeight(unit.pos[0], unit.pos[1]);
        const diffAlt = targetAlt - unit.altitude;
        if (!insideBuilding && Math.abs(diffAlt) < 18) {
          // Hug terrain ramps smoothly without lagging behind slopes
          unit.altitude = targetAlt;
        } else if (Math.abs(diffAlt) > 0.25) {
          const stepAlt = Math.sign(diffAlt) * CLIMB_SPEED * dt;
          if (Math.abs(stepAlt) >= Math.abs(diffAlt)) {
            unit.altitude = targetAlt;
          } else {
            unit.altitude += stepAlt;
          }
        } else {
          unit.altitude = targetAlt;
        }
      }

      const speed = vecLen(unit.vel);
      if (!isVehicle && speed > 8) {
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

      // Proximity detonation for suicide drones (snappy 3D proximity fuse)
      if (isDrone) {
        const nearEnemy = this.ships.find((other) => {
          if (!other.alive || other.team === unit.team) return false;
          const d2d = Math.hypot(
            other.pos[0] - unit.pos[0],
            other.pos[1] - unit.pos[1],
          );
          const otherAlt =
            other.role === "drone" ? other.altitude : other.altitude + 18;
          const dz = Math.abs(otherAlt - unit.altitude);
          return d2d <= DRONE_DETONATE_TRIGGER && dz <= DRONE_DETONATE_TRIGGER;
        });
        if (nearEnemy) {
          this.detonateDrone(unit);
        }
      }
    }

    // 1a. Keep mounted passengers strictly synced to their carrier's post-movement position
    for (const unit of this.ships) {
      if (!unit.alive || !unit.mountedInId) continue;
      const carrier = this.ships.find((s) => s.id === unit.mountedInId);
      if (carrier && carrier.alive) {
        unit.pos = [carrier.pos[0], carrier.pos[1]];
        unit.vel = [carrier.vel[0], carrier.vel[1]];
        unit.altitude = carrier.altitude + 22;
        unit.heading = [carrier.heading[0], carrier.heading[1]];
      }
    }

    // 1b. Vehicle crush: moving tanks & trucks driving over any unmounted soldier (enemy OR friendly!) crush them!
    for (const vehicle of this.ships) {
      if (
        !vehicle.alive ||
        (vehicle.role !== "tank" && vehicle.role !== "truck")
      ) {
        continue;
      }
      if (vecLen(vehicle.vel) < VEHICLE_CRUSH_MIN_SPEED) continue;
      for (const victim of this.ships) {
        if (
          !victim.alive ||
          victim.role !== "combatant" ||
          victim.mountedInId
        ) {
          continue;
        }
        const crushAltDiff =
          this.era === "space" || victim.buildingId
            ? Math.abs(vehicle.altitude - victim.altitude)
            : Math.abs(victim.altitude - this.getGroundHeight(victim.pos[0], victim.pos[1]));
        if (crushAltDiff > 26) continue;
        const d = Math.hypot(
          victim.pos[0] - vehicle.pos[0],
          victim.pos[1] - vehicle.pos[1],
        );
        if (d <= vehicle.radius + victim.radius - 4) {
          const prevHp = victim.hp;
          victim.hp = 0;
          const vehSpd = vecLen(vehicle.vel);
          const vxDir = vehSpd > 1e-4 ? vehicle.vel[0] / vehSpd : vehicle.heading[0];
          const vyDir = vehSpd > 1e-4 ? vehicle.vel[1] / vehSpd : vehicle.heading[1];
          const lat =
            (victim.pos[0] - vehicle.pos[0]) * -vyDir +
            (victim.pos[1] - vehicle.pos[1]) * vxDir;
          // Fast truck hit or glancing/angled bumper strike launches & bounces the soldier;
          // slow dead-center roll-over or heavy tank track crush squashes them flat!
          const shouldLaunch =
            (vehicle.role === "truck" && vehSpd >= 115) ||
            (Math.abs(lat) > 14 && vehSpd >= 75);
          if (shouldLaunch) {
            const sideSign = lat >= 0 ? 1 : -1;
            const sideKick = Math.min(185, 55 + Math.abs(lat) * 2.4 + vehSpd * 0.28);
            victim.deathStyle = "launch";
            victim.killedByBlast = true;
            victim.blastImpulse = [
              vehicle.vel[0] * 1.18 + -vyDir * sideSign * sideKick,
              vehicle.vel[1] * 1.18 + vxDir * sideSign * sideKick,
              Math.min(270, 115 + vehSpd * 0.56),
            ];
          } else {
            victim.deathStyle = "squashed";
          }
          if (victim.team !== vehicle.team) {
            vehicle.damageDealt += prevHp;
          }
          this.lastActionSec = this.elapsed;
          this.lastDamageSec = this.elapsed;
          this.onUnitKilled(victim, vehicle);
          this.explosions.push({
            id: `crush-${this.nextId++}`,
            pos: [victim.pos[0], victim.pos[1]],
            altitude: victim.altitude + 10,
            team: vehicle.team,
            age: 0,
            maxAge: 0.28,
            scale: 24,
          });
        }
      }
    }

    // 1c. Solid separation collision (living units + burned-out tank/truck wrecks so nothing drives through wrecks!)
    const solidForSep = this.ships.filter(
      (s) =>
        (s.alive && !s.mountedInId) ||
        (!s.alive && (s.role === "tank" || s.role === "truck")),
    );
    const solidRelAlts =
      this.era === "space"
        ? null
        : solidForSep.map((u) =>
            u.role === "tank" || u.role === "truck" || u.role === "drone"
              ? 0
              : u.altitude - this.getGroundHeight(u.pos[0], u.pos[1]),
          );
    const getUnitMass = (u: ShipState): number =>
      u.role === "tank" ? 12 : u.role === "truck" ? 5 : 1;

    for (let i = 0; i < solidForSep.length; i++) {
      const a = solidForSep[i];
      for (let j = i + 1; j < solidForSep.length; j++) {
        const b = solidForSep[j];
        if (!a.alive && !b.alive) continue;
        // Drones only collide with drones (and ground units with ground units) within vertical overlap
        const aAir = a.role === "drone";
        const bAir = b.role === "drone";
        if (aAir !== bAir) continue;
        // Let moving living tanks/trucks drive straight over any unmounted soldier (enemy or friendly) to crush them
        if (
          (a.alive &&
            (a.role === "tank" || a.role === "truck") &&
            b.alive &&
            b.role === "combatant" &&
            vecLen(a.vel) >= VEHICLE_CRUSH_MIN_SPEED) ||
          (b.alive &&
            (b.role === "tank" || b.role === "truck") &&
            a.alive &&
            a.role === "combatant" &&
            vecLen(b.vel) >= VEHICLE_CRUSH_MIN_SPEED)
        ) {
          continue;
        }
        const aVeh = a.role === "tank" || a.role === "truck";
        const bVeh = b.role === "tank" || b.role === "truck";
        const vertTol = aAir ? 24 : 34;
        if (this.era === "space" || aAir) {
          if (Math.abs(a.altitude - b.altitude) >= vertTol) continue;
        } else if (!(aVeh && bVeh)) {
          // On ground maps, vehicles always share the terrain surface (even across steep slopes),
          // while infantry/building collisions compare height above local ground or building floors.
          const altDiff =
            a.buildingId || b.buildingId
              ? Math.abs(a.altitude - b.altitude)
              : Math.abs(solidRelAlts![i] - solidRelAlts![j]);
          if (altDiff >= vertTol) continue;
        }
        let nx = 1;
        let ny = 0;
        let overlap = 0;

        if (aVeh && bVeh) {
          // Exact 2D OBB-vs-OBB separation for vehicle-to-vehicle & vehicle-to-wreck collisions
          const aOff = a.role === "tank" ? TANK_FWD_OFFSET : 0;
          const bOff = b.role === "tank" ? TANK_FWD_OFFSET : 0;
          const obbRes = testObbObb2D(
            [a.pos[0] + a.heading[0] * aOff, a.pos[1] + a.heading[1] * aOff],
            a.heading,
            a.role === "tank" ? TANK_HALF_LEN : TRUCK_HALF_LEN,
            a.role === "tank" ? TANK_HALF_W : TRUCK_HALF_W,
            [b.pos[0] + b.heading[0] * bOff, b.pos[1] + b.heading[1] * bOff],
            b.heading,
            b.role === "tank" ? TANK_HALF_LEN : TRUCK_HALF_LEN,
            b.role === "tank" ? TANK_HALF_W : TRUCK_HALF_W,
          );
          if (!obbRes.hit) continue;
          nx = obbRes.nx;
          ny = obbRes.ny;
          overlap = obbRes.overlap;
        } else {
          const minDist = a.radius + b.radius + 2;
          const dx = b.pos[0] - a.pos[0];
          const dy = b.pos[1] - a.pos[1];
          const distSq = dx * dx + dy * dy;
          if (distSq >= minDist * minDist) continue;

          let dist = 0;
          if (distSq > 1e-5) {
            dist = Math.sqrt(distSq);
            nx = dx / dist;
            ny = dy / dist;
          } else {
            const fallbackAng = (a.index * 1.7 + b.index * 2.3) % (Math.PI * 2);
            nx = Math.cos(fallbackAng);
            ny = Math.sin(fallbackAng);
          }
          overlap = minDist - dist;
        }

        // Dead vehicle wrecks are planted heavy obstacles (invMass = 0)
        const invMa = a.alive ? 1 / getUnitMass(a) : 0;
        const invMb = b.alive ? 1 / getUnitMass(b) : 0;
        const invSum = invMa + invMb;
        if (invSum <= 0) continue;
        const pushA = overlap * (invMa / invSum);
        const pushB = overlap * (invMb / invSum);

        a.pos[0] -= nx * pushA;
        a.pos[1] -= ny * pushA;
        b.pos[0] += nx * pushB;
        b.pos[1] += ny * pushB;

        // Vehicle-vs-vehicle & vehicle-vs-wreck collision recoil & ramming damage!
        if (aVeh && bVeh) {
          const rvx = (b.alive ? b.vel[0] : 0) - (a.alive ? a.vel[0] : 0);
          const rvy = (b.alive ? b.vel[1] : 0) - (a.alive ? a.vel[1] : 0);
          const relNormal = rvx * nx + rvy * ny; // negative when approaching
          if (relNormal < 0) {
            const e = 0.42;
            const jImp = (-(1 + e) * relNormal) / invSum;
            if (a.alive) {
              a.vel[0] -= jImp * invMa * nx;
              a.vel[1] -= jImp * invMa * ny;
            }
            if (b.alive) {
              b.vel[0] += jImp * invMb * nx;
              b.vel[1] += jImp * invMb * ny;
            }
            const hitMid: Vec2 = [(a.pos[0] + b.pos[0]) * 0.5, (a.pos[1] + b.pos[1]) * 0.5];
            const impactSpd = -relNormal;
            if (a.alive) {
              this.applyVehicleImpact(a, impactSpd, hitMid, getUnitMass(b) / getUnitMass(a));
            }
            if (b.alive) {
              this.applyVehicleImpact(b, impactSpd, hitMid, getUnitMass(a) / getUnitMass(b));
            }
          }
        }

        // Re-clamp inside arena perimeter
        for (const u of [a, b]) {
          const r = vecLen(u.pos);
          const maxR = ARENA_RADIUS - u.radius;
          if (r > maxR) {
            u.pos[0] = (u.pos[0] / r) * maxR;
            u.pos[1] = (u.pos[1] / r) * maxR;
          }
        }
      }
    }

    // 2. Update rifle tracer rounds, AT rockets & 120mm tank shells + 3D hit detection
    const survivingProjectiles: ProjectileState[] = [];
    for (const p of this.projectiles) {
      p.age += dt;
      if (p.age >= p.maxAge) continue;

      const prevPos: Vec2 = [p.pos[0], p.pos[1]];
      const prevAlt = p.altitude;
      if (p.kind === "shell") {
        p.vz -= TANK_SHELL_GRAVITY * dt;
      } else if (p.kind === "boulder") {
        p.vz -= BOULDER_GRAVITY * dt;
      } else if (p.kind === "arrow") {
        p.vz -= ARROW_GRAVITY * dt;
      }
      p.pos[0] += p.vel[0] * dt;
      p.pos[1] += p.vel[1] * dt;
      p.altitude += p.vz * dt;

      const isExplosiveProj =
        p.kind === "rocket" ||
        p.kind === "shell" ||
        p.kind === "boulder" ||
        p.kind === "torpedo";

      if (this.era === "space") {
        if (
          vecLen(p.pos) > ARENA_RADIUS ||
          p.altitude < SPACE_MIN_ALT - 200 ||
          p.altitude > SPACE_MAX_ALT + 200
        ) {
          continue;
        }
      } else {
        const terrainZ = this.getGroundHeight(p.pos[0], p.pos[1]);
        if (vecLen(p.pos) > ARENA_RADIUS || p.altitude > 1200) {
          continue;
        }
        if (p.altitude < terrainZ) {
          if (isExplosiveProj) {
            this.detonateExplosiveProjectile(p, p.pos, terrainZ + 6);
          } else {
            this.explosions.push({
              id: `exp-${this.nextId++}`,
              pos: [p.pos[0], p.pos[1]],
              altitude: terrainZ + 4,
              team: p.team,
              age: 0,
              maxAge: 0.14,
              scale: 10,
            });
          }
          continue;
        }
      }

      let blocked = false;
      for (const st of this.structures) {
        if (segmentBlockedByStructure3D(prevPos, prevAlt, p.pos, p.altitude, st)) {
          blocked = true;
          if (isExplosiveProj) {
            this.detonateExplosiveProjectile(
              p,
              p.pos,
              this.era === "space" ? p.altitude : Math.max(8, p.altitude),
            );
          } else {
            // Bullets hitting civilian cars damage and eventually blow them up!
            if (!st.collapsed && this.isCivilianCar(st)) {
              if (st.maxHp === undefined || st.hp === undefined) {
                st.maxHp = 110;
                st.hp = 110;
              }
              st.hp = Math.max(0, st.hp - (p.damage ?? BULLET_DAMAGE));
              if (st.hp <= 0) {
                st.collapsed = true;
                st.height = 14;
                this.structureVersion += 1;
                this.detonateCivilianCar(st, p.team);
              }
            }
            this.explosions.push({
              id: `exp-${this.nextId++}`,
              pos: [p.pos[0], p.pos[1]],
              altitude: Math.max(8, p.altitude),
              team: p.team,
              age: 0,
              maxAge: 0.16,
              scale: 12,
            });
          }
          break;
        }
      }
      if (blocked) continue;

      let hit = false;
      for (const unit of this.ships) {
        if (unit.id === p.ownerId || unit.mountedInId) continue;
        const isVehHull =
          (unit.role === "tank" || unit.role === "truck") &&
          !(this.era === "medieval" && unit.unitClass === "cavalry");
        if (!unit.alive && !isVehHull) continue;

        const unitCenterAlt =
          this.era === "space" || unit.role === "drone"
            ? unit.altitude
            : isVehHull
              ? unit.altitude + 26
              : unit.altitude + (unit.crouching ? 12 : 18);
        const verticalTol =
          this.era === "space"
            ? unit.radius + 16
            : unit.role === "drone"
              ? 28
              : isVehHull
                ? 34
                : unit.crouching
                  ? 18
                  : 24;

        let projHitUnit = false;
        if (isVehHull && this.era !== "space") {
          projHitUnit = this.segmentBlockedByVehicle(
            prevPos,
            prevAlt,
            p.pos,
            p.altitude,
            unit,
          );
        } else {
          const d = Math.hypot(unit.pos[0] - p.pos[0], unit.pos[1] - p.pos[1]);
          projHitUnit =
            d <= unit.radius + 7 &&
            Math.abs(p.altitude - unitCenterAlt) <= verticalTol;
        }

        if (projHitUnit) {
          hit = true;
          if (!unit.alive) {
            // Destroyed tank/truck wrecks physically stop bullets & detonate rockets/shells as hard steel cover!
            if (isExplosiveProj) {
              this.detonateExplosiveProjectile(p, p.pos, unitCenterAlt);
            } else {
              this.explosions.push({
                id: `exp-${this.nextId++}`,
                pos: [p.pos[0], p.pos[1]],
                altitude: p.altitude,
                team: p.team,
                age: 0,
                maxAge: 0.16,
                scale: 12,
              });
            }
            break;
          }
          if (isExplosiveProj) {
            this.detonateExplosiveProjectile(p, p.pos, unitCenterAlt);
          } else {
            const rawDmg = p.damage ?? BULLET_DAMAGE;
            // Modern tank composite armor completely ricochets small-arms bullets (0 dmg);
            // Armored trucks heavily resist bullets (15%); Knight shields halve arrows (50%); Cruisers resist lasers (35%)
            const armorMult =
              p.kind === "arrow" && unit.unitClass === "knight"
                ? 0.5
                : this.era === "space"
                  ? unit.role === "tank"
                    ? 0.35
                    : unit.role === "truck"
                      ? 0.72
                      : 1.0
                  : unit.role === "tank"
                    ? 0.0
                    : unit.role === "truck"
                      ? 0.15
                      : 1.0;
            const dmg = armorMult <= 0 ? 0 : Math.max(1, Math.round(rawDmg * armorMult));
            if (dmg > 0) {
              unit.hp = Math.max(0, unit.hp - dmg);
              this.lastActionSec = this.elapsed;
              this.lastDamageSec = this.elapsed;
            }
            const owner = this.ships.find((s) => s.id === p.ownerId);
            if (owner && unit.team !== p.team && dmg > 0) {
              owner.shotsHit += 1;
              owner.damageDealt += dmg;
            }
            this.explosions.push({
              id: `exp-${this.nextId++}`,
              pos: [p.pos[0], p.pos[1]],
              altitude: p.altitude,
              team: p.team,
              age: 0,
              maxAge: unit.hp <= 0 ? 0.65 : 0.2,
              scale: unit.hp <= 0 ? 44 : dmg === 0 ? 10 : 15,
            });

            if (unit.hp <= 0) {
              this.onUnitKilled(unit, owner);
            }
          }
          break;
        }
      }

      if (!hit) survivingProjectiles.push(p);
    }
    this.projectiles = survivingProjectiles;

    // 3. Update ballistic frag grenades
    const survivingGrenades: GrenadeState[] = [];
    for (const g of this.grenades) {
      g.age += dt;
      const prevAlt = g.altitude;
      g.vz -= GRENADE_GRAVITY * dt;
      g.pos[0] += g.vel[0] * dt;
      g.pos[1] += g.vel[1] * dt;
      g.altitude += g.vz * dt;

      // Ground bounce (follows local terrain elevation!)
      const groundBounceZ = this.getGroundHeight(g.pos[0], g.pos[1]) + 3;
      if (g.altitude <= groundBounceZ) {
        g.altitude = groundBounceZ;
        if (g.vz < -20) {
          g.vz = -g.vz * 0.38;
        } else {
          g.vz = 0;
        }
        g.vel[0] *= 0.65;
        g.vel[1] *= 0.65;
      }

      // Arena perimeter bounce
      const r = vecLen(g.pos);
      if (r > ARENA_RADIUS - 6) {
        const nx = g.pos[0] / r;
        const ny = g.pos[1] / r;
        g.pos[0] = nx * (ARENA_RADIUS - 6);
        g.pos[1] = ny * (ARENA_RADIUS - 6);
        const vn = g.vel[0] * nx + g.vel[1] * ny;
        if (vn > 0) {
          g.vel[0] -= 1.45 * vn * nx;
          g.vel[1] -= 1.45 * vn * ny;
        }
      }

      // Structure & building floor/wall bounce
      for (const st of this.structures) {
        const baseAlt = st.baseAlt ?? 0;
        if (st.kind === "building") {
          const floors = st.floors ?? 1;
          const fh = st.floorHeight ?? FLOOR_HEIGHT;
          if (pointInsideRect(g.pos[0], g.pos[1], st, 0)) {
            // Bounce on interior floor slabs when falling onto them
            for (let f = 1; f < floors; f++) {
              const slabZ = baseAlt + f * fh;
              if (prevAlt >= slabZ && g.altitude < slabZ + 3) {
                g.altitude = slabZ + 3;
                g.vz = g.vz < -20 ? -g.vz * 0.38 : 0;
                g.vel[0] *= 0.65;
                g.vel[1] *= 0.65;
              }
            }
          }
          const gFloor = Math.max(
            0,
            Math.min(floors - 1, Math.floor((g.altitude - baseAlt) / fh)),
          );
          if (g.altitude >= baseAlt - 4 && g.altitude < baseAlt + st.height) {
            const wallSegs = getBuildingWallSegments(st, gFloor, true);
            for (const seg of wallSegs) {
              resolveCircleRect2DCollision(g.pos, g.vel, 5, seg, 0.45);
            }
          }
        } else if (g.altitude >= baseAlt - 4 && g.altitude < baseAlt + st.height) {
          resolveCircleRect2DCollision(
            g.pos,
            g.vel,
            5,
            { cx: st.pos[0], cy: st.pos[1], w: st.w, h: st.h },
            0.45,
          );
        }
      }

      if (g.age >= g.fuse) {
        this.detonateGrenade(g);
      } else {
        survivingGrenades.push(g);
      }
    }
    this.grenades = survivingGrenades;

    // 4. Age effects
    this.explosions = this.explosions.filter((e) => {
      e.age += dt;
      return e.age < e.maxAge;
    });
    this.radioPulses = this.radioPulses.filter((r) => {
      r.age += dt;
      return r.age < r.maxAge;
    });

    // 5. Win & stalemate check
    const livingShips = this.ships.filter((s) => s.alive);
    const blueAlive = livingShips.filter((s) => s.team === "blue").length;
    const redAlive = livingShips.filter((s) => s.team === "red").length;

    if (livingShips.length > 0) {
      const avgSpeed =
        livingShips.reduce((sum, u) => sum + vecLen(u.vel), 0) /
        livingShips.length;
      if (avgSpeed < 26) {
        this.lowMovementSec += dt;
      } else {
        this.lowMovementSec = Math.max(0, this.lowMovementSec - dt * 2);
      }
    }

    const noWeaponsLeft =
      livingShips.length > 0 &&
      this.projectiles.length === 0 &&
      this.grenades.length === 0 &&
      !livingShips.some(
        (u) =>
          u.role === "drone" ||
          u.ammo > 0 ||
          u.reserveAmmo > 0 ||
          u.grenades > 0 ||
          u.rockets > 0,
      );

    const noActionStalemate =
      this.elapsed >= STALEMATE_MIN_ELAPSED_SEC &&
      this.elapsed - this.lastActionSec >= STALEMATE_NO_ACTION_SEC;
    const campingStalemate =
      this.elapsed >= STALEMATE_MIN_ELAPSED_SEC &&
      this.elapsed - this.lastDamageSec >= STALEMATE_CAMPING_SEC &&
      this.lowMovementSec >= STALEMATE_CAMPING_SEC;

    if (
      blueAlive === 0 ||
      redAlive === 0 ||
      this.elapsed >= ROUND_DURATION_SEC ||
      noWeaponsLeft ||
      noActionStalemate ||
      campingStalemate
    ) {
      this.finishRound(noWeaponsLeft || noActionStalemate || campingStalemate);
      return;
    }

    // 6. Trigger SafeScript AI tick at 10 Hz
    if (this.aiAccum > AI_TICK_INTERVAL * 2) {
      this.aiAccum = AI_TICK_INTERVAL * 2;
    }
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
          const isTank = unit.role === "tank";
          const isTruck = unit.role === "truck";
          const isCombatant = unit.role === "combatant";
          const unitEyeAlt = isDrone
            ? unit.altitude
            : isTank || isTruck
              ? unit.altitude + 34
              : unit.altitude +
                (unit.crouching ? INFANTRY_CROUCH_EYE_HEIGHT : INFANTRY_EYE_HEIGHT);

          const enemies: Array<Record<string, unknown>> = [];
          const allies: Array<Record<string, unknown>> = [];

          for (const other of livingUnits) {
            if (other.id === unit.id) continue;
            const dist = Math.hypot(
              other.pos[0] - unit.pos[0],
              other.pos[1] - unit.pos[1],
            );
            if (dist > SENSOR_RANGE) continue;

            const otherEyeAlt =
              other.role === "drone"
                ? other.altitude
                : other.role === "tank" || other.role === "truck"
                  ? other.altitude + 30
                  : other.altitude +
                    (other.crouching
                      ? INFANTRY_CROUCH_EYE_HEIGHT
                      : INFANTRY_EYE_HEIGHT);

            const occluded =
              segmentBlockedByTerrain(
                unit.pos,
                unitEyeAlt,
                other.pos,
                otherEyeAlt,
                this.terrainFeatures,
              ) ||
              this.structures.some((st) =>
                segmentBlockedByStructure3D(
                  unit.pos,
                  unitEyeAlt,
                  other.pos,
                  otherEyeAlt,
                  st,
                ),
              ) ||
              this.ships.some(
                (veh) =>
                  veh.id !== unit.id &&
                  veh.id !== other.id &&
                  (veh.role === "tank" || veh.role === "truck") &&
                  this.segmentBlockedByVehicle(
                    unit.pos,
                    unitEyeAlt,
                    other.pos,
                    otherEyeAlt,
                    veh,
                  ),
              );

            const entry = {
              id: other.id,
              name: other.name,
              role: other.role,
              unitClass: other.unitClass ?? other.role,
              pos: [other.pos[0], other.pos[1]],
              vel: [other.vel[0], other.vel[1]],
              heading: [other.heading[0], other.heading[1]],
              altitude: Math.round(other.altitude),
              floor: other.floor,
              crouching: other.crouching,
              hp: other.hp,
              dist,
              occluded,
              mounted: Boolean(other.mountedInId),
              mountMode: Boolean(other.mountMode),
              passengerCount: other.passengers?.length ?? 0,
              capacity: other.role === "truck" ? TRUCK_CAPACITY : 0,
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
            const pKind = proj.kind ?? "bullet";
            const isThreatOrd =
              pKind === "shell" ||
              pKind === "rocket" ||
              pKind === "boulder" ||
              pKind === "torpedo";
            if (dist > (isThreatOrd ? SENSOR_RANGE : SENSOR_RANGE * 0.65)) continue;
            // Predict ballistic landing/intercept point so AI brains can sprint out of the blast zone!
            let impactPos: Vec2 = [proj.pos[0], proj.pos[1]];
            let eta = 0.4;
            const gAcc =
              pKind === "shell"
                ? TANK_SHELL_GRAVITY
                : pKind === "boulder"
                  ? BOULDER_GRAVITY
                  : pKind === "arrow"
                    ? ARROW_GRAVITY
                    : 0;
            if (gAcc > 0) {
              const relAlt = Math.max(0, proj.altitude - this.getGroundHeight(proj.pos[0], proj.pos[1]));
              const disc = proj.vz * proj.vz + 2 * gAcc * relAlt;
              eta = Math.max(0.05, Math.min(3.5, (proj.vz + Math.sqrt(Math.max(0, disc))) / gAcc));
              impactPos = [proj.pos[0] + proj.vel[0] * eta, proj.pos[1] + proj.vel[1] * eta];
            } else {
              const spd = Math.hypot(proj.vel[0], proj.vel[1]);
              eta = spd > 10 ? Math.min(2.0, dist / spd) : 0.4;
              impactPos = [proj.pos[0] + proj.vel[0] * eta, proj.pos[1] + proj.vel[1] * eta];
            }
            sensedProjectiles.push({
              id: proj.id,
              kind: pKind,
              pos: [proj.pos[0], proj.pos[1]],
              vel: [proj.vel[0], proj.vel[1]],
              vz: Math.round(proj.vz),
              altitude: Math.round(proj.altitude),
              blastRadius: proj.blastRadius ?? 0,
              impactPos: [Math.round(impactPos[0]), Math.round(impactPos[1])],
              eta: Math.round(eta * 100) / 100,
              team: proj.team,
              dist,
            });
          }

          const sensedGrenades: Array<Record<string, unknown>> = [];
          for (const g of this.grenades) {
            const dist = Math.hypot(
              g.pos[0] - unit.pos[0],
              g.pos[1] - unit.pos[1],
            );
            if (dist > SENSOR_RANGE * 0.75) continue;
            const fuseLeft = Math.max(0, g.fuse - g.age);
            const impactPos: Vec2 = [
              Math.round(g.pos[0] + g.vel[0] * Math.min(fuseLeft, 0.8)),
              Math.round(g.pos[1] + g.vel[1] * Math.min(fuseLeft, 0.8)),
            ];
            sensedGrenades.push({
              id: g.id,
              pos: [g.pos[0], g.pos[1]],
              vel: [g.vel[0], g.vel[1]],
              vz: Math.round(g.vz),
              altitude: Math.round(g.altitude),
              blastRadius: GRENADE_BLAST_RADIUS,
              impactPos,
              team: g.team,
              fuseLeft: Math.round(fuseLeft * 100) / 100,
              dist,
            });
          }

          const sensedStructures = this.structures
            .filter((st) => {
              if (!isDrone) return true;
              const baseAlt = st.baseAlt ?? 0;
              if (st.kind === "building" && (st.floors ?? 1) >= 2) {
                const enclosedTop =
                  baseAlt +
                  ((st.floors ?? 2) - 1) * (st.floorHeight ?? FLOOR_HEIGHT) +
                  6;
                return enclosedTop >= unit.altitude - 4;
              }
              return baseAlt + st.height >= unit.altitude - 6;
            })
            .map((st) => ({
              id: st.id,
              name: st.name,
              kind: st.kind,
              pos: [st.pos[0], st.pos[1]],
              w: st.w,
              h: st.h,
              height: st.height,
              baseAlt: st.baseAlt ?? 0,
              radius: st.radius,
              floors: st.floors ?? 1,
              floorHeight: st.floorHeight ?? st.height,
              doors: st.doors
                ? st.doors.map((d) => {
                    const doorPos: Vec2 =
                      d.side === "north"
                        ? [st.pos[0] + d.offset, st.pos[1] - st.h / 2]
                        : d.side === "south"
                          ? [st.pos[0] + d.offset, st.pos[1] + st.h / 2]
                          : d.side === "west"
                            ? [st.pos[0] - st.w / 2, st.pos[1] + d.offset]
                            : [st.pos[0] + st.w / 2, st.pos[1] + d.offset];
                    return { side: d.side, pos: doorPos, width: d.width };
                  })
                : [],
              stairs: st.stairs
                ? st.stairs.map((s) => ({
                    pos: [s.pos[0], s.pos[1]],
                    radius: s.radius,
                    fromFloor: s.fromFloor,
                    toFloor: s.toFloor,
                  }))
                : [],
              dist: pointToRectDistance(unit.pos[0], unit.pos[1], st),
            }))
            .filter((st) => st.dist <= SENSOR_RANGE);

          // Expose nearby trees & streetlights as obstacles so vehicle & infantry brains steer cleanly around them
          for (const tree of this.trees) {
            if (isDrone && tree.baseAlt + tree.height < unit.altitude - 6) continue;
            const d = Math.max(0, Math.hypot(unit.pos[0] - tree.pos[0], unit.pos[1] - tree.pos[1]) - tree.radius);
            if (d > SENSOR_RANGE) continue;
            sensedStructures.push({
              id: tree.id,
              name: "Tree",
              kind: "crate" as ArenaStructure["kind"],
              pos: [tree.pos[0], tree.pos[1]],
              w: tree.radius * 2,
              h: tree.radius * 2,
              height: tree.height,
              baseAlt: tree.baseAlt,
              radius: tree.radius,
              floors: 1,
              floorHeight: tree.height,
              doors: [],
              stairs: [],
              dist: d,
            });
          }
          for (const pole of this.streetlights) {
            if (isDrone && pole.baseAlt + pole.height < unit.altitude - 6) continue;
            const d = Math.max(0, Math.hypot(unit.pos[0] - pole.pos[0], unit.pos[1] - pole.pos[1]) - pole.radius);
            if (d > SENSOR_RANGE) continue;
            sensedStructures.push({
              id: pole.id,
              name: "Streetlight",
              kind: "crate" as ArenaStructure["kind"],
              pos: [pole.pos[0], pole.pos[1]],
              w: pole.radius * 2,
              h: pole.radius * 2,
              height: pole.height,
              baseAlt: pole.baseAlt,
              radius: pole.radius,
              floors: 1,
              floorHeight: pole.height,
              doors: [],
              stairs: [],
              dist: d,
            });
          }
          // Expose destroyed tank/truck wrecks as solid obstacles so units steer around burning wrecks
          for (const wreck of this.ships) {
            if (wreck.alive || (wreck.role !== "tank" && wreck.role !== "truck")) continue;
            if (isDrone && wreck.altitude + 54 < unit.altitude - 6) continue;
            const rW = wreck.role === "tank" ? TANK_HALF_LEN : TRUCK_HALF_LEN;
            const d = Math.max(0, Math.hypot(unit.pos[0] - wreck.pos[0], unit.pos[1] - wreck.pos[1]) - rW);
            if (d > SENSOR_RANGE) continue;
            sensedStructures.push({
              id: `wreck-${wreck.id}`,
              name: "Wreck",
              kind: "crate" as ArenaStructure["kind"],
              pos: [wreck.pos[0], wreck.pos[1]],
              w: rW * 2,
              h: rW * 2,
              height: 54,
              baseAlt: wreck.altitude,
              radius: rW,
              floors: 1,
              floorHeight: 54,
              doors: [],
              stairs: [],
              dist: d,
            });
          }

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
              era: this.era,
              role: unit.role,
              unitClass: unit.unitClass ?? unit.role,
              altitude: Math.round(unit.altitude),
              groundAlt: Math.round(this.getGroundHeight(unit.pos[0], unit.pos[1])),
              floor: unit.floor,
              buildingId: unit.buildingId,
              pos: [unit.pos[0], unit.pos[1]],
              vel: [unit.vel[0], unit.vel[1]],
              vz: Math.round(unit.vz),
              heading: [unit.heading[0], unit.heading[1]],
              hp: unit.hp,
              maxHp: unit.maxHp,
              energy: unit.energy,
              maxEnergy: unit.maxEnergy,
              ammo: unit.ammo,
              maxAmmo: unit.maxAmmo,
              reserveAmmo: unit.reserveAmmo,
              reloading: unit.reloadTimer > 0,
              reloadTimer: Math.round(unit.reloadTimer * 100) / 100,
              stamina: Math.round(unit.stamina),
              maxStamina: unit.maxStamina,
              sprinting: unit.sprinting && !unit.sprintExhausted && !unit.crouching,
              crouching: unit.crouching,
              grenades: unit.grenades,
              grenadeCooldown: Math.round(unit.grenadeCooldown * 100) / 100,
              rockets: unit.rockets,
              rocketCooldown: Math.round(unit.rocketCooldown * 100) / 100,
              hasRocketLauncher: unit.role === "combatant" && unit.index % 5 === 0,
              mounted: Boolean(unit.mountedInId),
              mountedInId: unit.mountedInId ?? null,
              mountMode: Boolean(unit.mountMode),
              passengers: unit.passengers ?? [],
              passengerCount: unit.passengers?.length ?? 0,
              capacity: unit.role === "truck" ? TRUCK_CAPACITY : 0,
              cooldown: unit.cooldown,
              radius: unit.radius,
              arenaRadius: ARENA_RADIUS,
            },
            sensors: {
              enemies,
              allies,
              projectiles: sensedProjectiles,
              grenades: sensedGrenades,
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

          // Truck mount mode, mounting, dismounting & unloading
          if (isTruck && this.era === "modern") {
            unit.mountMode = cmd.mountMode === true || cmd.boarding === true;
            if (unit.mountMode) {
              unit.thrust = [0, 0];
            }
            if (cmd.unload === true && (unit.passengers?.length ?? 0) > 0) {
              this.ejectAllPassengers(unit, 0);
            }
          }

          if (isCombatant && unit.mountedInId) {
            if (cmd.dismount === true) {
              const carrier = this.ships.find((s) => s.id === unit.mountedInId);
              if (carrier) {
                this.dismountUnit(unit, carrier, unit.index % 5, 0);
              } else {
                unit.mountedInId = null;
              }
            }
            if (cmd.memory !== undefined) {
              unit.memory = sanitizeMemory(cmd.memory);
            }
            // Soldiers cannot walk, fire, launch rockets, or throw grenades while mounted (or on the dismount tick)
            return;
          } else if (isCombatant && cmd.mount) {
            const reqId = typeof cmd.mount === "string" ? cmd.mount : null;
            const candidate = livingUnits
              .filter(
                (s) =>
                  s.team === unit.team &&
                  s.role === "truck" &&
                  s.mountMode === true &&
                  vecLen(s.vel) <= TRUCK_MOUNT_MAX_SPEED &&
                  (!reqId || s.id === reqId) &&
                  (s.passengers?.length ?? 0) < TRUCK_CAPACITY &&
                  Math.hypot(s.pos[0] - unit.pos[0], s.pos[1] - unit.pos[1]) <=
                    TRUCK_MOUNT_RANGE,
              )
              .sort(
                (a, b) =>
                  Math.hypot(a.pos[0] - unit.pos[0], a.pos[1] - unit.pos[1]) -
                  Math.hypot(b.pos[0] - unit.pos[0], b.pos[1] - unit.pos[1]),
              )[0];
            if (candidate) {
              unit.mountedInId = candidate.id;
              if (!candidate.passengers) candidate.passengers = [];
              if (!candidate.passengers.includes(unit.id)) {
                candidate.passengers.push(unit.id);
              }
              unit.pos = [candidate.pos[0], candidate.pos[1]];
              unit.vel = [candidate.vel[0], candidate.vel[1]];
              unit.altitude = candidate.altitude + 22;
              return;
            }
          }

          const rawMove = cmd.move ?? cmd.thrust;
          const moveVec = sanitizeVec2(rawMove);
          if (moveVec) {
            unit.thrust = clampVec(moveVec, 1);
          }

          // 3D vertical flight control for FPV drones & ALL Space 3D starships: move[2], climb (-1..1), or targetAltitude
          if (isDrone || this.era === "space") {
            const groundZ = this.getGroundHeight(unit.pos[0], unit.pos[1]);
            const minAlt = this.era === "space" ? SPACE_MIN_ALT : groundZ + DRONE_MIN_ALTITUDE;
            const maxAlt =
              this.era === "space"
                ? SPACE_MAX_ALT
                : Math.max(DRONE_MAX_ALTITUDE, groundZ + DRONE_MAX_ALTITUDE);
            const moveZ =
              Array.isArray(rawMove) && rawMove.length >= 3
                ? Number(rawMove[2])
                : NaN;
            const climbVal =
              typeof cmd.climb === "number" ? cmd.climb : Number.NaN;
            const targetAltVal =
              typeof cmd.targetAltitude === "number"
                ? cmd.targetAltitude
                : Number.NaN;

            if (Number.isFinite(targetAltVal)) {
              unit.targetAltitude = Math.max(
                minAlt,
                Math.min(maxAlt, targetAltVal),
              );
              unit.climbThrust = 0;
            } else if (Number.isFinite(climbVal)) {
              unit.targetAltitude = null;
              unit.climbThrust = Math.max(-1, Math.min(1, climbVal));
            } else if (Number.isFinite(moveZ)) {
              unit.targetAltitude = null;
              unit.climbThrust = Math.max(-1, Math.min(1, moveZ));
            } else if (this.era !== "space") {
              // Backwards-compatible default: gently hold cruise altitude above local terrain
              unit.targetAltitude = groundZ + DRONE_ALTITUDE;
              unit.climbThrust = 0;
            }
          }

          if (isCombatant) {
            unit.crouching = cmd.crouch === true;
            unit.sprinting =
              !unit.crouching &&
              cmd.sprint === true &&
              !unit.sprintExhausted &&
              unit.stamina > 0;
          }

          if (cmd.memory !== undefined) {
            unit.memory = sanitizeMemory(cmd.memory);
          }

          // Floor traversal on building stairwells (combatants only)
          if (isCombatant && unit.buildingId && unit.stairCooldown <= 0) {
            const building = this.structures.find(
              (s) => s.id === unit.buildingId && s.kind === "building",
            );
            if (building?.stairs) {
              const wantUp =
                cmd.floor === "up" ||
                cmd.climb === 1 ||
                (typeof cmd.floor === "number" && cmd.floor > unit.floor);
              const wantDown =
                cmd.floor === "down" ||
                cmd.climb === -1 ||
                (typeof cmd.floor === "number" && cmd.floor < unit.floor);

              if (wantUp || wantDown) {
                for (const stair of building.stairs) {
                  const dStair = Math.hypot(
                    unit.pos[0] - stair.pos[0],
                    unit.pos[1] - stair.pos[1],
                  );
                  if (dStair > stair.radius) continue;
                  if (wantUp && stair.fromFloor === unit.floor) {
                    unit.floor = stair.toFloor;
                    unit.stairCooldown = STAIR_COOLDOWN;
                    break;
                  }
                  if (wantDown && stair.toFloor === unit.floor) {
                    unit.floor = stair.fromFloor;
                    unit.stairCooldown = STAIR_COOLDOWN;
                    break;
                  }
                }
              }
            }
          }

          // Drones can trigger remote detonation early via `{ detonate: true }`
          if (isDrone && cmd.detonate === true) {
            this.detonateDrone(unit);
            return;
          }

          // Tactical reload command for combatants (unmounted only)
          if (
            isCombatant &&
            !unit.mountedInId &&
            cmd.reload === true &&
            unit.reloadTimer <= 0 &&
            unit.ammo < unit.maxAmmo &&
            unit.reserveAmmo > 0
          ) {
            unit.reloadTimer = RELOAD_DURATION;
          }

          // Anti-Tank Rocket Launcher (1 in 5 combatants, unmounted only)
          if (
            isCombatant &&
            !unit.mountedInId &&
            cmd.rocket &&
            unit.rockets > 0 &&
            unit.rocketCooldown <= 0
          ) {
            let rDir: Vec2 = unit.heading;
            let rTargetAlt: number | null = null;
            if (typeof cmd.rocket === "object" && cmd.rocket !== null && !Array.isArray(cmd.rocket)) {
              const rObj = cmd.rocket as Record<string, unknown>;
              const rAim = sanitizeVec2(rObj.aim);
              const rTarget = sanitizeVec2(rObj.target);
              if (rAim && vecLen(rAim) > 0.001) {
                rDir = vecNorm(rAim);
              } else if (rTarget) {
                const dx = rTarget[0] - unit.pos[0];
                const dy = rTarget[1] - unit.pos[1];
                if (Math.hypot(dx, dy) > 10) rDir = vecNorm([dx, dy]);
              }
              if (typeof rObj.targetAltitude === "number" && Number.isFinite(rObj.targetAltitude)) {
                rTargetAlt = rObj.targetAltitude;
              } else if (typeof rObj.altitude === "number" && Number.isFinite(rObj.altitude)) {
                rTargetAlt = rObj.altitude;
              }
            }
            const rMuzzleAlt = unit.altitude + (unit.crouching ? 18 : 26);
            let rVz = 0;
            let bestRDist = Infinity;
            let bestRAlt: number | null = null;
            for (const other of livingUnits) {
              if (other.team === unit.team) continue;
              const dx = other.pos[0] - unit.pos[0];
              const dy = other.pos[1] - unit.pos[1];
              const d = Math.hypot(dx, dy);
              if (d < 1 || d > SENSOR_RANGE * 1.2) continue;
              const dot = (dx * rDir[0] + dy * rDir[1]) / d;
              if (dot > 0.88 && d < bestRDist) {
                bestRDist = d;
                bestRAlt =
                  other.role === "tank" || other.role === "truck"
                    ? other.altitude + 24
                    : other.altitude + 18;
              }
            }
            const useAlt = rTargetAlt ?? bestRAlt;
            if (useAlt !== null) {
              const useDist = bestRDist < Infinity ? bestRDist : 400;
              rVz = ((useAlt - rMuzzleAlt) / useDist) * ROCKET_SPEED;
            }
            unit.rockets -= 1;
            unit.rocketCooldown = ROCKET_COOLDOWN;
            unit.shotsFired += 1;
            unit.heading = rDir;
            this.lastActionSec = this.elapsed;

            this.projectiles.push({
              id: `rkt-${this.nextId++}`,
              ownerId: unit.id,
              team: unit.team,
              kind: "rocket",
              damage: ROCKET_DAMAGE,
              blastRadius: ROCKET_BLAST_RADIUS,
              pos: [
                unit.pos[0] + rDir[0] * (unit.radius + 10),
                unit.pos[1] + rDir[1] * (unit.radius + 10),
              ],
              vel: [rDir[0] * ROCKET_SPEED, rDir[1] * ROCKET_SPEED],
              altitude: rMuzzleAlt,
              vz: Math.max(-ROCKET_SPEED * 0.5, Math.min(ROCKET_SPEED * 0.5, rVz)),
              age: 0,
              maxAge: ROCKET_MAX_AGE,
            });
          }

          // Frag grenade throw for combatants (unmounted only)
          if (
            isCombatant &&
            !unit.mountedInId &&
            cmd.grenade &&
            typeof cmd.grenade === "object" &&
            !Array.isArray(cmd.grenade) &&
            unit.grenades > 0 &&
            unit.grenadeCooldown <= 0
          ) {
            const gObj = cmd.grenade as Record<string, unknown>;
            const targetPos = sanitizeVec2(gObj.target);
            const dirVec = sanitizeVec2(gObj.dir);
            let throwVec: Vec2 | null = null;
            let throwDist = 260;

            if (targetPos) {
              const dx = targetPos[0] - unit.pos[0];
              const dy = targetPos[1] - unit.pos[1];
              const rawDist = Math.hypot(dx, dy);
              if (rawDist > 10) {
                throwVec = [dx / rawDist, dy / rawDist];
                throwDist = Math.min(GRENADE_MAX_RANGE, Math.max(60, rawDist));
              }
            } else if (dirVec && vecLen(dirVec) > 0.001) {
              throwVec = vecNorm(dirVec);
              const reqDist = Number(gObj.dist);
              throwDist = Number.isFinite(reqDist)
                ? Math.min(GRENADE_MAX_RANGE, Math.max(60, reqDist))
                : 260;
            }

            if (throwVec) {
              const flightTime = 0.85 * GRENADE_FUSE;
              const speed2d = throwDist / flightTime;
              const targetAlt =
                typeof gObj.altitude === "number" && Number.isFinite(gObj.altitude)
                  ? gObj.altitude
                  : this.getGroundHeight(
                      unit.pos[0] + throwVec[0] * throwDist,
                      unit.pos[1] + throwVec[1] * throwDist,
                    );
              const startAlt = unit.altitude + 24;
              // Ballistic arc vz so grenade lands near targetAlt at flightTime
              const vz =
                (targetAlt - startAlt + 0.5 * GRENADE_GRAVITY * flightTime * flightTime) /
                flightTime;

              unit.grenades -= 1;
              unit.grenadesThrown += 1;
              unit.grenadeCooldown = GRENADE_COOLDOWN;
              unit.heading = throwVec;
              this.lastActionSec = this.elapsed;

              this.grenades.push({
                id: `gren-${this.nextId++}`,
                ownerId: unit.id,
                team: unit.team,
                pos: [
                  unit.pos[0] + throwVec[0] * (unit.radius + 6),
                  unit.pos[1] + throwVec[1] * (unit.radius + 6),
                ],
                vel: [throwVec[0] * speed2d, throwVec[1] * speed2d],
                altitude: startAlt,
                vz: Math.max(80, Math.min(340, vz)),
                age: 0,
                fuse: GRENADE_FUSE,
              });
            }
          }

          // Tanks always track their requested fire.aim with their turret even while reloading/cooling down
          if (isTank && cmd.fire && typeof cmd.fire === "object" && cmd.fire !== null) {
            const fireObj = cmd.fire as Record<string, unknown>;
            const customAim = sanitizeVec2(fireObj.aim);
            if (customAim && vecLen(customAim) > 0.001) {
              unit.turretAim = vecNorm(customAim);
            }
          }

          // Combatants (unmounted), Tanks/Catapults/Cruisers, Space Frigates & Medieval Cavalry fire / melee!
          const isMeleeUnit =
            unit.unitClass === "knight" || unit.unitClass === "cavalry";
          const isArcherStationary =
            unit.unitClass !== "archer" || vecLen(unit.vel) <= 24;
          const canFireWeapon =
            ((isCombatant && !unit.mountedInId) ||
              isTank ||
              unit.unitClass === "frigate" ||
              unit.unitClass === "cavalry") &&
            isArcherStationary;

          if (
            canFireWeapon &&
            cmd.fire &&
            unit.ammo > 0 &&
            unit.reloadTimer <= 0 &&
            unit.cooldown <= 0 &&
            unit.energy >= FIRE_ENERGY_COST
          ) {
            // Medieval Knights & Heavy Cavalry perform devastating close-range melee sword/lance strikes!
            if (isMeleeUnit) {
              const meleeRange = unit.unitClass === "cavalry" ? 138 : 118;
              const meleeDmg = unit.unitClass === "cavalry" ? 52 : 38;
              let bestTarget: ShipState | null = null;
              let bestD = Infinity;
              for (const other of livingUnits) {
                if (other.team === unit.team || other.mountedInId) continue;
                const d = Math.hypot(
                  other.pos[0] - unit.pos[0],
                  other.pos[1] - unit.pos[1],
                );
                if (d <= meleeRange + other.radius && Math.abs(other.altitude - unit.altitude) <= 65 && d < bestD) {
                  bestD = d;
                  bestTarget = other;
                }
              }
              if (bestTarget) {
                const toTgt = vecNorm([
                  bestTarget.pos[0] - unit.pos[0],
                  bestTarget.pos[1] - unit.pos[1],
                ]);
                unit.heading = toTgt;
                unit.cooldown = unit.unitClass === "cavalry" ? 0.65 : 0.52;
                unit.energy -= FIRE_ENERGY_COST;
                unit.shotsFired += 1;
                unit.shotsHit += 1;
                unit.damageDealt += meleeDmg;
                bestTarget.hp = Math.max(0, bestTarget.hp - meleeDmg);
                this.lastActionSec = this.elapsed;
                this.lastDamageSec = this.elapsed;
                this.explosions.push({
                  id: `melee-${this.nextId++}`,
                  pos: [
                    (unit.pos[0] + bestTarget.pos[0]) * 0.5,
                    (unit.pos[1] + bestTarget.pos[1]) * 0.5,
                  ],
                  altitude: bestTarget.altitude + 24,
                  team: unit.team,
                  age: 0,
                  maxAge: 0.24,
                  scale: 24,
                });
                if (bestTarget.hp <= 0) {
                  this.onUnitKilled(bestTarget, unit);
                }
              }
            } else {
            let aimDir: Vec2 = isTank ? (unit.turretHeading ?? unit.heading) : unit.heading;
            let aimTargetAlt: number | null = null;
            let aimTargetDist: number | null = null;
            if (typeof cmd.fire === "object" && cmd.fire !== null) {
              const fireObj = cmd.fire as Record<string, unknown>;
              const customAim = sanitizeVec2(fireObj.aim);
              if (customAim && vecLen(customAim) > 0.001) {
                aimDir = vecNorm(customAim);
              }
              if (
                typeof fireObj.targetAltitude === "number" &&
                Number.isFinite(fireObj.targetAltitude)
              ) {
                aimTargetAlt = fireObj.targetAltitude;
              }
              if (
                typeof fireObj.targetDist === "number" &&
                Number.isFinite(fireObj.targetDist) &&
                fireObj.targetDist > 40
              ) {
                aimTargetDist = fireObj.targetDist;
              }
            }

            // Tank / Catapult / Cruiser firing must turn the turret/arm onto the target first!
            let tankCannonAligned = true;
            if (isTank) {
              unit.turretAim = aimDir;
              const th = unit.turretHeading ?? unit.heading;
              const dotAlign = th[0] * aimDir[0] + th[1] * aimDir[1];
              if (dotAlign < Math.cos(0.14)) {
                tankCannonAligned = false;
              } else {
                aimDir = th;
              }
            }

            if (tankCannonAligned) {
            const projKind: ProjectileState["kind"] =
              unit.unitClass === "archer"
                ? "arrow"
                : unit.unitClass === "catapult"
                  ? "boulder"
                  : unit.unitClass === "cruiser"
                    ? "torpedo"
                    : this.era === "space"
                      ? "laser"
                      : isTank
                        ? "shell"
                        : "bullet";

            const projSpeed =
              projKind === "arrow"
                ? ARROW_SPEED
                : projKind === "boulder"
                  ? BOULDER_SPEED
                  : projKind === "torpedo"
                    ? TORPEDO_SPEED
                    : projKind === "laser"
                      ? LASER_SPEED
                      : isTank
                        ? TANK_SHELL_SPEED
                        : BULLET_SPEED;

            const projGravity =
              projKind === "shell"
                ? TANK_SHELL_GRAVITY
                : projKind === "boulder"
                  ? BOULDER_GRAVITY
                  : projKind === "arrow"
                    ? ARROW_GRAVITY
                    : 0;

            const muzzleAlt =
              this.era === "space"
                ? unit.altitude
                : isTank
                  ? unit.altitude + 44
                  : unit.altitude + (unit.crouching ? 14 : 22);
            let vz = 0;
            let bestDot = 0.88;
            let bestDist = Infinity;
            let bestTargetAlt: number | null = null;
            for (const other of livingUnits) {
              if (other.team === unit.team) continue;
              const rawDx = other.pos[0] - unit.pos[0];
              const rawDy = other.pos[1] - unit.pos[1];
              const rawD = Math.hypot(rawDx, rawDy);
              if (rawD < 1 || rawD > SENSOR_RANGE * 1.2) continue;
              let dx = rawDx;
              let dy = rawDy;
              let d = rawD;
              if (isTank || projKind === "arrow") {
                const leadT = Math.min(2.2, rawD / projSpeed);
                const ldx = other.pos[0] + other.vel[0] * leadT - unit.pos[0];
                const ldy = other.pos[1] + other.vel[1] * leadT - unit.pos[1];
                const ld = Math.hypot(ldx, ldy);
                if (ld > 1) {
                  const dotLead = (ldx * aimDir[0] + ldy * aimDir[1]) / ld;
                  const dotRaw = (rawDx * aimDir[0] + rawDy * aimDir[1]) / rawD;
                  if (dotLead >= dotRaw) {
                    dx = ldx;
                    dy = ldy;
                    d = ld;
                  }
                }
              }
              const dot = (dx * aimDir[0] + dy * aimDir[1]) / d;
              if (dot > bestDot && d < bestDist) {
                bestDot = dot;
                bestDist = d;
                bestTargetAlt =
                  this.era === "space" || other.role === "drone"
                    ? other.altitude
                    : other.role === "tank" || other.role === "truck"
                      ? other.altitude + 24
                      : other.altitude + (other.crouching ? 12 : 18);
              }
            }
            if (projGravity > 0) {
              // Parabolic ballistic arc for 120mm tank shells, catapult boulders & longbow arrows!
              const targetDist = aimTargetDist ?? (bestDist < Infinity ? bestDist : 850);
              const targetAltUse = aimTargetAlt ?? bestTargetAlt ?? muzzleAlt - 20;
              const flightTime = Math.max(0.14, targetDist / projSpeed);
              vz =
                (targetAltUse - muzzleAlt + 0.5 * projGravity * flightTime * flightTime) /
                flightTime;
              vz = Math.max(20, Math.min(620, vz));
            } else if (aimTargetAlt !== null) {
              const useDist = aimTargetDist ?? (bestDist < Infinity ? bestDist : 350);
              vz = ((aimTargetAlt - muzzleAlt) / Math.max(40, useDist)) * projSpeed;
            } else if (bestTargetAlt !== null && bestDist < Infinity) {
              vz = ((bestTargetAlt - muzzleAlt) / Math.max(40, bestDist)) * projSpeed;
            }

            const maxRefSpd = isTank ? TANK_MAX_SPEED : INFANTRY_MAX_SPEED;
            const speedRatio = Math.min(1, vecLen(unit.vel) / maxRefSpd);
            const rawSpread =
              this.era === "space"
                ? 0.012
                : isTank
                  ? 0.006 + speedRatio * 0.01
                  : BASE_AIM_SPREAD_RAD +
                    speedRatio * MOVE_AIM_SPREAD_RAD +
                    (unit.sprinting ? SPRINT_AIM_SPREAD_RAD : 0);
            const spreadRad = unit.crouching
              ? rawSpread * CROUCH_AIM_SPREAD_MULT
              : rawSpread;
            const angleOffset = (Math.random() + Math.random() - 1) * spreadRad;
            const cosA = Math.cos(angleOffset);
            const sinA = Math.sin(angleOffset);
            const shotDir: Vec2 = [
              aimDir[0] * cosA - aimDir[1] * sinA,
              aimDir[0] * sinA + aimDir[1] * cosA,
            ];
            const pitchJitter = (Math.random() + Math.random() - 1) * spreadRad * 0.45 * projSpeed;

            unit.ammo -= 1;
            if (isTank) {
              if (unit.ammo > 0) {
                unit.reloadTimer =
                  unit.unitClass === "cruiser"
                    ? 3.8
                    : unit.unitClass === "catapult"
                      ? 5.0
                      : TANK_RELOAD_TIME;
              }
            } else if (unit.unitClass === "archer") {
              // Nocking & drawing the next longbow arrow takes realistic time!
              if (unit.ammo > 0) {
                unit.reloadTimer = 1.45;
              }
            } else if (unit.ammo === 0 && unit.reserveAmmo > 0) {
              unit.reloadTimer = RELOAD_DURATION;
            }
            unit.energy -= FIRE_ENERGY_COST;
            unit.cooldown =
              projKind === "arrow"
                ? 0.72
                : projKind === "torpedo"
                  ? 1.4
                  : projKind === "laser"
                    ? 0.19
                    : isTank
                      ? TANK_FIRE_COOLDOWN
                      : FIRE_COOLDOWN;
            unit.shotsFired += 1;
            if (!isTank) {
              unit.heading = aimDir;
            }
            this.lastActionSec = this.elapsed;

            let muzzleX: number;
            let muzzleY: number;
            if (isTank) {
              const turretX = unit.pos[0] + unit.heading[0] * 8;
              const turretY = unit.pos[1] + unit.heading[1] * 8;
              const th = unit.turretHeading ?? shotDir;
              const barrelLen = unit.unitClass === "cruiser" ? 95 : unit.unitClass === "catapult" ? 55 : 126;
              muzzleX = turretX + th[0] * barrelLen;
              muzzleY = turretY + th[1] * barrelLen;
            } else {
              muzzleX = unit.pos[0] + shotDir[0] * (unit.radius + 8);
              muzzleY = unit.pos[1] + shotDir[1] * (unit.radius + 8);
            }

            if (isTank && projKind !== "boulder") {
              this.explosions.push({
                id: `muzzle-${this.nextId++}`,
                pos: [muzzleX, muzzleY],
                altitude: muzzleAlt,
                team: unit.team,
                age: 0,
                maxAge: 0.24,
                scale: 34,
              });
            }

            const projDmg =
              projKind === "arrow"
                ? ARROW_DAMAGE
                : projKind === "boulder"
                  ? BOULDER_DAMAGE
                  : projKind === "torpedo"
                    ? TORPEDO_DAMAGE
                    : projKind === "laser"
                      ? unit.unitClass === "frigate"
                        ? 28
                        : LASER_DAMAGE
                      : isTank
                        ? TANK_SHELL_DAMAGE
                        : BULLET_DAMAGE;

            const projBlastR =
              projKind === "boulder"
                ? BOULDER_BLAST_RADIUS
                : projKind === "torpedo"
                  ? TORPEDO_BLAST_RADIUS
                  : isTank
                    ? TANK_SHELL_BLAST_RADIUS
                    : undefined;

            this.projectiles.push({
              id: `${projKind}-${this.nextId++}`,
              ownerId: unit.id,
              team: unit.team,
              kind: projKind,
              damage: projDmg,
              blastRadius: projBlastR,
              pos: [muzzleX, muzzleY],
              vel: [shotDir[0] * projSpeed, shotDir[1] * projSpeed],
              altitude: muzzleAlt,
              vz:
                projGravity > 0
                  ? vz + pitchJitter * 0.25
                  : Math.max(
                      -projSpeed * 0.85,
                      Math.min(projSpeed * 0.85, vz + pitchJitter),
                    ),
              age: 0,
              maxAge:
                projKind === "boulder" || projKind === "torpedo" || isTank
                  ? TANK_SHELL_MAX_AGE
                  : projKind === "arrow"
                    ? 2.8
                    : BULLET_MAX_AGE,
            });
            }
            }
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
      tanksAlive: teamUnits.filter((s) => s.alive && s.role === "tank").length,
      trucksAlive: teamUnits.filter((s) => s.alive && s.role === "truck").length,
      total: teamUnits.length,
      totalHp: Math.round(teamUnits.reduce((acc, s) => acc + s.hp, 0)),
      damageDealt: Math.round(
        teamUnits.reduce((acc, s) => acc + s.damageDealt, 0),
      ),
      shotsFired: teamUnits.reduce((acc, s) => acc + s.shotsFired, 0),
      shotsHit: teamUnits.reduce((acc, s) => acc + s.shotsHit, 0),
      grenadesThrown: teamUnits.reduce((acc, s) => acc + s.grenadesThrown, 0),
      transmissionsSent: teamUnits.reduce(
        (acc, s) => acc + s.transmissionsSent,
        0,
      ),
      scriptErrors: this.scriptErrors[team],
    };
  }

  private finishRound(stalemate = false): void {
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
      stalemate,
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
      era: this.era,
      mapId: this.mapId,
      round: this.round,
      elapsed: this.elapsed,
      duration: ROUND_DURATION_SEC,
      tick: this.tick,
      arenaRadius: ARENA_RADIUS,
      sensorRange: SENSOR_RANGE,
      terrainFeatures: this.terrainFeatures,
      structures: this.structures,
      trees: this.trees,
      streetlights: this.streetlights,
      ships: this.ships,
      projectiles: this.projectiles,
      grenades: this.grenades,
      explosions: this.explosions,
      radioPulses: this.radioPulses,
      recentTransmissions: this.recentTransmissions,
      blueStats: this.getTeamTelemetry("blue"),
      redStats: this.getTeamTelemetry("red"),
      summary: this.summary,
    };
  }
}
