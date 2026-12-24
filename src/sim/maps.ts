import type {
  ArenaStructure,
  BuildingOpening,
  BuildingStair,
  TerrainFeature,
} from "./types.ts";

export type MapId = "random" | "casbah" | "city" | "dunes" | "forest";

export interface MapPresetInfo {
  readonly id: MapId;
  readonly name: string;
  readonly subtitle: string;
}

export const MAP_PRESETS: readonly MapPresetInfo[] = [
  { id: "random", name: "Random", subtitle: "Fresh symmetric terrain & layout every round" },
  { id: "casbah", name: "Casbah", subtitle: "Dense old-town alleys, courtyards & multi-story rooftops" },
  { id: "city", name: "City", subtitle: "Regular urban grid, wide avenues, city blocks & parked cars" },
  { id: "dunes", name: "Desert Dunes", subtitle: "Sweeping golden sand ridges, wadis & sparse outposts" },
  { id: "forest", name: "Forest", subtitle: "Dense pine & oak woodland, rolling hills & timber cabins" },
];

export interface MapVisualTheme {
  readonly lowColor: number;
  readonly midColor: number;
  readonly highColor: number;
  readonly slopeTint: number;
  readonly outerGround: number;
  readonly buildingHex: string;
  readonly wallColor: number;
  readonly roofColor: number;
  readonly parapetColor: number;
}

export function getMapVisualTheme(mapId: MapId): MapVisualTheme {
  switch (mapId) {
    case "casbah":
      return {
        lowColor: 0xb09470,
        midColor: 0xd8be96,
        highColor: 0xf0dbb4,
        slopeTint: 0xc2a37c,
        outerGround: 0xc5ab84,
        buildingHex: "#d9c29e",
        wallColor: 0xcab08c,
        roofColor: 0xa67454,
        parapetColor: 0xd1b894,
      };
    case "city":
      return {
        lowColor: 0x7c838c,
        midColor: 0x9da4ad,
        highColor: 0xbcc3cc,
        slopeTint: 0x8a919b,
        outerGround: 0x8e959e,
        buildingHex: "#b8c0ca",
        wallColor: 0x9ea7b2,
        roofColor: 0x646e7a,
        parapetColor: 0xaab3be,
      };
    case "dunes":
      return {
        lowColor: 0xb5844c,
        midColor: 0xdfa763,
        highColor: 0xf5cd8e,
        slopeTint: 0xc68a46,
        outerGround: 0xd09b5b,
        buildingHex: "#cfb48e",
        wallColor: 0xbfa27c,
        roofColor: 0x8f7658,
        parapetColor: 0xc7aa84,
      };
    case "forest":
      return {
        lowColor: 0x384a2d,
        midColor: 0x4f663c,
        highColor: 0x6e8753,
        slopeTint: 0x5c513c,
        outerGround: 0x435734,
        buildingHex: "#8d745a",
        wallColor: 0x78624c,
        roofColor: 0x4c3c2e,
        parapetColor: 0x7f6851,
      };
    default:
      return {
        lowColor: 0xa69a87,
        midColor: 0xc9beab,
        highColor: 0xe3d8c5,
        slopeTint: 0xb6aa96,
        outerGround: 0xb8ab96,
        buildingHex: "#bfb5a6",
        wallColor: 0xb0a89b,
        roofColor: 0x857f75,
        parapetColor: 0xb6ae9f,
      };
  }
}

const FLOOR_HEIGHT = 56;
const WALL_THICKNESS = 14;
const DOOR_WIDTH = 68;
const STAIR_RADIUS = 38;

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const smoothstep = (t: number): number => {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
};

/**
 * Evaluate continuous ground elevation at world (x, y) from terrain features.
 * Smoothly tapers to 0 near the outer arena perimeter so terrain meets the outer plain cleanly.
 */
