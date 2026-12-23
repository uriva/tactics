import type {
  ArenaStructure,
  BuildingOpening,
  BuildingStair,
  TerrainFeature,
} from "./types.ts";

export type MapId = "random" | "dust2" | "mirage" | "inferno" | "nuke";

export interface MapPresetInfo {
  readonly id: MapId;
  readonly name: string;
  readonly subtitle: string;
}

export const MAP_PRESETS: readonly MapPresetInfo[] = [
  { id: "random", name: "Random", subtitle: "Fresh symmetric terrain & layout every round" },
  { id: "dust2", name: "Dust II", subtitle: "High T-Spawn & A-Site, Sunken Mid & Pit" },
  { id: "mirage", name: "Mirage", subtitle: "Elevated Window & Palace, Sunken Underpass" },
  { id: "inferno", name: "Inferno", subtitle: "Uphill Banana to B-Site, Balcony & A-Pit" },
  { id: "nuke", name: "Nuke", subtitle: "Elevated Yard & Silo, Sloped Ramp to Lower B" },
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
    case "dust2":
      return {
        lowColor: 0xb09874,
        midColor: 0xd9c39b,
        highColor: 0xf0deb9,
        slopeTint: 0xc2ab84,
        outerGround: 0xc8b18b,
        buildingHex: "#d6c09c",
        wallColor: 0xc8b08c,
        roofColor: 0x9c886c,
        parapetColor: 0xc7b18e,
      };
    case "mirage":
      return {
        lowColor: 0xb29072,
        midColor: 0xdcbd9e,
        highColor: 0xf2d8bc,
        slopeTint: 0xc2a080,
        outerGround: 0xc4a485,
        buildingHex: "#d9b99a",
        wallColor: 0xccaa8a,
        roofColor: 0xa87559,
        parapetColor: 0xd0ae8e,
      };
    case "inferno":
      return {
        lowColor: 0x999182,
        midColor: 0xc4baaa,
        highColor: 0xdfd5c2,
        slopeTint: 0xaba292,
        outerGround: 0xa8a08e,
        buildingHex: "#d6c6b0",
        wallColor: 0xc4b59f,
        roofColor: 0xb8624a,
        parapetColor: 0xcab89f,
      };
    case "nuke":
      return {
        lowColor: 0x8591a1,
        midColor: 0xaeb9c8,
        highColor: 0xd0dae6,
        slopeTint: 0x98a4b4,
        outerGround: 0x96a1b0,
        buildingHex: "#aeb9c7",
        wallColor: 0x9faab8,
        roofColor: 0x737f8f,
        parapetColor: 0xa3aebd,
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

  // 2 symmetric high-ground plateau pairs (scaled for 2x arena R=4920)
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

  // 1 symmetric sunken basin / valley pair (or central valley)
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

// ── Iconic CS Map Terrain Profiles (Blue/CT = West, Red/T = East, North = -Y, South = +Y) ──

function buildDust2Terrain(): TerrainFeature[] {
  return [
    // Elevated T-Spawn & Suicide overlooking Mid
    { id: "d2-t-spawn", cx: 1520, cy: 40, w: 720, h: 1450, elevation: 74, blend: 280 },
    // Mid Suicide slope descending into Mid
    { id: "d2-suicide-ramp", cx: 880, cy: 0, w: 460, h: 460, elevation: 54, blend: 200, rampDir: "east" },
    // Sunken Mid & CT Mid corridor
    { id: "d2-mid-valley", cx: -140, cy: 40, w: 980, h: 640, elevation: -34, blend: 220 },
    // Sunken CT Spawn underpass (West)
    { id: "d2-ct-spawn", cx: -1380, cy: -80, w: 740, h: 860, elevation: -36, blend: 250 },
    // Elevated A-Site & Goose plateau (Northwest)
    { id: "d2-a-site-high", cx: -760, cy: -1120, w: 860, h: 720, elevation: 74, blend: 240 },
    // Long A Ramp climbing toward A-Site
    { id: "d2-a-ramp", cx: -140, cy: -1140, w: 420, h: 480, elevation: 42, blend: 190, rampDir: "west" },
    // Iconic Deep Sunken Long A Pit (Northeast)
    { id: "d2-long-pit", cx: 820, cy: -1240, w: 660, h: 560, elevation: -52, blend: 210 },
    // Elevated Short A / Catwalk overlooking Mid
    { id: "d2-catwalk-ridge", cx: -80, cy: -580, w: 680, h: 310, elevation: 54, blend: 180 },
    // Upper B Tunnels (Southeast) & B-Site terrace (Southwest)
    { id: "d2-upper-tuns", cx: 760, cy: 1020, w: 680, h: 580, elevation: 34, blend: 220 },
    { id: "d2-b-site", cx: -820, cy: 1060, w: 780, h: 680, elevation: 22, blend: 230 },
  ];
}

function buildMirageTerrain(): TerrainFeature[] {
  return [
    // T-Spawn & Top Mid elevated courtyard (East)
    { id: "mir-t-spawn", cx: 1460, cy: 0, w: 760, h: 1500, elevation: 42, blend: 280 },
    // Deep sunken Mid & Underpass
    { id: "mir-underpass", cx: 60, cy: 100, w: 820, h: 680, elevation: -46, blend: 220 },
    // High CT Sniper's Nest / Mid Window overlooking Mid
    { id: "mir-window-high", cx: -680, cy: 0, w: 460, h: 420, elevation: 62, blend: 190 },
    // Elevated A Palace (Northeast) & A-Site / Jungle / Stairs (Northwest)
    { id: "mir-palace-high", cx: 680, cy: -1080, w: 620, h: 480, elevation: 66, blend: 210 },
    { id: "mir-a-site-high", cx: -480, cy: -1080, w: 960, h: 660, elevation: 46, blend: 230 },
    // Elevated B Apartments (Southeast) overlooking B-Site
    { id: "mir-b-apts-high", cx: 640, cy: 1080, w: 680, h: 480, elevation: 64, blend: 210 },
    { id: "mir-b-site", cx: -640, cy: 1040, w: 880, h: 640, elevation: 24, blend: 230 },
  ];
}

function buildInfernoTerrain(): TerrainFeature[] {
  return [
    // Low T-Spawn & Second Mid (East) — Ts fight uphill!
    { id: "inf-t-valley", cx: 1440, cy: 120, w: 820, h: 1460, elevation: -32, blend: 270 },
    // Iconic Uphill Banana Ramp climbing West to B-Site
    { id: "inf-banana-ramp", cx: 240, cy: 980, w: 980, h: 520, elevation: 54, blend: 220, rampDir: "west" },
    // High B-Site (Fountain, Newbox, Coffins & Ruins)
    { id: "inf-b-site-high", cx: -840, cy: 1040, w: 880, h: 740, elevation: 78, blend: 240 },
    // Uphill Mid climbing toward Arch & A-Site
    { id: "inf-mid-slope", cx: -120, cy: -160, w: 920, h: 520, elevation: 44, blend: 220, rampDir: "west" },
    // Elevated A-Apartments & Balcony (Northeast)
    { id: "inf-apts-high", cx: 640, cy: -1020, w: 680, h: 520, elevation: 68, blend: 210 },
    // Sunken A-Pit (Northwest)
    { id: "inf-a-pit", cx: -820, cy: -1160, w: 660, h: 560, elevation: -44, blend: 210 },
    // Elevated Arch / Library ridge
    { id: "inf-arch-ridge", cx: -720, cy: -340, w: 620, h: 480, elevation: 42, blend: 210 },
  ];
}

function buildNukeTerrain(): TerrainFeature[] {
  return [
    // Elevated Outside Yard, Silo & Main Facility Upper Deck (North + Center + East)
    { id: "nuke-upper-yard", cx: 220, cy: -740, w: 2250, h: 1220, elevation: 48, blend: 260 },
    { id: "nuke-main-deck", cx: 40, cy: -20, w: 1220, h: 620, elevation: 46, blend: 230 },
    // Sloped Ramp descending South-West into Lower Reactor
    { id: "nuke-ramp-slope", cx: 340, cy: 960, w: 680, h: 640, elevation: 46, blend: 220, rampDir: "east" },
    // Deep Sunken Lower B Reactor / Secret Pit (Southwest)
    { id: "nuke-lower-reactor", cx: -620, cy: 1020, w: 1180, h: 780, elevation: -56, blend: 240 },
    // Elevated Silo Ridge (Northeast)
    { id: "nuke-silo-pad", cx: 800, cy: -1060, w: 460, h: 420, elevation: 28, blend: 180 },
  ];
}

export function createNamedMapTerrain(
  mapId: Exclude<MapId, "random">,
): TerrainFeature[] {
  const raw =
    mapId === "dust2"
      ? buildDust2Terrain()
      : mapId === "mirage"
        ? buildMirageTerrain()
        : mapId === "inferno"
          ? buildInfernoTerrain()
          : buildNukeTerrain();
  // Scale all named CS maps 2x to fill the R=4920 combined-arms arena
  return raw.map((f) => ({
    ...f,
    cx: Math.round(f.cx * 2),
    cy: Math.round(f.cy * 2),
    w: Math.round(f.w * 2),
    h: Math.round(f.h * 2),
    blend: Math.round(f.blend * 2),
  }));
}

function sStruct(
  id: string,
  name: string,
  kind: "wall" | "crate",
  cx: number,
  cy: number,
  w: number,
  h: number,
  height: number,
  terrain: readonly TerrainFeature[],
): ArenaStructure {
  const rx = Math.round(cx * 2);
  const ry = Math.round(cy * 2);
  const sw = Math.round(w * 1.25);
  const sh = Math.round(h * 1.25);
  return {
    id,
    name,
    kind,
    pos: [rx, ry],
    w: sw,
    h: sh,
    height: Math.round(height),
    baseAlt: Math.round(sampleTerrainHeight(rx, ry, terrain)),
    radius: Math.round(Math.hypot(sw / 2, sh / 2)),
  };
}

function sBuilding(
  id: string,
  name: string,
  cx: number,
  cy: number,
  w: number,
  h: number,
  floors: number,
  terrain: readonly TerrainFeature[],
): ArenaStructure {
  const rx = Math.round(cx * 2);
  const ry = Math.round(cy * 2);
  const sw = Math.round(w * 1.15);
  const sh = Math.round(h * 1.15);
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
    pos: [rx, ry],
    w: sw,
    h: sh,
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

// ── Dust II (North = Long A / A Site / Pit, Center = Mid Doors / Catwalk / Suicide, South = B Tunnels / B Site) ──
function buildDust2(t: readonly TerrainFeature[]): ArenaStructure[] {
  return [
    // Center: Iconic Mid Double Doors (narrow center gap!) + Xbox + Catwalk (Short A) overwatch
    sStruct("d2-mid-door-n", "Mid Door North", "wall", -20, -200, 44, 240, 44, t),
    sStruct("d2-mid-door-s", "Mid Door South", "wall", -20, 200, 44, 240, 44, t),
    sStruct("d2-xbox", "Xbox", "crate", 170, -40, 96, 96, 38, t),
    sBuilding("d2-catwalk", "Short A Catwalk", -140, -560, 350, 210, 2, t),
    sBuilding("d2-lower-tun", "Lower Tunnels", 240, 440, 300, 200, 2, t),

    // North Lane: Long A Doors, Deep Pit Cover, A Ramp, Elevated A Site & Goose
    sBuilding("d2-long-house", "Long A Doors", 680, -920, 340, 220, 2, t),
    sBuilding("d2-a-site", "A Site & Goose", -780, -1080, 370, 240, 3, t),
    sStruct("d2-a-car", "Long A Car", "crate", 160, -1240, 145, 80, 34, t),
    sStruct("d2-a-boxes", "A Site Default Boxes", "crate", -380, -980, 115, 115, 36, t),
    sStruct("d2-a-ramp-wall", "A Ramp Retaining Wall", "wall", -220, -1320, 260, 40, 40, t),
    sStruct("d2-pit-wall", "Long A Pit Cover", "wall", 1040, -1180, 42, 230, 38, t),

    // South Lane: Upper B Tunnels, B Site Compound, Window, Double Stack & Car
    sBuilding("d2-b-tunnels", "Upper B Tunnels", 760, 1020, 360, 240, 2, t),
    sBuilding("d2-b-site", "B Site Compound", -820, 1060, 380, 250, 3, t),
    sStruct("d2-b-wall-n", "B Window Wall", "wall", -460, 740, 260, 42, 40, t),
    sStruct("d2-b-double", "B Double Stack", "crate", -280, 1200, 120, 84, 38, t),
    sStruct("d2-b-car", "B Car", "crate", 260, 1160, 135, 76, 34, t),
    sStruct("d2-mid-west-wall", "CT Mid Cover", "wall", -780, -120, 44, 240, 38, t),
    sStruct("d2-mid-east-wall", "T Mid Suicide Cover", "wall", 920, 110, 44, 240, 38, t),
  ];
}

// ── Mirage (North = A Palace / A Site, Center = Elevated Window / Sunken Underpass, South = B Apts / B Site) ──
function buildMirage(t: readonly TerrainFeature[]): ArenaStructure[] {
  return [
    // Center: Iconic 3-story Mid Window (Sniper's Nest) overlooking sunken Mid/Underpass
    sBuilding("mir-window", "Mid Sniper's Nest", -660, 0, 300, 230, 3, t),
    sBuilding("mir-connector", "Connector", -120, -340, 260, 190, 2, t),
    sBuilding("mir-short", "Catwalk Short", -120, 340, 260, 190, 2, t),
    sStruct("mir-top-mid", "Top Mid Boxes", "crate", 520, -60, 115, 115, 36, t),
    sStruct("mir-mid-wall", "Mid Partition", "wall", 280, 220, 220, 40, 38, t),

    // North Lane: Elevated A Palace (3-story), A Ramp, Tetris, Triple & Firebox
    sBuilding("mir-palace", "A Palace", 680, -1080, 380, 230, 3, t),
    sBuilding("mir-a-jungle", "Jungle & Stairs", -780, -980, 320, 220, 2, t),
    sStruct("mir-tetris", "Tetris", "crate", 140, -960, 130, 88, 36, t),
    sStruct("mir-triple", "Triple Box", "crate", -260, -1120, 120, 100, 36, t),
    sStruct("mir-firebox", "Firebox", "crate", -520, -1260, 110, 80, 36, t),
    sStruct("mir-a-ramp", "A Ramp Wall", "wall", 420, -760, 42, 210, 38, t),

    // South Lane: Elevated B Apartments (3-story), Market, Van & B Site Pillar
    sBuilding("mir-b-apts", "B Apartments", 640, 1080, 400, 220, 3, t),
    sBuilding("mir-market", "Market Kitchen", -820, 980, 340, 230, 2, t),
    sStruct("mir-van", "B Van", "crate", 140, 1180, 145, 76, 36, t),
    sStruct("mir-bench", "B Bench Wall", "wall", -360, 1240, 230, 40, 38, t),
    sStruct("mir-b-pillar", "B Site Pillar", "crate", -280, 860, 100, 100, 38, t),
    sStruct("mir-t-spawn-wall", "East Courtyard Wall", "wall", 960, 0, 44, 260, 38, t),
  ];
}

// ── Inferno (North = Elevated A Balcony & Sunken Pit, Center = Uphill Mid / Boiler, South = Uphill Banana -> High B Site) ──
function buildInferno(t: readonly TerrainFeature[]): ArenaStructure[] {
  return [
    // Center: Uphill Mid Lane, Boiler (2-story), Arch & Library
    sBuilding("inf-boiler", "Boiler House", 120, -240, 300, 210, 2, t),
    sBuilding("inf-arch", "Archway Block", -660, -280, 310, 220, 2, t),
    sStruct("inf-mid-cart", "Mid Hay Cart", "crate", 560, -40, 130, 80, 34, t),
    sStruct("inf-mid-wall", "Second Mid Wall", "wall", 340, 240, 240, 40, 38, t),

    // North Lane: Elevated A Apartments/Balcony, A Site Truck & Sunken Pit
    sBuilding("inf-apts", "A Apartments & Balcony", 660, -1040, 380, 230, 3, t),
    sBuilding("inf-library", "Library & Pit", -820, -1020, 340, 240, 3, t),
    sStruct("inf-a-truck", "A Site Truck", "crate", -180, -1080, 145, 78, 36, t),
    sStruct("inf-graveyard", "Graveyard Wall", "wall", -420, -1320, 220, 40, 38, t),
    sStruct("inf-balc-crate", "Balcony Crates", "crate", 180, -820, 110, 74, 34, t),

    // South Lane: Iconic Narrow Uphill Banana Corridor -> High B Site (Fountain, Newbox, Coffins)
    sStruct("inf-banana-n", "Banana North Wall", "wall", 280, 740, 420, 42, 40, t),
    sStruct("inf-banana-s", "Banana South Wall", "wall", 280, 1200, 420, 42, 40, t),
    sStruct("inf-car", "Banana Car", "crate", 40, 960, 135, 76, 34, t),
    sBuilding("inf-b-church", "B Ruins & Coffins", -840, 1040, 360, 240, 3, t),
    sBuilding("inf-t-ramp", "T Ramp House", 860, 840, 300, 210, 2, t),
    sStruct("inf-newbox", "B Newbox", "crate", -340, 940, 110, 100, 36, t),
    sStruct("inf-fountain", "B Fountain", "crate", -460, 1220, 115, 115, 36, t),
    sStruct("inf-ct-wall", "West Spawn Barricade", "wall", -920, 180, 44, 240, 38, t),
  ];
}

// ── Nuke (North/Center = Elevated Outside Yard & 3-Story Main Silo, South = Sloped Ramp to Sunken Lower Reactor) ──
function buildNuke(t: readonly TerrainFeature[]): ArenaStructure[] {
  return [
    // Massive Twin 3-Story Central Industrial Facility on upper deck
    sBuilding("nuke-main-w", "Main Facility West", -340, 0, 380, 280, 3, t),
    sBuilding("nuke-main-e", "Main Facility East", 340, 0, 380, 280, 3, t),
    sBuilding("nuke-hut", "Squeaky & Hut", 0, -540, 260, 190, 2, t),

    // North Lane: Elevated Outside Yard (Red Container, Blue Container, Secret Garage, Silo)
    sBuilding("nuke-garage", "Secret Garage", -780, -1080, 340, 220, 2, t),
    sBuilding("nuke-silo", "Outside Silo Tower", 780, -1060, 260, 220, 3, t),
    sStruct("nuke-red-box", "Red Container", "crate", 0, -1080, 185, 86, 38, t),
    sStruct("nuke-blue-box", "Blue Container", "crate", -380, -960, 165, 82, 38, t),
    sStruct("nuke-t-box", "Yard Container", "crate", 380, -960, 165, 82, 38, t),
    sStruct("nuke-outside-wall", "Outside Fence Wall", "wall", 0, -1360, 320, 40, 40, t),

    // South Lane: Sloped Ramp Room -> Sunken Lower B Reactor
    sBuilding("nuke-ramp", "Lower Reactor B", -760, 980, 350, 230, 2, t),
    sBuilding("nuke-lobby", "Lobby & Radio", 760, 960, 350, 230, 2, t),
    sStruct("nuke-ramp-wall-w", "Ramp Blast Wall", "wall", -240, 740, 44, 230, 40, t),
    sStruct("nuke-ramp-wall-e", "Trophy Blast Wall", "wall", 240, 740, 44, 230, 40, t),
    sStruct("nuke-south-c1", "Reactor Crates W", "crate", -180, 1180, 130, 80, 36, t),
    sStruct("nuke-south-c2", "Reactor Crates E", "crate", 180, 1180, 130, 80, 36, t),
    sStruct("nuke-west-wall", "West Yard Wall", "wall", -980, -240, 44, 240, 38, t),
    sStruct("nuke-east-wall", "East Yard Wall", "wall", 980, 240, 44, 240, 38, t),
  ];
}

export function createNamedMapStructures(
  mapId: Exclude<MapId, "random">,
  terrain: readonly TerrainFeature[],
): ArenaStructure[] {
  switch (mapId) {
    case "dust2":
      return buildDust2(terrain);
    case "mirage":
      return buildMirage(terrain);
    case "inferno":
      return buildInferno(terrain);
    case "nuke":
      return buildNuke(terrain);
  }
}
