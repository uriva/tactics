import { useEffect, useRef } from "react";
import * as THREE from "three";
import {
  ARENA_RADIUS,
  BUILDING_WALL_THICKNESS,
  FLOOR_HEIGHT,
  SENSOR_RANGE,
  getBuildingWallSegments,
  sampleTerrainHeight,
  segmentBlockedByStructure3D,
  type BattleSimulation,
} from "../sim/engine.ts";
import { getMapVisualTheme, type MapId } from "../sim/maps.ts";
import { combatSfx } from "../lib/sfx.ts";
import type { ArenaStructure, ShipState, TerrainFeature } from "../sim/types.ts";

interface Arena3DProps {
  simRef: React.RefObject<BattleSimulation>;
  theme: "light" | "dark";
  selectedShipId: string | null;
  onSelectShip: (shipId: string | null) => void;
  onFrameUiSync: () => void;
  speedMultiplier: number;
}

interface CombatantRig {
  group: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  weaponGroup: THREE.Group;
  xrayGroup: THREE.Group;
}

function createCombatantMesh(
  teamHex: number,
  helmetHex: number,
  isDark: boolean,
): CombatantRig {
  const group = new THREE.Group();

  const bduColor = isDark ? 0x2b333d : 0x3b444f;
  const vestColor = 0x1e242b;
  const bootColor = 0x14171a;
  const skinColor = 0xd6a98a;
  const gunMetal = 0x262c34;
  const gunAccent = 0x64748b;

  const bduMat = new THREE.MeshStandardMaterial({
    color: bduColor,
    roughness: 0.85,
    metalness: 0.05,
  });
  const vestMat = new THREE.MeshStandardMaterial({
    color: vestColor,
    roughness: 0.72,
    metalness: 0.12,
  });
  const teamMat = new THREE.MeshStandardMaterial({
    color: teamHex,
    roughness: 0.45,
    metalness: 0.2,
  });
  const helmetMat = new THREE.MeshStandardMaterial({
    color: helmetHex,
    roughness: 0.5,
    metalness: 0.22,
  });
  const bootMat = new THREE.MeshStandardMaterial({
    color: bootColor,
    roughness: 0.9,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: skinColor,
    roughness: 0.75,
  });
  const gunMat = new THREE.MeshStandardMaterial({
    color: gunMetal,
    roughness: 0.4,
    metalness: 0.65,
  });
  const gunAccentMat = new THREE.MeshStandardMaterial({
    color: gunAccent,
    roughness: 0.35,
    metalness: 0.7,
  });

  // Articulated legs (pivoted at hip y = 13)
  const makeLeg = (xOff: number): THREE.Group => {
    const leg = new THREE.Group();
    leg.position.set(xOff, 13, 0);

    const thigh = new THREE.Mesh(new THREE.BoxGeometry(4.2, 7.2, 4.4), bduMat);
    thigh.position.y = -3.4;
    thigh.castShadow = true;
    leg.add(thigh);

    const kneePad = new THREE.Mesh(new THREE.BoxGeometry(4.5, 2.2, 1.4), vestMat);
    kneePad.position.set(0, -6.8, 2.0);
    leg.add(kneePad);

    const shin = new THREE.Mesh(new THREE.BoxGeometry(3.6, 5.2, 3.8), bduMat);
    shin.position.y = -9.4;
    shin.castShadow = true;
    leg.add(shin);

    const boot = new THREE.Mesh(new THREE.BoxGeometry(4.0, 2.8, 6.2), bootMat);
    boot.position.set(0, -11.6, 1.0);
    boot.castShadow = true;
    leg.add(boot);

    return leg;
  };

  const leftLeg = makeLeg(-2.9);
  const rightLeg = makeLeg(2.9);
  group.add(leftLeg, rightLeg);

  // Pelvis / tactical belt
  const belt = new THREE.Mesh(new THREE.BoxGeometry(10.6, 2.6, 6.2), vestMat);
  belt.position.y = 13.6;
  belt.castShadow = true;
  group.add(belt);

  // Torso (BDU + Plate Carrier Vest)
  const torso = new THREE.Mesh(new THREE.BoxGeometry(11.2, 11.5, 6.6), bduMat);
  torso.position.y = 20.2;
  torso.castShadow = true;
  torso.receiveShadow = true;
  group.add(torso);

  const vest = new THREE.Mesh(new THREE.BoxGeometry(10.2, 9.4, 7.6), vestMat);
  vest.position.y = 20.6;
  vest.castShadow = true;
  group.add(vest);

  // Chest mag pouches (3x)
  for (let i = -1; i <= 1; i++) {
    const pouch = new THREE.Mesh(new THREE.BoxGeometry(2.2, 3.4, 1.4), teamMat);
    pouch.position.set(i * 2.6, 18.8, 4.1);
    group.add(pouch);
  }

  // Team-colored shoulder pads / IFF patches (readable from RTS camera)
  const shoulderGeo = new THREE.BoxGeometry(3.2, 3.6, 5.2);
  const leftShoulder = new THREE.Mesh(shoulderGeo, teamMat);
  leftShoulder.position.set(-6.8, 23.6, 0.2);
  leftShoulder.castShadow = true;
  const rightShoulder = new THREE.Mesh(shoulderGeo, teamMat);
  rightShoulder.position.set(6.8, 23.6, 0.2);
  rightShoulder.castShadow = true;
  group.add(leftShoulder, rightShoulder);

  // Tactical backpack + comms antenna
  const pack = new THREE.Mesh(new THREE.BoxGeometry(8.2, 9.2, 4.2), vestMat);
  pack.position.set(0, 20.6, -5.0);
  pack.castShadow = true;
  group.add(pack);

  const antenna = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.36, 11, 5),
    gunAccentMat,
  );
  antenna.position.set(-2.8, 28.5, -5.5);
  group.add(antenna);

  // Head + Ballistic FAST Helmet + Visor Goggles + Ear-Pro
  const head = new THREE.Mesh(new THREE.SphereGeometry(4.1, 10, 8), skinMat);
  head.position.set(0, 29.2, 0.3);
  head.castShadow = true;
  group.add(head);

  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(4.9, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
    helmetMat,
  );
  helmet.position.set(0, 29.9, 0);
  helmet.castShadow = true;
  group.add(helmet);

  // Team IFF helmet band (clear top-down team identification)
  const helmetBand = new THREE.Mesh(
    new THREE.CylinderGeometry(4.95, 5.05, 1.4, 12),
    teamMat,
  );
  helmetBand.position.set(0, 30.6, 0);
  group.add(helmetBand);

  // Dark ballistic goggles / visor
  const goggles = new THREE.Mesh(
    new THREE.BoxGeometry(6.6, 2.0, 2.2),
    new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.15,
      metalness: 0.8,
    }),
  );
  goggles.position.set(0, 29.6, 3.6);
  group.add(goggles);

  // Arms & Tactical Carbine Rifle (pointing along +Z)
  const weaponGroup = new THREE.Group();
  weaponGroup.position.set(0, 21.0, 2.0);

  const rightArm = new THREE.Mesh(new THREE.BoxGeometry(2.8, 3.0, 7.6), bduMat);
  rightArm.position.set(5.4, -0.8, 3.2);
  rightArm.rotation.y = -0.22;
  rightArm.castShadow = true;
  weaponGroup.add(rightArm);

  const leftArm = new THREE.Mesh(new THREE.BoxGeometry(2.8, 3.0, 9.2), bduMat);
  leftArm.position.set(-2.6, -1.2, 6.2);
  leftArm.rotation.y = 0.58;
  leftArm.castShadow = true;
  weaponGroup.add(leftArm);

  // Carbine receiver + stock + handguard + barrel + optic + magazine
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.8, 10.5), gunMat);
  receiver.position.set(3.2, -0.4, 7.5);
  receiver.castShadow = true;
  weaponGroup.add(receiver);

  const stock = new THREE.Mesh(new THREE.BoxGeometry(1.8, 3.0, 6.2), vestMat);
  stock.position.set(4.0, -0.6, 0.2);
  weaponGroup.add(stock);

  const handguard = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.2, 8.2), gunAccentMat);
  handguard.position.set(3.2, -0.2, 16.0);
  weaponGroup.add(handguard);

  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.65, 8.5, 6),
    gunMat,
  );
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(3.2, -0.1, 23.2);
  weaponGroup.add(barrel);

  const mag = new THREE.Mesh(new THREE.BoxGeometry(1.3, 4.4, 2.4), vestMat);
  mag.position.set(3.2, -3.4, 9.6);
  mag.rotation.x = 0.22;
  weaponGroup.add(mag);

  const optic = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.5, 3.4), gunAccentMat);
  optic.position.set(3.2, 1.6, 7.8);
  weaponGroup.add(optic);

  group.add(weaponGroup);

  // X-ray silhouette & crisp outline — toggled visible ONLY when occluded from the camera by a building/wall/crate
  const xrayGroup = new THREE.Group();
  xrayGroup.visible = false;
  const outlineHex = teamHex === 0x38bdf8 ? 0x7dd3fc : 0xfca5a5;
  const xrayFillMat = new THREE.MeshBasicMaterial({
    color: teamHex,
    transparent: true,
    opacity: 0.28,
    depthTest: false,
    depthWrite: false,
  });
  const xrayEdgeMat = new THREE.LineBasicMaterial({
    color: outlineHex,
    transparent: true,
    opacity: 0.9,
    depthTest: false,
    depthWrite: false,
  });

  const addXrayPart = (
    geo: THREE.BufferGeometry,
    x: number,
    y: number,
    z: number,
  ) => {
    const fill = new THREE.Mesh(geo, xrayFillMat);
    fill.position.set(x, y, z);
    fill.renderOrder = 20;
    xrayGroup.add(fill);

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      xrayEdgeMat,
    );
    edges.position.set(x, y, z);
    edges.renderOrder = 21;
    xrayGroup.add(edges);
  };

  addXrayPart(new THREE.BoxGeometry(10.4, 10.4, 10.4), 0, 29.8, 0); // helmet/head
  addXrayPart(new THREE.BoxGeometry(15.6, 13.6, 9.6), 0, 20.4, 0); // torso + shoulders
  addXrayPart(new THREE.BoxGeometry(5.2, 13.4, 6.4), -3.2, 6.7, 0); // left leg
  addXrayPart(new THREE.BoxGeometry(5.2, 13.4, 6.4), 3.2, 6.7, 0); // right leg

  group.add(xrayGroup);

  return { group, leftLeg, rightLeg, weaponGroup, xrayGroup };
}