export function sampleTerrainHeight(
  x: number,
  y: number,
  features: readonly TerrainFeature[],
  arenaRadius = 4920,
): number {
  if (features.length === 0) return 0;

  let z = 0;
  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const halfW = f.w * 0.5;
    const halfH = f.h * 0.5;
    const dx = Math.max(Math.abs(x - f.cx) - halfW, 0);
    const dy = Math.max(Math.abs(y - f.cy) - halfH, 0);
    const blend = Math.max(1, f.blend);
    if (dx >= blend || dy >= blend) continue;
    const dist = Math.hypot(dx, dy);
    if (dist >= blend) continue;

    const mask = smoothstep(1 - dist / blend);
    if (!f.rampDir) {
      z += f.elevation * mask;
    } else {
      let t = 0.5;
      if (f.rampDir === "west") {
        t = (f.cx + halfW - x) / Math.max(1, f.w);
      } else if (f.rampDir === "east") {
        t = (x - (f.cx - halfW)) / Math.max(1, f.w);
      } else if (f.rampDir === "north") {
        t = (f.cy + halfH - y) / Math.max(1, f.h);
      } else if (f.rampDir === "south") {
        t = (y - (f.cy - halfH)) / Math.max(1, f.h);
      }
      z += f.elevation * mask * smoothstep(t);
    }
  }

  // Smoothly taper elevation back to 0 near the circular arena boundary
  const r = Math.hypot(x, y);
  const edgeStart = arenaRadius - 480;
  if (r > edgeStart) {
    const fade = smoothstep(1 - (r - edgeStart) / 480);
    z *= fade;
  }

  return z;
}

/**
 * Generate randomized 180-degree rotationally symmetric terrain plateaus & basins for Random maps.
 */
export function createRandomTerrainFeatures(
  rng: () => number = Math.random,
): TerrainFeature[] {
  const features: TerrainFeature[] = [];

  for (let i = 0; i < 2; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = 1040 + rng() * 1760;
    const cx = Math.round(Math.cos(angle) * dist);
    const cy = Math.round(Math.sin(angle) * dist);
    const w = Math.round(840 + rng() * 680);
    const h = Math.round(720 + rng() * 600);
    const elev = Math.round(48 + rng() * 34);
    const blend = Math.round(420 + rng() * 180);
    features.push(
      { id: `rnd-hill-${i}a`, cx, cy, w, h, elevation: elev, blend },
      { id: `rnd-hill-${i}b`, cx: -cx, cy: -cy, w, h, elevation: elev, blend },
    );
  }

  if (rng() < 0.5) {
    features.push({
      id: "rnd-valley-mid",
      cx: 0,
      cy: 0,
      w: Math.round(1040 + rng() * 520),
      h: Math.round(960 + rng() * 520),
      elevation: -Math.round(34 + rng() * 20),
      blend: 480,
    });
  } else {
    const angle = rng() * Math.PI * 2;
    const dist = 1240 + rng() * 1500;
    const cx = Math.round(Math.cos(angle) * dist);
    const cy = Math.round(Math.sin(angle) * dist);
    const w = Math.round(840 + rng() * 520);
    const h = Math.round(760 + rng() * 520);
    const elev = -Math.round(36 + rng() * 20);
    features.push(
      { id: "rnd-pit-a", cx, cy, w, h, elevation: elev, blend: 440 },
      { id: "rnd-pit-b", cx: -cx, cy: -cy, w, h, elevation: elev, blend: 440 },
    );
  }

  return features;
}

// ── 4 Distinct Tactical Biome Terrains (R=4920 Combined-Arms Arena) ──

function buildCasbahTerrain(): TerrainFeature[] {
  return [
    // Elevated Old-Town Citadel terrace (North)
    { id: "cas-north-terrace", cx: 0, cy: -1500, w: 3200, h: 1500, elevation: 52, blend: 520 },
    // Gentle South terraced bazaar slope
    { id: "cas-south-terrace", cx: 0, cy: 1650, w: 3000, h: 1400, elevation: 34, blend: 520 },
    // Sunken central Souk courtyard
    { id: "cas-souk-basin", cx: 0, cy: 0, w: 1100, h: 1000, elevation: -22, blend: 380 },
    // East & West approach ridges
    { id: "cas-west-ridge", cx: -2400, cy: -500, w: 1200, h: 1800, elevation: 28, blend: 480 },
    { id: "cas-east-ridge", cx: 2400, cy: 500, w: 1200, h: 1800, elevation: 28, blend: 480 },
  ];
}

