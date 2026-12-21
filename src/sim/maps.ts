import type { ArenaStructure, BuildingOpening, BuildingStair } from "./types.ts";

export type MapId = "random" | "dust2" | "mirage" | "inferno" | "nuke";

export interface MapPresetInfo {
  readonly id: MapId;
  readonly name: string;
  readonly subtitle: string;
}

export const MAP_PRESETS: readonly MapPresetInfo[] = [
  { id: "random", name: "Random", subtitle: "Fresh symmetric layout every round" },
  { id: "dust2", name: "Dust II", subtitle: "Mid Doors, Catwalk, Long A & B Tunnels" },
  { id: "mirage", name: "Mirage", subtitle: "Sniper's Nest, A Palace & B Apartments" },
  { id: "inferno", name: "Inferno", subtitle: "Banana, Mid Arch & A Balcony" },
  { id: "nuke", name: "Nuke", subtitle: "3-Story Main Silo & Outside Containers" },
];

const FLOOR_HEIGHT = 56;
const WALL_THICKNESS = 14;
const DOOR_WIDTH = 68;
const STAIR_RADIUS = 38;

function sStruct(
  id: string,
  name: string,
  kind: "wall" | "crate",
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
    pos: [Math.round(cx), Math.round(cy)],
    w: Math.round(w),
    h: Math.round(h),
    height: Math.round(height),
    radius: Math.round(Math.hypot(w / 2, h / 2)),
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
): ArenaStructure {
  const doors: BuildingOpening[] = [
    { side: "north", offset: 0, width: DOOR_WIDTH },
    { side: "south", offset: 0, width: DOOR_WIDTH },
    { side: "east", offset: 0, width: DOOR_WIDTH },
    { side: "west", offset: 0, width: DOOR_WIDTH },
  ];

  const insetX = Math.max(48, w / 2 - 58);
  const insetY = Math.max(44, h / 2 - 52);
  const stairs: BuildingStair[] = [];

  if (floors >= 2) {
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

  return {
    id,
    name,
    kind: "building",
    pos: [Math.round(cx), Math.round(cy)],
    w: Math.round(w),
    h: Math.round(h),
    height: floors * FLOOR_HEIGHT,
    radius: Math.round(Math.hypot(w / 2, h / 2)),
    floors,
    floorHeight: FLOOR_HEIGHT,
    wallThickness: WALL_THICKNESS,
    doors,
    stairs,
  };
}

// ── Dust II (North = Long A / A Site, Center = Mid Doors / Catwalk, South = B Tunnels / B Site) ──
function buildDust2(): ArenaStructure[] {
  return [
    // Center: Iconic Mid Double Doors + Xbox + Catwalk (Short A) 2-story overwatch
    sStruct("d2-mid-door-n", "Mid Door North", "wall", 0, -210, 44, 240, 38),
    sStruct("d2-mid-door-s", "Mid Door South", "wall", 0, 210, 44, 240, 38),
    sStruct("d2-xbox", "Xbox", "crate", 190, -40, 96, 96, 36),
    sBuilding("d2-catwalk", "Short A Catwalk", -140, -520, 340, 210, 2),
    sBuilding("d2-lower-tun", "Lower Tunnels", 240, 420, 300, 200, 2),

    // North Lane: Long A Doors, A Long House, A Site & Goose
    sBuilding("d2-long-house", "Long A Doors", 680, -1080, 340, 220, 2),
    sBuilding("d2-a-site", "A Site Platform", -760, -1040, 360, 240, 3),
    sStruct("d2-a-car", "Long A Car", "crate", 140, -1240, 140, 80, 34),
    sStruct("d2-a-boxes", "A Site Boxes", "crate", -380, -960, 110, 110, 34),
    sStruct("d2-a-ramp-wall", "A Ramp Wall", "wall", -220, -1280, 240, 40, 38),
    sStruct("d2-pit-wall", "Pit Cover", "wall", 1040, -940, 42, 220, 38),

    // South Lane: Upper B Tunnels, B Site Compound, Double Stack & Window
    sBuilding("d2-b-tunnels", "Upper B Tunnels", 760, 1020, 360, 240, 2),
    sBuilding("d2-b-site", "B Site Compound", -820, 1040, 380, 250, 3),
    sStruct("d2-b-wall-n", "B Window Wall", "wall", -460, 740, 240, 42, 38),
    sStruct("d2-b-double", "B Double Stack", "crate", -280, 1180, 120, 80, 34),
    sStruct("d2-b-car", "B Car", "crate", 260, 1140, 130, 76, 34),
    sStruct("d2-mid-west-wall", "CT Mid Cover", "wall", -780, -120, 44, 240, 38),
    sStruct("d2-mid-east-wall", "T Mid Suicide Cover", "wall", 840, 120, 44, 240, 38),
  ];
}

// ── Mirage (North = A Palace / A Site, Center = Sniper's Nest / Connector, South = B Apts / B Site) ──
function buildMirage(): ArenaStructure[] {
  return [
    // Center: Iconic 3-story Mid Window (Sniper's Nest), Connector, Top Mid Boxes
    sBuilding("mir-window", "Mid Sniper's Nest", -640, 0, 300, 230, 3),
    sBuilding("mir-connector", "Connector", -120, -340, 260, 190, 2),
    sBuilding("mir-short", "Catwalk Short", -120, 340, 260, 190, 2),
    sStruct("mir-top-mid", "Top Mid Boxes", "crate", 480, -60, 110, 110, 34),
    sStruct("mir-mid-wall", "Mid Partition", "wall", 280, 220, 220, 40, 38),

    // North Lane: A Palace (3-story), A Ramp, Tetris, Triple & Firebox
    sBuilding("mir-palace", "A Palace", 680, -1080, 380, 230, 3),
    sBuilding("mir-a-jungle", "Jungle & Stairs", -780, -960, 320, 220, 2),
    sStruct("mir-tetris", "Tetris", "crate", 140, -960, 130, 88, 34),
    sStruct("mir-triple", "Triple Box", "crate", -260, -1120, 120, 100, 34),
    sStruct("mir-firebox", "Firebox", "crate", -520, -1260, 110, 80, 34),
    sStruct("mir-a-ramp", "A Ramp Wall", "wall", 420, -760, 42, 210, 38),

    // South Lane: B Apartments (3-story), Market, Van & B Site Pillar
    sBuilding("mir-b-apts", "B Apartments", 640, 1080, 400, 220, 3),
    sBuilding("mir-market", "Market Kitchen", -820, 980, 340, 230, 2),
    sStruct("mir-van", "B Van", "crate", 140, 1180, 145, 76, 34),
    sStruct("mir-bench", "B Bench Wall", "wall", -360, 1240, 230, 40, 38),
    sStruct("mir-b-pillar", "B Site Pillar", "crate", -280, 860, 100, 100, 36),
    sStruct("mir-t-spawn-wall", "East Courtyard Wall", "wall", 960, 0, 44, 260, 38),
  ];
}

// ── Inferno (North = A Apartments / Balcony / Pit, Center = Mid / Boiler, South = Banana / B Site) ──
function buildInferno(): ArenaStructure[] {
  return [
    // Center: Mid Lane, Boiler (2-story), Arch & Library
    sBuilding("inf-boiler", "Boiler House", 120, -240, 300, 210, 2),
    sBuilding("inf-arch", "Archway Block", -640, -280, 310, 220, 2),
    sStruct("inf-mid-cart", "Mid Hay Cart", "crate", 560, -40, 130, 80, 34),
    sStruct("inf-mid-wall", "Second Mid Wall", "wall", 340, 240, 240, 40, 38),

    // North Lane: A Apartments (3-story), Balcony, A Site & Pit
    sBuilding("inf-apts", "A Apartments", 660, -1040, 380, 230, 3),
    sBuilding("inf-library", "Library & Pit", -820, -1020, 340, 240, 3),
    sStruct("inf-a-truck", "A Site Truck", "crate", -180, -1080, 145, 78, 34),
    sStruct("inf-graveyard", "Graveyard Wall", "wall", -420, -1300, 220, 40, 38),
    sStruct("inf-balc-crate", "Balcony Crates", "crate", 180, -820, 110, 74, 32),

    // South Lane: Iconic Narrow Banana Corridor -> B Site (Fountain, Newbox, Coffins)
    sStruct("inf-banana-n", "Banana North Wall", "wall", 280, 760, 380, 42, 38),
    sStruct("inf-banana-s", "Banana South Wall", "wall", 280, 1180, 380, 42, 38),
    sStruct("inf-car", "Banana Car", "crate", 40, 960, 135, 76, 34),
    sBuilding("inf-b-church", "B Ruins & Coffins", -820, 1020, 360, 240, 3),
    sBuilding("inf-t-ramp", "T Ramp House", 860, 840, 300, 210, 2),
    sStruct("inf-newbox", "B Newbox", "crate", -340, 940, 110, 100, 34),
    sStruct("inf-fountain", "B Fountain", "crate", -460, 1220, 115, 115, 34),
    sStruct("inf-ct-wall", "West Spawn Barricade", "wall", -920, 180, 44, 240, 38),
  ];
}

// ── Nuke (Center = Twin 3-story Main Silo/Warehouse, North = Outside Yard Containers, South = Ramp) ──
function buildNuke(): ArenaStructure[] {
  return [
    // Massive Twin 3-Story Central Industrial Facility (A Site / Heaven / Hell / Ramp)
    sBuilding("nuke-main-w", "Main Facility West", -340, 0, 380, 280, 3),
    sBuilding("nuke-main-e", "Main Facility East", 340, 0, 380, 280, 3),
    sBuilding("nuke-hut", "Squeaky & Hut", 0, -540, 260, 190, 2),

    // North Lane: Iconic Outside Yard (Red Container, Blue Container, Secret Garage, Silo)
    sBuilding("nuke-garage", "Secret Garage", -780, -1080, 340, 220, 2),
    sBuilding("nuke-silo", "Outside Silo Tower", 760, -1040, 260, 220, 3),
    sStruct("nuke-red-box", "Red Container", "crate", 0, -1080, 180, 86, 36),
    sStruct("nuke-blue-box", "Blue Container", "crate", -380, -960, 160, 82, 36),
    sStruct("nuke-t-box", "Yard Container", "crate", 380, -960, 160, 82, 36),
    sStruct("nuke-outside-wall", "Outside Fence Wall", "wall", 0, -1360, 320, 40, 38),

    // South Lane: Radio, Trophy, Ramp Room & Industrial Barricades
    sBuilding("nuke-ramp", "Ramp Room", -760, 960, 350, 230, 2),
    sBuilding("nuke-lobby", "Lobby & Radio", 760, 960, 350, 230, 2),
    sStruct("nuke-ramp-wall-w", "Ramp Blast Wall", "wall", -240, 740, 44, 230, 38),
    sStruct("nuke-ramp-wall-e", "Trophy Blast Wall", "wall", 240, 740, 44, 230, 38),
    sStruct("nuke-south-c1", "Reactor Crates W", "crate", -180, 1180, 130, 80, 34),
    sStruct("nuke-south-c2", "Reactor Crates E", "crate", 180, 1180, 130, 80, 34),
    sStruct("nuke-west-wall", "West Yard Wall", "wall", -980, -240, 44, 240, 38),
    sStruct("nuke-east-wall", "East Yard Wall", "wall", 980, 240, 44, 240, 38),
  ];
}

export function createNamedMapStructures(mapId: Exclude<MapId, "random">): ArenaStructure[] {
  switch (mapId) {
    case "dust2":
      return buildDust2();
    case "mirage":
      return buildMirage();
    case "inferno":
      return buildInferno();
    case "nuke":
      return buildNuke();
  }
}