function createDroneMesh(colorHex: number): {
  group: THREE.Group;
  rotors: THREE.Mesh[];
  beacon: THREE.Mesh;
} {
  const group = new THREE.Group();

  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.35,
    metalness: 0.55,
  });

  // Central carbon-fiber FPV chassis
  const body = new THREE.Mesh(new THREE.BoxGeometry(13, 5.2, 18), carbonMat);
  body.castShadow = true;
  group.add(body);

  // Front FPV camera lens
  const cam = new THREE.Mesh(
    new THREE.CylinderGeometry(2.2, 2.2, 3.2, 10),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2, metalness: 0.8 }),
  );
  cam.rotation.x = Math.PI / 2;
  cam.position.set(0, 0.4, 9.8);
  group.add(cam);

  // Underslung warhead payload
  const warhead = new THREE.Mesh(
    new THREE.CylinderGeometry(2.6, 2.2, 12, 8),
    new THREE.MeshStandardMaterial({ color: 0x3f4f3c, roughness: 0.65, metalness: 0.25 }),
  );
  warhead.rotation.x = Math.PI / 2;
  warhead.position.set(0, -4.4, 1.5);
  group.add(warhead);

  // Team beacon LED on top
  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(3.6, 10, 8),
    new THREE.MeshBasicMaterial({ color: colorHex }),
  );
  beacon.position.y = 4.0;
  group.add(beacon);

  // X-frame arms + 4 spinning rotor discs
  const armMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.5,
  });
  const arm1 = new THREE.Mesh(new THREE.BoxGeometry(34, 2.0, 2.4), armMat);
  arm1.rotation.y = Math.PI / 4;
  group.add(arm1);
  const arm2 = new THREE.Mesh(new THREE.BoxGeometry(34, 2.0, 2.4), armMat);
  arm2.rotation.y = -Math.PI / 4;
  group.add(arm2);

  const rotorGeo = new THREE.CylinderGeometry(7.2, 7.2, 0.8, 12);
  const rotorMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.45,
  });
  const offsets: Array<[number, number]> = [
    [12, 12],
    [-12, 12],
    [12, -12],
    [-12, -12],
  ];
  const rotors: THREE.Mesh[] = [];
  for (const [rx, rz] of offsets) {
    const r = new THREE.Mesh(rotorGeo, rotorMat);
    r.position.set(rx, 2.5, rz);
    group.add(r);
    rotors.push(r);
  }

  return { group, rotors, beacon };
}

function createTerrainTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;

  // Neutral white-tinted mineral/paving detail map (multiplied by per-map vertex colors!)
  ctx.fillStyle = "#e6e6e6";
  ctx.fillRect(0, 0, 512, 512);

  let s = 1337;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < 4200; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 1 + rand() * 3.5;
    const dark = rand() > 0.5;
    ctx.fillStyle = dark
      ? isDark
        ? "rgba(0,0,0,0.20)"
        : "rgba(0,0,0,0.13)"
      : "rgba(255,255,255,0.15)";
    ctx.fillRect(x, y, r, r);
  }

  // Subtle stone/concrete paving grid lines
  ctx.strokeStyle = isDark ? "rgba(0,0,0,0.14)" : "rgba(0,0,0,0.09)";
  ctx.lineWidth = 1;
  for (let p = 0; p < 512; p += 64) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(512, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  return tex;
}

function buildTerrainMesh(
  features: readonly TerrainFeature[],
  structures: readonly ArenaStructure[],
  mapId: MapId,
  terrainTex: THREE.CanvasTexture,
): THREE.Mesh {
  const visual = getMapVisualTheme(mapId);
  const segs = 128;
  const size = ARENA_RADIUS * 2.08;
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const buildings = structures.filter((s) => s.kind === "building");
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const lowC = new THREE.Color(visual.lowColor);
  const midC = new THREE.Color(visual.midColor);
  const highC = new THREE.Color(visual.highColor);
  const slopeC = new THREE.Color(visual.slopeTint);
  const tmpC = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    let h =
      r <= ARENA_RADIUS + 40
        ? sampleTerrainHeight(x, z, features, ARENA_RADIUS)
        : -2.2;
    // Prevent sloped terrain from poking up through building ground floors
    for (let b = 0; b < buildings.length; b++) {
      const st = buildings[b];
      if (
        Math.abs(x - st.pos[0]) <= st.w * 0.5 + 12 &&
        Math.abs(z - st.pos[1]) <= st.h * 0.5 + 12
      ) {
        h = Math.min(h, (st.baseAlt ?? 0) - 0.5);
      }
    }
    pos.setY(i, h);
  }

  geo.computeVertexNormals();
  const norm = geo.attributes.normal as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i);
    const ny = norm.getY(i);
    if (h >= 0) {
      const t = Math.min(1, h / 82);
      tmpC.copy(midC).lerp(highC, t);
    } else {
      const t = Math.min(1, -h / 58);
      tmpC.copy(midC).lerp(lowC, t);
    }
    // Emphasize ramps & berms slightly so slopes pop clearly from the RTS camera
    const slopeFactor = Math.min(1, Math.max(0, (1 - ny) * 9.5));
    if (slopeFactor > 0.02) {
      tmpC.lerp(slopeC, slopeFactor * 0.55);
    }
    colors[i * 3] = tmpC.r;
    colors[i * 3 + 1] = tmpC.g;
    colors[i * 3 + 2] = tmpC.b;
  }

  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    map: terrainTex,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.02,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return mesh;
}

/**
 * Deform the 3D terrain mesh with a real blast crater bowl + raised rim + charred soot vertex coloring.
 */