function buildCityTerrain(): TerrainFeature[] {
  return [
    // Subtle urban grade changes (mostly flat city grid with gentle overpass/plaza terraces)
    { id: "city-north-plaza", cx: 0, cy: -1850, w: 3600, h: 1200, elevation: 18, blend: 540 },
    { id: "city-south-plaza", cx: 0, cy: 1850, w: 3600, h: 1200, elevation: 16, blend: 540 },
    { id: "city-west-rise", cx: -2100, cy: 0, w: 1400, h: 2400, elevation: 12, blend: 560 },
    { id: "city-east-rise", cx: 2100, cy: 0, w: 1400, h: 2400, elevation: 12, blend: 560 },
  ];
}

function buildDunesTerrain(): TerrainFeature[] {
  return [
    // Sweeping giant Sahara/Negev sand dunes & sunken wadis!
    { id: "dune-north-crest", cx: -400, cy: -1750, w: 2800, h: 1250, elevation: 94, blend: 680 },
    { id: "dune-south-crest", cx: 400, cy: 1750, w: 2800, h: 1250, elevation: 90, blend: 680 },
    { id: "dune-center-ridge", cx: 0, cy: -80, w: 1500, h: 1150, elevation: 74, blend: 580 },
    { id: "dune-nw-ridge", cx: -2150, cy: -1250, w: 1500, h: 1300, elevation: 68, blend: 620 },
    { id: "dune-se-ridge", cx: 2150, cy: 1250, w: 1500, h: 1300, elevation: 68, blend: 620 },
    { id: "dune-west-wadi", cx: -1450, cy: 620, w: 1450, h: 1350, elevation: -56, blend: 560 },
    { id: "dune-east-wadi", cx: 1450, cy: -620, w: 1450, h: 1350, elevation: -56, blend: 560 },
    { id: "dune-ne-ramp", cx: 1750, cy: -1950, w: 1400, h: 1000, elevation: 62, blend: 520, rampDir: "west" },
    { id: "dune-sw-ramp", cx: -1750, cy: 1950, w: 1400, h: 1000, elevation: 62, blend: 520, rampDir: "east" },
  ];
}

function buildForestTerrain(): TerrainFeature[] {
  return [
    // Rolling woodland hills, pine ridges & mossy creeks
    { id: "for-north-hill", cx: -650, cy: -1600, w: 2200, h: 1350, elevation: 68, blend: 620 },
    { id: "for-south-hill", cx: 650, cy: 1600, w: 2200, h: 1350, elevation: 68, blend: 620 },
    { id: "for-center-knoll", cx: 0, cy: 0, w: 1300, h: 1100, elevation: 46, blend: 520 },
    { id: "for-west-ravine", cx: -1500, cy: 950, w: 1450, h: 1300, elevation: -44, blend: 540 },
    { id: "for-east-ravine", cx: 1500, cy: -950, w: 1450, h: 1300, elevation: -44, blend: 540 },
    { id: "for-ne-ridge", cx: 2350, cy: -2050, w: 1300, h: 1100, elevation: 54, blend: 500 },
    { id: "for-sw-ridge", cx: -2350, cy: 2050, w: 1300, h: 1100, elevation: 54, blend: 500 },
  ];
}

export function createNamedMapTerrain(
  mapId: Exclude<MapId, "random">,
): TerrainFeature[] {
  switch (mapId) {
    case "casbah":
      return buildCasbahTerrain();
    case "city":
      return buildCityTerrain();
    case "dunes":
      return buildDunesTerrain();
    case "forest":
      return buildForestTerrain();
  }
}

function worldStruct(
  id: string,
  name: string,
  kind: "wall" | "crate",
  rx: number,
  ry: number,
  sw: number,
  sh: number,
  height: number,
  terrain: readonly TerrainFeature[],
): ArenaStructure {
  return {
    id,
    name,
    kind,
    pos: [Math.round(rx), Math.round(ry)],
    w: Math.round(sw),
    h: Math.round(sh),
    height: Math.round(height),
    baseAlt: Math.round(sampleTerrainHeight(rx, ry, terrain)),
    radius: Math.round(Math.hypot(sw / 2, sh / 2)),
  };
}

function worldBuilding(
  id: string,
  name: string,
  rx: number,
  ry: number,
  sw: number,
  sh: number,
  floors: number,
  terrain: readonly TerrainFeature[],
): ArenaStructure {
  const doors: BuildingOpening[] = [
    { side: "north", offset: 0, width: DOOR_WIDTH },
    { side: "south", offset: 0, width: DOOR_WIDTH },
    { side: "east", offset: 0, width: DOOR_WIDTH },
    { side: "west", offset: 0, width: DOOR_WIDTH },
  ];

  const insetX = Math.max(48, sw / 2 - 58);
  const insetY = Math.max(44, sh / 2 - 52);
  const stairs: BuildingStair[] = [];

  if (floors >= 2) {
    stairs.push({
      pos: [Math.round(rx - insetX), Math.round(ry - insetY)],
      radius: STAIR_RADIUS,
      fromFloor: 0,
      toFloor: 1,
    });
    stairs.push({
      pos: [Math.round(rx + insetX), Math.round(ry + insetY)],
      radius: STAIR_RADIUS,
      fromFloor: 0,
      toFloor: 1,
    });
  }
  if (floors >= 3) {
    stairs.push({
      pos: [Math.round(rx + insetX), Math.round(ry - insetY)],
      radius: STAIR_RADIUS,
      fromFloor: 1,
      toFloor: 2,
    });
    stairs.push({
      pos: [Math.round(rx - insetX), Math.round(ry + insetY)],
      radius: STAIR_RADIUS,
      fromFloor: 1,
      toFloor: 2,
    });
  }

  return {
    id,
    name,
    kind: "building",
    pos: [Math.round(rx), Math.round(ry)],
    w: Math.round(sw),
    h: Math.round(sh),
    height: floors * FLOOR_HEIGHT,
    baseAlt: Math.round(sampleTerrainHeight(rx, ry, terrain)),
    radius: Math.round(Math.hypot(sw / 2, sh / 2)),
    floors,
    floorHeight: FLOOR_HEIGHT,
    wallThickness: WALL_THICKNESS,
    doors,
    stairs,
  };
}

/** 1. CASBAH: Dense tightly-packed old-town alleyways, central souk courtyard & multi-story rooftops */
function buildCasbah(t: readonly TerrainFeature[]): ArenaStructure[] {
  return [
    // Inner Casbah Core — tight CQB alleyways surrounding the central bazaar courtyard
    worldBuilding("cas-c1", "North Souk House", -340, -420, 320, 260, 3, t),
    worldBuilding("cas-c2", "Clocktower Kasbah", 340, -420, 320, 260, 3, t),
    worldBuilding("cas-c3", "Spice Merchant Hall", -340, 420, 320, 260, 2, t),
    worldBuilding("cas-c4", "South Bazaar House", 340, 420, 320, 260, 3, t),

    // Second dense ring — narrow alleys & staggered rooftops
    worldBuilding("cas-m1", "West Tea House", -920, -460, 310, 270, 2, t),
    worldBuilding("cas-m2", "East Rug Souk", 920, -460, 310, 270, 2, t),
    worldBuilding("cas-m3", "West Archway", -920, 460, 310, 270, 3, t),
    worldBuilding("cas-m4", "East Archway", 920, 460, 310, 270, 2, t),

    // North & South dense terraced quarters
    worldBuilding("cas-n1", "North Citadel West", -640, -1040, 340, 260, 3, t),
    worldBuilding("cas-n2", "North Citadel Mid", 0, -1060, 300, 250, 3, t),
    worldBuilding("cas-n3", "North Citadel East", 640, -1040, 340, 260, 3, t),
    worldBuilding("cas-s1", "South Quarter West", -640, 1040, 340, 260, 2, t),
    worldBuilding("cas-s2", "South Quarter Mid", 0, 1060, 300, 250, 3, t),
    worldBuilding("cas-s3", "South Quarter East", 640, 1040, 340, 260, 2, t),

    // Outer Casbah flanking compounds (clear of spawn zones |x| > 2600)
    worldBuilding("cas-w1", "West Gatehouse N", -1580, -780, 320, 260, 2, t),
    worldBuilding("cas-w2", "West Gatehouse S", -1580, 780, 320, 260, 2, t),
    worldBuilding("cas-e1", "East Gatehouse N", 1580, -780, 320, 260, 2, t),
    worldBuilding("cas-e2", "East Gatehouse S", 1580, 780, 320, 260, 2, t),

    // Courtyard market stalls, sandbag barricades & mudbrick walls
    worldStruct("cas-souk-w1", "Souk Fountain Wall", "wall", 0, -160, 180, 36, 34, t),
    worldStruct("cas-souk-w2", "Souk Market Wall", "wall", 0, 160, 180, 36, 34, t),
    worldStruct("cas-crate-w", "West Market Crates", "crate", -1480, 0, 130, 88, 36, t),
    worldStruct("cas-crate-e", "East Market Crates", "crate", 1480, 0, 130, 88, 36, t),
    worldStruct("cas-car-n", "North Alley Pickup Truck", "crate", 0, -1580, 155, 72, 38, t),
    worldStruct("cas-car-s", "South Alley Van", "crate", 0, 1580, 145, 70, 38, t),
  ];
}