function carveTerrainCrater(
  mesh: THREE.Mesh,
  wx: number,
  wz: number,
  radius: number,
  depth: number,
  scorchStrength: number,
): void {
  const geo = mesh.geometry;
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const col = geo.attributes.color as THREE.BufferAttribute;
  if (!pos || !col) return;

  const rimR = radius * 1.28;
  const rimRSq = rimR * rimR;
  let dirty = false;

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vz = pos.getZ(i);
    const dx = vx - wx;
    const dz = vz - wz;
    const dSq = dx * dx + dz * dz;
    if (dSq > rimRSq) continue;

    dirty = true;
    const d = Math.sqrt(dSq);
    if (d < radius) {
      const u = 1 - d / radius;
      // Smooth bowl depression
      const bowl = u * u * depth;
      pos.setY(i, pos.getY(i) - bowl);
      // Char/darken terrain into soot crater
      const char = Math.min(0.76, u * scorchStrength);
      const keep = 1 - char;
      col.setXYZ(
        i,
        col.getX(i) * keep + 0.07 * char,
        col.getY(i) * keep + 0.06 * char,
        col.getZ(i) * keep + 0.055 * char,
      );
    } else {
      // Subtle displaced earth rim around the crater
      const t = (d - radius) / Math.max(1, rimR - radius);
      const rim = Math.sin(t * Math.PI) * depth * 0.22;
      pos.setY(i, pos.getY(i) + rim);
      const dust = Math.sin(t * Math.PI) * scorchStrength * 0.25;
      const keep = 1 - dust;
      col.setXYZ(
        i,
        col.getX(i) * keep + 0.14 * dust,
        col.getY(i) * keep + 0.12 * dust,
        col.getZ(i) * keep + 0.10 * dust,
      );
    }
  }

  if (dirty) {
    pos.needsUpdate = true;
    col.needsUpdate = true;
    geo.computeVertexNormals();
  }
}

function createConcreteTexture(baseHex: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  // Weathered precast concrete / sandstone panel seams
  for (let y = 0; y < 256; y += 32) {
    ctx.fillStyle = y % 64 === 0 ? "rgba(0,0,0,0.10)" : "rgba(255,255,255,0.04)";
    ctx.fillRect(0, y, 256, 2);
  }
  for (let x = 0; x < 256; x += 64) {
    ctx.fillStyle = "rgba(0,0,0,0.07)";
    ctx.fillRect(x, 0, 2, 256);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createContainerTexture(baseHex: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 128, 128);
  for (let x = 0; x < 128; x += 8) {
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.fillRect(x, 0, 3, 128);
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(x + 3, 0, 2, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

interface CompoundMaterials {
  buildingMat: THREE.MeshStandardMaterial;
  interiorFloorMat: THREE.MeshStandardMaterial;
  roofMat: THREE.MeshStandardMaterial;
  parapetMat: THREE.MeshStandardMaterial;
  wallMat: THREE.MeshStandardMaterial;
  stairMat: THREE.MeshStandardMaterial;
  railMat: THREE.MeshStandardMaterial;
  oliveCrateMat: THREE.MeshStandardMaterial;
  rustCrateMat: THREE.MeshStandardMaterial;
  textures: THREE.Texture[];
}

function createCompoundMaterials(mapId: MapId = "random"): CompoundMaterials {
  const visual = getMapVisualTheme(mapId);
  const concreteTex = createConcreteTexture(visual.buildingHex);
  const oliveTex = createContainerTexture(
    mapId === "nuke" ? "#3b6fa1" : "#5d6e58",
  );
  const rustTex = createContainerTexture(
    mapId === "nuke" ? "#b2423a" : "#875849",
  );

  return {
    buildingMat: new THREE.MeshStandardMaterial({
      map: concreteTex,
      roughness: 0.88,
      metalness: 0.04,
    }),
    interiorFloorMat: new THREE.MeshStandardMaterial({
      color: 0xa8a095,
      roughness: 0.92,
    }),
    roofMat: new THREE.MeshStandardMaterial({
      color: visual.roofColor,
      roughness: 0.92,
    }),
    parapetMat: new THREE.MeshStandardMaterial({
      color: visual.parapetColor,
      roughness: 0.88,
    }),
    wallMat: new THREE.MeshStandardMaterial({
      color: visual.wallColor,
      roughness: 0.92,
    }),
    stairMat: new THREE.MeshStandardMaterial({
      color: 0x9ca3af,
      roughness: 0.78,
      metalness: 0.28,
    }),
    railMat: new THREE.MeshStandardMaterial({
      color: 0x4b5563,
      roughness: 0.55,
      metalness: 0.5,
    }),
    oliveCrateMat: new THREE.MeshStandardMaterial({
      map: oliveTex,
      roughness: 0.78,
      metalness: 0.22,
    }),
    rustCrateMat: new THREE.MeshStandardMaterial({
      map: rustTex,
      roughness: 0.8,
      metalness: 0.2,
    }),
    textures: [concreteTex, oliveTex, rustTex],
  };
}

function disposeCompoundMaterials(mats: CompoundMaterials): void {
  mats.buildingMat.dispose();
  mats.interiorFloorMat.dispose();
  mats.roofMat.dispose();
  mats.parapetMat.dispose();
  mats.wallMat.dispose();
  mats.stairMat.dispose();
  mats.railMat.dispose();
  mats.oliveCrateMat.dispose();
  mats.rustCrateMat.dispose();
  for (const t of mats.textures) t.dispose();
}

function disposeGroupGeometries(group: THREE.Group): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      obj.geometry.dispose();
    }
  });
}

function buildPerimeterDecor(isDark: boolean): THREE.Group {
  const group = new THREE.Group();
  const bushMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x354032 : 0x5c6b4d,
    roughness: 0.95,
  });
  const rockMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x45423d : 0x877e71,
    roughness: 0.95,
    flatShading: true,
  });
  for (let i = 0; i < 64; i++) {
    const angle = (i / 64) * Math.PI * 2 + (i % 3) * 0.08;
    const dist = ARENA_RADIUS + 60 + (i % 5) * 140;
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;
    if (i % 2 === 0) {
      const bush = new THREE.Mesh(
        new THREE.DodecahedronGeometry(14 + (i % 4) * 6, 1),
        bushMat,
      );
      bush.scale.set(1.2, 0.7, 1.1);
      bush.position.set(x, 7, z);
      bush.castShadow = true;
      group.add(bush);
    } else {
      const rock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(12 + (i % 3) * 7, 0),
        rockMat,
      );
      rock.scale.set(1.3, 0.65, 1.0);
      rock.position.set(x, 5, z);
      rock.castShadow = true;
      group.add(rock);
    }
  }
  return group;
}