/** 2. CITY: Regular modern urban block grid with clean E-W & N-S avenues, intersections & parked cars */
function buildCity(t: readonly TerrainFeature[]): ArenaStructure[] {
  return [
    // NW City Quadrant (4 urban blocks cleanly off the E-W & N-S avenues)
    worldBuilding("city-nw1", "NW Tower Block", -640, -560, 420, 320, 3, t),
    worldBuilding("city-nw2", "NW Apartments", -1540, -560, 420, 320, 3, t),
    worldBuilding("city-nw3", "NW Civic Hall", -640, -1380, 420, 320, 2, t),
    worldBuilding("city-nw4", "NW Warehouse", -1540, -1380, 420, 320, 2, t),

    // NE City Quadrant
    worldBuilding("city-ne1", "NE Office Tower", 640, -560, 420, 320, 3, t),
    worldBuilding("city-ne2", "NE Hotel Block", 1540, -560, 420, 320, 3, t),
    worldBuilding("city-ne3", "NE Library", 640, -1380, 420, 320, 2, t),
    worldBuilding("city-ne4", "NE Depot", 1540, -1380, 420, 320, 2, t),

    // SW City Quadrant
    worldBuilding("city-sw1", "SW Bank Block", -640, 560, 420, 320, 3, t),
    worldBuilding("city-sw2", "SW Flats", -1540, 560, 420, 320, 3, t),
    worldBuilding("city-sw3", "SW Clinic", -640, 1380, 420, 320, 2, t),
    worldBuilding("city-sw4", "SW Parking", -1540, 1380, 420, 320, 2, t),

    // SE City Quadrant
    worldBuilding("city-se1", "SE Plaza Tower", 640, 560, 420, 320, 3, t),
    worldBuilding("city-se2", "SE Mall Block", 1540, 560, 420, 320, 3, t),
    worldBuilding("city-se3", "SE Police HQ", 640, 1380, 420, 320, 2, t),
    worldBuilding("city-se4", "SE Garage", 1540, 1380, 420, 320, 2, t),

    // Streetscape tactical cover cars, vans & avenue concrete barriers (clear of road centers)
    worldStruct("city-car-nw", "NW Corner Car", "crate", -280, -280, 128, 62, 34, t),
    worldStruct("city-car-ne", "NE Corner Van", "crate", 280, -280, 138, 66, 38, t),
    worldStruct("city-car-sw", "SW Corner Car", "crate", -280, 280, 128, 62, 34, t),
    worldStruct("city-car-se", "SE Corner Truck", "crate", 280, 280, 152, 68, 42, t),
    worldStruct("city-bar-w", "West Plaza Barrier", "wall", -1090, -970, 220, 38, 36, t),
    worldStruct("city-bar-e", "East Plaza Barrier", "wall", 1090, 970, 220, 38, 36, t),
    worldStruct("city-bar-n", "North Plaza Barrier", "wall", 1090, -970, 220, 38, 36, t),
    worldStruct("city-bar-s", "South Plaza Barrier", "wall", -1090, 970, 220, 38, 36, t),
  ];
}