function buildCompoundMeshes(
  structures: ArenaStructure[],
  mats: CompoundMaterials,
): THREE.Group {
  const group = new THREE.Group();

  structures.forEach((st, idx) => {
    const baseY0 = st.baseAlt ?? 0;

    if (st.kind !== "building") {
      const mat =
        st.kind === "wall"
          ? mats.wallMat
          : idx % 2 === 0
            ? mats.oliveCrateMat
            : mats.rustCrateMat;

      // Extend base downward by 22u so walls/crates on sloped ramps never float
      const sink = 22;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(st.w, st.height + sink, st.h),
        mat,
      );
      mesh.position.set(st.pos[0], baseY0 + (st.height - sink) / 2, st.pos[1]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return;
    }

    // Enterable multi-floor architectural building
    const floors = st.floors ?? 2;
    const fh = st.floorHeight ?? FLOOR_HEIGHT;
    const t = st.wallThickness ?? BUILDING_WALL_THICKNESS;
    const cx = st.pos[0];
    const cy = st.pos[1];

    // Solid concrete foundation plinth extending 42u below baseY0 so sloped sites never show gaps
    const foundationH = 42;
    const foundation = new THREE.Mesh(
      new THREE.BoxGeometry(st.w + 4, foundationH, st.h + 4),
      mats.wallMat,
    );
    foundation.position.set(cx, baseY0 - foundationH / 2, cy);
    foundation.castShadow = true;
    foundation.receiveShadow = true;
    group.add(foundation);

    // Ground floor interior concrete slab
    const groundSlab = new THREE.Mesh(
      new THREE.BoxGeometry(st.w - 4, 2.2, st.h - 4),
      mats.interiorFloorMat,
    );
    groundSlab.position.set(cx, baseY0 + 1.1, cy);
    groundSlab.receiveShadow = true;
    group.add(groundSlab);

    // Build each floor
    for (let f = 0; f < floors; f++) {
      const baseY = baseY0 + f * fh;
      const isTopFloor = f === floors - 1;

      // Floor deck slab for upper floors (with real stairwell cutout holes!)
      if (f > 0) {
        const hw = (st.w - 4) / 2;
        const hh = (st.h - 4) / 2;
        const slabShape = new THREE.Shape();
        slabShape.moveTo(-hw, -hh);
        slabShape.lineTo(hw, -hh);
        slabShape.lineTo(hw, hh);
        slabShape.lineTo(-hw, hh);
        slabShape.closePath();

        // Cut rectangular stairwell holes for every staircase rising into this floor
        for (const stair of st.stairs ?? []) {
          if (stair.toFloor !== f) continue;
          const sx = stair.pos[0] - cx;
          const sy = -(stair.pos[1] - cy); // rotation.x = -PI/2 maps shape +Y -> world -Z
          const holeHW = 16; // wider than stairW (24) + rails
          const holeHH = 26; // slightly longer than stairLen (46)
          const minX = Math.max(-hw + 6, sx - holeHW);
          const maxX = Math.min(hw - 6, sx + holeHW);
          const minY = Math.max(-hh + 6, sy - holeHH);
          const maxY = Math.min(hh - 6, sy + holeHH);
          if (maxX > minX + 4 && maxY > minY + 4) {
            const hole = new THREE.Path();
            hole.moveTo(minX, minY);
            hole.lineTo(minX, maxY);
            hole.lineTo(maxX, maxY);
            hole.lineTo(maxX, minY);
            hole.closePath();
            slabShape.holes.push(hole);
          }
        }

        const slabGeo = new THREE.ExtrudeGeometry(slabShape, {
          depth: 3.6,
          bevelEnabled: false,
        });
        slabGeo.rotateX(-Math.PI / 2);

        const slab = new THREE.Mesh(
          slabGeo,
          isTopFloor ? mats.roofMat : mats.interiorFloorMat,
        );
        slab.position.set(cx, baseY - 3.6, cy);
        slab.castShadow = true;
        slab.receiveShadow = true;
        group.add(slab);
      }

      if (f === 0) {
        // Ground floor exterior walls with wide open doorways
        const segs = getBuildingWallSegments(st, 0, false);
        for (const seg of segs) {
          const wall = new THREE.Mesh(
            new THREE.BoxGeometry(seg.w, fh, seg.h),
            mats.buildingMat,
          );
          wall.position.set(seg.cx, baseY + fh / 2, seg.cy);
          wall.castShadow = true;
          wall.receiveShadow = true;
          group.add(wall);
        }

        // Doorway lintel headers above each ground-floor door
        const lintelH = Math.max(8, fh - 40);
        for (const door of st.doors ?? []) {
          const isHoriz = door.side === "north" || door.side === "south";
          const lx =
            door.side === "west"
              ? cx - st.w / 2 + t / 2
              : door.side === "east"
                ? cx + st.w / 2 - t / 2
                : cx + door.offset;
          const lz =
            door.side === "north"
              ? cy - st.h / 2 + t / 2
              : door.side === "south"
                ? cy + st.h / 2 - t / 2
                : cy + door.offset;
          const lintel = new THREE.Mesh(
            new THREE.BoxGeometry(
              isHoriz ? door.width : t,
              lintelH,
              isHoriz ? t : door.width,
            ),
            mats.parapetMat,
          );
          lintel.position.set(lx, baseY + fh - lintelH / 2, lz);
          lintel.castShadow = true;
          group.add(lintel);
        }
      } else if (!isTopFloor) {
        // Interior upper floor: corner pillars + waist-high window sills + top headers so you can see inside!
        const pillars = getBuildingWallSegments(st, f, true);
        for (const seg of pillars) {
          const pillar = new THREE.Mesh(
            new THREE.BoxGeometry(seg.w, fh, seg.h),
            mats.buildingMat,
          );
          pillar.position.set(seg.cx, baseY + fh / 2, seg.cy);
          pillar.castShadow = true;
          pillar.receiveShadow = true;
          group.add(pillar);
        }

        const sillH = 15;
        const headerH = 9;
        const nSill = new THREE.Mesh(new THREE.BoxGeometry(st.w, sillH, t), mats.parapetMat);
        nSill.position.set(cx, baseY + sillH / 2, cy - st.h / 2 + t / 2);
        const sSill = nSill.clone();
        sSill.position.z = cy + st.h / 2 - t / 2;
        const wSill = new THREE.Mesh(new THREE.BoxGeometry(t, sillH, st.h), mats.parapetMat);
        wSill.position.set(cx - st.w / 2 + t / 2, baseY + sillH / 2, cy);
        const eSill = wSill.clone();
        eSill.position.x = cx + st.w / 2 - t / 2;
        group.add(nSill, sSill, wSill, eSill);

        const nHead = new THREE.Mesh(new THREE.BoxGeometry(st.w, headerH, t), mats.buildingMat);
        nHead.position.set(cx, baseY + fh - headerH / 2, cy - st.h / 2 + t / 2);
        const sHead = nHead.clone();
        sHead.position.z = cy + st.h / 2 - t / 2;
        const wHead = new THREE.Mesh(new THREE.BoxGeometry(t, headerH, st.h), mats.buildingMat);
        wHead.position.set(cx - st.w / 2 + t / 2, baseY + fh - headerH / 2, cy);
        const eHead = wHead.clone();
        eHead.position.x = cx + st.w / 2 - t / 2;
        group.add(nHead, sHead, wHead, eHead);
      } else {
        // Open rooftop with waist-high tactical parapet walls
        const pH = 16;
        const pN = new THREE.Mesh(new THREE.BoxGeometry(st.w, pH, t), mats.parapetMat);
        pN.position.set(cx, baseY + pH / 2, cy - st.h / 2 + t / 2);
        pN.castShadow = true;
        const pS = pN.clone();
        pS.position.z = cy + st.h / 2 - t / 2;
        const pW = new THREE.Mesh(new THREE.BoxGeometry(t, pH, st.h), mats.parapetMat);
        pW.position.set(cx - st.w / 2 + t / 2, baseY + pH / 2, cy);
        pW.castShadow = true;
        const pE = pW.clone();
        pE.position.x = cx + st.w / 2 - t / 2;
        group.add(pN, pS, pW, pE);

        // Rooftop HVAC + comms mast tucked near edge
        const hvac = new THREE.Mesh(new THREE.BoxGeometry(34, 14, 24), mats.wallMat);
        hvac.position.set(cx, baseY + 7, cy - st.h / 2 + 28);
        hvac.castShadow = true;
        group.add(hvac);

        const mast = new THREE.Mesh(
          new THREE.CylinderGeometry(1.1, 1.7, 36, 6),
          mats.wallMat,
        );
        mast.position.set(cx + st.w * 0.34, baseY + 18, cy + st.h * 0.32);
        group.add(mast);
      }
    }

    // 3D stepped interior staircases with steel handrails
    for (const stair of st.stairs ?? []) {
      const yFrom = baseY0 + stair.fromFloor * fh;
      const steps = 8;
      const stepH = fh / steps;
      const stairW = 24;
      const stairLen = 46;
      const treadDepth = stairLen / steps;
      for (let s = 0; s < steps; s++) {
        const tread = new THREE.Mesh(
          new THREE.BoxGeometry(stairW, 2.4, treadDepth + 1.2),
          mats.stairMat,
        );
        tread.position.set(
          stair.pos[0],
          yFrom + stepH * (s + 0.8),
          stair.pos[1] - stairLen / 2 + (s + 0.5) * treadDepth,
        );
        tread.castShadow = true;
        tread.receiveShadow = true;
        group.add(tread);
      }

      // Angled side stringers / handrails
      const slopeLen = Math.hypot(stairLen, fh);
      const slopeAngle = Math.atan2(fh, stairLen);
      for (const side of [-1, 1]) {
        const rail = new THREE.Mesh(
          new THREE.BoxGeometry(1.6, 2.2, slopeLen),
          mats.railMat,
        );
        rail.position.set(
          stair.pos[0] + side * (stairW / 2 + 0.8),
          yFrom + fh / 2 + 8,
          stair.pos[1],
        );
        rail.rotation.x = -slopeAngle;
        rail.castShadow = true;
        group.add(rail);
      }
    }
  });

  return group;
}