/** 3. DESERT DUNES: Sweeping open dunes & ridges with sparse desert outposts for long-range armor battles */
function buildDunes(t: readonly TerrainFeature[]): ArenaStructure[] {
  return [
    // Sparse fortified desert radar/oasis outposts
    worldBuilding("dune-b1", "Central Ridge Bunker", 0, -120, 320, 240, 2, t),
    worldBuilding("dune-b2", "North Dune Outpost", -520, -1720, 300, 230, 2, t),
    worldBuilding("dune-b3", "South Dune Outpost", 520, 1720, 300, 230, 2, t),
    worldBuilding("dune-b4", "West Wadi Watchpost", -1580, 680, 280, 220, 2, t),
    worldBuilding("dune-b5", "East Wadi Watchpost", 1580, -680, 280, 220, 2, t),

    // Low desert berms, fuel crates & abandoned desert trucks
    worldStruct("dune-c1", "Mid Supply Crates", "crate", 420, 280, 140, 88, 36, t),
    worldStruct("dune-c2", "Mid Fuel Crates", "crate", -420, -480, 140, 88, 36, t),
    worldStruct("dune-w1", "North Sandbag Berm", "wall", 480, -1420, 240, 38, 34, t),
    worldStruct("dune-w2", "South Sandbag Berm", "wall", -480, 1420, 240, 38, 34, t),
    worldStruct("dune-v1", "Abandoned Desert Truck", "crate", -1250, -950, 155, 70, 40, t),
    worldStruct("dune-v2", "Abandoned Desert Van", "crate", 1250, 950, 145, 68, 38, t),
  ];
}

/** 4. FOREST: Deep woodland hills with rustic ranger watchtowers, cabins & timber barricades */
function buildForest(t: readonly TerrainFeature[]): ArenaStructure[] {
  return [
    // Rustic woodland cabins & elevated ranger watchtowers
    worldBuilding("for-b1", "Central Ranger Tower", 0, 0, 300, 240, 3, t),
    worldBuilding("for-b2", "North Timber Cabin", -720, -1550, 320, 240, 2, t),
    worldBuilding("for-b3", "South Timber Cabin", 720, 1550, 320, 240, 2, t),
    worldBuilding("for-b4", "West Sawmill Shed", -1680, 820, 320, 240, 2, t),
    worldBuilding("for-b5", "East Logging Shed", 1680, -820, 320, 240, 2, t),

    // Timber log piles & forest trail barricades
    worldStruct("for-w1", "West Log Barricade", "wall", -780, -320, 220, 38, 34, t),
    worldStruct("for-w2", "East Log Barricade", "wall", 780, 320, 220, 38, 34, t),
    worldStruct("for-c1", "North Timber Stack", "crate", 520, -1080, 150, 85, 36, t),
    worldStruct("for-c2", "South Timber Stack", "crate", -520, 1080, 150, 85, 36, t),
    worldStruct("for-v1", "Forest Ranger Truck", "crate", -1320, -980, 150, 68, 38, t),
    worldStruct("for-v2", "Logging Utility Van", "crate", 1320, 980, 142, 66, 38, t),
  ];
}

export function createNamedMapStructures(
  mapId: Exclude<MapId, "random">,
  terrain: readonly TerrainFeature[],
): ArenaStructure[] {
  switch (mapId) {
    case "casbah":
      return buildCasbah(terrain);
    case "city":
      return buildCity(terrain);
    case "dunes":
      return buildDunes(terrain);
    case "forest":
      return buildForest(terrain);
  }
}