export function Arena3D({
  simRef,
  theme,
  selectedShipId,
  onSelectShip,
  onFrameUiSync,
  speedMultiplier,
}: Arena3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const speedRef = useRef(speedMultiplier);
  const selectedRef = useRef(selectedShipId);
  const onSelectRef = useRef(onSelectShip);
  const onSyncRef = useRef(onFrameUiSync);

  speedRef.current = speedMultiplier;
  selectedRef.current = selectedShipId;
  onSelectRef.current = onSelectShip;
  onSyncRef.current = onFrameUiSync;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Always render the 3D battlefield in crisp daylight regardless of UI dark/light mode
    const isDark = false;
    const scene = new THREE.Scene();
    const skyColor = 0xbcd8f2;
    scene.background = new THREE.Color(skyColor);
    scene.fog = new THREE.FogExp2(0xc8dff4, 0.000045);

    const camera = new THREE.PerspectiveCamera(
      42,
      container.clientWidth / Math.max(1, container.clientHeight),
      15,
      24000,
    );

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    // Bright Counter-Strike daylight lighting + crisp cast shadows
    const hemi = new THREE.HemisphereLight(0xf0f8ff, 0xa89880, 1.15);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfffaf0, 1.85);
    sun.position.set(-1800, 2600, -1400);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 2048;
    sun.shadow.mapSize.height = 2048;
    sun.shadow.camera.near = 200;
    sun.shadow.camera.far = 8500;
    const dShadow = 2850;
    sun.shadow.camera.left = -dShadow;
    sun.shadow.camera.right = dShadow;
    sun.shadow.camera.top = dShadow;
    sun.shadow.camera.bottom = -dShadow;
    sun.shadow.bias = -0.0005;
    scene.add(sun);

    const fill = new THREE.DirectionalLight(0xdbeafe, 0.45);
    fill.position.set(1600, 1400, 1400);
    scene.add(fill);

    // Earth terrain plain strictly OUTSIDE operational perimeter (hollow ring so sunken valleys/pits are never cut through!)
    const terrainTex = createTerrainTexture(isDark);
    const outerGroundMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x1b1d20 : 0xa99c87,
      roughness: 0.97,
    });
    const outerGround = new THREE.Mesh(
      new THREE.RingGeometry(ARENA_RADIUS - 30, 14000, 96),
      outerGroundMat,
    );
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.y = -1.2;
    outerGround.receiveShadow = true;
    scene.add(outerGround);

    // Dynamic 3D elevated terrain mesh (rebuilt whenever map or terrain changes)
    let terrainMesh: THREE.Mesh | null = null;
    let renderedTerrain: TerrainFeature[] | null = null;
    let renderedMapId: MapId | null = null;

    // Operational perimeter ring
    const ringPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      ringPts.push(
        new THREE.Vector3(
          Math.cos(a) * ARENA_RADIUS,
          2,
          Math.sin(a) * ARENA_RADIUS,
        ),
      );
    }
    scene.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(ringPts),
        new THREE.LineBasicMaterial({
          color: isDark ? 0x64748b : 0x475569,
          transparent: true,
          opacity: 0.55,
        }),
      ),
    );

    // Outer perimeter arid scrub & rocks (static)
    const perimeterDecor = buildPerimeterDecor(isDark);
    scene.add(perimeterDecor);

    // Map-themed materials for dynamic structures (rebuilt when mapId changes)
    let compoundMats = createCompoundMaterials(
      simRef.current?.mapId ?? "random",
    );
    let compoundGroup: THREE.Group | null = null;
    let renderedStructures: ArenaStructure[] | null = null;

    const syncTerrainAndCompounds = (
      mapId: MapId,
      terrainFeatures: TerrainFeature[],
      structures: ArenaStructure[],
    ) => {
      const mapChanged = renderedMapId !== mapId;
      if (mapChanged) {
        const visual = getMapVisualTheme(mapId);
        outerGroundMat.color.setHex(visual.outerGround);
        disposeCompoundMaterials(compoundMats);
        compoundMats = createCompoundMaterials(mapId);
        renderedStructures = null; // force compound rebuild with new map palette
      }

      if (mapChanged || renderedTerrain !== terrainFeatures || renderedStructures !== structures) {
        clearEnvEffects();
      debrisGeo.dispose();
      debrisMat.dispose();
      sparkMat.dispose();
      smokeGeo.dispose();
      scorchDecalGeo.dispose();
      scorchDecalMat.dispose();
      bulletMarkMat.dispose();
      if (terrainMesh) {
          scene.remove(terrainMesh);
          terrainMesh.geometry.dispose();
          (terrainMesh.material as THREE.Material).dispose();
        }
        terrainMesh = buildTerrainMesh(
          terrainFeatures,
          structures,
          mapId,
          terrainTex,
        );
        scene.add(terrainMesh);
        renderedTerrain = terrainFeatures;
        renderedMapId = mapId;
      }

      if (renderedStructures !== structures) {
        if (compoundGroup) {
          scene.remove(compoundGroup);
          disposeGroupGeometries(compoundGroup);
        }
        compoundGroup = buildCompoundMeshes(structures, compoundMats);
        scene.add(compoundGroup);
        renderedStructures = structures;
      }
    };

    if (simRef.current) {
      syncTerrainAndCompounds(
        simRef.current.mapId,
        simRef.current.terrainFeatures,
        simRef.current.structures,
      );
    }

    // Selected unit sensor range ring on ground/floor
    const sensorRingGeo = new THREE.RingGeometry(
      SENSOR_RANGE - 4,
      SENSOR_RANGE,
      72,
    );
    sensorRingGeo.rotateX(-Math.PI / 2);
    const sensorRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
    });
    const sensorRing = new THREE.Mesh(sensorRingGeo, sensorRingMat);
    sensorRing.position.y = 2.5;
    sensorRing.visible = false;
    scene.add(sensorRing);

    const blueColor = 0x38bdf8;
    const redColor = 0xef4444;

    const unitEntries = new Map<
      string,
      {
        group: THREE.Group;
        leftLeg: THREE.Group | null;
        rightLeg: THREE.Group | null;
        weaponGroup: THREE.Group | null;
        xrayGroup: THREE.Group | null;
        rotors: THREE.Mesh[];
        droneBeacon: THREE.Mesh | null;
        corpseDecal: THREE.Mesh;
        selectRing: THREE.Mesh;
        hpBarBg: THREE.Mesh;
        hpBarFill: THREE.Mesh;
        reloadBar: THREE.Mesh;
        stridePhase: number;
      }
    >();

    const projGroup = new THREE.Group();
    const grenadeGroup = new THREE.Group();
    const fxGroup = new THREE.Group();
    const scorchGroup = new THREE.Group();
    const debrisGroup = new THREE.Group();
    scene.add(projGroup);
    scene.add(grenadeGroup);
    scene.add(fxGroup);
    scene.add(scorchGroup);
    scene.add(debrisGroup);

    // Dynamic blast flash light (brief warm illumination on nearby walls & terrain when grenades/drones blow up)
    const blastFlashLight = new THREE.PointLight(0xff8c2b, 0, 520, 1.5);
    scene.add(blastFlashLight);
    let blastFlashIntensity = 0;

    // Shared geometries & materials for debris chunks, smoke plumes, sparks & scorch decals
    const debrisGeo = new THREE.DodecahedronGeometry(2.6, 0);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x5c5346,
      roughness: 0.95,
      flatShading: true,
    });
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
    const smokeGeo = new THREE.SphereGeometry(1, 8, 6);
    const scorchDecalGeo = new THREE.CircleGeometry(1, 16);
    scorchDecalGeo.rotateX(-Math.PI / 2);
    const scorchDecalMat = new THREE.MeshBasicMaterial({
      color: 0x161412,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    const bulletMarkMat = new THREE.MeshBasicMaterial({
      color: 0x24201c,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });

    interface EnvParticle {
      mesh: THREE.Mesh;
      vx: number;
      vy: number;
      vz: number;
      age: number;
      maxAge: number;
      kind: "debris" | "smoke" | "spark";
      baseScale: number;
      spinX: number;
      spinZ: number;
    }
    const envParticles: EnvParticle[] = [];
    const seenExplosionIds = new Set<string>();
    let lastResetRoundKey = "";

    const clearEnvEffects = () => {
      while (scorchGroup.children.length > 0) {
        scorchGroup.remove(scorchGroup.children[0]);
      }
      for (const p of envParticles) {
        if (p.kind === "smoke" && p.mesh.material instanceof THREE.Material) {
          p.mesh.material.dispose();
        }
        debrisGroup.remove(p.mesh);
      }
      envParticles.length = 0;
      seenExplosionIds.clear();
      blastFlashIntensity = 0;
      blastFlashLight.intensity = 0;
    };

    const spawnScorchDecal = (x: number, y: number, z: number, r: number, isBullet: boolean) => {
      if (scorchGroup.children.length >= 160) {
        scorchGroup.remove(scorchGroup.children[0]);
      }
      const decal = new THREE.Mesh(
        scorchDecalGeo,
        isBullet ? bulletMarkMat : scorchDecalMat,
      );
      decal.position.set(x, y, z);
      decal.scale.set(r, 1, r);
      scorchGroup.add(decal);
    };

    const spawnEnvReaction = (
      exp: { id: string; pos: [number, number]; altitude: number; scale: number; isBlast?: boolean },
      groundZ: number,
    ) => {
      const [ex, ez] = exp.pos;
      const isCrash = exp.id.startsWith("crash-");

      if (exp.isBlast) {
        // Real 3D crater deformation + soot on terrain if blast is near ground
        if (terrainMesh && exp.altitude <= groundZ + 70) {
          const craterR = Math.min(105, Math.max(68, exp.scale * 0.72));
          carveTerrainCrater(terrainMesh, ex, ez, craterR, 9.5, 0.78);
        }
        // Persistent scorch decal on ground or rooftop/floor
        const decalY = exp.altitude <= groundZ + 28 ? groundZ + 1.1 : exp.altitude - 8;
        spawnScorchDecal(ex, decalY, ez, Math.min(58, exp.scale * 0.44), false);

        // Warm blast flash light illuminating nearby walls & terrain
        blastFlashLight.position.set(ex, exp.altitude + 18, ez);
        blastFlashIntensity = 4.2;

        // Launch tumbling 3D concrete/earth debris chunks
        const debrisCount = Math.min(14, Math.max(0, 220 - envParticles.length));
        for (let i = 0; i < debrisCount; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 65 + Math.random() * 175;
          const m = new THREE.Mesh(debrisGeo, debrisMat);
          const sc = 0.7 + Math.random() * 1.4;
          m.scale.setScalar(sc);
          m.position.set(ex, exp.altitude + 4, ez);
          m.castShadow = true;
          debrisGroup.add(m);
          envParticles.push({
            mesh: m,
            vx: Math.cos(ang) * spd,
            vy: 110 + Math.random() * 185,
            vz: Math.sin(ang) * spd,
            age: 0,
            maxAge: 0.9 + Math.random() * 0.7,
            kind: "debris",
            baseScale: sc,
            spinX: (Math.random() - 0.5) * 14,
            spinZ: (Math.random() - 0.5) * 14,
          });
        }

        // Rising dark smoke plume puffs
        const smokeCount = Math.min(6, Math.max(0, 220 - envParticles.length));
        for (let i = 0; i < smokeCount; i++) {
          const ang = Math.random() * Math.PI * 2;
          const off = Math.random() * 24;
          const sMat = new THREE.MeshBasicMaterial({
            color: i % 2 === 0 ? 0x292524 : 0x44403c,
            transparent: true,
            opacity: 0.52,
            depthWrite: false,
          });
          const m = new THREE.Mesh(smokeGeo, sMat);
          const sc = 12 + Math.random() * 14;
          m.scale.setScalar(sc);
          m.position.set(ex + Math.cos(ang) * off, exp.altitude + 6, ez + Math.sin(ang) * off);
          debrisGroup.add(m);
          envParticles.push({
            mesh: m,
            vx: (Math.random() - 0.5) * 28,
            vy: 38 + Math.random() * 44,
            vz: (Math.random() - 0.5) * 28,
            age: 0,
            maxAge: 1.5 + Math.random() * 1.1,
            kind: "smoke",
            baseScale: sc,
            spinX: 0,
            spinZ: 0,
          });
        }
      } else if (isCrash) {
        if (terrainMesh) {
          carveTerrainCrater(terrainMesh, ex, ez, 42, 3.5, 0.5);
        }
        spawnScorchDecal(ex, groundZ + 1.1, ez, 20, false);
        for (let i = 0; i < 6 && envParticles.length < 220; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 40 + Math.random() * 90;
          const m = new THREE.Mesh(debrisGeo, debrisMat);
          m.position.set(ex, groundZ + 5, ez);
          debrisGroup.add(m);
          envParticles.push({
            mesh: m,
            vx: Math.cos(ang) * spd,
            vy: 60 + Math.random() * 95,
            vz: Math.sin(ang) * spd,
            age: 0,
            maxAge: 0.75 + Math.random() * 0.4,
            kind: "debris",
            baseScale: 0.75,
            spinX: 8,
            spinZ: -7,
          });
        }
      } else {
        // Bullet impact on wall, crate, terrain, or hit: dust chips + ricochet sparks + subtle impact mark
        if (exp.altitude <= groundZ + 12) {
          spawnScorchDecal(ex, groundZ + 0.9, ez, 6.5, true);
        }
        for (let i = 0; i < 3 && envParticles.length < 220; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 45 + Math.random() * 115;
          const isSpark = i === 0;
          const m = new THREE.Mesh(debrisGeo, isSpark ? sparkMat : debrisMat);
          const sc = isSpark ? 0.38 : 0.48;
          m.scale.setScalar(sc);
          m.position.set(ex, exp.altitude, ez);
          debrisGroup.add(m);
          envParticles.push({
            mesh: m,
            vx: Math.cos(ang) * spd,
            vy: 45 + Math.random() * 95,
            vz: Math.sin(ang) * spd,
            age: 0,
            maxAge: isSpark ? 0.24 : 0.45,
            kind: isSpark ? "spark" : "debris",
            baseScale: sc,
            spinX: 12,
            spinZ: 10,
          });
        }
      }
    };

    const tracerGeo = new THREE.CylinderGeometry(1.4, 1.4, 28, 6);
    tracerGeo.rotateX(Math.PI / 2);
    const blueTracerMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd });
    const redTracerMat = new THREE.MeshBasicMaterial({ color: 0xfca5a5 });
    const grenadeBodyGeo = new THREE.SphereGeometry(4.2, 10, 8);
    const grenadeBodyMat = new THREE.MeshStandardMaterial({
      color: 0x3f4f3a,
      roughness: 0.65,
      metalness: 0.3,
    });
    const grenadeLedGeo = new THREE.SphereGeometry(2.1, 8, 6);
    const grenadeLedOnMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
    const grenadeLedOffMat = new THREE.MeshBasicMaterial({ color: 0x7c2d12 });
    const blastGeo = new THREE.SphereGeometry(1, 18, 14);

    // Tilted 3D RTS camera on Earth
    let yaw = 0.0;
    let pitch = 0.88;
    let radius = 4400;
    const target = new THREE.Vector3(0, 0, 0);

    let dragging = false;
    let isPanning = false;
    let downPos = { x: 0, y: 0 };
    let lastPos = { x: 0, y: 0 };

    const updateCamera = () => {
      const clampedPitch = Math.max(0.28, Math.min(1.45, pitch));
      camera.position.set(
        target.x + radius * Math.cos(clampedPitch) * Math.sin(yaw),
        radius * Math.sin(clampedPitch),
        target.z + radius * Math.cos(clampedPitch) * Math.cos(yaw),
      );
      camera.lookAt(target);
    };
    updateCamera();

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      isPanning = e.button === 0 && !e.shiftKey;
      downPos = { x: e.clientX, y: e.clientY };
      lastPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastPos.x;
      const dy = e.clientY - lastPos.y;
      lastPos = { x: e.clientX, y: e.clientY };

      if (isPanning) {
        const panScale = radius * 0.0012;
        const cosY = Math.cos(yaw);
        const sinY = Math.sin(yaw);
        target.x -= (dx * cosY + dy * sinY) * panScale;
        target.z -= (-dx * sinY + dy * cosY) * panScale;
        target.x = Math.max(-2100, Math.min(2100, target.x));
        target.z = Math.max(-2100, Math.min(2100, target.z));
      } else {
        yaw -= dx * 0.0055;
        pitch = Math.max(0.28, Math.min(1.45, pitch + dy * 0.005));
      }
      updateCamera();
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      if (moved < 5) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const aliveIds = new Set(
          (simRef.current?.ships ?? []).filter((s) => s.alive).map((s) => s.id),
        );
        const roots = [...unitEntries.entries()]
          .filter(([id, u]) => aliveIds.has(id) && u.group.visible)
          .map(([, u]) => u.group);
        const hits = raycaster.intersectObjects(roots, true);
        if (hits.length > 0) {
          let obj: THREE.Object3D | null = hits[0].object;
          while (obj && !obj.userData.unitId) obj = obj.parent;
          onSelectRef.current((obj?.userData.unitId as string) ?? null);
        } else {
          onSelectRef.current(null);
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      radius = Math.max(550, Math.min(8400, radius + e.deltaY * 2.2));
      updateCamera();
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    const onDblClick = () => {
      yaw = 0;
      pitch = 0.88;
      radius = 4400;
      target.set(0, 0, 0);
      updateCamera();
    };

    const domEl = renderer.domElement;
    domEl.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    domEl.addEventListener("wheel", onWheel, { passive: false });
    domEl.addEventListener("contextmenu", onContextMenu);
    domEl.addEventListener("dblclick", onDblClick);

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(container);

    const ensureUnitEntry = (unit: ShipState) => {
      const existing = unitEntries.get(unit.id);
      if (existing) return existing;

      const color = unit.team === "blue" ? blueColor : redColor;
      const helmetColor = unit.team === "blue" ? 0x0c4a6e : 0x7f1d1d;

      let group: THREE.Group;
      let leftLeg: THREE.Group | null = null;
      let rightLeg: THREE.Group | null = null;
      let weaponGroup: THREE.Group | null = null;
      let xrayGroup: THREE.Group | null = null;
      let rotors: THREE.Mesh[] = [];
      let droneBeacon: THREE.Mesh | null = null;
      if (unit.role === "drone") {
        const built = createDroneMesh(color);
        group = built.group;
        rotors = built.rotors;
        droneBeacon = built.beacon;
      } else {
        const rig = createCombatantMesh(color, helmetColor, isDark);
        group = rig.group;
        group.rotation.order = "YXZ";
        leftLeg = rig.leftLeg;
        rightLeg = rig.rightLeg;
        weaponGroup = rig.weaponGroup;
        xrayGroup = rig.xrayGroup;
      }
      group.userData.unitId = unit.id;
      scene.add(group);

      // Subtle ground decal for fallen combatants (crimson)
      const decalGeo = new THREE.CircleGeometry(
        unit.role === "drone" ? 16 : 14,
        14,
      );
      decalGeo.rotateX(-Math.PI / 2);
      const corpseDecal = new THREE.Mesh(
        decalGeo,
        new THREE.MeshBasicMaterial({
          color: unit.role === "drone" ? 0x18181b : 0x5c1118,
          transparent: true,
          opacity: unit.role === "drone" ? 0.55 : 0.65,
          depthWrite: false,
        }),
      );
      corpseDecal.visible = false;
      scene.add(corpseDecal);

      // Selection halo
      const selGeo = new THREE.RingGeometry(22, 26, 28);
      selGeo.rotateX(-Math.PI / 2);
      const selectRing = new THREE.Mesh(
        selGeo,
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.9,
        }),
      );
      selectRing.position.y = 2.2;
      selectRing.visible = false;
      scene.add(selectRing);

      // Floating HP bar above damaged unit
      const hpBarBg = new THREE.Mesh(
        new THREE.PlaneGeometry(28, 3.6),
        new THREE.MeshBasicMaterial({
          color: 0x0f172a,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.75,
        }),
      );
      hpBarBg.visible = false;
      scene.add(hpBarBg);

      const hpBarFill = new THREE.Mesh(
        new THREE.PlaneGeometry(26, 2.2),
        new THREE.MeshBasicMaterial({
          color: 0x34d399,
          side: THREE.DoubleSide,
        }),
      );
      hpBarFill.visible = false;
      scene.add(hpBarFill);

      // Amber reload indicator bar when reloading
      const reloadBar = new THREE.Mesh(
        new THREE.PlaneGeometry(22, 2.0),
        new THREE.MeshBasicMaterial({
          color: 0xf59e0b,
          side: THREE.DoubleSide,
        }),
      );
      reloadBar.visible = false;
      scene.add(reloadBar);

      const entry = {
        group,
        leftLeg,
        rightLeg,
        weaponGroup,
        xrayGroup,
        rotors,
        droneBeacon,
        corpseDecal,
        selectRing,
        hpBarBg,
        hpBarFill,
        reloadBar,
        stridePhase: unit.index * 1.1,
      };
      unitEntries.set(unit.id, entry);
      return entry;
    };

    let animId = 0;
    let lastTime = performance.now();
    let uiSyncAccum = 0;

    const animate = (now: number) => {
      animId = requestAnimationFrame(animate);
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const sim = simRef.current;
      if (sim) {
        if (sim.status === "running") {
          const spd = speedRef.current;
          if (spd < 1) {
            sim.stepFrame(dt * spd);
          } else {
            for (let i = 0; i < spd; i++) {
              sim.stepFrame(dt);
            }
          }
          combatSfx.ingest(sim);
        }

        // Rebuild 3D terrain & compound meshes automatically whenever map or round changes
        const roundKey = `${sim.mapId}:${sim.round}:${sim.structures.length}`;
        if (roundKey !== lastResetRoundKey || sim.tick === 0 && seenExplosionIds.size > 0) {
          clearEnvEffects();
          lastResetRoundKey = roundKey;
        }
        syncTerrainAndCompounds(sim.mapId, sim.terrainFeatures, sim.structures);

        sensorRing.visible = false;

        for (const unit of sim.ships) {
          const entry = ensureUnitEntry(unit);
          const isSelected = unit.alive && selectedRef.current === unit.id;
          entry.selectRing.visible = isSelected;

          const showHp = unit.alive && unit.hp < unit.maxHp;
          entry.hpBarBg.visible = showHp;
          entry.hpBarFill.visible = showHp;

          const isReloading = unit.alive && unit.role === "combatant" && unit.reloadTimer > 0;
          entry.reloadBar.visible = isReloading;

          if (!unit.alive) {
            if (entry.xrayGroup) entry.xrayGroup.visible = false;
            if (unit.role === "combatant") {
              // Fallen soldier corpse lying on the ground/floor where they died
              entry.group.visible = true;
              entry.group.scale.y = 1;
              const fallSide = unit.index % 2 === 0 ? 1 : -1;
              entry.group.position.set(unit.pos[0], unit.altitude + 4.5, unit.pos[1]);
              entry.group.rotation.set(
                (Math.PI / 2) * fallSide,
                Math.atan2(unit.heading[0], unit.heading[1]) + fallSide * 0.35,
                0,
              );
              if (entry.leftLeg && entry.rightLeg) {
                entry.leftLeg.rotation.x = 0.25;
                entry.rightLeg.rotation.x = -0.18;
              }
              if (entry.weaponGroup) {
                entry.weaponGroup.rotation.x = 0.6;
              }
              entry.corpseDecal.visible = true;
              entry.corpseDecal.position.set(
                unit.pos[0],
                unit.altitude + 1.3,
                unit.pos[1],
              );
            } else if (unit.detonated) {
              // Suicide drone detonated its warhead — vaporized, no corpse left behind
              entry.group.visible = false;
              entry.corpseDecal.visible = false;
            } else {
              // Shot-down FPV drone tumbles ballistically to the ground, then rests tilted as wreckage
              entry.group.visible = true;
              const tiltSign = unit.index % 2 === 0 ? 1 : -1;
              const groundZ = sim.getGroundHeight(unit.pos[0], unit.pos[1]);
              const isFalling = unit.altitude > groundZ + 4.5;
              entry.group.position.set(
                unit.pos[0],
                Math.max(groundZ + 3.2, unit.altitude),
                unit.pos[1],
              );
              if (isFalling) {
                entry.group.rotation.x += dt * 7.5 * tiltSign;
                entry.group.rotation.z += dt * 9.5 * tiltSign;
              } else {
                entry.group.rotation.set(
                  0.42 * tiltSign,
                  Math.atan2(unit.heading[0], unit.heading[1]) + tiltSign * 0.5,
                  0.35 * tiltSign,
                );
              }
              if (entry.droneBeacon) entry.droneBeacon.visible = false;
              entry.corpseDecal.visible = false;
            }
            continue;
          }

          entry.group.visible = true;
          if (entry.xrayGroup) {
            const cam2d: [number, number] = [camera.position.x, camera.position.z];
            const occludedFromCam = sim.structures.some((st) =>
              segmentBlockedByStructure3D(
                cam2d,
                camera.position.y,
                unit.pos,
                unit.altitude + 18,
                st,
              ),
            );
            entry.xrayGroup.visible = occludedFromCam;
          }
          if (entry.droneBeacon) entry.droneBeacon.visible = true;
          entry.corpseDecal.visible = false;
          entry.group.rotation.x = 0;
          entry.group.rotation.z = 0;

          const y = unit.altitude;
          entry.group.position.set(
            unit.pos[0],
            unit.role === "drone" ? y : y + 0.6,
            unit.pos[1],
          );
          entry.group.rotation.y = Math.atan2(unit.heading[0], unit.heading[1]);

          if (unit.role === "drone") {
            entry.group.position.y = y + Math.sin(now * 0.012 + unit.index) * 2.2;
            // Nose-down dive / nose-up climb pitch from vertical velocity & forward speed
            const horizSpeed = Math.hypot(unit.vel[0], unit.vel[1]);
            const divePitch = Math.max(
              -0.55,
              Math.min(0.65, horizSpeed * 0.0012 - unit.vz * 0.0032),
            );
            entry.group.rotation.x = divePitch;
            for (const r of entry.rotors) {
              r.rotation.y += dt * 28;
            }
          } else if (entry.leftLeg && entry.rightLeg) {
            const speed = Math.hypot(unit.vel[0], unit.vel[1]);
            entry.group.scale.y = unit.crouching ? 0.74 : 1;
            if (speed > 10) {
              entry.stridePhase += dt * (speed * 0.085);
              const swing =
                Math.sin(entry.stridePhase) *
                (unit.sprinting ? 0.78 : unit.crouching ? 0.32 : 0.55);
              entry.leftLeg.rotation.x = swing;
              entry.rightLeg.rotation.x = -swing;
              entry.group.position.y =
                y +
                Math.abs(Math.sin(entry.stridePhase)) *
                  (unit.sprinting ? 2.0 : unit.crouching ? 0.6 : 1.2);
              entry.group.rotation.x = unit.sprinting
                ? 0.14
                : unit.crouching
                  ? 0.08
                  : 0;
            } else {
              entry.leftLeg.rotation.x *= 0.8;
              entry.rightLeg.rotation.x *= 0.8;
              entry.group.rotation.x = unit.crouching ? 0.08 : 0;
            }
            if (entry.weaponGroup) {
              entry.weaponGroup.rotation.x = isReloading ? 0.45 : 0;
            }
          }

          const markerY =
            unit.role === "drone"
              ? sim.getGroundHeight(unit.pos[0], unit.pos[1]) + 2.0
              : y + 1.8;

          if (isSelected) {
            entry.selectRing.position.set(unit.pos[0], markerY + 0.7, unit.pos[1]);
            sensorRing.visible = true;
            sensorRing.position.set(unit.pos[0], markerY + 0.9, unit.pos[1]);
            sensorRingMat.color.setHex(
              unit.team === "blue" ? blueColor : redColor,
            );
          }

          if (showHp) {
            const hpPct = Math.max(0.02, unit.hp / unit.maxHp);
            const barY = y + (unit.role === "drone" ? 18 : 44);
            entry.hpBarBg.position.set(unit.pos[0], barY, unit.pos[1]);
            entry.hpBarBg.lookAt(camera.position);

            entry.hpBarFill.position.set(unit.pos[0], barY, unit.pos[1]);
            entry.hpBarFill.scale.x = hpPct;
            entry.hpBarFill.lookAt(camera.position);
            (entry.hpBarFill.material as THREE.MeshBasicMaterial).color.setHex(
              hpPct > 0.45 ? 0x34d399 : 0xf43f5e,
            );
          }

          if (isReloading) {
            const barY = y + 49;
            entry.reloadBar.position.set(unit.pos[0], barY, unit.pos[1]);
            entry.reloadBar.scale.x = Math.max(0.08, 1 - unit.reloadTimer / 1.6);
            entry.reloadBar.lookAt(camera.position);
          }
        }

        // Update 3D tracer bolts
        while (projGroup.children.length > 0) {
          projGroup.remove(projGroup.children[0]);
        }
        for (const p of sim.projectiles) {
          const m = new THREE.Mesh(
            tracerGeo,
            p.team === "blue" ? blueTracerMat : redTracerMat,
          );
          m.position.set(p.pos[0], p.altitude, p.pos[1]);
          m.lookAt(p.pos[0] + p.vel[0], p.altitude + p.vz, p.pos[1] + p.vel[1]);
          projGroup.add(m);
        }

        // Update 3D ballistic frag grenades
        while (grenadeGroup.children.length > 0) {
          grenadeGroup.remove(grenadeGroup.children[0]);
        }
        for (const g of sim.grenades) {
          const gMesh = new THREE.Mesh(grenadeBodyGeo, grenadeBodyMat);
          gMesh.position.set(g.pos[0], g.altitude, g.pos[1]);
          gMesh.castShadow = true;
          grenadeGroup.add(gMesh);

          const blink = Math.floor(g.age * 12) % 2 === 0;
          const led = new THREE.Mesh(
            grenadeLedGeo,
            blink ? grenadeLedOnMat : grenadeLedOffMat,
          );
          led.position.set(g.pos[0], g.altitude + 4.8, g.pos[1]);
          grenadeGroup.add(led);
        }

        // Update explosions, grenade blasts & suicide drone blasts
        while (fxGroup.children.length > 0) {
          const child = fxGroup.children[0] as THREE.Mesh;
          if (child.material instanceof THREE.Material) {
            child.material.dispose();
          }
          fxGroup.remove(child);
        }
        for (const exp of sim.explosions) {
          if (!seenExplosionIds.has(exp.id)) {
            seenExplosionIds.add(exp.id);
            const groundZ = sim.getGroundHeight(exp.pos[0], exp.pos[1]);
            spawnEnvReaction(exp, groundZ);
          }
          const t = exp.age / exp.maxAge;
          const mat = new THREE.MeshBasicMaterial({
            color: exp.isBlast
              ? 0xf97316
              : exp.team === "blue"
                ? 0xbae6fd
                : 0xfca5a5,
            transparent: true,
            opacity: (1 - t) * (exp.isBlast ? 0.65 : 0.75),
          });
          const s = exp.isBlast ? 12 + t * exp.scale * 0.85 : 3 + t * exp.scale * 0.6;
          const m = new THREE.Mesh(blastGeo, mat);
          m.position.set(exp.pos[0], exp.altitude, exp.pos[1]);
          m.scale.set(s, exp.isBlast ? s * 0.55 : s, s);
          fxGroup.add(m);
        }

        // Decay blast flash light & update flying debris / smoke plumes
        if (blastFlashIntensity > 0.02) {
          blastFlashIntensity *= Math.exp(-12 * dt);
          blastFlashLight.intensity = blastFlashIntensity;
        } else {
          blastFlashLight.intensity = 0;
        }

        for (let i = envParticles.length - 1; i >= 0; i--) {
          const p = envParticles[i];
          p.age += dt;
          if (p.age >= p.maxAge) {
            if (p.kind === "smoke" && p.mesh.material instanceof THREE.Material) {
              p.mesh.material.dispose();
            }
            debrisGroup.remove(p.mesh);
            envParticles.splice(i, 1);
            continue;
          }
          const t = p.age / p.maxAge;
          if (p.kind === "smoke") {
            p.mesh.position.x += p.vx * dt;
            p.mesh.position.y += p.vy * dt;
            p.mesh.position.z += p.vz * dt;
            p.vy *= Math.exp(-0.7 * dt);
            const sc = p.baseScale * (1 + t * 2.1);
            p.mesh.scale.setScalar(sc);
            (p.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.48;
          } else {
            p.vy -= 380 * dt;
            p.mesh.position.x += p.vx * dt;
            p.mesh.position.y += p.vy * dt;
            p.mesh.position.z += p.vz * dt;
            p.mesh.rotation.x += p.spinX * dt;
            p.mesh.rotation.z += p.spinZ * dt;
            const gZ = sim.getGroundHeight(p.mesh.position.x, p.mesh.position.z) + 1.5;
            if (p.mesh.position.y < gZ) {
              p.mesh.position.y = gZ;
              p.vy = -p.vy * 0.35;
              p.vx *= 0.6;
              p.vz *= 0.6;
            }
            p.mesh.scale.setScalar(Math.max(0.05, p.baseScale * (1 - t * 0.7)));
          }
        }
      }

      renderer.render(scene, camera);

      uiSyncAccum += dt;
      if (uiSyncAccum >= 0.12) {
        uiSyncAccum = 0;
        onSyncRef.current();
      }
    };

    animId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      domEl.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      domEl.removeEventListener("wheel", onWheel);
      domEl.removeEventListener("contextmenu", onContextMenu);
      domEl.removeEventListener("dblclick", onDblClick);
      clearEnvEffects();
      debrisGeo.dispose();
      debrisMat.dispose();
      sparkMat.dispose();
      smokeGeo.dispose();
      scorchDecalGeo.dispose();
      scorchDecalMat.dispose();
      bulletMarkMat.dispose();
      if (terrainMesh) {
        terrainMesh.geometry.dispose();
        (terrainMesh.material as THREE.Material).dispose();
      }
      outerGroundMat.dispose();
      if (compoundGroup) {
        disposeGroupGeometries(compoundGroup);
      }
      disposeCompoundMaterials(compoundMats);
      terrainTex.dispose();
      renderer.dispose();
    };
  }, [simRef, theme]);

  return (
    <div
      ref={containerRef}
      className="w-full h-full cursor-grab active:cursor-grabbing select-none"
      aria-label="Tilted 3D modern combat arena on Earth"
    />
  );
}
