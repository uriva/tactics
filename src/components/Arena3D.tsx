import { useEffect, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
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
import { formatRadioMessageBody } from "../lib/radioTts.ts";
import type {
  ArenaStreetlight,
  ArenaStructure,
  ArenaTree,
  EraId,
  ShipState,
  TerrainFeature,
} from "../sim/types.ts";

interface Arena3DProps {
  simRef: React.RefObject<BattleSimulation>;
  theme: "light" | "dark";
  selectedShipId: string | null;
  onSelectShip: (shipId: string | null) => void;
  onFrameUiSync: () => void;
  speedMultiplier: number;
  fpvMode?: boolean;
  silent?: boolean;
  fpsRef?: React.RefObject<HTMLSpanElement | null>;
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
  hasRocketLauncher = false,
): CombatantRig {
  const group = new THREE.Group();
  const isBlue = teamHex === 0x38bdf8;

  // Authentic tactical uniform palettes (Navy/Slate CT vs Olive-Khaki OpFor) while keeping strong team IFF accents
  const bduColor = isBlue
    ? isDark
      ? 0x263240
      : 0x303e4f
    : isDark
      ? 0x3d3a2f
      : 0x4f4a3b;
  const pantColor = isBlue ? 0x242e3b : 0x454033;
  const vestColor = isBlue ? 0x1a2029 : 0x2b2924;
  const pouchColor = isBlue ? 0x242c37 : 0x3b372c;
  const bootColor = isBlue ? 0x16181c : 0x3a3228;
  const gloveColor = 0x1c1e22;
  const gaiterColor = isBlue ? 0x1e2630 : 0x2f2b22;
  const skinColor = 0xd2a484;
  const gunMetal = 0x23272e;
  const gunAccent = 0x525b68;

  const bduMat = new THREE.MeshStandardMaterial({
    color: bduColor,
    roughness: 0.88,
    metalness: 0.04,
  });
  const pantMat = new THREE.MeshStandardMaterial({
    color: pantColor,
    roughness: 0.9,
    metalness: 0.03,
  });
  const vestMat = new THREE.MeshStandardMaterial({
    color: vestColor,
    roughness: 0.78,
    metalness: 0.08,
  });
  const pouchMat = new THREE.MeshStandardMaterial({
    color: pouchColor,
    roughness: 0.82,
    metalness: 0.06,
  });
  const teamMat = new THREE.MeshStandardMaterial({
    color: teamHex,
    roughness: 0.42,
    metalness: 0.18,
  });
  const helmetMat = new THREE.MeshStandardMaterial({
    color: helmetHex,
    roughness: 0.52,
    metalness: 0.18,
  });
  const bootMat = new THREE.MeshStandardMaterial({
    color: bootColor,
    roughness: 0.88,
  });
  const soleMat = new THREE.MeshStandardMaterial({
    color: 0x111214,
    roughness: 0.95,
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    color: gloveColor,
    roughness: 0.75,
  });
  const gaiterMat = new THREE.MeshStandardMaterial({
    color: gaiterColor,
    roughness: 0.9,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: skinColor,
    roughness: 0.72,
  });
  const gunMat = new THREE.MeshStandardMaterial({
    color: gunMetal,
    roughness: 0.38,
    metalness: 0.68,
  });
  const gunAccentMat = new THREE.MeshStandardMaterial({
    color: gunAccent,
    roughness: 0.35,
    metalness: 0.72,
  });

  // Articulated anatomical legs (pivoted at hip y = 13.6)
  const makeLeg = (xOff: number, isRight: boolean): THREE.Group => {
    const leg = new THREE.Group();
    leg.position.set(xOff, 13.6, 0);

    // Hip joint
    const hip = new THREE.Mesh(new THREE.SphereGeometry(2.3, 8, 6), pantMat);
    hip.scale.set(1, 0.9, 1.05);
    leg.add(hip);

    // Tapered thigh
    const thigh = new THREE.Mesh(
      new THREE.CylinderGeometry(2.35, 1.85, 6.8, 8),
      pantMat,
    );
    thigh.position.set(0, -3.4, 0.1);
    thigh.castShadow = true;
    leg.add(thigh);

    // Cargo pocket / drop-leg holster on right thigh
    const thighGear = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 3.0, 2.2),
      isRight ? vestMat : pouchMat,
    );
    thighGear.position.set(isRight ? 2.15 : -2.15, -3.5, 0.2);
    leg.add(thighGear);

    // Sculpted tactical knee pad + articulated lower leg (knee joint bends during stride, sprint & crouch!)
    const knee = new THREE.Group();
    knee.position.set(0, -6.9, 0);
    knee.name = "knee";

    const kneePad = new THREE.Mesh(
      new THREE.SphereGeometry(1.85, 8, 6),
      vestMat,
    );
    kneePad.scale.set(1.05, 1.1, 0.72);
    kneePad.position.set(0, 0, 1.45);
    knee.add(kneePad);

    // Tapered calf / shin
    const shin = new THREE.Mesh(
      new THREE.CylinderGeometry(1.8, 1.42, 5.4, 8),
      pantMat,
    );
    shin.position.set(0, -2.6, -0.15);
    shin.castShadow = true;
    knee.add(shin);

    // Tactical combat boot (ankle shaft + foot + rounded toe cap + treaded sole)
    const bootAnkle = new THREE.Mesh(
      new THREE.CylinderGeometry(1.52, 1.62, 2.2, 8),
      bootMat,
    );
    bootAnkle.position.set(0, -4.5, 0.0);
    bootAnkle.castShadow = true;
    knee.add(bootAnkle);

    const bootFoot = new THREE.Mesh(
      new THREE.BoxGeometry(3.0, 1.8, 4.4),
      bootMat,
    );
    bootFoot.position.set(0, -5.5, 1.2);
    bootFoot.castShadow = true;
    knee.add(bootFoot);

    const bootToe = new THREE.Mesh(
      new THREE.SphereGeometry(1.48, 8, 6),
      bootMat,
    );
    bootToe.scale.set(1.0, 0.65, 1.2);
    bootToe.position.set(0, -5.6, 3.3);
    knee.add(bootToe);

    const bootSole = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 0.65, 6.2),
      soleMat,
    );
    bootSole.position.set(0, -6.38, 1.5);
    knee.add(bootSole);

    leg.add(knee);
    return leg;
  };

  const leftLeg = makeLeg(-2.55, false);
  const rightLeg = makeLeg(2.55, true);
  group.add(leftLeg, rightLeg);

  // Pelvis & tactical battle belt
  const pelvis = new THREE.Mesh(
    new THREE.CylinderGeometry(4.4, 4.1, 3.2, 10),
    pantMat,
  );
  pelvis.scale.set(1.12, 1, 0.72);
  pelvis.position.set(0, 14.3, 0);
  pelvis.castShadow = true;
  group.add(pelvis);

  const belt = new THREE.Mesh(
    new THREE.CylinderGeometry(4.65, 4.65, 1.5, 10),
    vestMat,
  );
  belt.scale.set(1.12, 1, 0.75);
  belt.position.set(0, 15.5, 0);
  group.add(belt);

  // Belt buckle + rear dump pouch
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 0.8), gunAccentMat);
  buckle.position.set(0, 15.5, 3.55);
  group.add(buckle);

  const dumpPouch = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.4, 2.0), pouchMat);
  dumpPouch.position.set(-2.2, 14.8, -3.5);
  group.add(dumpPouch);

  // Sculpted anatomical torso (wider chest tapering to waist)
  const torso = new THREE.Mesh(
    new THREE.CylinderGeometry(5.3, 4.2, 10.8, 10),
    bduMat,
  );
  torso.scale.set(1.14, 1, 0.68);
  torso.position.set(0, 21.0, 0);
  torso.castShadow = true;
  torso.receiveShadow = true;
  group.add(torso);

  // Contoured MOLLE Plate Carrier (front & back ballistic plates + cummerbund + shoulder straps)
  const frontPlate = new THREE.Mesh(
    new THREE.BoxGeometry(8.4, 8.2, 1.5),
    vestMat,
  );
  frontPlate.position.set(0, 21.2, 3.35);
  frontPlate.rotation.x = -0.05;
  frontPlate.castShadow = true;
  group.add(frontPlate);

  const backPlate = new THREE.Mesh(
    new THREE.BoxGeometry(8.2, 8.2, 1.5),
    vestMat,
  );
  backPlate.position.set(0, 21.2, -3.2);
  backPlate.castShadow = true;
  group.add(backPlate);

  const cummerbund = new THREE.Mesh(
    new THREE.CylinderGeometry(4.95, 4.75, 4.6, 10),
    vestMat,
  );
  cummerbund.scale.set(1.16, 1, 0.76);
  cummerbund.position.set(0, 19.0, 0);
  group.add(cummerbund);

  for (const side of [-1, 1]) {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.2, 7.0), vestMat);
    strap.position.set(side * 3.1, 25.7, 0.05);
    group.add(strap);
  }

  // Triple STANAG chest magazine pouches + admin IFF chest strip
  for (let i = -1; i <= 1; i++) {
    const pouch = new THREE.Mesh(new THREE.BoxGeometry(2.0, 3.4, 1.35), pouchMat);
    pouch.position.set(i * 2.35, 19.2, 4.35);
    group.add(pouch);
  }
  const chestPatch = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.35, 0.5), teamMat);
  chestPatch.position.set(0, 23.4, 4.15);
  group.add(chestPatch);

  // Rounded deltoid shoulders + team IFF Velcro patches (clearly visible from RTS camera)
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Mesh(
      new THREE.SphereGeometry(2.65, 8, 6),
      bduMat,
    );
    shoulder.scale.set(0.95, 1.05, 1.0);
    shoulder.position.set(side * 6.0, 24.4, 0.0);
    shoulder.castShadow = true;
    group.add(shoulder);

    const iffPatch = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 2.4, 2.8),
      teamMat,
    );
    iffPatch.position.set(side * 7.8, 23.7, 0.15);
    group.add(iffPatch);
  }

  // Tactical assault pack + hydration tube + whip comms antenna
  const pack = new THREE.Mesh(new THREE.BoxGeometry(7.2, 8.2, 3.4), pouchMat);
  pack.position.set(0, 21.0, -5.0);
  pack.castShadow = true;
  group.add(pack);

  const packTop = new THREE.Mesh(
    new THREE.CylinderGeometry(3.4, 3.6, 1.6, 8),
    vestMat,
  );
  packTop.scale.set(1.0, 1, 0.55);
  packTop.position.set(0, 25.3, -4.9);
  group.add(packTop);

  const radio = new THREE.Mesh(new THREE.BoxGeometry(1.6, 3.2, 1.4), vestMat);
  radio.position.set(-4.2, 22.0, -3.5);
  group.add(radio);

  const antenna = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.28, 12.5, 5),
    gunAccentMat,
  );
  antenna.position.set(-4.2, 29.5, -3.8);
  antenna.rotation.z = 0.08;
  group.add(antenna);

  // Slung Anti-Tank Rocket Launcher (AT4 / RPG) for 1-in-5 AT specialists
  if (hasRocketLauncher) {
    const atTubeMat = new THREE.MeshStandardMaterial({
      color: 0x4b5338,
      roughness: 0.72,
      metalness: 0.22,
    });
    const atGroup = new THREE.Group();
    atGroup.position.set(1.2, 22.5, -7.2);
    atGroup.rotation.z = -0.58;

    const tube = new THREE.Mesh(
      new THREE.CylinderGeometry(1.55, 1.55, 22, 8),
      atTubeMat,
    );
    tube.castShadow = true;
    atGroup.add(tube);

    const cone = new THREE.Mesh(
      new THREE.CylinderGeometry(2.3, 1.5, 3.6, 8),
      vestMat,
    );
    cone.position.y = -11.5;
    atGroup.add(cone);

    const warheadCap = new THREE.Mesh(
      new THREE.CylinderGeometry(1.75, 1.75, 2.2, 8),
      teamMat,
    );
    warheadCap.position.y = 10.6;
    atGroup.add(warheadCap);

    group.add(atGroup);
  }

  // Neck + tactical neck gaiter / balaclava
  const neck = new THREE.Mesh(
    new THREE.CylinderGeometry(2.15, 2.55, 2.8, 8),
    gaiterMat,
  );
  neck.position.set(0, 26.8, 0.15);
  group.add(neck);

  // Sculpted head + lower-face tactical balaclava
  const head = new THREE.Mesh(new THREE.SphereGeometry(3.75, 12, 10), skinMat);
  head.scale.set(0.92, 1.06, 0.98);
  head.position.set(0, 29.8, 0.35);
  head.castShadow = true;
  group.add(head);

  const mask = new THREE.Mesh(
    new THREE.SphereGeometry(3.82, 10, 8, 0, Math.PI * 2, Math.PI * 0.48, Math.PI * 0.52),
    gaiterMat,
  );
  mask.scale.set(0.92, 1.02, 1.0);
  mask.position.set(0, 29.6, 0.42);
  group.add(mask);

  // Ops-Core FAST high-cut ballistic helmet
  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(4.45, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
    helmetMat,
  );
  helmet.scale.set(0.96, 1.02, 1.05);
  helmet.position.set(0, 30.5, 0.1);
  helmet.castShadow = true;
  group.add(helmet);

  // NVG shroud mount on front of helmet + side ARC rails
  const nvgMount = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 1.8, 1.0),
    gunMat,
  );
  nvgMount.position.set(0, 32.3, 4.45);
  nvgMount.rotation.x = -0.25;
  group.add(nvgMount);

  // ComTac tactical ear-pro headset cups
  for (const side of [-1, 1]) {
    const earCup = new THREE.Mesh(
      new THREE.CylinderGeometry(1.35, 1.35, 1.2, 8),
      vestMat,
    );
    earCup.rotation.z = Math.PI / 2;
    earCup.position.set(side * 3.85, 29.9, 0.15);
    group.add(earCup);
  }

  // Team IFF helmet band + top strobe (high readability from RTS camera)
  const helmetBand = new THREE.Mesh(
    new THREE.CylinderGeometry(4.32, 4.52, 1.25, 14),
    teamMat,
  );
  helmetBand.scale.set(0.96, 1, 1.05);
  helmetBand.position.set(0, 31.3, 0.1);
  group.add(helmetBand);

  const strobe = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.9, 2.2), teamMat);
  strobe.position.set(0, 34.8, -0.4);
  group.add(strobe);

  // Wrap-around dark ballistic goggles / visor
  const goggles = new THREE.Mesh(
    new THREE.CylinderGeometry(3.7, 3.7, 1.7, 12, 1, false, -Math.PI * 0.34, Math.PI * 0.68),
    new THREE.MeshStandardMaterial({
      color: 0x0b1220,
      roughness: 0.12,
      metalness: 0.85,
    }),
  );
  goggles.position.set(0, 30.3, 0.7);
  group.add(goggles);

  // Articulated arms & detailed M4/HK416 Tactical Carbine (pointing along +Z)
  const weaponGroup = new THREE.Group();
  weaponGroup.position.set(0, 21.6, 1.8);

  // Right upper arm + elbow + forearm + gloved trigger hand
  const rightUpper = new THREE.Mesh(
    new THREE.CylinderGeometry(1.55, 1.32, 5.8, 8),
    bduMat,
  );
  rightUpper.position.set(5.4, 0.6, 1.0);
  rightUpper.rotation.set(0.65, 0, -0.22);
  rightUpper.castShadow = true;
  weaponGroup.add(rightUpper);

  const rightForearm = new THREE.Mesh(
    new THREE.CylinderGeometry(1.3, 1.1, 5.6, 8),
    bduMat,
  );
  rightForearm.position.set(4.2, -1.2, 4.6);
  rightForearm.rotation.set(Math.PI / 2 - 0.12, 0, 0.34);
  rightForearm.castShadow = true;
  weaponGroup.add(rightForearm);

  const rightHand = new THREE.Mesh(
    new THREE.SphereGeometry(1.15, 7, 6),
    gloveMat,
  );
  rightHand.position.set(3.2, -1.6, 6.8);
  weaponGroup.add(rightHand);

  // Left upper arm + forearm reaching across to grip rifle handguard
  const leftUpper = new THREE.Mesh(
    new THREE.CylinderGeometry(1.55, 1.32, 5.8, 8),
    bduMat,
  );
  leftUpper.position.set(-5.0, 0.3, 1.8);
  leftUpper.rotation.set(0.82, 0, 0.35);
  leftUpper.castShadow = true;
  weaponGroup.add(leftUpper);

  const leftForearm = new THREE.Mesh(
    new THREE.CylinderGeometry(1.3, 1.08, 7.6, 8),
    bduMat,
  );
  leftForearm.position.set(-0.6, -1.2, 8.6);
  leftForearm.rotation.set(Math.PI / 2 - 0.08, 0, -0.78);
  leftForearm.castShadow = true;
  weaponGroup.add(leftForearm);

  const leftHand = new THREE.Mesh(
    new THREE.SphereGeometry(1.15, 7, 6),
    gloveMat,
  );
  leftHand.position.set(3.0, -1.2, 13.4);
  weaponGroup.add(leftHand);

  // M4/HK416 Carbine: Crane buttstock, buffer tube, receiver, pistol grip, curved STANAG mag, M-LOK rail, foregrip, optic, PEQ laser, barrel + suppressor
  const stock = new THREE.Mesh(new THREE.BoxGeometry(1.5, 3.0, 4.8), vestMat);
  stock.position.set(3.4, -0.5, 0.6);
  weaponGroup.add(stock);

  const bufferTube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.58, 0.58, 4.2, 6),
    gunMat,
  );
  bufferTube.rotation.x = Math.PI / 2;
  bufferTube.position.set(3.2, 0.2, 3.4);
  weaponGroup.add(bufferTube);

  const receiver = new THREE.Mesh(
    new THREE.BoxGeometry(1.65, 2.35, 8.2),
    gunMat,
  );
  receiver.position.set(3.2, -0.25, 8.4);
  receiver.castShadow = true;
  weaponGroup.add(receiver);

  const pistolGrip = new THREE.Mesh(
    new THREE.BoxGeometry(1.1, 2.8, 1.4),
    vestMat,
  );
  pistolGrip.position.set(3.2, -2.0, 6.4);
  pistolGrip.rotation.x = -0.32;
  weaponGroup.add(pistolGrip);

  const mag = new THREE.Mesh(new THREE.BoxGeometry(1.05, 4.2, 2.0), gunAccentMat);
  mag.position.set(3.2, -3.1, 10.2);
  mag.rotation.x = 0.24;
  weaponGroup.add(mag);

  const handguard = new THREE.Mesh(
    new THREE.CylinderGeometry(0.95, 0.98, 8.6, 8),
    gunAccentMat,
  );
  handguard.rotation.x = Math.PI / 2;
  handguard.position.set(3.2, 0.05, 16.4);
  weaponGroup.add(handguard);

  const foregrip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.48, 2.4, 6),
    vestMat,
  );
  foregrip.position.set(3.2, -1.6, 14.2);
  weaponGroup.add(foregrip);

  const optic = new THREE.Mesh(new THREE.BoxGeometry(1.25, 1.45, 2.8), gunMat);
  optic.position.set(3.2, 1.55, 8.6);
  weaponGroup.add(optic);

  const peqLaser = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.7, 2.2), pouchMat);
  peqLaser.position.set(3.2, 1.15, 18.2);
  weaponGroup.add(peqLaser);

  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.38, 0.44, 5.4, 6),
    gunMat,
  );
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(3.2, 0.08, 22.8);
  weaponGroup.add(barrel);

  const suppressor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.68, 0.68, 4.4, 8),
    vestMat,
  );
  suppressor.rotation.x = Math.PI / 2;
  suppressor.position.set(3.2, 0.08, 26.8);
  weaponGroup.add(suppressor);

  group.add(weaponGroup);

  // X-ray silhouette & crisp outline — toggled visible ONLY when occluded from the camera by a building/wall/crate
  const xrayGroup = new THREE.Group();
  xrayGroup.visible = false;
  const outlineHex = isBlue ? 0x7dd3fc : 0xfca5a5;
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

  addXrayPart(new THREE.BoxGeometry(9.6, 9.6, 9.6), 0, 30.2, 0); // helmet/head
  addXrayPart(new THREE.BoxGeometry(14.8, 13.0, 9.0), 0, 20.8, 0); // torso + shoulders
  addXrayPart(new THREE.BoxGeometry(4.8, 13.4, 6.0), -2.8, 6.8, 0); // left leg
  addXrayPart(new THREE.BoxGeometry(4.8, 13.4, 6.0), 2.8, 6.8, 0); // right leg

  group.add(xrayGroup);

  // Merge static sub-meshes by material to slash per-soldier draw calls (~65 -> ~14)
  mergeGroupInPlace(leftLeg);
  mergeGroupInPlace(rightLeg);
  mergeGroupInPlace(weaponGroup);
  mergeGroupInPlace(
    group,
    new Set<THREE.Object3D>([leftLeg, rightLeg, weaponGroup, xrayGroup]),
  );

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

  // Organic wind-rippled earth/sand & pebbled soil detail (multiplied by per-map vertex colors)
  ctx.fillStyle = "#e4e0d8";
  ctx.fillRect(0, 0, 512, 512);

  let s = 1337;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // Broad organic patchy soil/sand tone variation
  for (let i = 0; i < 48; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const rad = 28 + rand() * 68;
    const grad = ctx.createRadialGradient(x, y, 2, x, y, rad);
    const dark = rand() > 0.45;
    grad.addColorStop(
      0,
      dark ? "rgba(0,0,0,0.085)" : "rgba(255,250,240,0.095)",
    );
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // Wind-blown sand/earth ripples (seamless horizontal waves)
  for (let y = 0; y < 512; y += 16) {
    const phase = (y / 512) * Math.PI * 4;
    ctx.strokeStyle = isDark ? "rgba(0,0,0,0.12)" : "rgba(0,0,0,0.065)";
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    for (let x = 0; x <= 512; x += 16) {
      const wy = y + Math.sin((x / 512) * Math.PI * 4 + phase) * 5.5;
      if (x === 0) ctx.moveTo(x, wy);
      else ctx.lineTo(x, wy);
    }
    ctx.stroke();

    ctx.strokeStyle = "rgba(255,252,245,0.08)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let x = 0; x <= 512; x += 16) {
      const wy = y + 3 + Math.sin((x / 512) * Math.PI * 4 + phase) * 5.5;
      if (x === 0) ctx.moveTo(x, wy);
      else ctx.lineTo(x, wy);
    }
    ctx.stroke();
  }

  // Fine tactile gravel, mineral grain & pebbles
  for (let i = 0; i < 6500; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 0.8 + rand() * 2.4;
    const dark = rand() > 0.48;
    ctx.fillStyle = dark
      ? isDark
        ? "rgba(0,0,0,0.22)"
        : "rgba(35,28,20,0.14)"
      : "rgba(255,252,244,0.16)";
    ctx.fillRect(x, y, r, r);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  return tex;
}

function createFpvWeaponRig(fireballTex: THREE.Texture): {
  root: THREE.Group;
  gunPivot: THREE.Group;
  muzzleFlash: THREE.Sprite;
  muzzleLight: THREE.PointLight;
  ejectionPort: THREE.Object3D;
  shellsGroup: THREE.Group;
  shellGeo: THREE.CylinderGeometry;
  shellMat: THREE.MeshStandardMaterial;
  dispose: () => void;
} {
  const root = new THREE.Group();
  root.visible = false;

  const gunPivot = new THREE.Group();
  // Positioned in lower-right FPS viewmodel framing (camera looks down -Z)
  gunPivot.position.set(0.34, -0.34, -0.78);
  gunPivot.rotation.set(0.02, 0.06, -0.02);
  root.add(gunPivot);

  const gunMetalMat = new THREE.MeshStandardMaterial({
    color: 0x22262d,
    roughness: 0.36,
    metalness: 0.72,
  });
  const railMat = new THREE.MeshStandardMaterial({
    color: 0x3a414c,
    roughness: 0.42,
    metalness: 0.65,
  });
  const polymerMat = new THREE.MeshStandardMaterial({
    color: 0x181b20,
    roughness: 0.78,
    metalness: 0.12,
  });
  const peqMat = new THREE.MeshStandardMaterial({
    color: 0x4b4435,
    roughness: 0.72,
    metalness: 0.15,
  });
  const sleeveMat = new THREE.MeshStandardMaterial({
    color: 0x2c3847,
    roughness: 0.88,
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    color: 0x1b1d21,
    roughness: 0.78,
  });
  const lensMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.18,
  });
  const reticleMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  const flashMat = new THREE.SpriteMaterial({
    map: fireballTex,
    color: 0xfff4c2,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Upper & lower carbine receiver
  const receiver = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.15, 0.62),
    gunMetalMat,
  );
  receiver.position.set(0, 0, -0.04);
  gunPivot.add(receiver);

  // Top picatinny rail
  const topRail = new THREE.Mesh(
    new THREE.BoxGeometry(0.065, 0.022, 1.15),
    railMat,
  );
  topRail.position.set(0, 0.085, -0.28);
  gunPivot.add(topRail);

  // Right-side brass ejection port marker
  const ejectionPort = new THREE.Mesh(
    new THREE.BoxGeometry(0.014, 0.045, 0.13),
    polymerMat,
  );
  ejectionPort.position.set(0.056, 0.02, -0.1);
  gunPivot.add(ejectionPort);

  // Holographic EOTech optic housing + glowing red dot
  const opticBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.095, 0.04, 0.16),
    polymerMat,
  );
  opticBase.position.set(0, 0.11, -0.05);
  gunPivot.add(opticBase);

  const opticHood = new THREE.Mesh(
    new THREE.BoxGeometry(0.105, 0.095, 0.12),
    gunMetalMat,
  );
  opticHood.position.set(0, 0.165, -0.05);
  gunPivot.add(opticHood);

  const opticGlass = new THREE.Mesh(
    new THREE.PlaneGeometry(0.075, 0.065),
    lensMat,
  );
  opticGlass.position.set(0, 0.165, 0.012);
  gunPivot.add(opticGlass);

  const reticleDot = new THREE.Mesh(
    new THREE.CircleGeometry(0.006, 8),
    reticleMat,
  );
  reticleDot.position.set(0, 0.165, 0.013);
  gunPivot.add(reticleDot);

  // M-LOK tactical handguard
  const handguard = new THREE.Mesh(
    new THREE.BoxGeometry(0.098, 0.115, 0.58),
    railMat,
  );
  handguard.position.set(0, 0.015, -0.62);
  gunPivot.add(handguard);

  // Top-mounted PEQ-15 tactical laser module
  const peq = new THREE.Mesh(
    new THREE.BoxGeometry(0.082, 0.048, 0.15),
    peqMat,
  );
  peq.position.set(0.01, 0.115, -0.74);
  gunPivot.add(peq);

  // Barrel + tactical suppressor
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.025, 0.24, 8),
    gunMetalMat,
  );
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.02, -0.98);
  gunPivot.add(barrel);

  const suppressor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.038, 0.038, 0.34, 10),
    polymerMat,
  );
  suppressor.rotation.x = Math.PI / 2;
  suppressor.position.set(0, 0.02, -1.24);
  gunPivot.add(suppressor);

  // Curved STANAG magazine & vertical foregrip
  const mag = new THREE.Mesh(
    new THREE.BoxGeometry(0.068, 0.24, 0.13),
    railMat,
  );
  mag.position.set(0, -0.18, -0.2);
  mag.rotation.x = -0.18;
  gunPivot.add(mag);

  const foregrip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.026, 0.03, 0.15, 8),
    polymerMat,
  );
  foregrip.position.set(0, -0.11, -0.58);
  gunPivot.add(foregrip);

  // Left gloved support hand + BDU forearm gripping handguard
  const leftHand = new THREE.Mesh(
    new THREE.BoxGeometry(0.115, 0.095, 0.15),
    gloveMat,
  );
  leftHand.position.set(-0.04, -0.06, -0.58);
  leftHand.rotation.z = 0.22;
  gunPivot.add(leftHand);

  const leftArm = new THREE.Mesh(
    new THREE.CylinderGeometry(0.068, 0.082, 0.56, 8),
    sleeveMat,
  );
  leftArm.position.set(-0.24, -0.22, -0.34);
  leftArm.rotation.set(1.05, 0.1, -0.68);
  gunPivot.add(leftArm);

  // Right gloved trigger hand + BDU forearm on pistol grip
  const rightHand = new THREE.Mesh(
    new THREE.BoxGeometry(0.105, 0.11, 0.13),
    gloveMat,
  );
  rightHand.position.set(0.02, -0.11, 0.08);
  gunPivot.add(rightHand);

  const rightArm = new THREE.Mesh(
    new THREE.CylinderGeometry(0.072, 0.088, 0.45, 8),
    sleeveMat,
  );
  rightArm.position.set(0.14, -0.24, 0.28);
  rightArm.rotation.set(1.18, 0, 0.35);
  gunPivot.add(rightArm);

  // Bright volumetric muzzle flash sprite + warm muzzle point light
  const muzzleFlash = new THREE.Sprite(flashMat);
  muzzleFlash.position.set(0, 0.02, -1.46);
  muzzleFlash.scale.set(0.45, 0.45, 1);
  muzzleFlash.visible = false;
  gunPivot.add(muzzleFlash);

  const muzzleLight = new THREE.PointLight(0xffae42, 0, 18, 1.5);
  muzzleLight.position.set(0, 0.05, -1.42);
  gunPivot.add(muzzleLight);

  // Ejecting brass shell casings container
  const shellsGroup = new THREE.Group();
  root.add(shellsGroup);
  const shellGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.048, 6);
  const shellMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    roughness: 0.25,
    metalness: 0.88,
  });

  const dispose = () => {
    disposeGroupGeometries(root);
    gunMetalMat.dispose();
    railMat.dispose();
    polymerMat.dispose();
    peqMat.dispose();
    sleeveMat.dispose();
    gloveMat.dispose();
    lensMat.dispose();
    reticleMat.dispose();
    flashMat.dispose();
    shellGeo.dispose();
    shellMat.dispose();
  };

  return {
    root,
    gunPivot,
    muzzleFlash,
    muzzleLight,
    ejectionPort,
    shellsGroup,
    shellGeo,
    shellMat,
    dispose,
  };
}

function createFireballSpriteTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0.0, "rgba(255, 255, 235, 1.0)");
  grad.addColorStop(0.22, "rgba(255, 215, 95, 0.96)");
  grad.addColorStop(0.5, "rgba(249, 115, 22, 0.78)");
  grad.addColorStop(0.76, "rgba(185, 38, 18, 0.35)");
  grad.addColorStop(1.0, "rgba(60, 15, 10, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

function createSmokeSpriteTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  // Multi-lobed organic billowing cloud puff
  const puffs: Array<[number, number, number, number]> = [
    [64, 64, 42, 0.55],
    [48, 56, 30, 0.45],
    [80, 58, 28, 0.45],
    [58, 76, 30, 0.42],
    [74, 74, 26, 0.38],
    [62, 46, 26, 0.4],
  ];
  for (const [px, py, pr, a] of puffs) {
    const g = ctx.createRadialGradient(px, py, 3, px, py, pr);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.55, `rgba(235,235,235,${a * 0.6})`);
    g.addColorStop(1, "rgba(200,200,200,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
  }
  return new THREE.CanvasTexture(canvas);
}

function buildTerrainMesh(
  features: readonly TerrainFeature[],
  structures: readonly ArenaStructure[],
  mapId: MapId,
  terrainTex: THREE.CanvasTexture,
): THREE.Mesh {
  const visual = getMapVisualTheme(mapId);
  const segs = 200;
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
    // Level terrain pad under every building (extending one full grid cell out) so sloped terrain NEVER pokes through floors or walls
    for (let b = 0; b < buildings.length; b++) {
      const st = buildings[b];
      const baseAlt = st.baseAlt ?? 0;
      const dx = Math.abs(x - st.pos[0]) - st.w * 0.5;
      const dz = Math.abs(z - st.pos[1]) - st.h * 0.5;
      const outside = Math.max(dx, dz);
      if (outside <= 52) {
        h = Math.min(h, baseAlt - 1.4);
      } else if (outside < 120) {
        const blend = (outside - 52) / 68;
        const clamped = Math.min(h, baseAlt - 1.4);
        h = clamped + (h - clamped) * blend;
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
    bumpMap: terrainTex,
    bumpScale: 1.9,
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
 * Deform a 3D terrain or asphalt road mesh with a real concave blast crater dent,
 * subtle displaced earth lip, charred soot vertex coloring (when present), and updated lighting normals.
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
  const col = geo.attributes.color as THREE.BufferAttribute | undefined;
  if (!pos) return;

  const rimR = radius * 1.35;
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
      // Smooth concave bowl depression that catches directional sunlight & shadows
      const bowl = Math.pow(u, 1.55) * depth;
      pos.setY(i, pos.getY(i) - bowl);
      if (col) {
        const char = Math.min(0.84, Math.pow(u, 0.85) * scorchStrength);
        const keep = 1 - char;
        col.setXYZ(
          i,
          col.getX(i) * keep + 0.055 * char,
          col.getY(i) * keep + 0.048 * char,
          col.getZ(i) * keep + 0.042 * char,
        );
      }
    } else {
      // Subtle displaced earth rim around the crater lip
      const t = (d - radius) / Math.max(1, rimR - radius);
      const rim = Math.sin(t * Math.PI) * depth * 0.24;
      pos.setY(i, pos.getY(i) + rim);
      if (col) {
        const dust = Math.sin(t * Math.PI) * scorchStrength * 0.28;
        const keep = 1 - dust;
        col.setXYZ(
          i,
          col.getX(i) * keep + 0.14 * dust,
          col.getY(i) * keep + 0.12 * dust,
          col.getZ(i) * keep + 0.10 * dust,
        );
      }
    }
  }

  if (dirty) {
    pos.needsUpdate = true;
    if (col) col.needsUpdate = true;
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
    mapId === "city" ? "#3b6fa1" : "#5d6e58",
  );
  const rustTex = createContainerTexture(
    mapId === "city" ? "#b2423a" : "#875849",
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
  const seen = new Set<THREE.BufferGeometry>();
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry && !seen.has(obj.geometry)) {
      seen.add(obj.geometry);
      obj.geometry.dispose();
    }
  });
}

/** Merge all static meshes inside `root` (excluding `skipSet` subtrees) by material + shadow flags
 *  to drastically reduce WebGL draw calls while preserving visual appearance identically. */
function mergeGroupInPlace(
  root: THREE.Group,
  skipSet?: Set<THREE.Object3D>,
): void {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const relMat = new THREE.Matrix4();

  const isSkipped = (obj: THREE.Object3D): boolean => {
    if (!skipSet || skipSet.size === 0) return false;
    let cur: THREE.Object3D | null = obj;
    while (cur && cur !== root) {
      if (skipSet.has(cur)) return true;
      cur = cur.parent;
    }
    return false;
  };

  interface MergeBucket {
    material: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    renderOrder: number;
    geos: THREE.BufferGeometry[];
  }

  const buckets = new Map<string, MergeBucket>();
  const matIds = new Map<THREE.Material, number>();
  let nextMatId = 1;
  const toRemove: THREE.Mesh[] = [];
  const keptGeos = new Set<THREE.BufferGeometry>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (
      obj instanceof THREE.InstancedMesh ||
      obj instanceof THREE.SkinnedMesh ||
      Array.isArray(obj.material) ||
      isSkipped(obj)
    ) {
      keptGeos.add(obj.geometry);
      return;
    }

    const mat = obj.material;
    let mid = matIds.get(mat);
    if (mid === undefined) {
      mid = nextMatId++;
      matIds.set(mat, mid);
    }
    const key = `${mid}:${obj.castShadow ? 1 : 0}:${obj.receiveShadow ? 1 : 0}:${obj.renderOrder}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        material: mat,
        castShadow: obj.castShadow,
        receiveShadow: obj.receiveShadow,
        renderOrder: obj.renderOrder,
        geos: [],
      };
      buckets.set(key, bucket);
    }

    const geo = obj.geometry.index
      ? obj.geometry.toNonIndexed()
      : obj.geometry.clone();
    relMat.multiplyMatrices(invRoot, obj.matrixWorld);
    geo.applyMatrix4(relMat);

    if (!geo.getAttribute("normal")) {
      geo.computeVertexNormals();
    }
    const posAttr = geo.getAttribute("position");
    if (!geo.getAttribute("uv") && posAttr) {
      geo.setAttribute(
        "uv",
        new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2),
      );
    }
    for (const attrName of Object.keys(geo.attributes)) {
      if (attrName !== "position" && attrName !== "normal" && attrName !== "uv") {
        geo.deleteAttribute(attrName);
      }
    }

    bucket.geos.push(geo);
    toRemove.push(obj);
  });

  if (toRemove.length <= buckets.size) {
    // Nothing worthwhile to merge; dispose temp clones and exit
    for (const b of buckets.values()) {
      for (const g of b.geos) g.dispose();
    }
    return;
  }

  const mergedMeshes: THREE.Mesh[] = [];
  for (const b of buckets.values()) {
    const merged = mergeGeometries(b.geos, false);
    for (const g of b.geos) g.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, b.material);
    mesh.castShadow = b.castShadow;
    mesh.receiveShadow = b.receiveShadow;
    mesh.renderOrder = b.renderOrder;
    mergedMeshes.push(mesh);
  }

  const disposedGeos = new Set<THREE.BufferGeometry>();
  for (const mesh of toRemove) {
    mesh.parent?.remove(mesh);
    if (!keptGeos.has(mesh.geometry) && !disposedGeos.has(mesh.geometry)) {
      disposedGeos.add(mesh.geometry);
      mesh.geometry.dispose();
    }
  }

  // Prune empty non-skipped helper groups left behind
  const pruneEmpty = (parent: THREE.Object3D) => {
    for (let i = parent.children.length - 1; i >= 0; i--) {
      const ch = parent.children[i];
      if (ch instanceof THREE.Group && !isSkipped(ch)) {
        pruneEmpty(ch);
        if (ch.children.length === 0) {
          parent.remove(ch);
        }
      }
    }
  };
  pruneEmpty(root);

  for (const m of mergedMeshes) {
    root.add(m);
  }
}

interface StreetscapeMaterials {
  asphaltMat: THREE.MeshStandardMaterial;
  ringAsphaltMat: THREE.MeshStandardMaterial;
  curbMat: THREE.MeshStandardMaterial;
  crosswalkMat: THREE.MeshStandardMaterial;
  barkMat: THREE.MeshStandardMaterial;
  foliageLightMat: THREE.MeshStandardMaterial;
  foliageMidMat: THREE.MeshStandardMaterial;
  foliageDarkMat: THREE.MeshStandardMaterial;
  cypressMat: THREE.MeshStandardMaterial;
  pineMat: THREE.MeshStandardMaterial;
  tireMat: THREE.MeshStandardMaterial;
  rimMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshStandardMaterial;
  bumperMat: THREE.MeshStandardMaterial;
  headlightMat: THREE.MeshBasicMaterial;
  taillightMat: THREE.MeshBasicMaterial;
  poleMat: THREE.MeshStandardMaterial;
  lampMat: THREE.MeshBasicMaterial;
  woodMat: THREE.MeshStandardMaterial;
  bollardBandMat: THREE.MeshStandardMaterial;
  tankArmorMat: THREE.MeshStandardMaterial;
  tankDarkMat: THREE.MeshStandardMaterial;
  canvasMat: THREE.MeshStandardMaterial;
  carPaintMats: THREE.MeshStandardMaterial[];
  textures: THREE.Texture[];
}

function createAsphaltTexture(withLaneDashes: boolean): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#34373c";
  ctx.fillRect(0, 0, 256, 256);

  let s = 4242;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < 3000; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const v = rand() > 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.12)";
    ctx.fillStyle = v;
    ctx.fillRect(x, y, 2, 2);
  }

  // Subtle tire wear tracks
  ctx.fillStyle = "rgba(0,0,0,0.08)";
  ctx.fillRect(48, 0, 44, 256);
  ctx.fillRect(164, 0, 44, 256);

  // Crisp shoulder lines
  ctx.fillStyle = "rgba(235,235,230,0.55)";
  ctx.fillRect(12, 0, 5, 256);
  ctx.fillRect(239, 0, 5, 256);

  // Dashed center lane marking
  if (withLaneDashes) {
    ctx.fillStyle = "rgba(242,202,82,0.75)";
    for (let y = 16; y < 256; y += 64) {
      ctx.fillRect(125, y, 6, 34);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createStreetscapeMaterials(): StreetscapeMaterials {
  const aveTex = createAsphaltTexture(true);
  aveTex.repeat.set(1, 24);
  const ringTex = createAsphaltTexture(true);
  ringTex.repeat.set(1, 56);

  const carColors = [
    0xd4d8de, // silver/white
    0x3b4d63, // slate blue
    0x6b3a36, // muted burgundy
    0x4b5548, // olive grey
    0xc4b79c, // desert beige
    0x2c3036, // charcoal
    0x7c858f, // steel grey
    0xb58d52, // sand gold
  ];

  return {
    asphaltMat: new THREE.MeshStandardMaterial({
      map: aveTex,
      roughness: 0.92,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    ringAsphaltMat: new THREE.MeshStandardMaterial({
      map: ringTex,
      roughness: 0.92,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    curbMat: new THREE.MeshStandardMaterial({
      color: 0xbcb8ae,
      roughness: 0.9,
      metalness: 0.04,
    }),
    crosswalkMat: new THREE.MeshStandardMaterial({
      color: 0xe5e5e0,
      roughness: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    barkMat: new THREE.MeshStandardMaterial({
      color: 0x5c4736,
      roughness: 0.95,
    }),
    foliageLightMat: new THREE.MeshStandardMaterial({
      color: 0x5c7a45,
      roughness: 0.92,
      flatShading: true,
    }),
    foliageMidMat: new THREE.MeshStandardMaterial({
      color: 0x466337,
      roughness: 0.92,
      flatShading: true,
    }),
    foliageDarkMat: new THREE.MeshStandardMaterial({
      color: 0x354d2b,
      roughness: 0.94,
      flatShading: true,
    }),
    cypressMat: new THREE.MeshStandardMaterial({
      color: 0x3a5432,
      roughness: 0.92,
      flatShading: true,
    }),
    pineMat: new THREE.MeshStandardMaterial({
      color: 0x2f4b38,
      roughness: 0.93,
      flatShading: true,
    }),
    tireMat: new THREE.MeshStandardMaterial({
      color: 0x191b1f,
      roughness: 0.92,
    }),
    rimMat: new THREE.MeshStandardMaterial({
      color: 0x9aa3ad,
      roughness: 0.35,
      metalness: 0.72,
    }),
    glassMat: new THREE.MeshStandardMaterial({
      color: 0x182534,
      roughness: 0.14,
      metalness: 0.82,
    }),
    bumperMat: new THREE.MeshStandardMaterial({
      color: 0x24282e,
      roughness: 0.75,
      metalness: 0.18,
    }),
    headlightMat: new THREE.MeshBasicMaterial({ color: 0xfef3c7 }),
    taillightMat: new THREE.MeshBasicMaterial({ color: 0xdc2626 }),
    poleMat: new THREE.MeshStandardMaterial({
      color: 0x5e6772,
      roughness: 0.45,
      metalness: 0.65,
    }),
    lampMat: new THREE.MeshBasicMaterial({ color: 0xfff8dc }),
    woodMat: new THREE.MeshStandardMaterial({
      color: 0x7c5838,
      roughness: 0.88,
    }),
    bollardBandMat: new THREE.MeshStandardMaterial({
      color: 0xd9a12b,
      roughness: 0.65,
    }),
    tankArmorMat: new THREE.MeshStandardMaterial({
      color: 0x5c614c,
      roughness: 0.72,
      metalness: 0.28,
    }),
    tankDarkMat: new THREE.MeshStandardMaterial({
      color: 0x2d3029,
      roughness: 0.68,
      metalness: 0.42,
    }),
    canvasMat: new THREE.MeshStandardMaterial({
      color: 0x6b6852,
      roughness: 0.94,
      metalness: 0.02,
      side: THREE.DoubleSide,
    }),
    carPaintMats: carColors.map(
      (c) =>
        new THREE.MeshStandardMaterial({
          color: c,
          roughness: 0.36,
          metalness: 0.45,
        }),
    ),
    textures: [aveTex, ringTex],
  };
}

function disposeStreetscapeMaterials(mats: StreetscapeMaterials): void {
  mats.asphaltMat.dispose();
  mats.ringAsphaltMat.dispose();
  mats.curbMat.dispose();
  mats.crosswalkMat.dispose();
  mats.barkMat.dispose();
  mats.foliageLightMat.dispose();
  mats.foliageMidMat.dispose();
  mats.foliageDarkMat.dispose();
  mats.cypressMat.dispose();
  mats.pineMat.dispose();
  mats.tireMat.dispose();
  mats.rimMat.dispose();
  mats.glassMat.dispose();
  mats.bumperMat.dispose();
  mats.headlightMat.dispose();
  mats.taillightMat.dispose();
  mats.poleMat.dispose();
  mats.lampMat.dispose();
  mats.woodMat.dispose();
  mats.bollardBandMat.dispose();
  mats.tankArmorMat.dispose();
  mats.tankDarkMat.dispose();
  mats.canvasMat.dispose();
  for (const m of mats.carPaintMats) m.dispose();
  for (const t of mats.textures) t.dispose();
}

type VehicleKind = "sedan" | "suv" | "van" | "truck";

function createVehicleMesh(
  kind: VehicleKind,
  paintMat: THREE.MeshStandardMaterial,
  mats: StreetscapeMaterials,
  length = 112,
  width = 52,
  height = 36,
): THREE.Group {
  const g = new THREE.Group();
  const wheelR = Math.min(11, height * 0.3);
  const wheelW = Math.max(5.5, width * 0.14);
  const chassisBottom = wheelR * 0.62;
  const bodyH =
    kind === "van" ? height * 0.46 : kind === "truck" ? height * 0.38 : height * 0.38;

  // Lower chassis body (oriented along +X length, width along Z)
  const lowerBody = new THREE.Mesh(
    new THREE.BoxGeometry(length * 0.96, bodyH, width * 0.94),
    paintMat,
  );
  lowerBody.position.set(0, chassisBottom + bodyH / 2, 0);
  lowerBody.castShadow = true;
  lowerBody.receiveShadow = true;
  g.add(lowerBody);

  // Front & rear bumpers
  for (const dir of [-1, 1]) {
    const bumper = new THREE.Mesh(
      new THREE.BoxGeometry(length * 0.06, bodyH * 0.48, width * 0.96),
      mats.bumperMat,
    );
    bumper.position.set(dir * (length * 0.48), chassisBottom + bodyH * 0.28, 0);
    g.add(bumper);
  }

  // Cabin / greenhouse or truck cab + cargo box
  if (kind === "truck") {
    // Cab at front (+X)
    const cabLen = length * 0.34;
    const cabH = height * 0.48;
    const cab = new THREE.Mesh(
      new THREE.BoxGeometry(cabLen, cabH, width * 0.86),
      paintMat,
    );
    cab.position.set(length * 0.22, chassisBottom + bodyH + cabH / 2 - 1, 0);
    cab.castShadow = true;
    g.add(cab);

    const cabGlass = new THREE.Mesh(
      new THREE.BoxGeometry(cabLen * 0.86, cabH * 0.62, width * 0.88),
      mats.glassMat,
    );
    cabGlass.position.set(length * 0.24, chassisBottom + bodyH + cabH * 0.52, 0);
    g.add(cabGlass);

    // Cargo bed / enclosed box at rear (-X)
    const boxLen = length * 0.56;
    const boxH = height * 0.58;
    const cargo = new THREE.Mesh(
      new THREE.BoxGeometry(boxLen, boxH, width * 0.92),
      mats.curbMat,
    );
    cargo.position.set(-length * 0.2, chassisBottom + bodyH + boxH / 2 - 2, 0);
    cargo.castShadow = true;
    cargo.receiveShadow = true;
    g.add(cargo);
  } else {
    const cabinLen =
      kind === "van" ? length * 0.72 : kind === "suv" ? length * 0.6 : length * 0.48;
    const cabinX =
      kind === "van" ? -length * 0.04 : kind === "suv" ? -length * 0.06 : -length * 0.05;
    const cabinH = height * (kind === "sedan" ? 0.36 : 0.42);
    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(cabinLen, cabinH, width * 0.84),
      paintMat,
    );
    cabin.position.set(cabinX, chassisBottom + bodyH + cabinH / 2 - 1, 0);
    cabin.castShadow = true;
    g.add(cabin);

    // Tinted windshield + side windows band
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(cabinLen * 0.92, cabinH * 0.66, width * 0.86),
      mats.glassMat,
    );
    glass.position.set(cabinX, chassisBottom + bodyH + cabinH * 0.5, 0);
    g.add(glass);

    // Sloped front windshield prism illusion
    const windshield = new THREE.Mesh(
      new THREE.BoxGeometry(cabinLen * 0.22, cabinH * 0.82, width * 0.82),
      mats.glassMat,
    );
    windshield.position.set(
      cabinX + cabinLen * 0.48,
      chassisBottom + bodyH + cabinH * 0.36,
      0,
    );
    windshield.rotation.z = 0.46;
    g.add(windshield);
  }

  // Headlights (+X front) & Taillights (-X rear)
  const lightY = chassisBottom + bodyH * 0.66;
  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 4.2, 8.5),
      mats.headlightMat,
    );
    hl.position.set(length * 0.485, lightY, side * (width * 0.33));
    g.add(hl);

    const tl = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 4.0, 9.5),
      mats.taillightMat,
    );
    tl.position.set(-length * 0.485, lightY, side * (width * 0.33));
    g.add(tl);
  }

  // 4 rubber tires + alloy rims
  const wheelGeo = new THREE.CylinderGeometry(wheelR, wheelR, wheelW, 12);
  wheelGeo.rotateX(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(wheelR * 0.56, wheelR * 0.56, wheelW + 0.6, 10);
  rimGeo.rotateX(Math.PI / 2);

  for (const ax of [-length * 0.31, length * 0.31]) {
    for (const side of [-1, 1]) {
      const wheel = new THREE.Mesh(wheelGeo, mats.tireMat);
      wheel.position.set(ax, wheelR, side * (width * 0.46));
      wheel.castShadow = true;
      g.add(wheel);

      const rim = new THREE.Mesh(rimGeo, mats.rimMat);
      rim.position.set(ax, wheelR, side * (width * 0.46));
      g.add(rim);
    }
  }

  return g;
}

function createTankMesh(
  mats: StreetscapeMaterials,
  turretYaw = 0.25,
): {
  group: THREE.Group;
  turret: THREE.Group;
  wheels: THREE.Object3D[];
  treadPlates: Array<{ mesh: THREE.Mesh; u: number; side: number }>;
} {
  const g = new THREE.Group();
  const wheels: THREE.Object3D[] = [];
  const treadPlates: Array<{ mesh: THREE.Mesh; u: number; side: number }> = [];
  const hullLen = 148;
  const hullW = 76;
  const hullH = 24;

  // Armored lower hull & upper glacis (+X is front)
  const hull = new THREE.Mesh(
    new THREE.BoxGeometry(hullLen, hullH, hullW * 0.76),
    mats.tankArmorMat,
  );
  hull.position.set(0, 18, 0);
  hull.castShadow = true;
  hull.receiveShadow = true;
  g.add(hull);

  // Sloped front glacis plate
  const glacis = new THREE.Mesh(
    new THREE.BoxGeometry(28, 12, hullW * 0.74),
    mats.tankArmorMat,
  );
  glacis.position.set(hullLen * 0.48, 18, 0);
  glacis.rotation.z = -0.45;
  glacis.castShadow = true;
  g.add(glacis);

  // Heavy angled front steel dozer / mine-plow blade + twin hydraulic actuator arms
  const dozerBlade = new THREE.Mesh(
    new THREE.BoxGeometry(8, 18, hullW * 0.96),
    mats.tankDarkMat,
  );
  dozerBlade.position.set(hullLen * 0.57, 11, 0);
  dozerBlade.rotation.z = 0.28;
  dozerBlade.castShadow = true;
  g.add(dozerBlade);

  const bladeEdge = new THREE.Mesh(
    new THREE.BoxGeometry(5, 3.5, hullW * 0.98),
    mats.rimMat,
  );
  bladeEdge.position.set(hullLen * 0.59, 3.5, 0);
  g.add(bladeEdge);

  for (const side of [-1, 1]) {
    const ram = new THREE.Mesh(
      new THREE.CylinderGeometry(2.0, 2.4, 24, 6),
      mats.rimMat,
    );
    ram.rotation.z = Math.PI / 2;
    ram.position.set(hullLen * 0.48, 11, side * 22);
    g.add(ram);
  }

  // Rear engine deck louvered grille
  const engineDeck = new THREE.Mesh(
    new THREE.BoxGeometry(44, 3, hullW * 0.62),
    mats.tankDarkMat,
  );
  engineDeck.position.set(-hullLen * 0.28, 31, 0);
  g.add(engineDeck);

  // Left & right armored track frames, spinning road wheels, sprockets & animated metallic caterpillar tread plates!
  const wheelGeo = new THREE.CylinderGeometry(8.2, 8.2, 11, 10);
  wheelGeo.rotateX(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(13, 2.2, 11.6);
  const treadPlateGeo = new THREE.BoxGeometry(10.5, 2.6, 16.5);

  for (const side of [-1, 1]) {
    const tz = side * (hullW * 0.44);
    const trackCore = new THREE.Mesh(
      new THREE.BoxGeometry(hullLen * 0.96, 13, 12.5),
      mats.tireMat,
    );
    trackCore.position.set(0, 10, tz);
    trackCore.castShadow = true;
    g.add(trackCore);

    // Side armored skirt + ERA reactive armor blocks
    const skirt = new THREE.Mesh(
      new THREE.BoxGeometry(hullLen * 0.96, 12, 3.2),
      mats.tankArmorMat,
    );
    skirt.position.set(0, 20, side * (hullW * 0.55));
    skirt.castShadow = true;
    g.add(skirt);

    // 6 spinning metallic road wheels + front idler & rear drive sprocket
    for (let w = 0; w < 6; w++) {
      const wx = -54 + w * 21.6;
      const wPivot = new THREE.Group();
      wPivot.position.set(wx, 9, tz);
      wPivot.add(new THREE.Mesh(wheelGeo, mats.tankDarkMat));
      wPivot.add(new THREE.Mesh(spokeGeo, mats.rimMat));
      g.add(wPivot);
      wheels.push(wPivot);
    }

    // 18 articulated steel caterpillar track grouser plates wrapping the full loop!
    const linkCount = 18;
    for (let k = 0; k < linkCount; k++) {
      const plate = new THREE.Mesh(treadPlateGeo, k % 2 === 0 ? mats.rimMat : mats.tankDarkMat);
      g.add(plate);
      treadPlates.push({ mesh: plate, u: k / linkCount, side });
    }

    // Headlight
    const hl = new THREE.Mesh(
      new THREE.BoxGeometry(3, 4.5, 5.5),
      mats.headlightMat,
    );
    hl.position.set(hullLen * 0.51, 24, side * 24);
    g.add(hl);
  }

  // Rotating low-profile armored turret
  const turret = new THREE.Group();
  turret.position.set(8, 32, 0);
  turret.rotation.y = turretYaw;

  const turretCore = new THREE.Mesh(
    new THREE.BoxGeometry(74, 19, 54),
    mats.tankArmorMat,
  );
  turretCore.position.set(-6, 9.5, 0);
  turretCore.castShadow = true;
  turretCore.receiveShadow = true;
  turret.add(turretCore);

  // Sloped turret cheeks
  const turretFront = new THREE.Mesh(
    new THREE.BoxGeometry(26, 16, 46),
    mats.tankArmorMat,
  );
  turretFront.position.set(34, 8.5, 0);
  turretFront.rotation.z = -0.22;
  turretFront.castShadow = true;
  turret.add(turretFront);

  // Rear bustle stowage rack
  const bustle = new THREE.Mesh(
    new THREE.BoxGeometry(18, 12, 44),
    mats.tankDarkMat,
  );
  bustle.position.set(-48, 10, 0);
  turret.add(bustle);

  // Commander cupola + hatch + pintle-mounted heavy MG
  const cupola = new THREE.Mesh(
    new THREE.CylinderGeometry(9.5, 10.5, 6, 10),
    mats.tankDarkMat,
  );
  cupola.position.set(-6, 21, -11);
  turret.add(cupola);

  const mg = new THREE.Mesh(
    new THREE.CylinderGeometry(1.1, 1.3, 24, 6),
    mats.tankDarkMat,
  );
  mg.rotation.z = -Math.PI / 2;
  mg.position.set(8, 25, -11);
  turret.add(mg);

  // 120mm main cannon barrel + thermal sleeve + bore evacuator + muzzle brake
  const gunMantlet = new THREE.Mesh(
    new THREE.BoxGeometry(14, 12, 18),
    mats.tankDarkMat,
  );
  gunMantlet.position.set(44, 9.5, 0);
  turret.add(gunMantlet);

  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(2.6, 3.4, 88, 10),
    mats.tankDarkMat,
  );
  barrel.rotation.z = -Math.PI / 2;
  barrel.position.set(80, 10.5, 0);
  barrel.castShadow = true;
  turret.add(barrel);

  const evacuator = new THREE.Mesh(
    new THREE.CylinderGeometry(4.8, 4.8, 16, 10),
    mats.tankArmorMat,
  );
  evacuator.rotation.z = -Math.PI / 2;
  evacuator.position.set(74, 10.5, 0);
  turret.add(evacuator);

  // Twin whip radio antennas
  for (const side of [-1, 1]) {
    const ant = new THREE.Mesh(
      new THREE.CylinderGeometry(0.35, 0.55, 42, 5),
      mats.poleMat,
    );
    ant.position.set(-34, 36, side * 18);
    turret.add(ant);
  }

  mergeGroupInPlace(turret);
  g.add(turret);
  mergeGroupInPlace(
    g,
    new Set<THREE.Object3D>([turret, ...wheels, ...treadPlates.map((t) => t.mesh)]),
  );
  return { group: g, turret, wheels, treadPlates };
}

function createMilitaryTruckMesh(mats: StreetscapeMaterials): {
  group: THREE.Group;
  frontSteerPivots: THREE.Group[];
  wheels: THREE.Object3D[];
} {
  const g = new THREE.Group();
  const frontSteerPivots: THREE.Group[] = [];
  const wheels: THREE.Object3D[] = [];
  const len = 152;
  const wid = 58;
  const wheelR = 13.5;

  // Heavy chassis frame rails
  const chassis = new THREE.Mesh(
    new THREE.BoxGeometry(len * 0.96, 10, wid * 0.84),
    mats.tankDarkMat,
  );
  chassis.position.set(0, wheelR + 4, 0);
  chassis.castShadow = true;
  g.add(chassis);

  // Front hood & armored cab (+X is front)
  const hood = new THREE.Mesh(
    new THREE.BoxGeometry(34, 22, wid * 0.82),
    mats.tankArmorMat,
  );
  hood.position.set(len * 0.36, wheelR + 18, 0);
  hood.castShadow = true;
  g.add(hood);

  const cab = new THREE.Mesh(
    new THREE.BoxGeometry(34, 34, wid * 0.88),
    mats.tankArmorMat,
  );
  cab.position.set(len * 0.16, wheelR + 24, 0);
  cab.castShadow = true;
  g.add(cab);

  const windshield = new THREE.Mesh(
    new THREE.BoxGeometry(28, 14, wid * 0.9),
    mats.glassMat,
  );
  windshield.position.set(len * 0.18, wheelR + 30, 0);
  g.add(windshield);

  // Front bullbar bumper + headlights
  const bumper = new THREE.Mesh(
    new THREE.BoxGeometry(8, 10, wid * 0.94),
    mats.bumperMat,
  );
  bumper.position.set(len * 0.5, wheelR + 10, 0);
  g.add(bumper);

  for (const side of [-1, 1]) {
    const hl = new THREE.Mesh(
      new THREE.BoxGeometry(2.5, 4.5, 7.5),
      mats.headlightMat,
    );
    hl.position.set(len * 0.49, wheelR + 18, side * 19);
    g.add(hl);
  }

  // Rear flatbed + open-back arched canvas troop canopy with interior benches
  const bed = new THREE.Mesh(
    new THREE.BoxGeometry(92, 10, wid * 0.94),
    mats.tankArmorMat,
  );
  bed.position.set(-len * 0.18, wheelR + 13, 0);
  bed.castShadow = true;
  bed.receiveShadow = true;
  g.add(bed);

  // Open-back U-shaped canvas canopy (left wall, right wall, front bulkhead; rear -X is OPEN!)
  const canopyX = -len * 0.18;
  const canopyW = wid * 0.9;
  const canopyH = 34;
  for (const side of [-1, 1]) {
    const sideWall = new THREE.Mesh(
      new THREE.BoxGeometry(88, canopyH, 2.8),
      mats.canvasMat,
    );
    sideWall.position.set(canopyX, wheelR + 18 + canopyH / 2, side * (canopyW / 2 - 1.4));
    sideWall.castShadow = true;
    sideWall.receiveShadow = true;
    g.add(sideWall);

    // Interior wooden troop bench along each side
    const bench = new THREE.Mesh(
      new THREE.BoxGeometry(80, 2.4, 9.5),
      mats.woodMat,
    );
    bench.position.set(canopyX, wheelR + 25, side * (canopyW / 2 - 7.5));
    g.add(bench);
  }

  // Front bulkhead behind cab
  const frontBulkhead = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, canopyH, canopyW),
    mats.canvasMat,
  );
  frontBulkhead.position.set(canopyX + 42.5, wheelR + 18 + canopyH / 2, 0);
  g.add(frontBulkhead);

  // Lowered/open rear tailgate lip at the back (-X)
  const tailgate = new THREE.Mesh(
    new THREE.BoxGeometry(14, 2.6, canopyW * 0.92),
    mats.tankDarkMat,
  );
  tailgate.position.set(canopyX - 51, wheelR + 14, 0);
  tailgate.rotation.z = 0.25;
  g.add(tailgate);

  // Open-ended hollow arched canvas roof covering full width (rotateZ maps +X arch -> +Y upward, Y axis -> X front-to-back!)
  const roofGeo = new THREE.CylinderGeometry(
    canopyW * 0.5,
    canopyW * 0.5,
    88,
    12,
    1,
    true,
    0,
    Math.PI,
  );
  roofGeo.rotateZ(Math.PI / 2);
  roofGeo.scale(1, 0.34, 1);
  const canopyRoof = new THREE.Mesh(roofGeo, mats.canvasMat);
  canopyRoof.position.set(canopyX, wheelR + 51.5, 0);
  canopyRoof.castShadow = true;
  g.add(canopyRoof);

  // 6x6 heavy off-road tires + steel rims + visible lug spokes (front axle pivots to steer; all 6 spin!)
  const wheelGeo = new THREE.CylinderGeometry(wheelR, wheelR, 9, 12);
  wheelGeo.rotateX(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(wheelR * 0.52, wheelR * 0.52, 9.6, 10);
  rimGeo.rotateX(Math.PI / 2);
  const lugGeo = new THREE.BoxGeometry(wheelR * 1.7, 2.2, 9.9);

  const axles = [
    { x: len * 0.34, steerable: true },
    { x: -len * 0.12, steerable: false },
    { x: -len * 0.36, steerable: false },
  ];
  for (const axle of axles) {
    for (const side of [-1, 1]) {
      const steerPivot = new THREE.Group();
      steerPivot.position.set(axle.x, wheelR, side * (wid * 0.47));
      if (axle.steerable) frontSteerPivots.push(steerPivot);

      const spinHub = new THREE.Group();
      const wheel = new THREE.Mesh(wheelGeo, mats.tireMat);
      wheel.castShadow = true;
      spinHub.add(wheel);
      spinHub.add(new THREE.Mesh(rimGeo, mats.tankDarkMat));
      spinHub.add(new THREE.Mesh(lugGeo, mats.rimMat));

      steerPivot.add(spinHub);
      g.add(steerPivot);
      wheels.push(spinHub);
    }
  }

  mergeGroupInPlace(
    g,
    new Set<THREE.Object3D>([...frontSteerPivots, ...wheels]),
  );
  return { group: g, frontSteerPivots, wheels };
}

type TreeStyle = "oak" | "cypress" | "pine" | "olive" | "palm";

function createTreeMesh(
  style: TreeStyle,
  scale: number,
  mats: StreetscapeMaterials,
): THREE.Group {
  const g = new THREE.Group();

  if (style === "palm") {
    // Realistic desert/Mediterranean palm tree with curved trunk & arched radiating fronds
    const segs = 5;
    let cx = 0;
    let cy = 0;
    const leanX = 10 * scale;
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs;
      const t1 = (i + 1) / segs;
      const segH = 15.5 * scale;
      const nx = leanX * t1 * t1;
      const ny = (i + 1) * segH;
      const rBot = (4.6 - t0 * 1.7) * scale;
      const rTop = (4.6 - t1 * 1.7) * scale;
      const seg = new THREE.Mesh(
        new THREE.CylinderGeometry(rTop, rBot, segH + 1.2 * scale, 7),
        mats.barkMat,
      );
      seg.position.set((cx + nx) * 0.5, (cy + ny) * 0.5, 0);
      seg.rotation.z = -Math.atan2(nx - cx, segH);
      seg.castShadow = true;
      g.add(seg);
      cx = nx;
      cy = ny;
    }

    // Crown hub + 10 arched palm fronds casting star-shaped shadows
    const crown = new THREE.Group();
    crown.position.set(cx, cy, 0);
    const frondCount = 10;
    for (let i = 0; i < frondCount; i++) {
      const ang = (i / frondCount) * Math.PI * 2 + (i % 2) * 0.14;
      const frondGroup = new THREE.Group();
      frondGroup.rotation.y = ang;
      const frondMat =
        i % 3 === 0
          ? mats.foliageLightMat
          : i % 3 === 1
            ? mats.foliageMidMat
            : mats.foliageDarkMat;

      // Inner rising frond blade
      const inner = new THREE.Mesh(
        new THREE.BoxGeometry(24 * scale, 1.4 * scale, 7.5 * scale),
        frondMat,
      );
      inner.position.set(12 * scale, 4.5 * scale, 0);
      inner.rotation.z = 0.28;
      inner.castShadow = true;
      frondGroup.add(inner);

      // Outer drooping arched frond tip
      const outer = new THREE.Mesh(
        new THREE.BoxGeometry(24 * scale, 1.2 * scale, 5.5 * scale),
        frondMat,
      );
      outer.position.set(31 * scale, 1.2 * scale, 0);
      outer.rotation.z = -0.38;
      outer.castShadow = true;
      frondGroup.add(outer);

      crown.add(frondGroup);
    }
    g.add(crown);
    return g;
  }

  if (style === "cypress") {
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(3.2 * scale, 4.8 * scale, 34 * scale, 7),
      mats.barkMat,
    );
    trunk.position.y = 17 * scale;
    trunk.castShadow = true;
    g.add(trunk);

    for (let i = 0; i < 4; i++) {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(
          (18 - i * 3.1) * scale,
          (42 - i * 4) * scale,
          7,
        ),
        i % 2 === 0 ? mats.cypressMat : mats.foliageDarkMat,
      );
      cone.position.y = (42 + i * 22) * scale;
      cone.castShadow = true;
      g.add(cone);
    }
  } else if (style === "pine") {
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(3.5 * scale, 5.4 * scale, 48 * scale, 7),
      mats.barkMat,
    );
    trunk.position.y = 24 * scale;
    trunk.castShadow = true;
    g.add(trunk);

    for (let i = 0; i < 4; i++) {
      const tier = new THREE.Mesh(
        new THREE.ConeGeometry(
          (34 - i * 6.5) * scale,
          (34 - i * 3) * scale,
          8,
        ),
        i === 3 ? mats.foliageMidMat : mats.pineMat,
      );
      tier.position.y = (44 + i * 20) * scale;
      tier.castShadow = true;
      g.add(tier);
    }
  } else {
    // Oak or Mediterranean olive: sturdy trunk + branching canopy clusters
    const isOlive = style === "olive";
    const trunkH = (isOlive ? 34 : 44) * scale;
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(4.2 * scale, 6.6 * scale, trunkH, 7),
      mats.barkMat,
    );
    trunk.position.y = trunkH / 2;
    trunk.castShadow = true;
    g.add(trunk);

    // 2 angled main limbs
    for (const side of [-1, 1]) {
      const limb = new THREE.Mesh(
        new THREE.CylinderGeometry(2.0 * scale, 3.2 * scale, 22 * scale, 6),
        mats.barkMat,
      );
      limb.position.set(side * 8 * scale, trunkH * 0.92, side * 3 * scale);
      limb.rotation.z = -side * 0.55;
      g.add(limb);
    }

    const clusters: Array<[number, number, number, number, THREE.MeshStandardMaterial]> = isOlive
      ? [
          [0, trunkH + 16 * scale, 0, 24 * scale, mats.foliageMidMat],
          [-16 * scale, trunkH + 10 * scale, 8 * scale, 18 * scale, mats.foliageLightMat],
          [16 * scale, trunkH + 12 * scale, -7 * scale, 19 * scale, mats.foliageMidMat],
          [5 * scale, trunkH + 22 * scale, 12 * scale, 16 * scale, mats.foliageLightMat],
        ]
      : [
          [0, trunkH + 22 * scale, 0, 29 * scale, mats.foliageMidMat],
          [-18 * scale, trunkH + 14 * scale, 10 * scale, 21 * scale, mats.foliageDarkMat],
          [18 * scale, trunkH + 16 * scale, -10 * scale, 22 * scale, mats.foliageLightMat],
          [-6 * scale, trunkH + 28 * scale, -12 * scale, 19 * scale, mats.foliageLightMat],
          [10 * scale, trunkH + 12 * scale, 16 * scale, 18 * scale, mats.foliageDarkMat],
        ];

    for (const [cx, cy, cz, r, mat] of clusters) {
      const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), mat);
      crown.scale.set(1.15, isOlive ? 0.68 : 0.85, 1.1);
      crown.position.set(cx, cy, cz);
      crown.castShadow = true;
      g.add(crown);
    }
  }

  return g;
}

function createStreetlightMesh(mats: StreetscapeMaterials): THREE.Group {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(1.6, 2.5, 92, 7),
    mats.poleMat,
  );
  pole.position.y = 46;
  pole.castShadow = true;
  g.add(pole);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(26, 2.0, 2.2), mats.poleMat);
  arm.position.set(12, 91, 0);
  g.add(arm);

  const housing = new THREE.Mesh(
    new THREE.BoxGeometry(10, 2.8, 5.2),
    mats.poleMat,
  );
  housing.position.set(22, 90, 0);
  g.add(housing);

  const bulb = new THREE.Mesh(new THREE.BoxGeometry(8, 1.2, 3.8), mats.lampMat);
  bulb.position.set(22, 88.4, 0);
  g.add(bulb);

  return g;
}

function createBenchMesh(mats: StreetscapeMaterials): THREE.Group {
  const g = new THREE.Group();
  const seat = new THREE.Mesh(new THREE.BoxGeometry(36, 2.2, 11), mats.woodMat);
  seat.position.y = 9.5;
  seat.castShadow = true;
  g.add(seat);

  const back = new THREE.Mesh(new THREE.BoxGeometry(36, 9, 2.0), mats.woodMat);
  back.position.set(0, 15.5, -5.0);
  back.rotation.x = -0.15;
  back.castShadow = true;
  g.add(back);

  for (const x of [-14, 14]) {
    const leg = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 9.5, 10),
      mats.poleMat,
    );
    leg.position.set(x, 4.75, 0);
    g.add(leg);
  }
  return g;
}

function createBollardMesh(mats: StreetscapeMaterials): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(3.2, 3.6, 18, 8),
    mats.curbMat,
  );
  body.position.y = 9;
  body.castShadow = true;
  g.add(body);

  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(3.35, 3.35, 3.2, 8),
    mats.bollardBandMat,
  );
  band.position.y = 14.5;
  g.add(band);
  return g;
}

function pointNearAnyStructure(
  x: number,
  z: number,
  structures: readonly ArenaStructure[],
  margin: number,
): boolean {
  for (let i = 0; i < structures.length; i++) {
    const st = structures[i];
    if (
      Math.abs(x - st.pos[0]) <= st.w * 0.5 + margin &&
      Math.abs(z - st.pos[1]) <= st.h * 0.5 + margin
    ) {
      return true;
    }
  }
  return false;
}

function pointInsideAnyBuilding(
  x: number,
  z: number,
  buildings: readonly ArenaStructure[],
  margin: number,
): ArenaStructure | null {
  for (let i = 0; i < buildings.length; i++) {
    const st = buildings[i];
    if (
      Math.abs(x - st.pos[0]) <= st.w * 0.5 + margin &&
      Math.abs(z - st.pos[1]) <= st.h * 0.5 + margin
    ) {
      return st;
    }
  }
  return null;
}

function buildStreetscape(
  era: EraId,
  mapId: MapId,
  terrainFeatures: readonly TerrainFeature[],
  structures: readonly ArenaStructure[],
  trees: readonly ArenaTree[],
  streetlights: readonly ArenaStreetlight[],
  mats: StreetscapeMaterials,
): THREE.Group {
  const group = new THREE.Group();
  if (era === "medieval") {
    // Medieval Castle wilderness: lush oak/pine/cypress trees ONLY — ZERO modern asphalt roads, curbs, streetlights, or cars!
    let seed = 48271;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (const t of trees) {
      const tree = createTreeMesh(t.style, t.scale, mats);
      tree.position.set(t.pos[0], t.baseAlt - 1, t.pos[1]);
      tree.rotation.y = rand() * Math.PI * 2;
      group.add(tree);
    }
    const medStyles: TreeStyle[] = ["oak", "pine", "oak", "cypress"];
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2 + (rand() - 0.5) * 0.08;
      const dist = ARENA_RADIUS + 85 + (i % 4) * 165 + rand() * 70;
      const tx = Math.cos(a) * dist;
      const tz = Math.sin(a) * dist;
      const style = medStyles[i % medStyles.length];
      const tree = createTreeMesh(style, 0.9 + rand() * 0.65, mats);
      tree.position.set(tx, -1, tz);
      tree.rotation.y = rand() * Math.PI * 2;
      group.add(tree);
    }
    mergeGroupInPlace(group);
    return group;
  }
  const buildings = structures.filter((s) => s.kind === "building");
  const roadHalfW = 92; // 184u wide two-lane urban avenues
  const ringMidR = ARENA_RADIUS - 135;
  const ringHalfW = 92;

  const sampleRoadY = (x: number, z: number): number => {
    const bldg = pointInsideAnyBuilding(x, z, buildings, 10);
    if (bldg) return (bldg.baseAlt ?? 0) - 3.5;
    return sampleTerrainHeight(x, z, terrainFeatures, ARENA_RADIUS) + 1.4;
  };

  // Only draw urban cross-avenues on urban maps (never on Desert Dunes or Forest wilderness!)
  const isWilderness = mapId === "dunes" || mapId === "forest";
  const ewBlockedByBuilding = buildings.some(
    (b) => Math.abs(b.pos[1]) < roadHalfW + b.h * 0.5 + 10,
  );
  const nsBlockedByBuilding = buildings.some(
    (b) => Math.abs(b.pos[0]) < roadHalfW + b.w * 0.5 + 10,
  );
  const drawEW = !isWilderness && !ewBlockedByBuilding;
  const drawNS = !isWilderness && !nsBlockedByBuilding;

  // 1. East-West Main Avenue (terrain-conforming, only when clear of buildings)
  const ewLen = (ringMidR - ringHalfW + 10) * 2;
  if (drawEW) {
    const ewGeo = new THREE.PlaneGeometry(roadHalfW * 2, ewLen, 6, 72);
    ewGeo.rotateX(-Math.PI / 2);
    ewGeo.rotateY(Math.PI / 2);
    const ewPos = ewGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < ewPos.count; i++) {
      const x = ewPos.getX(i);
      const z = ewPos.getZ(i);
      ewPos.setY(i, sampleRoadY(x, z));
    }
    ewGeo.computeVertexNormals();
    const ewRoad = new THREE.Mesh(ewGeo, mats.asphaltMat);
    ewRoad.receiveShadow = true;
    group.add(ewRoad);
  }

  // 2. North-South Cross Avenue (terrain-conforming, only when clear of buildings)
  if (drawNS) {
    const nsGeo = new THREE.PlaneGeometry(roadHalfW * 2, ewLen, 6, 72);
    nsGeo.rotateX(-Math.PI / 2);
    const nsPos = nsGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < nsPos.count; i++) {
      const x = nsPos.getX(i);
      const z = nsPos.getZ(i);
      const inCross = drawEW && Math.abs(x) < roadHalfW && Math.abs(z) < roadHalfW;
      nsPos.setY(i, sampleRoadY(x, z) - (inCross ? 0.15 : 0));
    }
    nsGeo.computeVertexNormals();
    const nsRoad = new THREE.Mesh(nsGeo, mats.asphaltMat);
    nsRoad.receiveShadow = true;
    group.add(nsRoad);
  }

  // 3. Perimeter Ring Road around the operational zone
  const ringSegs = 96;
  const ringPositions: number[] = [];
  const ringUvs: number[] = [];
  const ringIndices: number[] = [];
  const rInner = ringMidR - ringHalfW;
  const rOuter = ringMidR + ringHalfW;
  for (let i = 0; i <= ringSegs; i++) {
    const a = (i / ringSegs) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const ix = ca * rInner;
    const iz = sa * rInner;
    const ox = ca * rOuter;
    const oz = sa * rOuter;
    ringPositions.push(ix, sampleRoadY(ix, iz) - 0.08, iz);
    ringPositions.push(ox, sampleRoadY(ox, oz) - 0.08, oz);
    ringUvs.push(0, i / ringSegs);
    ringUvs.push(1, i / ringSegs);
    if (i < ringSegs) {
      const base = i * 2;
      ringIndices.push(base, base + 1, base + 2);
      ringIndices.push(base + 1, base + 3, base + 2);
    }
  }
  const ringGeo = new THREE.BufferGeometry();
  ringGeo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(ringPositions, 3),
  );
  ringGeo.setAttribute("uv", new THREE.Float32BufferAttribute(ringUvs, 2));
  ringGeo.setIndex(ringIndices);
  ringGeo.computeVertexNormals();
  const ringRoad = new THREE.Mesh(ringGeo, mats.ringAsphaltMat);
  ringRoad.receiveShadow = true;
  group.add(ringRoad);

  // 4. Zebra Crosswalks around central intersection (only when both avenues intersect cleanly)
  if (drawEW && drawNS) {
    const cwOffsets: Array<[number, number, boolean]> = [
      [-roadHalfW - 22, 0, false],
      [roadHalfW + 22, 0, false],
      [0, -roadHalfW - 22, true],
      [0, roadHalfW + 22, true],
    ];
    for (const [cx, cz, isHoriz] of cwOffsets) {
      if (pointNearAnyStructure(cx, cz, structures, 26)) continue;
      for (let s = -64; s <= 64; s += 26) {
        const sx = isHoriz ? cx + s : cx;
        const sz = isHoriz ? cz : cz + s;
        const sy = sampleTerrainHeight(sx, sz, terrainFeatures, ARENA_RADIUS) + 1.85;
        const stripe = new THREE.Mesh(
          new THREE.BoxGeometry(isHoriz ? 12 : 34, 0.5, isHoriz ? 34 : 12),
          mats.crosswalkMat,
        );
        stripe.position.set(sx, sy, sz);
        group.add(stripe);
      }
    }
  }

  // 5. Raised Concrete Curbs along avenues & perimeter ring road
  const curbH = 6.5;
  const curbW = 14;
  const curbSegLen = 88;
  const curbGeo = new THREE.BoxGeometry(curbSegLen, curbH, curbW);

  const placeCurbSegment = (
    x: number,
    z: number,
    rotY: number,
    dxSample: number,
    dzSample: number,
  ) => {
    if (pointNearAnyStructure(x, z, structures, 18)) return;
    const h0 = sampleTerrainHeight(x - dxSample, z - dzSample, terrainFeatures, ARENA_RADIUS);
    const h1 = sampleTerrainHeight(x + dxSample, z + dzSample, terrainFeatures, ARENA_RADIUS);
    const y = (h0 + h1) * 0.5 + curbH * 0.32;
    const seg = new THREE.Mesh(curbGeo, mats.curbMat);
    seg.position.set(x, y, z);
    seg.rotation.y = rotY;
    seg.rotation.z = Math.atan2(h1 - h0, Math.hypot(dxSample * 2, dzSample * 2));
    seg.receiveShadow = true;
    seg.castShadow = true;
    group.add(seg);
  };

  // E-W & N-S avenue curbs (only for avenues that are drawn)
  const maxAve = rInner - 28;
  for (let p = -maxAve; p <= maxAve; p += curbSegLen + 2) {
    if (drawEW && drawNS && Math.abs(p) < roadHalfW + 42) continue;
    for (const side of [-1, 1]) {
      const offset = side * (roadHalfW + curbW * 0.5);
      if (drawEW) placeCurbSegment(p, offset, 0, curbSegLen * 0.45, 0);
      if (drawNS) placeCurbSegment(offset, p, Math.PI / 2, 0, -curbSegLen * 0.45);
    }
  }

  // Ring road inner & outer curbs
  const ringCurbCount = 72;
  for (let i = 0; i < ringCurbCount; i++) {
    const a = ((i + 0.5) / ringCurbCount) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const nearAveEntry =
      Math.abs(ca * rInner) < roadHalfW + 32 || Math.abs(sa * rInner) < roadHalfW + 32;
    const tangentX = -sa;
    const tangentZ = ca;
    const rotY = Math.atan2(-tangentZ, tangentX);

    if (!nearAveEntry) {
      const ix = ca * (rInner - curbW * 0.5);
      const iz = sa * (rInner - curbW * 0.5);
      placeCurbSegment(ix, iz, rotY, tangentX * 36, tangentZ * 36);
    }
    const ox = ca * (rOuter + curbW * 0.5);
    const oz = sa * (rOuter + curbW * 0.5);
    placeCurbSegment(ox, oz, rotY, tangentX * 36, tangentZ * 36);
  }

  // Deterministic PRNG seeded by mapId so props stay stable per map
  let seed = 918273;
  for (let i = 0; i < mapId.length; i++) {
    seed = (seed * 31 + mapId.charCodeAt(i)) >>> 0;
  }
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Helper: check if a spot is on road asphalt
  const onRoad = (x: number, z: number, pad = 18): boolean => {
    const r = Math.hypot(x, z);
    if (r >= rInner - pad && r <= rOuter + pad) return true;
    if (
      r < rInner &&
      ((drawNS && Math.abs(x) <= roadHalfW + pad) ||
        (drawEW && Math.abs(z) <= roadHalfW + pad))
    ) {
      return true;
    }
    return false;
  };

  // Helper: keep team spawn areas (West x≈-1350..1650 & East x≈1350..1650 near z≈0) clear of tall obstacles
  const nearSpawn = (x: number, z: number): boolean =>
    Math.abs(Math.abs(x) - 1450) < 280 && Math.abs(z) < 420;

  // 6. Streetlights (1-to-1 synced with sim.streetlights solid collision poles!)
  for (const pole of streetlights) {
    const lamp = createStreetlightMesh(mats);
    lamp.position.set(pole.pos[0], pole.baseAlt, pole.pos[1]);
    lamp.rotation.y = pole.rotY;
    group.add(lamp);
  }

  // 7. Parked Cars, SUVs, Vans, Military 6x6 Trucks & Main Battle Tanks along roads & staging bays
  const vehicleKinds: VehicleKind[] = ["sedan", "suv", "sedan", "van", "truck"];
  const placedProps: Array<[number, number, number]> = [];
  const tooCloseToProp = (x: number, z: number, minD: number) =>
    placedProps.some(([px, pz, pr]) => Math.hypot(x - px, z - pz) < minD + pr);

  const alignVehicleToSlope = (
    obj: THREE.Object3D,
    x: number,
    z: number,
    rotY: number,
    halfLen: number,
    halfW = 24,
  ) => {
    const fx = Math.cos(rotY);
    const fz = -Math.sin(rotY);
    const rx = -fz;
    const rz = fx;
    const hFL = sampleTerrainHeight(x + fx * halfLen - rx * halfW, z + fz * halfLen - rz * halfW, terrainFeatures, ARENA_RADIUS);
    const hFR = sampleTerrainHeight(x + fx * halfLen + rx * halfW, z + fz * halfLen + rz * halfW, terrainFeatures, ARENA_RADIUS);
    const hRL = sampleTerrainHeight(x - fx * halfLen - rx * halfW, z - fz * halfLen - rz * halfW, terrainFeatures, ARENA_RADIUS);
    const hRR = sampleTerrainHeight(x - fx * halfLen + rx * halfW, z - fz * halfLen + rz * halfW, terrainFeatures, ARENA_RADIUS);
    const hMid = sampleTerrainHeight(x, z, terrainFeatures, ARENA_RADIUS);
    const hFront = (hFL + hFR) * 0.5;
    const hBack = (hRL + hRR) * 0.5;
    const hRight = (hFR + hRR) * 0.5;
    const hLeft = (hFL + hRL) * 0.5;
    const avg4 = (hFL + hFR + hRL + hRR) * 0.25;
    // Lift slightly above any convex crest so tires never clip into uneven terrain
    const crestLift = Math.max(0, hMid - avg4);
    obj.position.set(x, avg4 + crestLift + 1.8, z);
    obj.rotation.order = "YXZ";
    obj.rotation.y = rotY;
    obj.rotation.z = Math.max(-0.35, Math.min(0.35, Math.atan2(hFront - hBack, halfLen * 2)));
    obj.rotation.x = Math.max(-0.28, Math.min(0.28, Math.atan2(hRight - hLeft, halfW * 2)));
  };

  // Place parked civilian Cars, SUVs & Vans along the perimeter ring road (live tanks & military trucks are brain-controlled!)
  const civilianKinds: VehicleKind[] = ["sedan", "suv", "sedan", "van"];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + 0.08 + rand() * 0.14;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    if (Math.abs(ca * ringMidR) < roadHalfW + 90 || Math.abs(sa * ringMidR) < roadHalfW + 90) {
      continue;
    }
    const laneR = i % 2 === 0 ? rOuter - 32 : rInner + 32;
    const vx = ca * laneR;
    const vz = sa * laneR;
    if (pointNearAnyStructure(vx, vz, structures, 65) || tooCloseToProp(vx, vz, 85)) {
      continue;
    }
    const kind = civilianKinds[Math.floor(rand() * civilianKinds.length)];
    const paintMat = mats.carPaintMats[Math.floor(rand() * mats.carPaintMats.length)];
    const car = createVehicleMesh(kind, paintMat, mats, 108, 50, 35);
    const rotY = Math.atan2(ca, -sa) + (i % 2 === 0 ? 0 : Math.PI);
    alignVehicleToSlope(car, vx, vz, rotY, 48);
    group.add(car);
    placedProps.push([vx, vz, 68]);
  }

  // 8. Inner arena trees (1-to-1 synced with sim.trees physics trunks!) + outer perimeter groves
  const mapTreeStyles: TreeStyle[] =
    mapId === "dunes"
      ? ["palm", "palm", "palm", "olive"]
      : mapId === "casbah"
        ? ["palm", "olive", "cypress"]
        : mapId === "forest"
          ? ["pine", "pine", "oak", "oak", "cypress"]
          : mapId === "city"
            ? ["oak", "cypress", "olive"]
            : ["palm", "oak", "cypress", "pine"];

  for (const t of trees) {
    const tree = createTreeMesh(t.style, t.scale, mats);
    tree.position.set(t.pos[0], t.baseAlt - 1, t.pos[1]);
    tree.rotation.y = rand() * Math.PI * 2;
    group.add(tree);
  }

  // Outer perimeter tree groves beyond the ring road (no shadow casting outside playable arena)
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2 + (rand() - 0.5) * 0.09;
    const dist = ARENA_RADIUS + 85 + (i % 4) * 165 + rand() * 70;
    const tx = Math.cos(a) * dist;
    const tz = Math.sin(a) * dist;
    const style = mapTreeStyles[i % mapTreeStyles.length];
    const tree = createTreeMesh(style, 1.0 + rand() * 0.6, mats);
    tree.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.castShadow = false;
    });
    tree.position.set(tx, -1.2, tz);
    tree.rotation.y = rand() * Math.PI * 2;
    group.add(tree);
  }

  // 9. Concrete Bollards & Street Benches near avenue sidewalks
  for (const [bx, bz, rot] of [
    [-roadHalfW - 36, -roadHalfW - 36, Math.PI / 4],
    [roadHalfW + 36, -roadHalfW - 36, -Math.PI / 4],
    [-roadHalfW - 36, roadHalfW + 36, (3 * Math.PI) / 4],
    [roadHalfW + 36, roadHalfW + 36, -(3 * Math.PI) / 4],
  ] as Array<[number, number, number]>) {
    if (!pointNearAnyStructure(bx, bz, structures, 22)) {
      const bol = createBollardMesh(mats);
      bol.position.set(bx, sampleTerrainHeight(bx, bz, terrainFeatures, ARENA_RADIUS), bz);
      group.add(bol);
    }
    const benchX = bx * 2.1;
    const benchZ = bz * 1.15;
    if (
      !onRoad(benchX, benchZ, 26) &&
      !pointNearAnyStructure(benchX, benchZ, structures, 38)
    ) {
      const bench = createBenchMesh(mats);
      bench.position.set(
        benchX,
        sampleTerrainHeight(benchX, benchZ, terrainFeatures, ARENA_RADIUS),
        benchZ,
      );
      bench.rotation.y = rot;
      group.add(bench);
    }
  }

  mergeGroupInPlace(group);
  return group;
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
  for (let i = 0; i < 44; i++) {
    const angle = (i / 44) * Math.PI * 2 + (i % 3) * 0.08;
    const dist = ARENA_RADIUS + 90 + (i % 5) * 160;
    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist;
    if (i % 2 === 0) {
      const bush = new THREE.Mesh(
        new THREE.DodecahedronGeometry(14 + (i % 4) * 6, 1),
        bushMat,
      );
      bush.scale.set(1.2, 0.7, 1.1);
      bush.position.set(x, 6, z);
      group.add(bush);
    } else {
      const rock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(12 + (i % 3) * 7, 0),
        rockMat,
      );
      rock.scale.set(1.3, 0.65, 1.0);
      rock.position.set(x, 4, z);
      group.add(rock);
    }
  }
  mergeGroupInPlace(group);
  return group;
}

function buildCompoundMeshes(
  structures: ArenaStructure[],
  mats: CompoundMaterials,
  streetMats: StreetscapeMaterials,
): THREE.Group {
  const group = new THREE.Group();

  structures.forEach((st, idx) => {
    const baseY0 = st.baseAlt ?? 0;

    // Collapsed building, blown-up civilian car, or demolished wall!
    if (st.collapsed) {
      const lowerN = st.name.toLowerCase();
      if (lowerN.startsWith("asteroid")) {
        // Shattered floating 3D asteroid fragments in Space 3D (NO flat concrete slab!)
        const shardMat = new THREE.MeshStandardMaterial({
          color: 0x4b4a54,
          roughness: 0.94,
          flatShading: true,
        });
        for (let s = 0; s < 4; s++) {
          const ang = (s / 4) * Math.PI * 2 + idx * 0.9;
          const shard = new THREE.Mesh(
            new THREE.DodecahedronGeometry(18 + (s % 2) * 10, 0),
            shardMat,
          );
          shard.position.set(
            st.pos[0] + Math.cos(ang) * 48,
            baseY0 + st.height * 0.5 + (s - 1.5) * 26,
            st.pos[1] + Math.sin(ang) * 48,
          );
          shard.rotation.set(s * 0.8, ang, s * 0.5);
          group.add(shard);
        }
        return;
      }
      const isCarWreck =
        st.kind === "crate" &&
        (lowerN.includes("car") || lowerN.includes("van") || lowerN.includes("truck"));
      if (isCarWreck) {
        const horiz = st.w >= st.h;
        const vLen = horiz ? st.w : st.h;
        const vWid = horiz ? st.h : st.w;
        const wreck = createVehicleMesh("sedan", streetMats.tankDarkMat, streetMats, vLen, vWid, 24);
        wreck.position.set(st.pos[0], baseY0 - 2.5, st.pos[1]);
        wreck.rotation.set(0.14, horiz ? 0.12 : Math.PI / 2 + 0.12, -0.16);
        group.add(wreck);
        return;
      }
      const pileW = st.w * 0.96;
      const pileH = st.h * 0.96;
      const mound = new THREE.Mesh(
        new THREE.BoxGeometry(pileW, 12, pileH),
        mats.wallMat,
      );
      mound.position.set(st.pos[0], baseY0 + 3, st.pos[1]);
      mound.receiveShadow = true;
      group.add(mound);

      const slabCount = st.kind === "building" ? 7 : 3;
      for (let s = 0; s < slabCount; s++) {
        const ang = (s / slabCount) * Math.PI * 2 + idx * 0.7;
        const rad = Math.min(pileW, pileH) * (0.14 + (s % 3) * 0.11);
        const sw = 18 + (s % 3) * 14;
        const sh = 6 + (s % 2) * 5;
        const sd = 14 + ((s + 1) % 3) * 12;
        const slab = new THREE.Mesh(
          new THREE.BoxGeometry(sw, sh, sd),
          s % 2 === 0 ? mats.wallMat : mats.interiorFloorMat,
        );
        slab.position.set(
          st.pos[0] + Math.cos(ang) * rad,
          baseY0 + 9 + (s % 3) * 3.5,
          st.pos[1] + Math.sin(ang) * rad,
        );
        slab.rotation.set(
          ((s % 3) - 1) * 0.28,
          ang,
          (((s + 1) % 3) - 1) * 0.24,
        );
        slab.castShadow = true;
        slab.receiveShadow = true;
        group.add(slab);
      }
      return;
    }

    if (st.kind !== "building") {
      // Floating jagged 3D space asteroids in Space 3D era!
      const lowerName = st.name.toLowerCase();
      if (lowerName.startsWith("asteroid")) {
        const astMat = new THREE.MeshStandardMaterial({
          color: idx % 2 === 0 ? 0x5c5b63 : 0x4b4a54,
          roughness: 0.92,
          metalness: 0.14,
          flatShading: true,
        });
        const astMesh = new THREE.Mesh(
          new THREE.DodecahedronGeometry(st.w * 0.52, 1),
          astMat,
        );
        astMesh.position.set(st.pos[0], baseY0 + st.height * 0.5, st.pos[1]);
        astMesh.scale.set(1.08, 0.86 + (idx % 3) * 0.12, 0.94);
        astMesh.rotation.set(idx * 0.7, idx * 1.1, idx * 0.4);
        group.add(astMesh);
        return;
      }

      // Render named tactical cover vehicles (Long A Car, B Van, A Site Truck, Banana Car, etc.) as actual 3D vehicles!
      if (
        st.kind === "crate" &&
        (lowerName.includes("car") ||
          lowerName.includes("van") ||
          lowerName.includes("truck"))
      ) {
        const kind: VehicleKind = lowerName.includes("truck")
          ? "truck"
          : lowerName.includes("van")
            ? "van"
            : idx % 2 === 0
              ? "sedan"
              : "suv";
        const horiz = st.w >= st.h;
        const vLen = horiz ? st.w : st.h;
        const vWid = horiz ? st.h : st.w;
        const paintMat = streetMats.carPaintMats[idx % streetMats.carPaintMats.length];
        const car = createVehicleMesh(kind, paintMat, streetMats, vLen, vWid, st.height + 4);
        car.position.set(st.pos[0], baseY0 + 1.5, st.pos[1]);
        if (!horiz) car.rotation.y = Math.PI / 2;
        group.add(car);
        return;
      }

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

      // Add crenellated castle stone battlements along Medieval curtain walls!
      if (st.kind === "wall" && lowerName.includes("wall")) {
        const horizWall = st.w >= st.h;
        const span = horizWall ? st.w : st.h;
        const count = Math.max(2, Math.floor(span / 42));
        for (let m = 0; m < count; m++) {
          const offset = -span * 0.5 + (m + 0.5) * (span / count);
          const merlon = new THREE.Mesh(
            new THREE.BoxGeometry(horizWall ? 20 : st.w + 2, 12, horizWall ? st.h + 2 : 20),
            mats.wallMat,
          );
          merlon.position.set(
            st.pos[0] + (horizWall ? offset : 0),
            baseY0 + st.height + 6,
            st.pos[1] + (horizWall ? 0 : offset),
          );
          merlon.castShadow = true;
          group.add(merlon);
        }
      }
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

        const isCastleTower =
          st.name.includes("Keep") || st.name.includes("Bastion");
        if (isCastleTower) {
          // Crenellated medieval stone battlements around the castle keep & bastion tower parapets!
          const stepX = Math.max(3, Math.floor(st.w / 46));
          for (let m = 0; m < stepX; m++) {
            const ox = -st.w * 0.5 + (m + 0.5) * (st.w / stepX);
            for (const sz of [-1, 1]) {
              const merlon = new THREE.Mesh(
                new THREE.BoxGeometry(20, 11, t + 2),
                mats.parapetMat,
              );
              merlon.position.set(cx + ox, baseY + pH + 5.5, cy + sz * (st.h * 0.5 - t * 0.5));
              merlon.castShadow = true;
              group.add(merlon);
            }
          }
          const stepZ = Math.max(3, Math.floor(st.h / 46));
          for (let m = 0; m < stepZ; m++) {
            const oz = -st.h * 0.5 + (m + 0.5) * (st.h / stepZ);
            for (const sx of [-1, 1]) {
              const merlon = new THREE.Mesh(
                new THREE.BoxGeometry(t + 2, 11, 20),
                mats.parapetMat,
              );
              merlon.position.set(cx + sx * (st.w * 0.5 - t * 0.5), baseY + pH + 5.5, cy + oz);
              merlon.castShadow = true;
              group.add(merlon);
            }
          }
        } else {
          // Rooftop HVAC + comms mast tucked near edge (Modern buildings only!)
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

          // Parabolic satellite dish & twin cooling fan housings on taller rooftops
          if (floors >= 3 || idx % 2 === 0) {
            const dishBase = new THREE.Mesh(
              new THREE.CylinderGeometry(4.5, 6.5, 10, 8),
              mats.railMat,
            );
            dishBase.position.set(cx - st.w * 0.28, baseY + 5, cy + st.h * 0.24);
            group.add(dishBase);

            const dish = new THREE.Mesh(
              new THREE.SphereGeometry(14, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.42),
              mats.stairMat,
            );
            dish.position.set(cx - st.w * 0.28, baseY + 15, cy + st.h * 0.24);
            dish.rotation.x = 0.72;
            dish.rotation.z = -0.35;
            dish.castShadow = true;
            group.add(dish);
          }

          for (const fOff of [-10, 10]) {
            const fanRim = new THREE.Mesh(
              new THREE.CylinderGeometry(6.5, 6.5, 4.5, 10),
              mats.railMat,
            );
            fanRim.position.set(cx + fOff, baseY + 15.5, cy - st.h / 2 + 28);
            group.add(fanRim);
          }
        }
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

  mergeGroupInPlace(group);
  return group;
}

function createKnightMesh(teamColor: number): {
  group: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  weaponGroup: THREE.Group;
} {
  const g = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({ color: 0xaab4c2, roughness: 0.28, metalness: 0.84 });
  const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x3a414d, roughness: 0.45, metalness: 0.72 });
  const tabardMat = new THREE.MeshStandardMaterial({ color: teamColor, roughness: 0.62, metalness: 0.12 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.3, metalness: 0.85 });
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.16, metalness: 0.94 });

  // Articulated armored legs (thigh + bending knee joint + greaves + sabatons)
  const makeLeg = (side: number) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(side * 3.4, 14.5, 0);
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.5, 7.2, 8), steelMat);
    thigh.position.set(0, -3.5, 0);
    legPivot.add(thigh);
    mergeGroupInPlace(legPivot);

    const knee = new THREE.Group();
    knee.name = "knee";
    knee.position.set(0, -7.2, 0);
    const kneeCap = new THREE.Mesh(new THREE.SphereGeometry(2.6, 8, 6), goldMat);
    kneeCap.position.set(0, 0, 0.8);
    knee.add(kneeCap);
    const greave = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.0, 7.2, 8), steelMat);
    greave.position.set(0, -3.6, 0);
    knee.add(greave);
    const sabaton = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.4, 6.2), darkSteelMat);
    sabaton.position.set(0, -6.4, 1.4);
    knee.add(sabaton);
    mergeGroupInPlace(knee);

    legPivot.add(knee);
    return legPivot;
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // Sculpted plate torso, surcoat skirt, brass belt & layered pauldrons
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(6.0, 4.9, 13.5, 10), tabardMat);
  torso.position.set(0, 21.0, 0);
  g.add(torso);
  const breastplate = new THREE.Mesh(new THREE.BoxGeometry(9.6, 8.8, 6.4), steelMat);
  breastplate.position.set(0, 22.5, 0.4);
  g.add(breastplate);
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(5.3, 5.4, 2.2, 10), goldMat);
  belt.position.set(0, 15.8, 0);
  g.add(belt);
  for (const s of [-1, 1]) {
    const pauldron = new THREE.Mesh(new THREE.SphereGeometry(3.8, 8, 6), steelMat);
    pauldron.scale.set(1.15, 0.95, 1.1);
    pauldron.position.set(s * 7.2, 26.2, 0);
    g.add(pauldron);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.0, 5.2), goldMat);
    trim.position.set(s * 7.2, 24.4, 0);
    g.add(trim);
  }
  // Great helm + brass cross visor + flowing crest plume
  const helm = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.6, 8.2, 10), steelMat);
  helm.position.set(0, 31.8, 0);
  g.add(helm);
  const helmCrown = new THREE.Mesh(new THREE.SphereGeometry(4.4, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.5), steelMat);
  helmCrown.position.set(0, 35.8, 0);
  g.add(helmCrown);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(6.2, 1.3, 1.4), darkSteelMat);
  visor.position.set(0, 32.2, 4.3);
  g.add(visor);
  const helmCross = new THREE.Mesh(new THREE.BoxGeometry(1.4, 6.4, 1.2), goldMat);
  helmCross.position.set(0, 32.0, 4.4);
  g.add(helmCross);
  const plume = new THREE.Mesh(new THREE.BoxGeometry(1.8, 6.2, 9.5), tabardMat);
  plume.position.set(0, 38.2, -1.5);
  plume.rotation.x = -0.25;
  g.add(plume);

  // Heraldic kite shield on left arm with gold trim & cross
  const shield = new THREE.Mesh(new THREE.BoxGeometry(2.2, 17.5, 11.5), tabardMat);
  shield.position.set(-8.2, 20.5, 3.8);
  shield.rotation.y = 0.28;
  g.add(shield);
  const shieldCrossV = new THREE.Mesh(new THREE.BoxGeometry(2.5, 15.0, 2.0), goldMat);
  shieldCrossV.position.set(-8.4, 20.5, 4.0);
  shieldCrossV.rotation.y = 0.28;
  g.add(shieldCrossV);
  const shieldCrossH = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.0, 9.5), goldMat);
  shieldCrossH.position.set(-8.4, 22.0, 4.0);
  shieldCrossH.rotation.y = 0.28;
  g.add(shieldCrossH);

  mergeGroupInPlace(g);

  // Articulated sword arm + steel broadsword (pivots at right shoulder for slash animation!)
  const weaponGroup = new THREE.Group();
  weaponGroup.position.set(7.6, 25.0, 0.8);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 1.8, 10.5, 7), steelMat);
  arm.rotation.x = Math.PI * 0.35;
  arm.position.set(0, -3.0, 4.2);
  weaponGroup.add(arm);
  const hilt = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 5.2, 6), darkSteelMat);
  hilt.rotation.x = Math.PI / 2;
  hilt.position.set(0, -4.6, 8.2);
  weaponGroup.add(hilt);
  const pommel = new THREE.Mesh(new THREE.SphereGeometry(1.5, 6, 5), goldMat);
  pommel.position.set(0, -4.6, 5.2);
  weaponGroup.add(pommel);
  const guard = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.8, 1.8), goldMat);
  guard.position.set(0, -4.6, 10.8);
  weaponGroup.add(guard);
  const blade = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.1, 24), bladeMat);
  blade.position.set(0, -4.6, 23.0);
  weaponGroup.add(blade);
  mergeGroupInPlace(weaponGroup);

  g.add(leftLeg);
  g.add(rightLeg);
  g.add(weaponGroup);
  return { group: g, leftLeg, rightLeg, weaponGroup };
}

function createArcherMesh(teamColor: number): {
  group: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  weaponGroup: THREE.Group;
} {
  const g = new THREE.Group();
  const cloakMat = new THREE.MeshStandardMaterial({ color: teamColor, roughness: 0.78 });
  const leatherMat = new THREE.MeshStandardMaterial({ color: 0x5c3d24, roughness: 0.86 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xd8a882, roughness: 0.75 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x926032, roughness: 0.72 });
  const stringMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });
  const featherMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });

  const makeLeg = (side: number) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(side * 2.9, 14.0, 0);
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.0, 6.8, 7), leatherMat);
    thigh.position.set(0, -3.4, 0);
    legPivot.add(thigh);
    mergeGroupInPlace(legPivot);

    const knee = new THREE.Group();
    knee.name = "knee";
    knee.position.set(0, -6.8, 0);
    const shin = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 1.7, 6.6, 7), leatherMat);
    shin.position.set(0, -3.3, 0);
    knee.add(shin);
    const boot = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.4, 5.4), leatherMat);
    boot.position.set(0, -6.2, 1.2);
    knee.add(boot);
    mergeGroupInPlace(knee);

    legPivot.add(knee);
    return legPivot;
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  // Belted ranger tunic + flowing shoulder cape + hood & face
  const tunic = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 5.8, 14.0, 9), cloakMat);
  tunic.position.set(0, 20.5, 0);
  g.add(tunic);
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(5.1, 5.2, 2.0, 8), leatherMat);
  belt.position.set(0, 16.5, 0);
  g.add(belt);
  const cape = new THREE.Mesh(new THREE.BoxGeometry(10.5, 16.5, 2.2), cloakMat);
  cape.position.set(0, 19.5, -4.4);
  cape.rotation.x = 0.16;
  g.add(cape);
  const face = new THREE.Mesh(new THREE.SphereGeometry(3.4, 8, 6), skinMat);
  face.position.set(0, 29.8, 0.8);
  g.add(face);
  const hood = new THREE.Mesh(new THREE.ConeGeometry(4.8, 8.5, 9), cloakMat);
  hood.position.set(0, 32.0, -0.4);
  hood.rotation.x = -0.18;
  g.add(hood);
  // Leather quiver packed with feathered arrows on the back
  const quiver = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 1.8, 12.0, 7), leatherMat);
  quiver.position.set(-2.8, 23.0, -5.6);
  quiver.rotation.z = 0.34;
  g.add(quiver);
  for (let f = -1; f <= 1; f++) {
    const fletch = new THREE.Mesh(new THREE.BoxGeometry(1.1, 3.2, 1.1), featherMat);
    fletch.position.set(-4.6 + f * 1.1, 29.5, -5.6 + f * 0.4);
    fletch.rotation.z = 0.34;
    g.add(fletch);
  }
  mergeGroupInPlace(g);

  // Articulated laminated longbow + bowstring + nocked arrow (animates draw & release!)
  const weaponGroup = new THREE.Group();
  weaponGroup.position.set(4.6, 22.5, 4.5);
  const bowMid = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 7.5, 6), woodMat);
  bowMid.position.set(0, 0, 5.2);
  weaponGroup.add(bowMid);
  const bowTop = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.9, 12.5, 6), woodMat);
  bowTop.position.set(0, 9.2, 3.0);
  bowTop.rotation.x = 0.38;
  weaponGroup.add(bowTop);
  const bowBot = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.65, 12.5, 6), woodMat);
  bowBot.position.set(0, -9.2, 3.0);
  bowBot.rotation.x = -0.38;
  weaponGroup.add(bowBot);
  const bowStr = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 28, 4), stringMat);
  bowStr.position.set(0, 0, 0.2);
  weaponGroup.add(bowStr);
  const arrow = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 19, 5), woodMat);
  arrow.rotation.x = Math.PI / 2;
  arrow.position.set(0, 0.5, 7.5);
  weaponGroup.add(arrow);
  mergeGroupInPlace(weaponGroup);

  g.add(leftLeg);
  g.add(rightLeg);
  g.add(weaponGroup);
  return { group: g, leftLeg, rightLeg, weaponGroup };
}

function createCavalryMesh(teamColor: number): {
  group: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  weaponGroup: THREE.Group;
} {
  const g = new THREE.Group();
  const horseMat = new THREE.MeshStandardMaterial({ color: 0x5c361e, roughness: 0.82 });
  const maneMat = new THREE.MeshStandardMaterial({ color: 0x1e1612, roughness: 0.9 });
  const armorMat = new THREE.MeshStandardMaterial({ color: 0xb0bac8, roughness: 0.28, metalness: 0.82 });
  const clothMat = new THREE.MeshStandardMaterial({ color: teamColor, roughness: 0.6 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.3, metalness: 0.85 });
  const lanceMat = new THREE.MeshStandardMaterial({ color: 0x9c7042, roughness: 0.68 });

  // Sculpted warhorse aligned along +X (vehicle heading convention)
  const body = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9.0, 44, 10), horseMat);
  body.rotation.z = Math.PI / 2;
  body.position.set(0, 23, 0);
  g.add(body);
  const barding = new THREE.Mesh(new THREE.BoxGeometry(38, 17, 19.5), clothMat);
  barding.position.set(0, 21.5, 0);
  g.add(barding);
  const bardingTrim = new THREE.Mesh(new THREE.BoxGeometry(39, 2.2, 20.2), goldMat);
  bardingTrim.position.set(0, 14.0, 0);
  g.add(bardingTrim);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 6.8, 18, 8), horseMat);
  neck.position.set(21, 32, 0);
  neck.rotation.z = -0.48;
  g.add(neck);
  const mane = new THREE.Mesh(new THREE.BoxGeometry(5, 16, 2.5), maneMat);
  mane.position.set(17, 34, 0);
  mane.rotation.z = -0.48;
  g.add(mane);
  const head = new THREE.Mesh(new THREE.BoxGeometry(14.5, 7.8, 7.6), horseMat);
  head.position.set(29, 38, 0);
  head.rotation.z = -0.28;
  g.add(head);
  const chanfron = new THREE.Mesh(new THREE.BoxGeometry(11.5, 2.2, 6.4), armorMat);
  chanfron.position.set(30, 41.5, 0);
  chanfron.rotation.z = -0.28;
  g.add(chanfron);
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 2.4, 15, 6), maneMat);
  tail.position.set(-24, 19, 0);
  tail.rotation.z = 0.38;
  g.add(tail);
  // Armored knight rider + tilted jousting shield + plumed helm
  const rider = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 4.6, 15, 8), armorMat);
  rider.position.set(-1, 37.5, 0);
  g.add(rider);
  const helm = new THREE.Mesh(new THREE.CylinderGeometry(4.0, 4.2, 7.2, 8), armorMat);
  helm.position.set(-1, 48.0, 0);
  g.add(helm);
  const plume = new THREE.Mesh(new THREE.BoxGeometry(8.5, 5.2, 1.8), clothMat);
  plume.position.set(-4, 53.2, 0);
  g.add(plume);
  const shield = new THREE.Mesh(new THREE.BoxGeometry(10.5, 13.5, 2.0), clothMat);
  shield.position.set(2, 37.5, -8.5);
  shield.rotation.y = 0.2;
  g.add(shield);
  mergeGroupInPlace(g);

  // Articulated front & hind horse leg pairs for realistic galloping stride!
  const makeHorseLegPair = (xPivot: number) => {
    const pair = new THREE.Group();
    pair.position.set(xPivot, 17.5, 0);
    for (const sz of [-6.0, 6.0]) {
      const upper = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 1.9, 9.5, 7), horseMat);
      upper.position.set(0, -4.6, sz);
      pair.add(upper);
      const lower = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.5, 8.2, 6), horseMat);
      lower.position.set(0.6, -12.8, sz);
      pair.add(lower);
      const hoof = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 2.1, 2.6, 6), maneMat);
      hoof.position.set(0.8, -16.8, sz);
      pair.add(hoof);
    }
    mergeGroupInPlace(pair);
    return pair;
  };
  const frontLegs = makeHorseLegPair(15);
  const hindLegs = makeHorseLegPair(-15);

  // Articulated couched steel-tipped lance + fluttering team pennant (thrusts on melee strike!)
  const weaponGroup = new THREE.Group();
  weaponGroup.position.set(2, 36.5, 8.5);
  const lance = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.8, 66, 7), lanceMat);
  lance.rotation.z = -Math.PI / 2;
  lance.position.set(24, 0, 0);
  weaponGroup.add(lance);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(1.9, 10, 6), armorMat);
  tip.rotation.z = -Math.PI / 2;
  tip.position.set(61, 0, 0);
  weaponGroup.add(tip);
  const pennant = new THREE.Mesh(new THREE.BoxGeometry(15, 6.2, 0.9), clothMat);
  pennant.position.set(46, 3.8, 0);
  weaponGroup.add(pennant);
  mergeGroupInPlace(weaponGroup);

  g.add(frontLegs);
  g.add(hindLegs);
  g.add(weaponGroup);
  return { group: g, leftLeg: frontLegs, rightLeg: hindLegs, weaponGroup };
}

function createCatapultMesh(teamColor: number): {
  group: THREE.Group;
  turret: THREE.Group;
  weaponGroup: THREE.Group;
} {
  const group = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.88 });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x4a2e16, roughness: 0.92 });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x333942, roughness: 0.45, metalness: 0.78 });
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0xc2a678, roughness: 0.95 });
  const bannerMat = new THREE.MeshStandardMaterial({ color: teamColor, roughness: 0.65 });
  const fireMat = new THREE.MeshBasicMaterial({ color: 0xff6b1a });

  // Reinforced timber siege chassis + spoked iron-rimmed wheels
  const base = new THREE.Mesh(new THREE.BoxGeometry(84, 13, 52), woodMat);
  base.position.set(0, 16, 0);
  group.add(base);
  for (const sz of [-22, 22]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(90, 8, 7), darkWoodMat);
    rail.position.set(0, 21, sz);
    group.add(rail);
  }
  for (const sx of [-30, 30]) {
    for (const sz of [-29, 29]) {
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(14.5, 14.5, 6.5, 14), ironMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(sx, 14.5, sz);
      group.add(rim);
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(12.2, 12.2, 7.0, 12), woodMat);
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(sx, 14.5, sz);
      group.add(wheel);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 8.2, 8), ironMat);
      hub.rotation.x = Math.PI / 2;
      hub.position.set(sx, 14.5, sz);
      group.add(hub);
    }
  }
  mergeGroupInPlace(group);

  const turret = new THREE.Group();
  turret.position.set(0, 22, 0);
  for (const sz of [-19, 19]) {
    const upright = new THREE.Mesh(new THREE.BoxGeometry(11, 38, 7), woodMat);
    upright.position.set(10, 19, sz);
    turret.add(upright);
    const brace = new THREE.Mesh(new THREE.BoxGeometry(30, 6, 6), darkWoodMat);
    brace.position.set(-4, 15, sz);
    brace.rotation.z = 0.72;
    turret.add(brace);
  }
  const crossbar = new THREE.Mesh(new THREE.BoxGeometry(12, 8, 46), darkWoodMat);
  crossbar.position.set(10, 36, 0);
  turret.add(crossbar);
  const torsionCoil = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 6.5, 36, 10), ropeMat);
  torsionCoil.rotation.x = Math.PI / 2;
  torsionCoil.position.set(14, 7, 0);
  turret.add(torsionCoil);
  const banner = new THREE.Mesh(new THREE.BoxGeometry(16, 12, 1.6), bannerMat);
  banner.position.set(10, 44, 21);
  turret.add(banner);
  mergeGroupInPlace(turret);

  // Articulated throwing arm + flaming boulder sling cup (whips forward on launch!)
  const weaponGroup = new THREE.Group();
  weaponGroup.position.set(14, 7, 0);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(64, 5.5, 5.5), woodMat);
  arm.position.set(-28, 16, 0);
  arm.rotation.z = -0.45;
  weaponGroup.add(arm);
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 5.5, 7, 8), ironMat);
  cup.position.set(-54, 29, 0);
  weaponGroup.add(cup);
  const boulder = new THREE.Mesh(new THREE.DodecahedronGeometry(9.2, 0), fireMat);
  boulder.position.set(-54, 34, 0);
  weaponGroup.add(boulder);
  mergeGroupInPlace(weaponGroup);

  turret.add(weaponGroup);
  group.add(turret);
  return { group, turret, weaponGroup };
}

function createHawkMesh(teamColor: number): {
  group: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
} {
  const g = new THREE.Group();
  const featherMat = new THREE.MeshStandardMaterial({ color: 0x4e3520, roughness: 0.82 });
  const tipMat = new THREE.MeshStandardMaterial({ color: teamColor, roughness: 0.45 });
  const beakMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 });

  const body = new THREE.Mesh(new THREE.ConeGeometry(4.5, 24, 7), featherMat);
  body.rotation.x = Math.PI / 2;
  g.add(body);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(1.6, 5.5, 5), beakMat);
  beak.rotation.x = Math.PI / 2;
  beak.position.set(0, -0.5, 13.5);
  g.add(beak);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(10, 1.2, 8), tipMat);
  tail.position.set(0, 0.5, -13);
  g.add(tail);
  mergeGroupInPlace(g);

  const makeWing = (side: number) => {
    const w = new THREE.Group();
    w.position.set(side * 3.5, 1.0, 1.0);
    const inner = new THREE.Mesh(new THREE.BoxGeometry(18, 1.5, 10), featherMat);
    inner.position.set(side * 9, 0.5, -1);
    inner.rotation.y = side * -0.18;
    w.add(inner);
    const outer = new THREE.Mesh(new THREE.BoxGeometry(12, 1.3, 7), tipMat);
    outer.position.set(side * 22, 1.2, -3.5);
    outer.rotation.y = side * -0.34;
    w.add(outer);
    mergeGroupInPlace(w);
    return w;
  };
  const leftLeg = makeWing(-1);
  const rightLeg = makeWing(1);
  g.add(leftLeg);
  g.add(rightLeg);
  return { group: g, leftLeg, rightLeg };
}

function createSpaceFighterMesh(teamColor: number): THREE.Group {
  const g = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.25, metalness: 0.82 });
  const darkHullMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.35, metalness: 0.78 });
  const accentMat = new THREE.MeshStandardMaterial({ color: teamColor, roughness: 0.32, metalness: 0.45 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.08, metalness: 0.92, emissive: 0x0369a1, emissiveIntensity: 0.35 });
  const glowMat = new THREE.MeshBasicMaterial({ color: teamColor });

  // Sculpted interceptor fuselage + armored spine
  const nose = new THREE.Mesh(new THREE.ConeGeometry(7.2, 46, 6), hullMat);
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, 0, 6);
  g.add(nose);
  const spine = new THREE.Mesh(new THREE.BoxGeometry(8.5, 5.2, 26), darkHullMat);
  spine.position.set(0, 1.5, -6);
  g.add(spine);
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(5.8, 4.6, 15), glassMat);
  canopy.position.set(0, 4.6, 3);
  g.add(canopy);
  // Swept delta wings + vertical tail fins + wingtip laser cannons + glowing twin ion thrusters
  for (const s of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(30, 2.0, 16), accentMat);
    wing.position.set(s * 15, -0.5, -6);
    wing.rotation.y = s * -0.44;
    g.add(wing);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(1.8, 10.5, 11), hullMat);
    fin.position.set(s * 12, 5.0, -13);
    fin.rotation.z = s * -0.22;
    g.add(fin);
    const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 18, 6), darkHullMat);
    cannon.rotation.x = Math.PI / 2;
    cannon.position.set(s * 24, -0.5, 2);
    g.add(cannon);
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.8, 7, 8), darkHullMat);
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(s * 5.6, 0, -19);
    g.add(nozzle);
    const thruster = new THREE.Mesh(new THREE.ConeGeometry(2.8, 12, 8), glowMat);
    thruster.rotation.x = -Math.PI / 2;
    thruster.position.set(s * 5.6, 0, -27);
    g.add(thruster);
  }
  mergeGroupInPlace(g);
  return g;
}

function createSpaceBomberMesh(teamColor: number): THREE.Group {
  const g = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.35, metalness: 0.82 });
  const accentMat = new THREE.MeshStandardMaterial({ color: teamColor, roughness: 0.32, metalness: 0.5 });
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xff6b1a });
  const glowMat = new THREE.MeshBasicMaterial({ color: teamColor });

  for (const s of [-1, 1]) {
    const pod = new THREE.Mesh(new THREE.BoxGeometry(9.5, 8.2, 34), hullMat);
    pod.position.set(s * 12.5, 0, 0);
    g.add(pod);
    const wingTip = new THREE.Mesh(new THREE.BoxGeometry(14, 2.2, 12), accentMat);
    wingTip.position.set(s * 23, 0, -5);
    wingTip.rotation.z = s * -0.25;
    g.add(wingTip);
    const eng = new THREE.Mesh(new THREE.ConeGeometry(3.2, 11, 8), glowMat);
    eng.rotation.x = -Math.PI / 2;
    eng.position.set(s * 12.5, 0, -22);
    g.add(eng);
  }
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(24, 5.0, 15), accentMat);
  bridge.position.set(0, 1.0, -2);
  g.add(bridge);
  const core = new THREE.Mesh(new THREE.SphereGeometry(6.5, 10, 8), coreMat);
  core.position.set(0, 0.5, 7);
  g.add(core);

  mergeGroupInPlace(g);
  return g;
}

function createSpaceCruiserMesh(teamColor: number): { group: THREE.Group; turret: THREE.Group } {
  const group = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.32, metalness: 0.84 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.8 });
  const accentMat = new THREE.MeshStandardMaterial({ color: teamColor, roughness: 0.35, metalness: 0.5 });
  const glowMat = new THREE.MeshBasicMaterial({ color: teamColor });
  const windowMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });

  // Multi-tiered capital warship hull aligned along +X (tank heading convention)
  const mainHull = new THREE.Mesh(new THREE.BoxGeometry(165, 28, 60), hullMat);
  group.add(mainHull);
  const upperDeck = new THREE.Mesh(new THREE.BoxGeometry(118, 14, 42), darkMat);
  upperDeck.position.set(-10, 18, 0);
  group.add(upperDeck);
  const prow = new THREE.Mesh(new THREE.ConeGeometry(36, 72, 4), hullMat);
  prow.rotation.z = -Math.PI / 2;
  prow.rotation.x = Math.PI / 4;
  prow.position.set(112, 0, 0);
  group.add(prow);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(128, 30, 16), accentMat);
  stripe.position.set(12, 0.5, 0);
  group.add(stripe);
  // Glowing flank viewport strips & recessed hangar bays
  for (const sz of [-30.5, 30.5]) {
    const winStrip = new THREE.Mesh(new THREE.BoxGeometry(92, 3.2, 1.2), windowMat);
    winStrip.position.set(10, 4, sz);
    group.add(winStrip);
    const sideFin = new THREE.Mesh(new THREE.BoxGeometry(62, 6, 18), darkMat);
    sideFin.position.set(-28, -4, sz * 1.18);
    group.add(sideFin);
  }
  // Tiered command bridge tower + sensor mast
  const bridgeBase = new THREE.Mesh(new THREE.BoxGeometry(36, 22, 30), hullMat);
  bridgeBase.position.set(-46, 30, 0);
  group.add(bridgeBase);
  const bridgeTop = new THREE.Mesh(new THREE.BoxGeometry(20, 12, 42), accentMat);
  bridgeTop.position.set(-46, 44, 0);
  group.add(bridgeTop);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 2.5, 22, 6), darkMat);
  mast.position.set(-46, 58, 0);
  group.add(mast);
  // 5-nozzle main ion engine bank with glowing exhaust cones
  for (const sz of [-22, -11, 0, 11, 22]) {
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 8.0, 14, 8), darkMat);
    nozzle.rotation.z = Math.PI / 2;
    nozzle.position.set(-86, 0, sz);
    group.add(nozzle);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(6.0, 26, 8), glowMat);
    flame.rotation.z = Math.PI / 2;
    flame.position.set(-104, 0, sz);
    group.add(flame);
  }

  // Rotating twin-barrel dorsal plasma cannon turret
  const turret = new THREE.Group();
  turret.position.set(22, 26, 0);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(18, 20, 14, 10), accentMat);
  turret.add(base);
  for (const sz of [-5.5, 5.5]) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.4, 72, 8), hullMat);
    barrel.rotation.z = -Math.PI / 2;
    barrel.position.set(38, 2, sz);
    turret.add(barrel);
    const muzzleGlow = new THREE.Mesh(new THREE.SphereGeometry(3.4, 6, 6), glowMat);
    muzzleGlow.position.set(74, 2, sz);
    turret.add(muzzleGlow);
  }

  mergeGroupInPlace(group);
  mergeGroupInPlace(turret);
  group.add(turret);
  return { group, turret };
}

function createSpaceFrigateMesh(teamColor: number): THREE.Group {
  const g = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.28, metalness: 0.82 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.38, metalness: 0.78 });
  const accentMat = new THREE.MeshStandardMaterial({ color: teamColor, roughness: 0.35, metalness: 0.45 });
  const glowMat = new THREE.MeshBasicMaterial({ color: teamColor });

  const core = new THREE.Mesh(new THREE.BoxGeometry(92, 16, 26), hullMat);
  g.add(core);
  const dorsal = new THREE.Mesh(new THREE.BoxGeometry(44, 12, 14), darkMat);
  dorsal.position.set(-12, 12, 0);
  g.add(dorsal);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(17, 42, 4), accentMat);
  nose.rotation.z = -Math.PI / 2;
  nose.rotation.x = Math.PI / 4;
  nose.position.set(66, 0, 0);
  g.add(nose);
  for (const sz of [-25, 25]) {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(20, 5, 24), darkMat);
    strut.position.set(-6, 0, sz * 0.55);
    g.add(strut);
    const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(5.8, 6.8, 58, 8), accentMat);
    nacelle.rotation.z = Math.PI / 2;
    nacelle.position.set(-4, 0, sz);
    g.add(nacelle);
    const gun = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.8, 22, 6), hullMat);
    gun.rotation.z = -Math.PI / 2;
    gun.position.set(32, 0, sz);
    g.add(gun);
    const eng = new THREE.Mesh(new THREE.ConeGeometry(5.5, 20, 8), glowMat);
    eng.rotation.z = Math.PI / 2;
    eng.position.set(-42, 0, sz);
    g.add(eng);
  }
  mergeGroupInPlace(g);
  return g;
}

export function Arena3D({
  simRef,
  theme,
  selectedShipId,
  onSelectShip,
  onFrameUiSync,
  speedMultiplier,
  fpvMode = false,
  silent = false,
  fpsRef,
}: Arena3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const compassDialRef = useRef<HTMLDivElement>(null);
  const compassDegRef = useRef<HTMLSpanElement>(null);
  const snapNorthRef = useRef<(() => void) | null>(null);
  const speedRef = useRef(speedMultiplier);
  const fpvRef = useRef(fpvMode);
  const silentRef = useRef(silent);
  const selectedRef = useRef(selectedShipId);
  const onSelectRef = useRef(onSelectShip);
  const onSyncRef = useRef(onFrameUiSync);

  speedRef.current = speedMultiplier;
  fpvRef.current = fpvMode;
  silentRef.current = silent;
  selectedRef.current = selectedShipId;
  onSelectRef.current = onSelectShip;
  onSyncRef.current = onFrameUiSync;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Always render the 3D battlefield in realistic sunlit atmosphere with physical IBL & dynamic shadows
    const isDark = false;
    const scene = new THREE.Scene();
    const skyColor = 0xbcd4ec;
    scene.background = new THREE.Color(skyColor);
    scene.fog = new THREE.FogExp2(0xd8c9b4, 0.000048);

    const camera = new THREE.PerspectiveCamera(
      42,
      container.clientWidth / Math.max(1, container.clientHeight),
      15,
      36000,
    );
    scene.add(camera);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    // Procedural atmospheric sky dome (deep azure zenith -> warm golden horizon + visible sun glow)
    const skyCanvas = document.createElement("canvas");
    skyCanvas.width = 512;
    skyCanvas.height = 256;
    const sCtx = skyCanvas.getContext("2d")!;
    const sGrad = sCtx.createLinearGradient(0, 0, 0, 256);
    sGrad.addColorStop(0.0, "#3b73b5");
    sGrad.addColorStop(0.32, "#7aa8d8");
    sGrad.addColorStop(0.47, "#d9cfc2");
    sGrad.addColorStop(0.51, "#f2d2a2");
    sGrad.addColorStop(0.56, "#c2a887");
    sGrad.addColorStop(1.0, "#7a6852");
    sCtx.fillStyle = sGrad;
    sCtx.fillRect(0, 0, 512, 256);
    // Warm sunlit Mie scattering glow in the sky dome matching the sun direction
    const sunGlow = sCtx.createRadialGradient(148, 108, 4, 148, 108, 74);
    sunGlow.addColorStop(0.0, "rgba(255, 250, 232, 0.95)");
    sunGlow.addColorStop(0.18, "rgba(255, 230, 178, 0.65)");
    sunGlow.addColorStop(0.55, "rgba(255, 206, 140, 0.22)");
    sunGlow.addColorStop(1.0, "rgba(255, 200, 130, 0.0)");
    sCtx.fillStyle = sunGlow;
    sCtx.fillRect(0, 0, 512, 256);
    const skyDomeTex = new THREE.CanvasTexture(skyCanvas);
    skyDomeTex.colorSpace = THREE.SRGBColorSpace;
    const skyDomeGeo = new THREE.SphereGeometry(26000, 32, 20);
    const skyDomeMat = new THREE.MeshBasicMaterial({
      map: skyDomeTex,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    const skyDome = new THREE.Mesh(skyDomeGeo, skyDomeMat);
    scene.add(skyDome);

    // Physical Image-Based Lighting (IBL) from the atmospheric sky so tank steel, car paint, glass & guns reflect real sky & ground!
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 24, 16), skyDomeMat));
    const envRT = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.68;
    pmrem.dispose();

    // Sculptural golden-hour lighting: rich sunlit key + deep grounded shadows + cool sky bounce
    const hemi = new THREE.HemisphereLight(0x98c4f2, 0x6e563c, 0.56);
    scene.add(hemi);

    const sunDir = new THREE.Vector3(-0.68, 0.54, -0.49).normalize();
    const sun = new THREE.DirectionalLight(0xffdfb0, 3.05);
    sun.position.copy(sunDir).multiplyScalar(6400);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 2048;
    sun.shadow.mapSize.height = 2048;
    sun.shadow.camera.near = 400;
    sun.shadow.camera.far = 15500;
    const dShadow = 4600;
    sun.shadow.camera.left = -dShadow;
    sun.shadow.camera.right = dShadow;
    sun.shadow.camera.top = dShadow;
    sun.shadow.camera.bottom = -dShadow;
    sun.shadow.bias = -0.00025;
    sun.shadow.normalBias = 2.6;
    scene.add(sun);
    scene.add(sun.target);

    const fill = new THREE.DirectionalLight(0x9ec4f0, 0.34);
    fill.position.set(2200, 1600, 1800);
    scene.add(fill);

    // Earth terrain plain strictly OUTSIDE operational perimeter (hollow ring so sunken valleys/pits are never cut through!)
    const terrainTex = createTerrainTexture(isDark);
    const outerGroundMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x1b1d20 : 0xa99c87,
      roughness: 0.97,
    });
    const outerGround = new THREE.Mesh(
      new THREE.RingGeometry(ARENA_RADIUS - 40, 22000, 96),
      outerGroundMat,
    );
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.y = -1.2;
    outerGround.receiveShadow = true;
    scene.add(outerGround);

    // Deep-space 3D starfield & subtle orbital sphere wireframe (shown only in Space 3D era!)
    const spaceBackdropGroup = new THREE.Group();
    const starCount = 2200;
    const starPositions = new Float32Array(starCount * 3);
    const starColors = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const u = Math.random();
      const v = Math.random();
      const theta = 2 * Math.PI * u;
      const phi = Math.acos(2 * v - 1);
      const r = 13500 + Math.random() * 5500;
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      const tint = i % 5 === 0 ? [0.7, 0.85, 1.0] : i % 7 === 0 ? [1.0, 0.86, 0.72] : [0.95, 0.97, 1.0];
      starColors[i * 3] = tint[0];
      starColors[i * 3 + 1] = tint[1];
      starColors[i * 3 + 2] = tint[2];
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
    starGeo.setAttribute("color", new THREE.BufferAttribute(starColors, 3));
    const starMat = new THREE.PointsMaterial({
      size: 55,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      sizeAttenuation: true,
    });
    spaceBackdropGroup.add(new THREE.Points(starGeo, starMat));

    // Subtle 3D orbital reference rings (equatorial + polar meridian) for spatial depth in Space 3D
    const orbitalWireMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.16,
    });
    for (const altOff of [-700, 0, 700]) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * ARENA_RADIUS, altOff, Math.sin(a) * ARENA_RADIUS));
      }
      spaceBackdropGroup.add(
        new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), orbitalWireMat),
      );
    }
    spaceBackdropGroup.visible = false;
    scene.add(spaceBackdropGroup);

    // Dynamic 3D elevated terrain mesh (rebuilt whenever map or terrain changes)
    let terrainMesh: THREE.Mesh | null = null;
    let renderedTerrain: TerrainFeature[] | null = null;
    let renderedMapId: MapId | null = null;
    let renderedEra: EraId | null = null;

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

    // Map-themed materials for dynamic structures & urban streetscape (roads, curbs, trees, cars, props)
    const streetMats = createStreetscapeMaterials();
    let compoundMats = createCompoundMaterials(
      simRef.current?.mapId ?? "random",
    );
    let compoundGroup: THREE.Group | null = null;
    let streetscapeGroup: THREE.Group | null = null;
    let renderedStructures: ArenaStructure[] | null = null;
    let renderedStructureVersion = -1;

    const syncTerrainAndCompounds = (
      era: EraId,
      mapId: MapId,
      terrainFeatures: TerrainFeature[],
      structures: ArenaStructure[],
      trees: ArenaTree[],
      streetlights: ArenaStreetlight[],
      structureVersion = 0,
    ) => {
      const eraChanged = renderedEra !== era;
      const mapChanged = renderedMapId !== mapId || eraChanged;
      const isSpaceEra = era === "space";
      const isMedievalEra = era === "medieval";

      if (mapChanged) {
        if (isSpaceEra) {
          scene.background = new THREE.Color(0x03060f);
          sun.color.setHex(0xdbeafe);
          sun.intensity = 2.6;
          hemi.color.setHex(0x60a5fa);
          hemi.groundColor.setHex(0x1e1b4b);
          hemi.intensity = 0.65;
          (scene.fog as THREE.FogExp2).color.setHex(0x03060f);
          (scene.fog as THREE.FogExp2).density = 0.000014;
        } else {
          scene.background = new THREE.Color(isDark ? 0x101724 : 0x9fc2e6);
          const effectiveMap: MapId = isMedievalEra ? "forest" : mapId;
          const visual = getMapVisualTheme(effectiveMap);
          outerGroundMat.color.setHex(visual.outerGround);
          // Adapt atmospheric sunlight, fog & ground bounce to each biome (Casbah, City, Dunes, Forest)
          if (effectiveMap === "forest") {
            sun.color.setHex(0xffe9c2);
            sun.intensity = 2.85;
            hemi.color.setHex(0x98c2e6);
            hemi.groundColor.setHex(0x3a4a2e);
            hemi.intensity = 0.6;
            (scene.fog as THREE.FogExp2).color.setHex(0xb8c7b8);
            (scene.fog as THREE.FogExp2).density = 0.000058;
          } else if (effectiveMap === "city") {
            sun.color.setHex(0xfff1dc);
            sun.intensity = 2.95;
            hemi.color.setHex(0xa8ccf0);
            hemi.groundColor.setHex(0x5d646e);
            hemi.intensity = 0.58;
            (scene.fog as THREE.FogExp2).color.setHex(0xc4cfd9);
            (scene.fog as THREE.FogExp2).density = 0.000042;
          } else if (effectiveMap === "dunes") {
            sun.color.setHex(0xffd79b);
            sun.intensity = 3.25;
            hemi.color.setHex(0x96c4f5);
            hemi.groundColor.setHex(0x825d36);
            hemi.intensity = 0.52;
            (scene.fog as THREE.FogExp2).color.setHex(0xe0c59e);
            (scene.fog as THREE.FogExp2).density = 0.000055;
          } else {
            sun.color.setHex(0xffdfb0);
            sun.intensity = 3.05;
            hemi.color.setHex(0x98c4f2);
            hemi.groundColor.setHex(0x6e563c);
            hemi.intensity = 0.56;
            (scene.fog as THREE.FogExp2).color.setHex(0xd8c9b4);
            (scene.fog as THREE.FogExp2).density = 0.000048;
          }
        }
        skyDome.visible = !isSpaceEra;
        outerGround.visible = !isSpaceEra;
        perimeterDecor.visible = !isSpaceEra;
        spaceBackdropGroup.visible = isSpaceEra;

        disposeCompoundMaterials(compoundMats);
        compoundMats = createCompoundMaterials(isMedievalEra ? "forest" : mapId);
        renderedStructures = null; // force compound rebuild with new map palette
      }

      const terrainOrLayoutChanged =
        mapChanged || renderedTerrain !== terrainFeatures || renderedStructures !== structures;

      if (terrainOrLayoutChanged) {
        if (terrainMesh) {
          scene.remove(terrainMesh);
          terrainMesh.geometry.dispose();
          (terrainMesh.material as THREE.Material).dispose();
          terrainMesh = null;
        }
        if (!isSpaceEra) {
          terrainMesh = buildTerrainMesh(
            terrainFeatures,
            structures,
            isMedievalEra ? "forest" : mapId,
            terrainTex,
          );
          scene.add(terrainMesh);
        }

        if (streetscapeGroup) {
          scene.remove(streetscapeGroup);
          disposeGroupGeometries(streetscapeGroup);
          streetscapeGroup = null;
        }
        if (!isSpaceEra) {
          streetscapeGroup = buildStreetscape(
            era,
            isMedievalEra ? "forest" : mapId,
            terrainFeatures,
            structures,
            trees,
            isMedievalEra ? [] : streetlights,
            streetMats,
          );
          scene.add(streetscapeGroup);
        }

        renderedTerrain = terrainFeatures;
        renderedMapId = mapId;
        renderedEra = era;
      }

      if (renderedStructures !== structures || renderedStructureVersion !== structureVersion) {
        if (compoundGroup) {
          scene.remove(compoundGroup);
          disposeGroupGeometries(compoundGroup);
        }
        compoundGroup = buildCompoundMeshes(structures, compoundMats, streetMats);
        scene.add(compoundGroup);
        renderedStructures = structures;
        renderedStructureVersion = structureVersion;
      }
    };

    if (simRef.current) {
      syncTerrainAndCompounds(
        simRef.current.era,
        simRef.current.mapId,
        simRef.current.terrainFeatures,
        simRef.current.structures,
        simRef.current.trees,
        simRef.current.streetlights,
        simRef.current.structureVersion,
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
        crouchBlend: number;
        deathProgress: number;
        blastBlownUp: boolean;
        ragdollPos: [number, number, number];
        ragdollVel: [number, number, number];
        ragdollLanded: boolean;
        ragdollBounces: number;
        wasAlive: boolean;
        wreckSmokeAccum: number;
        wreckFire: THREE.Sprite | null;
        prevAlt: number;
        wasMountedInId: string | null;
        mountAnim: number;
        mountFrom: [number, number, number];
        mountTo: [number, number, number];
        mountEntering: boolean;
        renderYaw: number;
        tankTurret: THREE.Group | null;
        renderTurretYaw: number;
        vehicleWheels: THREE.Object3D[];
        frontSteerPivots: THREE.Group[];
        tankTreads: Array<{ mesh: THREE.Mesh; u: number; side: number }>;
        treadPhase: number;
        lastTrackPos: [number, number];
        prevShotsFired: number;
        attackAnim: number;
      }
    >();

    const projGroup = new THREE.Group();
    const grenadeGroup = new THREE.Group();
    const fxGroup = new THREE.Group();
    const scorchGroup = new THREE.Group();
    const debrisGroup = new THREE.Group();
    const radioFxGroup = new THREE.Group();
    scene.add(projGroup);
    scene.add(grenadeGroup);
    scene.add(fxGroup);
    scene.add(scorchGroup);
    scene.add(debrisGroup);
    scene.add(radioFxGroup);

    // Expanding 3D radio wave rings + floating callout speech bubbles above transmitting units!
    const radioWaveGeo = new THREE.RingGeometry(0.84, 1.0, 28);
    radioWaveGeo.rotateX(-Math.PI / 2);
    interface RadioWaveFx {
      mesh: THREE.Mesh;
      age: number;
      maxAge: number;
      unitName: string;
    }
    interface RadioBubbleFx {
      sprite: THREE.Sprite;
      tex: THREE.CanvasTexture;
      age: number;
      maxAge: number;
      unitName: string;
    }
    const radioWaves: RadioWaveFx[] = [];
    const radioBubbles: RadioBubbleFx[] = [];
    const seenRadioMsgIds = new Set<string>();

    const createRadioBubbleSprite = (
      text: string,
      isBlue: boolean,
    ): { sprite: THREE.Sprite; tex: THREE.CanvasTexture } => {
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 112;
      const ctx = canvas.getContext("2d")!;
      ctx.clearRect(0, 0, 512, 112);
      ctx.fillStyle = "rgba(10, 12, 16, 0.86)";
      ctx.strokeStyle = isBlue ? "#38bdf8" : "#f87171";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(10, 10, 492, 72, 22);
      ctx.fill();
      ctx.stroke();
      // Speech-bubble pointer tail pointing down toward the speaking unit
      ctx.beginPath();
      ctx.moveTo(238, 80);
      ctx.lineTo(256, 104);
      ctx.lineTo(274, 80);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#f8fafc";
      ctx.font = "600 28px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const clipped = text.length > 32 ? `${text.slice(0, 31)}…` : text;
      ctx.fillText(clipped, 256, 46);
      const tex = new THREE.CanvasTexture(canvas);
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.scale.set(220, 48, 1);
      sp.renderOrder = 30;
      return { sprite: sp, tex };
    };

    // 1-draw-call instanced sand/dirt track marks left behind moving tanks & trucks!
    const MAX_TRACK_MARKS = 720;
    const trackMarkGeo = new THREE.PlaneGeometry(1, 1);
    trackMarkGeo.rotateX(-Math.PI / 2);
    const trackMarkMat = new THREE.MeshBasicMaterial({
      color: 0x3b2f22,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const trackMarksMesh = new THREE.InstancedMesh(trackMarkGeo, trackMarkMat, MAX_TRACK_MARKS);
    trackMarksMesh.count = 0;
    trackMarksMesh.frustumCulled = false;
    trackMarksMesh.renderOrder = 2;
    scene.add(trackMarksMesh);
    let trackMarkCursor = 0;
    let trackMarkCount = 0;
    const trackDummy = new THREE.Object3D();

    const stampSandTrack = (
      x: number,
      y: number,
      z: number,
      yaw: number,
      len: number,
      wid: number,
    ) => {
      trackDummy.position.set(x, y, z);
      trackDummy.rotation.set(0, yaw, 0);
      trackDummy.scale.set(len, 1, wid);
      trackDummy.updateMatrix();
      trackMarksMesh.setMatrixAt(trackMarkCursor, trackDummy.matrix);
      trackMarkCursor = (trackMarkCursor + 1) % MAX_TRACK_MARKS;
      if (trackMarkCount < MAX_TRACK_MARKS) {
        trackMarkCount += 1;
        trackMarksMesh.count = trackMarkCount;
      }
      trackMarksMesh.instanceMatrix.needsUpdate = true;
    };

    const isOnAsphaltRoad = (x: number, z: number): boolean => {
      const r = Math.hypot(x, z);
      const ringMidR = ARENA_RADIUS - 135;
      if (r >= ringMidR - 92 && r <= ringMidR + 92) return true;
      if (r < ringMidR - 92 && (Math.abs(x) <= 92 || Math.abs(z) <= 92)) return true;
      return false;
    };

    // Reusable object pools for projectiles, grenades & volumetric explosion sprites (zero per-frame allocations!)
    const projPool: THREE.Mesh[] = [];
    const grenadeBodyPool: THREE.Mesh[] = [];
    const grenadeLedPool: THREE.Mesh[] = [];
    const grenadeHaloPool: THREE.Mesh[] = [];
    const fxSpritePool: THREE.Sprite[] = [];

    // Dynamic blast flash light (brief warm illumination on nearby walls & terrain when grenades/drones blow up)
    const blastFlashLight = new THREE.PointLight(0xff8c2b, 0, 520, 1.5);
    scene.add(blastFlashLight);
    let blastFlashIntensity = 0;

    // Shared geometries, volumetric sprite textures & materials for debris, billowing smoke, fireballs & scorch decals
    const fireballSpriteTex = createFireballSpriteTexture();
    const smokeSpriteTex = createSmokeSpriteTexture();
    const fpvWeapon = createFpvWeaponRig(fireballSpriteTex);
    camera.add(fpvWeapon.root);
    interface FpvShell {
      mesh: THREE.Mesh;
      vx: number;
      vy: number;
      vz: number;
      age: number;
    }
    const fpvShells: FpvShell[] = [];
    let fpvPrevAmmo = -1;
    let fpvRecoilZ = 0;
    let fpvRecoilPitch = 0;
    let fpvRecoilYaw = 0;
    let fpvFlashTimer = 0;
    let fpvReloadTilt = 0;
    const debrisGeo = new THREE.DodecahedronGeometry(2.6, 0);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x5c5346,
      roughness: 0.95,
      flatShading: true,
    });
    const blastChunkMat = new THREE.MeshStandardMaterial({
      color: 0x5c1414,
      roughness: 0.78,
      flatShading: true,
    });
    const blastGearMat = new THREE.MeshStandardMaterial({
      color: 0x26292e,
      roughness: 0.85,
      flatShading: true,
    });
    // Reusable low-poly 3D soldier body-part & gear geometries for explosive kills
    const partUpperTorsoGeo = new THREE.BoxGeometry(10.5, 12.5, 6.8);
    const partLowerBodyGeo = new THREE.BoxGeometry(9.2, 10.5, 6.0);
    const partLimbGeo = new THREE.CylinderGeometry(1.9, 1.5, 11.5, 6);
    const partHelmetGeo = new THREE.SphereGeometry(4.4, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.62);
    const partRifleGeo = new THREE.BoxGeometry(1.8, 3.0, 19);
    const partBlueUniformMat = new THREE.MeshStandardMaterial({ color: 0x2c3b4c, roughness: 0.85 });
    const partRedUniformMat = new THREE.MeshStandardMaterial({ color: 0x4b4637, roughness: 0.85 });
    const partBlueHelmetMat = new THREE.MeshStandardMaterial({ color: 0x0c4a6e, roughness: 0.55 });
    const partRedHelmetMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.55 });
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });

    // Ambient circling birds gliding high above the battlefield
    const birdGroup = new THREE.Group();
    const birdMat = new THREE.MeshBasicMaterial({
      color: 0x1e2024,
      side: THREE.DoubleSide,
    });
    const birdWingGeo = new THREE.BoxGeometry(10, 0.8, 3.2);
    const birds: Array<{
      root: THREE.Group;
      leftWing: THREE.Mesh;
      rightWing: THREE.Mesh;
      orbitR: number;
      speed: number;
      phase: number;
      alt: number;
      cx: number;
      cz: number;
    }> = [];
    for (let i = 0; i < 8; i++) {
      const root = new THREE.Group();
      const leftWing = new THREE.Mesh(birdWingGeo, birdMat);
      leftWing.position.x = -5;
      const rightWing = new THREE.Mesh(birdWingGeo, birdMat);
      rightWing.position.x = 5;
      root.add(leftWing, rightWing);
      birdGroup.add(root);
      birds.push({
        root,
        leftWing,
        rightWing,
        orbitR: 620 + (i % 4) * 340,
        speed: 0.14 + (i % 3) * 0.045,
        phase: (i / 8) * Math.PI * 2,
        alt: 460 + (i % 3) * 85,
        cx: ((i % 3) - 1) * 420,
        cz: (Math.floor(i / 3) - 1) * 380,
      });
    }
    scene.add(birdGroup);
    const scorchDecalGeo = new THREE.CircleGeometry(1, 20);
    scorchDecalGeo.rotateX(-Math.PI / 2);
    // Radial charred blast-pit texture (deep pitch-black crater hole -> cracked soot halo -> soft edge)
    const craterPitCanvas = document.createElement("canvas");
    craterPitCanvas.width = 128;
    craterPitCanvas.height = 128;
    const cpCtx = craterPitCanvas.getContext("2d")!;
    const cpGrad = cpCtx.createRadialGradient(64, 64, 6, 64, 64, 62);
    cpGrad.addColorStop(0.0, "rgba(8, 7, 6, 0.96)");
    cpGrad.addColorStop(0.42, "rgba(18, 16, 14, 0.92)");
    cpGrad.addColorStop(0.68, "rgba(42, 36, 30, 0.72)");
    cpGrad.addColorStop(0.86, "rgba(30, 26, 22, 0.35)");
    cpGrad.addColorStop(1.0, "rgba(20, 18, 16, 0.0)");
    cpCtx.fillStyle = cpGrad;
    cpCtx.fillRect(0, 0, 128, 128);
    // Radial asphalt/earth fracture cracks emanating from the blast center
    cpCtx.strokeStyle = "rgba(5, 4, 4, 0.65)";
    cpCtx.lineWidth = 1.6;
    for (let k = 0; k < 14; k++) {
      const ang = (k / 14) * Math.PI * 2 + (k % 3) * 0.14;
      cpCtx.beginPath();
      cpCtx.moveTo(64 + Math.cos(ang) * 14, 64 + Math.sin(ang) * 14);
      cpCtx.lineTo(64 + Math.cos(ang + 0.08) * 34, 64 + Math.sin(ang + 0.08) * 34);
      cpCtx.lineTo(64 + Math.cos(ang - 0.05) * 54, 64 + Math.sin(ang - 0.05) * 54);
      cpCtx.stroke();
    }
    const craterPitTex = new THREE.CanvasTexture(craterPitCanvas);
    const scorchDecalMat = new THREE.MeshBasicMaterial({
      map: craterPitTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    // Sculpted 3D crater raised dirt/asphalt-rubble rim so every blast leaves a crisp 3D dent even on roads!
    const craterRimGeo = new THREE.TorusGeometry(0.88, 0.22, 6, 16);
    craterRimGeo.rotateX(Math.PI / 2);
    const craterRimMat = new THREE.MeshStandardMaterial({
      color: 0x3b352e,
      roughness: 0.96,
      flatShading: true,
    });
    const bulletMarkMat = new THREE.MeshBasicMaterial({
      color: 0x24201c,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    interface EnvParticle {
      mesh: THREE.Object3D;
      vx: number;
      vy: number;
      vz: number;
      age: number;
      maxAge: number;
      kind: "debris" | "smoke" | "spark" | "part";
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
        if (p.kind === "smoke" && p.mesh instanceof THREE.Sprite) {
          p.mesh.material.dispose();
        }
        debrisGroup.remove(p.mesh);
      }
      envParticles.length = 0;
      seenExplosionIds.clear();
      for (const rw of radioWaves) {
        (rw.mesh.material as THREE.Material).dispose();
        radioFxGroup.remove(rw.mesh);
      }
      radioWaves.length = 0;
      for (const rb of radioBubbles) {
        rb.tex.dispose();
        rb.sprite.material.dispose();
        radioFxGroup.remove(rb.sprite);
      }
      radioBubbles.length = 0;
      seenRadioMsgIds.clear();
      trackMarkCursor = 0;
      trackMarkCount = 0;
      trackMarksMesh.count = 0;
      blastFlashIntensity = 0;
      blastFlashLight.intensity = 0;
    };

    const spawnScorchDecal = (x: number, y: number, z: number, r: number, isBullet: boolean) => {
      if (scorchGroup.children.length >= 84) {
        scorchGroup.remove(scorchGroup.children[0]);
      }
      if (isBullet) {
        const decal = new THREE.Mesh(scorchDecalGeo, bulletMarkMat);
        decal.position.set(x, y, z);
        decal.scale.set(r, 1, r);
        decal.renderOrder = 3;
        scorchGroup.add(decal);
        return;
      }

      // Only add a soft charred soot decal on asphalt roads (where vertex colors aren't active);
      // on sand/dirt the real dented 200x200 terrain mesh + vertex soot + scattered clods carry the crater!
      if (isOnAsphaltRoad(x, z)) {
        const decal = new THREE.Mesh(scorchDecalGeo, scorchDecalMat);
        decal.position.set(x, y, z);
        decal.scale.set(r * 0.9, 1, r * 0.9);
        decal.renderOrder = 3;
        scorchGroup.add(decal);
      }

      // Scatter 4 small irregular dirt/asphalt rubble clods around the crater lip
      if (r >= 24) {
        for (let k = 0; k < 4; k++) {
          const ang = (k / 4) * Math.PI * 2 + Math.random() * 0.9;
          const dist = r * (0.78 + Math.random() * 0.35);
          const clod = new THREE.Mesh(debrisGeo, craterRimMat);
          const sc = 1.2 + Math.random() * 1.4;
          clod.scale.set(sc * 1.25, sc * 0.65, sc);
          clod.position.set(x + Math.cos(ang) * dist, y + 0.8, z + Math.sin(ang) * dist);
          clod.rotation.set(Math.random() * 2, Math.random() * 3, Math.random() * 2);
          clod.receiveShadow = true;
          scorchGroup.add(clod);
        }
      }
    };

    const spawnEnvReaction = (
      exp: { id: string; pos: [number, number]; altitude: number; scale: number; isBlast?: boolean },
      groundZ: number,
    ) => {
      const [ex, ez] = exp.pos;
      const isCrash = exp.id.startsWith("crash-");
      const isShellBlast = exp.id.startsWith("shell-");
      const isCollapse = exp.id.startsWith("collapse-");
      const nearGround = exp.altitude <= groundZ + (isShellBlast || isCollapse ? 56 : 28);

      const isSpaceNow = simRef.current?.era === "space";
      if (exp.isBlast) {
        if (isSpaceNow) {
          // Zero-G space explosion: expanding sparks & hull fragments ONLY (no craters, no scorch, no rising fire/smoke!)
          blastFlashLight.position.set(ex, exp.altitude, ez);
          blastFlashIntensity = 3.5;
          const fragCount = Math.min(10, Math.max(0, 120 - envParticles.length));
          for (let i = 0; i < fragCount; i++) {
            const ang = Math.random() * Math.PI * 2;
            const elev = (Math.random() - 0.5) * Math.PI;
            const spd = 80 + Math.random() * 190;
            const isSpark = i % 2 === 0;
            const m = new THREE.Mesh(debrisGeo, isSpark ? sparkMat : debrisMat);
            const sc = isSpark ? 0.65 : 1.1 + Math.random() * 1.2;
            m.scale.setScalar(sc);
            m.position.set(ex, exp.altitude, ez);
            debrisGroup.add(m);
            envParticles.push({
              mesh: m,
              vx: Math.cos(ang) * Math.cos(elev) * spd,
              vy: Math.sin(elev) * spd,
              vz: Math.sin(ang) * Math.cos(elev) * spd,
              age: 0,
              maxAge: 0.7 + Math.random() * 0.45,
              kind: "spark",
              baseScale: sc,
              spinX: (Math.random() - 0.5) * 14,
              spinZ: (Math.random() - 0.5) * 14,
            });
          }
          return;
        }
        // Real 3D concave dent carved directly into BOTH terrain sand AND asphalt roads!
        if (nearGround) {
          const craterR = isShellBlast
            ? 112
            : Math.min(115, Math.max(82, exp.scale * 0.82));
          const craterDepth = isShellBlast ? 26 : 18;
          if (terrainMesh) {
            carveTerrainCrater(terrainMesh, ex, ez, craterR, craterDepth, isShellBlast ? 0.94 : 0.86);
          }
          if (streetscapeGroup) {
            streetscapeGroup.traverse((obj) => {
              if (
                obj instanceof THREE.Mesh &&
                (obj.material === streetMats.asphaltMat ||
                  obj.material === streetMats.ringAsphaltMat)
              ) {
                carveTerrainCrater(obj, ex, ez, craterR * 0.92, craterDepth * 0.78, 0.85);
              }
            });
          }
          spawnScorchDecal(
            ex,
            groundZ + 1.2,
            ez,
            isShellBlast ? 62 : Math.min(58, exp.scale * 0.45),
            false,
          );
        }

        // Warm blast flash light illuminating nearby walls & terrain
        blastFlashLight.position.set(ex, exp.altitude + 18, ez);
        blastFlashIntensity = 4.5;

        // Launch rich fountain of tumbling 3D earth/concrete debris chunks & glowing embers!
        const debrisCount = Math.min(isCollapse ? 22 : isShellBlast ? 16 : 12, Math.max(0, 145 - envParticles.length));
        for (let i = 0; i < debrisCount; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 75 + Math.random() * 230;
          const isEmber = i % 4 === 0;
          const m = new THREE.Mesh(debrisGeo, isEmber ? sparkMat : debrisMat);
          const sc = isEmber ? 0.55 + Math.random() * 0.45 : 0.9 + Math.random() * 1.9;
          m.scale.setScalar(sc);
          m.position.set(
            ex + (Math.random() - 0.5) * 18,
            exp.altitude + 5,
            ez + (Math.random() - 0.5) * 18,
          );
          debrisGroup.add(m);
          envParticles.push({
            mesh: m,
            vx: Math.cos(ang) * spd,
            vy: 145 + Math.random() * 240,
            vz: Math.sin(ang) * spd,
            age: 0,
            maxAge: isEmber ? 0.65 + Math.random() * 0.45 : 1.15 + Math.random() * 0.85,
            kind: isEmber ? "spark" : "debris",
            baseScale: sc,
            spinX: (Math.random() - 0.5) * 18,
            spinZ: (Math.random() - 0.5) * 18,
          });
        }

        // Rising volumetric billowing dark smoke cloud sprites
        const smokeCount = Math.min(7, Math.max(0, 110 - envParticles.length));
        for (let i = 0; i < smokeCount; i++) {
          const ang = Math.random() * Math.PI * 2;
          const off = Math.random() * 28;
          const sMat = new THREE.SpriteMaterial({
            map: smokeSpriteTex,
            color: i % 3 === 0 ? 0x1c1917 : i % 3 === 1 ? 0x3f3a36 : 0x57524c,
            transparent: true,
            opacity: 0.68,
            depthWrite: false,
          });
          const sp = new THREE.Sprite(sMat);
          const sc = 38 + Math.random() * 36;
          sp.scale.set(sc, sc, 1);
          sp.position.set(
            ex + Math.cos(ang) * off,
            exp.altitude + 8 + Math.random() * 14,
            ez + Math.sin(ang) * off,
          );
          debrisGroup.add(sp);
          envParticles.push({
            mesh: sp,
            vx: (Math.random() - 0.5) * 32,
            vy: 42 + Math.random() * 48,
            vz: (Math.random() - 0.5) * 32,
            age: 0,
            maxAge: 1.6 + Math.random() * 1.2,
            kind: "smoke",
            baseScale: sc,
            spinX: 0,
            spinZ: 0,
          });
        }
      } else if (isCrash) {
        if (nearGround) {
          spawnScorchDecal(ex, groundZ + 1.1, ez, 18, false);
        }
        for (let i = 0; i < 4 && envParticles.length < 90; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 40 + Math.random() * 85;
          const m = new THREE.Mesh(debrisGeo, debrisMat);
          m.position.set(ex, groundZ + 5, ez);
          debrisGroup.add(m);
          envParticles.push({
            mesh: m,
            vx: Math.cos(ang) * spd,
            vy: 55 + Math.random() * 85,
            vz: Math.sin(ang) * spd,
            age: 0,
            maxAge: 0.65 + Math.random() * 0.35,
            kind: "debris",
            baseScale: 0.7,
            spinX: 8,
            spinZ: -7,
          });
        }
      } else {
        // Bullet impact: dust chip + ricochet spark + subtle ground mark
        if (exp.altitude <= groundZ + 10) {
          spawnScorchDecal(ex, groundZ + 0.9, ez, 5.5, true);
        }
        for (let i = 0; i < 2 && envParticles.length < 90; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 45 + Math.random() * 105;
          const isSpark = i === 0;
          const m = new THREE.Mesh(debrisGeo, isSpark ? sparkMat : debrisMat);
          const sc = isSpark ? 0.36 : 0.45;
          m.scale.setScalar(sc);
          m.position.set(ex, exp.altitude, ez);
          debrisGroup.add(m);
          envParticles.push({
            mesh: m,
            vx: Math.cos(ang) * spd,
            vy: 45 + Math.random() * 85,
            vz: Math.sin(ang) * spd,
            age: 0,
            maxAge: isSpark ? 0.2 : 0.38,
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
    const rocketGeo = new THREE.CylinderGeometry(3.4, 4.2, 48, 8);
    rocketGeo.rotateX(Math.PI / 2);
    const shellGeo = new THREE.CylinderGeometry(4.8, 5.2, 64, 8);
    shellGeo.rotateX(Math.PI / 2);
    const arrowGeo = new THREE.CylinderGeometry(0.9, 1.2, 36, 5);
    arrowGeo.rotateX(Math.PI / 2);
    const boulderGeo = new THREE.DodecahedronGeometry(10.5, 0);
    const laserGeo = new THREE.CylinderGeometry(2.1, 2.1, 56, 6);
    laserGeo.rotateX(Math.PI / 2);
    const torpedoGeo = new THREE.SphereGeometry(10.5, 10, 8);
    const blueTracerMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd });
    const redTracerMat = new THREE.MeshBasicMaterial({ color: 0xfca5a5 });
    const blueLaserMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const redLaserMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });
    const rocketMat = new THREE.MeshBasicMaterial({ color: 0xff8c2b });
    const shellMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
    const arrowMat = new THREE.MeshBasicMaterial({ color: 0xe7d3a8 });
    const boulderMat = new THREE.MeshBasicMaterial({ color: 0xff6b1a });
    const torpedoMat = new THREE.MeshBasicMaterial({ color: 0xc084fc });
    const grenadeBodyGeo = new THREE.SphereGeometry(6.5, 10, 8);
    const grenadeBodyMat = new THREE.MeshStandardMaterial({
      color: 0x4d5d42,
      roughness: 0.55,
      metalness: 0.35,
    });
    const grenadeLedGeo = new THREE.SphereGeometry(3.6, 8, 6);
    const grenadeLedOnMat = new THREE.MeshBasicMaterial({ color: 0xff4500 });
    const grenadeLedOffMat = new THREE.MeshBasicMaterial({ color: 0x9a3412 });
    const grenadeHaloGeo = new THREE.RingGeometry(11, 16, 18);
    grenadeHaloGeo.rotateX(-Math.PI / 2);
    const grenadeHaloMat = new THREE.MeshBasicMaterial({
      color: 0xff5722,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const blastGeo = new THREE.SphereGeometry(1, 18, 14);

    // Tilted 3D RTS camera on Earth + FPV camera state
    let yaw = 0.0;
    let pitch = 0.86;
    let radius = 7600;
    const target = new THREE.Vector3(0, 0, 0);

    // FPV state (free-look offsets + smooth chase vectors)
    let wasFpv = false;
    let fpvUnitId: string | null = null;
    let fpvYawOffset = 0;
    let fpvPitchOffset = 0;
    let fpvFovZoom = 0;
    const fpvPos = new THREE.Vector3();
    const fpvLook = new THREE.Vector3();
    const fpvDesiredPos = new THREE.Vector3();
    const fpvDesiredLook = new THREE.Vector3();
    let fpvInitialized = false;

    let dragging = false;
    let isPanning = false;
    let downPos = { x: 0, y: 0 };
    let lastPos = { x: 0, y: 0 };

    // Multi-touch tracking for pinch-to-zoom and two-finger camera angle (yaw + pitch)
    const activePointers = new Map<number, { x: number; y: number }>();
    let gestureHadMultiTouch = false;
    let prevPinchDist = 0;
    let prevPinchAngle = 0;
    let prevPinchMid = { x: 0, y: 0 };

    const getTwoPointers = () => {
      const iter = activePointers.values();
      const p1 = iter.next().value as { x: number; y: number };
      const p2 = iter.next().value as { x: number; y: number };
      return [p1, p2] as const;
    };

    const syncTwoFingerBaseline = () => {
      if (activePointers.size < 2) return;
      const [p1, p2] = getTwoPointers();
      prevPinchDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      prevPinchAngle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      prevPinchMid = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
    };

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
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size === 1) {
        dragging = true;
        gestureHadMultiTouch = false;
        isPanning = e.pointerType === "touch" || (e.button === 0 && !e.shiftKey);
        downPos = { x: e.clientX, y: e.clientY };
        lastPos = { x: e.clientX, y: e.clientY };
      } else if (activePointers.size === 2) {
        dragging = false;
        gestureHadMultiTouch = true;
        syncTwoFingerBaseline();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointers.size >= 2) {
        const [p1, p2] = getTwoPointers();
        const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        const mid = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };

        if (fpvRef.current) {
          if (prevPinchDist > 10 && dist > 10) {
            fpvFovZoom = Math.max(-24, Math.min(22, fpvFovZoom + (prevPinchDist - dist) * 0.08));
          }
          prevPinchDist = dist;
          prevPinchAngle = angle;
          prevPinchMid = mid;
          return;
        }

        // Pinch to zoom
        if (prevPinchDist > 10 && dist > 10) {
          radius = Math.max(550, Math.min(15000, radius * (prevPinchDist / dist)));
        }

        // Two-finger twist rotates yaw
        let dAngle = angle - prevPinchAngle;
        if (dAngle > Math.PI) dAngle -= Math.PI * 2;
        if (dAngle < -Math.PI) dAngle += Math.PI * 2;
        yaw += dAngle;

        // Two-finger drag orbits yaw (horizontal) and tilts pitch (vertical)
        const midDx = mid.x - prevPinchMid.x;
        const midDy = mid.y - prevPinchMid.y;
        yaw -= midDx * 0.0055;
        pitch = Math.max(0.28, Math.min(1.45, pitch + midDy * 0.0055));

        prevPinchDist = dist;
        prevPinchAngle = angle;
        prevPinchMid = mid;
        updateCamera();
        return;
      }

      if (!dragging) return;
      const dx = e.clientX - lastPos.x;
      const dy = e.clientY - lastPos.y;
      lastPos = { x: e.clientX, y: e.clientY };

      if (fpvRef.current) {
        fpvYawOffset = Math.max(-Math.PI * 0.85, Math.min(Math.PI * 0.85, fpvYawOffset - dx * 0.0055));
        fpvPitchOffset = Math.max(-0.65, Math.min(0.65, fpvPitchOffset - dy * 0.0045));
        return;
      }

      if (isPanning) {
        const panScale = radius * 0.0012;
        const cosY = Math.cos(yaw);
        const sinY = Math.sin(yaw);
        target.x -= (dx * cosY + dy * sinY) * panScale;
        target.z -= (-dx * sinY + dy * cosY) * panScale;
        target.x = Math.max(-4400, Math.min(4400, target.x));
        target.z = Math.max(-4400, Math.min(4400, target.z));
      } else {
        yaw -= dx * 0.0055;
        pitch = Math.max(0.28, Math.min(1.45, pitch + dy * 0.005));
      }
      updateCamera();
    };

    const onPointerUpOrCancel = (e: PointerEvent) => {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.delete(e.pointerId);

      if (activePointers.size >= 2) {
        syncTwoFingerBaseline();
        return;
      }

      if (activePointers.size === 1) {
        // Transition smoothly from 2-finger gesture to 1-finger pan without jumping
        const remaining = activePointers.values().next().value as {
          x: number;
          y: number;
        };
        dragging = true;
        isPanning = true;
        lastPos = { x: remaining.x, y: remaining.y };
        return;
      }

      const wasDragging = dragging;
      const hadMulti = gestureHadMultiTouch;
      dragging = false;
      gestureHadMultiTouch = false;

      if (e.type === "pointercancel" || !wasDragging || hadMulti) return;

      const tapThreshold = e.pointerType === "touch" ? 10 : 5;
      const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      if (moved < tapThreshold) {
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
      if (fpvRef.current) {
        fpvFovZoom = Math.max(-24, Math.min(22, fpvFovZoom + e.deltaY * 0.02));
        return;
      }
      radius = Math.max(550, Math.min(15000, radius + e.deltaY * 3.2));
      updateCamera();
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    const onDblClick = () => {
      if (fpvRef.current) {
        fpvYawOffset = 0;
        fpvPitchOffset = 0;
        fpvFovZoom = 0;
        return;
      }
      yaw = 0;
      pitch = 0.86;
      radius = 7600;
      target.set(0, 0, 0);
      updateCamera();
    };
    snapNorthRef.current = () => {
      if (fpvRef.current) {
        fpvYawOffset = 0;
        fpvPitchOffset = 0;
        return;
      }
      yaw = 0;
      updateCamera();
    };

    const domEl = renderer.domElement;
    domEl.style.touchAction = "none";
    domEl.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUpOrCancel);
    window.addEventListener("pointercancel", onPointerUpOrCancel);
    domEl.addEventListener("wheel", onWheel, { passive: false });
    domEl.addEventListener("contextmenu", onContextMenu);
    domEl.addEventListener("dblclick", onDblClick);

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w === 0 || h === 0) return;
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
      let vehicleWheels: THREE.Object3D[] = [];
      let frontSteerPivots: THREE.Group[] = [];
      let tankTreads: Array<{ mesh: THREE.Mesh; u: number; side: number }> = [];
      let tankTurret: THREE.Group | null = null;
      const uClass = unit.unitClass;
      if (uClass === "knight") {
        const built = createKnightMesh(color);
        group = built.group;
        leftLeg = built.leftLeg;
        rightLeg = built.rightLeg;
        weaponGroup = built.weaponGroup;
      } else if (uClass === "archer") {
        const built = createArcherMesh(color);
        group = built.group;
        leftLeg = built.leftLeg;
        rightLeg = built.rightLeg;
        weaponGroup = built.weaponGroup;
      } else if (uClass === "cavalry") {
        const built = createCavalryMesh(color);
        group = built.group;
        leftLeg = built.leftLeg;
        rightLeg = built.rightLeg;
        weaponGroup = built.weaponGroup;
        group.rotation.order = "YXZ";
      } else if (uClass === "catapult") {
        const built = createCatapultMesh(color);
        group = built.group;
        tankTurret = built.turret;
        weaponGroup = built.weaponGroup;
        group.rotation.order = "YXZ";
      } else if (uClass === "hawk") {
        const built = createHawkMesh(color);
        group = built.group;
        leftLeg = built.leftLeg;
        rightLeg = built.rightLeg;
      } else if (uClass === "fighter") {
        group = createSpaceFighterMesh(color);
      } else if (uClass === "bomber") {
        group = createSpaceBomberMesh(color);
      } else if (uClass === "cruiser") {
        const built = createSpaceCruiserMesh(color);
        group = built.group;
        tankTurret = built.turret;
        group.rotation.order = "YXZ";
      } else if (uClass === "frigate") {
        group = createSpaceFrigateMesh(color);
        group.rotation.order = "YXZ";
      } else if (unit.role === "drone") {
        const built = createDroneMesh(color);
        group = built.group;
        rotors = built.rotors;
        droneBeacon = built.beacon;
      } else if (unit.role === "tank") {
        const built = createTankMesh(streetMats, 0);
        group = built.group;
        tankTurret = built.turret;
        vehicleWheels = built.wheels;
        tankTreads = built.treadPlates;
        group.rotation.order = "YXZ";
        // Crisp team-colored IFF turret stripe & commander beacon mounted directly on the rotating turret!
        const iffMat = new THREE.MeshStandardMaterial({
          color,
          roughness: 0.38,
          metalness: 0.25,
        });
        const iffStripe = new THREE.Mesh(new THREE.BoxGeometry(28, 3.5, 58), iffMat);
        iffStripe.position.set(-22, 20.5, 0);
        tankTurret.add(iffStripe);
        const iffBeacon = new THREE.Mesh(
          new THREE.SphereGeometry(5.5, 10, 8),
          new THREE.MeshBasicMaterial({ color }),
        );
        iffBeacon.position.set(-14, 26, -11);
        tankTurret.add(iffBeacon);
      } else if (unit.role === "truck") {
        const built = createMilitaryTruckMesh(streetMats);
        group = built.group;
        vehicleWheels = built.wheels;
        frontSteerPivots = built.frontSteerPivots;
        group.rotation.order = "YXZ";
        // Team-colored IFF stripe across canopy roof (unarmed troop transport truck)
        const iffMat = new THREE.MeshStandardMaterial({
          color,
          roughness: 0.4,
          metalness: 0.2,
        });
        const iffBand = new THREE.Mesh(new THREE.BoxGeometry(22, 3.5, 56), iffMat);
        iffBand.position.set(16, 56, 0);
        group.add(iffBand);
      } else {
        const rig = createCombatantMesh(
          color,
          helmetColor,
          isDark,
          unit.index % 5 === 0,
        );
        group = rig.group;
        group.rotation.order = "YXZ";
        leftLeg = rig.leftLeg;
        rightLeg = rig.rightLeg;
        weaponGroup = rig.weaponGroup;
        xrayGroup = rig.xrayGroup;
      }
      group.userData.unitId = unit.id;
      scene.add(group);

      // Ground decal: crimson for fallen infantry, charred dark oil/soot for destroyed drones, tanks & trucks
      const isVehicleUnit =
        (unit.role === "tank" || unit.role === "truck") &&
        unit.unitClass !== "cavalry";
      const decalGeo = new THREE.CircleGeometry(
        unit.role === "drone" ? 16 : isVehicleUnit ? 26 : 14,
        14,
      );
      decalGeo.rotateX(-Math.PI / 2);
      const corpseDecal = new THREE.Mesh(
        decalGeo,
        new THREE.MeshBasicMaterial({
          color: unit.role === "combatant" ? 0x5c1118 : 0x161412,
          transparent: true,
          opacity: unit.role === "combatant" ? 0.65 : 0.72,
          depthWrite: false,
        }),
      );
      corpseDecal.visible = false;
      scene.add(corpseDecal);

      // Flickering engine/turret fire sprite for burning tank & truck wrecks
      let wreckFire: THREE.Sprite | null = null;
      if (isVehicleUnit) {
        const wfMat = new THREE.SpriteMaterial({
          map: fireballSpriteTex,
          color: 0xff8c2b,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        wreckFire = new THREE.Sprite(wfMat);
        wreckFire.visible = false;
        scene.add(wreckFire);
      }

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
        crouchBlend: 0,
        deathProgress: 0,
        blastBlownUp: false,
        ragdollPos: [unit.pos[0], unit.altitude, unit.pos[1]] as [number, number, number],
        ragdollVel: [0, 0, 0] as [number, number, number],
        ragdollLanded: false,
        ragdollBounces: 0,
        wasAlive: unit.alive,
        wreckSmokeAccum: 0,
        wreckFire,
        prevAlt: unit.altitude,
        wasMountedInId: unit.mountedInId ?? null,
        mountAnim: 0,
        mountFrom: [unit.pos[0], unit.altitude, unit.pos[1]] as [number, number, number],
        mountTo: [unit.pos[0], unit.altitude, unit.pos[1]] as [number, number, number],
        mountEntering: false,
        renderYaw:
          unit.role === "tank" || unit.role === "truck"
            ? Math.atan2(-unit.heading[1], unit.heading[0])
            : Math.atan2(unit.heading[0], unit.heading[1]),
        tankTurret,
        renderTurretYaw: Math.atan2(
          -(unit.turretHeading ?? unit.heading)[1],
          (unit.turretHeading ?? unit.heading)[0],
        ),
        vehicleWheels,
        frontSteerPivots,
        tankTreads,
        treadPhase: 0,
        lastTrackPos: [unit.pos[0], unit.pos[1]] as [number, number],
        prevShotsFired: unit.shotsFired,
        attackAnim: 0,
      };
      unitEntries.set(unit.id, entry);
      return entry;
    };

    let animId = 0;
    let lastTime = performance.now();
    let uiSyncAccum = 0;
    let frameCount = 0;
    let fpsFrames = 0;
    let fpsLastSample = lastTime;
    const unitById = new Map<string, ShipState>();

    const animate = (now: number) => {
      animId = requestAnimationFrame(animate);
      frameCount += 1;
      fpsFrames += 1;
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const sim = simRef.current;
      if (sim) {
        const isSimRunning = sim.status === "running";
        const simDt = isSimRunning ? dt : 0;
        const simTimeSec = sim.elapsed;
        if (isSimRunning) {
          const spd = speedRef.current;
          if (spd < 1) {
            sim.stepFrame(dt * spd);
          } else {
            for (let i = 0; i < spd; i++) {
              sim.stepFrame(dt);
            }
          }
          if (!silentRef.current) {
            combatSfx.ingest(sim);
          }
        }

        // Rebuild 3D terrain & compound meshes automatically whenever era, map or round changes
        if (renderedEra !== null && renderedEra !== sim.era) {
          // Era switched (e.g. Modern -> Medieval -> Space 3D): clear old unit meshes so new era models spawn!
          for (const [, entry] of unitEntries) {
            scene.remove(entry.group);
            scene.remove(entry.corpseDecal);
            scene.remove(entry.selectRing);
            scene.remove(entry.hpBarBg);
            scene.remove(entry.hpBarFill);
            scene.remove(entry.reloadBar);
            if (entry.wreckFire) scene.remove(entry.wreckFire);
          }
          unitEntries.clear();
          clearEnvEffects();
        }
        const roundKey = `${sim.era}:${sim.mapId}:${sim.round}:${sim.structures.length}`;
        if (roundKey !== lastResetRoundKey || (sim.tick === 0 && seenExplosionIds.size > 0)) {
          clearEnvEffects();
          lastResetRoundKey = roundKey;
        }
        syncTerrainAndCompounds(
          sim.era,
          sim.mapId,
          sim.terrainFeatures,
          sim.structures,
          sim.trees,
          sim.streetlights,
          sim.structureVersion,
        );
        birdGroup.visible = sim.era !== "space";
        trackMarksMesh.visible = sim.era !== "space";

        sensorRing.visible = false;
        unitById.clear();
        for (const u of sim.ships) unitById.set(u.id, u);

        for (const unit of sim.ships) {
          const entry = ensureUnitEntry(unit);
          const isSelected = unit.alive && selectedRef.current === unit.id;
          entry.selectRing.visible = isSelected;

          const showHp = unit.alive && unit.hp < unit.maxHp;
          entry.hpBarBg.visible = showHp;
          entry.hpBarFill.visible = showHp;

          const isReloading =
            unit.alive &&
            (unit.role === "combatant" || unit.role === "tank") &&
            unit.reloadTimer > 0;
          entry.reloadBar.visible = isReloading;

          if (!unit.alive) {
            if (entry.xrayGroup) entry.xrayGroup.visible = false;
            if (sim.era === "space") {
              // Zero-G space: destroyed starships slowly drift & tumble in vacuum (NO ground fall, NO fire, NO smoke!)
              if (entry.wasAlive) {
                entry.wasAlive = false;
                entry.deathProgress = 0;
              }
              entry.deathProgress = Math.min(1, entry.deathProgress + simDt * 0.45);
              entry.corpseDecal.visible = false;
              if (entry.wreckFire) entry.wreckFire.visible = false;
              if (entry.deathProgress >= 1) {
                entry.group.visible = false;
              } else {
                entry.group.visible = true;
                entry.group.position.set(unit.pos[0], unit.altitude, unit.pos[1]);
                entry.group.rotation.x += simDt * 1.4;
                entry.group.rotation.z += simDt * 1.1;
                entry.group.scale.setScalar(Math.max(0.05, 1 - entry.deathProgress * 0.85));
              }
              continue;
            }
            if (unit.role === "combatant") {
              // Animated multi-phase dying collapse OR explosive obliteration / ragdoll blast launch!
              if (entry.wasAlive) {
                entry.wasAlive = false;
                entry.deathProgress = 0;
                entry.blastBlownUp = false;
                entry.ragdollLanded = false;
                entry.ragdollBounces = 0;
                entry.ragdollPos = [unit.pos[0], unit.altitude + 6, unit.pos[1]];
                entry.ragdollVel = [0, 0, 0];

                if (unit.deathStyle === "squashed") {
                  // Squashed flat under tank tracks or slow-rolling wheels!
                  entry.deathProgress = 1;
                  const gH = sim.getGroundHeight(unit.pos[0], unit.pos[1]);
                  entry.group.visible = true;
                  entry.group.scale.set(1.22, 0.22, 1.22);
                  entry.group.position.set(unit.pos[0], gH + 1.8, unit.pos[1]);
                  entry.group.rotation.set(Math.PI / 2, Math.atan2(unit.heading[0], unit.heading[1]), 0);
                  entry.corpseDecal.visible = true;
                  entry.corpseDecal.scale.setScalar(1.48);
                  entry.corpseDecal.position.set(unit.pos[0], gH + 1.4, unit.pos[1]);
                  entry.corpseDecal.rotation.set(0, 0, 0);
                  continue;
                }

                if (unit.killedByBlast && unit.blastImpulse) {
                  const [bvx, bvz, bvy] = unit.blastImpulse;
                  const impMag = Math.hypot(bvx, bvz, bvy);
                  const blowApart =
                    unit.deathStyle !== "launch" &&
                    (impMag > 290 || (unit.index + Math.abs(Math.round(unit.pos[0]))) % 3 !== 0);
                  if (blowApart) {
                    entry.blastBlownUp = true;
                    entry.deathProgress = 1;
                    entry.group.visible = false;
                    const gH = sim.getGroundHeight(unit.pos[0], unit.pos[1]);
                    entry.corpseDecal.visible = true;
                    entry.corpseDecal.scale.setScalar(1.65);
                    entry.corpseDecal.position.set(unit.pos[0], gH + 1.9, unit.pos[1]);
                    entry.corpseDecal.rotation.set(0, 0, 0);

                    // Launch recognizable tumbling upper/lower half-bodies, limbs, helmet & rifle high into the air!
                    const uniMat = unit.team === "blue" ? partBlueUniformMat : partRedUniformMat;
                    const helmMat = unit.team === "blue" ? partBlueHelmetMat : partRedHelmetMat;
                    const bodyParts: Array<{
                      geo: THREE.BufferGeometry;
                      mat: THREE.Material;
                      yOff: number;
                      vyBoost: number;
                      spdMult: number;
                    }> = [
                      { geo: partUpperTorsoGeo, mat: uniMat, yOff: 22, vyBoost: 155, spdMult: 0.85 },
                      { geo: partLowerBodyGeo, mat: uniMat, yOff: 10, vyBoost: 115, spdMult: 0.72 },
                      { geo: partLimbGeo, mat: uniMat, yOff: 18, vyBoost: 185, spdMult: 1.05 },
                      { geo: partLimbGeo, mat: uniMat, yOff: 14, vyBoost: 165, spdMult: 0.95 },
                      { geo: partLimbGeo, mat: blastChunkMat, yOff: 16, vyBoost: 205, spdMult: 1.1 },
                      { geo: partHelmetGeo, mat: helmMat, yOff: 31, vyBoost: 245, spdMult: 1.2 },
                      { geo: partRifleGeo, mat: blastGearMat, yOff: 20, vyBoost: 195, spdMult: 1.0 },
                    ];
                    for (let pIdx = 0; pIdx < bodyParts.length && envParticles.length < 165; pIdx++) {
                      const bp = bodyParts[pIdx];
                      const ang = (pIdx / bodyParts.length) * Math.PI * 2 + Math.random() * 0.8;
                      const spreadSpd = (85 + Math.random() * 145) * bp.spdMult;
                      const pm = new THREE.Mesh(bp.geo, bp.mat);
                      pm.castShadow = true;
                      pm.position.set(
                        unit.pos[0] + (Math.random() - 0.5) * 8,
                        unit.altitude + bp.yOff,
                        unit.pos[1] + (Math.random() - 0.5) * 8,
                      );
                      pm.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
                      debrisGroup.add(pm);
                      envParticles.push({
                        mesh: pm,
                        vx: bvx * 0.65 + Math.cos(ang) * spreadSpd,
                        vy: bvy * 0.75 + bp.vyBoost + Math.random() * 95,
                        vz: bvz * 0.65 + Math.sin(ang) * spreadSpd,
                        age: 0,
                        maxAge: 5.5 + Math.random() * 2.0,
                        kind: "part",
                        baseScale: 1,
                        spinX: (Math.random() - 0.5) * 18,
                        spinZ: (Math.random() - 0.5) * 18,
                      });
                    }
                    const chunkCount = Math.min(6, Math.max(0, 165 - envParticles.length));
                    for (let c = 0; c < chunkCount; c++) {
                      const ang = Math.random() * Math.PI * 2;
                      const spreadSpd = 75 + Math.random() * 155;
                      const m = new THREE.Mesh(debrisGeo, blastChunkMat);
                      const sc = 0.75 + Math.random() * 0.95;
                      m.scale.setScalar(sc);
                      m.position.set(unit.pos[0], unit.altitude + 16, unit.pos[1]);
                      debrisGroup.add(m);
                      envParticles.push({
                        mesh: m,
                        vx: bvx * 0.6 + Math.cos(ang) * spreadSpd,
                        vy: bvy * 0.7 + 100 + Math.random() * 150,
                        vz: bvz * 0.6 + Math.sin(ang) * spreadSpd,
                        age: 0,
                        maxAge: 1.5 + Math.random() * 0.9,
                        kind: "debris",
                        baseScale: sc,
                        spinX: (Math.random() - 0.5) * 20,
                        spinZ: (Math.random() - 0.5) * 20,
                      });
                    }
                    if (envParticles.length < 140) {
                      const mistMat = new THREE.SpriteMaterial({
                        map: smokeSpriteTex,
                        color: 0x5c1111,
                        transparent: true,
                        opacity: 0.65,
                        depthWrite: false,
                      });
                      const mist = new THREE.Sprite(mistMat);
                      mist.scale.set(28, 28, 1);
                      mist.position.set(unit.pos[0], unit.altitude + 16, unit.pos[1]);
                      debrisGroup.add(mist);
                      envParticles.push({
                        mesh: mist,
                        vx: bvx * 0.18,
                        vy: 26,
                        vz: bvz * 0.18,
                        age: 0,
                        maxAge: 0.75,
                        kind: "smoke",
                        baseScale: 28,
                        spinX: 0,
                        spinZ: 0,
                      });
                    }
                    continue;
                  } else {
                    entry.ragdollVel = [bvx * 0.75, bvy * 0.85, bvz * 0.75];
                  }
                }
              } else if (entry.blastBlownUp) {
                entry.group.visible = false;
                continue;
              } else if (unit.killedByBlast && !entry.ragdollLanded) {
                entry.ragdollVel[1] -= 420 * simDt;
                entry.ragdollPos[0] += entry.ragdollVel[0] * simDt;
                entry.ragdollPos[1] += entry.ragdollVel[1] * simDt;
                entry.ragdollPos[2] += entry.ragdollVel[2] * simDt;
                const gH = sim.getGroundHeight(entry.ragdollPos[0], entry.ragdollPos[2]);
                entry.group.visible = true;
                entry.group.scale.y = 1;
                if (entry.ragdollPos[1] <= gH + 5.2 && entry.ragdollVel[1] < 0) {
                  entry.ragdollPos[1] = gH + 5.2;
                  if (entry.ragdollBounces < 1 && Math.abs(entry.ragdollVel[1]) > 75) {
                    // Elastic ground bounce before skidding to a halt!
                    entry.ragdollBounces += 1;
                    entry.ragdollVel[1] = Math.abs(entry.ragdollVel[1]) * 0.44;
                    entry.ragdollVel[0] *= 0.56;
                    entry.ragdollVel[2] *= 0.56;
                    entry.group.position.set(entry.ragdollPos[0], entry.ragdollPos[1], entry.ragdollPos[2]);
                    entry.group.rotation.x += simDt * 6.5;
                    entry.group.rotation.z += simDt * 5.0;
                  } else {
                    entry.ragdollLanded = true;
                    entry.deathProgress = 1;
                    entry.group.position.set(entry.ragdollPos[0], entry.ragdollPos[1], entry.ragdollPos[2]);
                    entry.group.rotation.set(Math.PI / 2, Math.atan2(entry.ragdollVel[0], entry.ragdollVel[2]), 0.25);
                    entry.corpseDecal.visible = true;
                    entry.corpseDecal.scale.setScalar(1.1);
                    entry.corpseDecal.position.set(entry.ragdollPos[0], gH + 1.85, entry.ragdollPos[2]);
                  }
                } else {
                  entry.group.position.set(entry.ragdollPos[0], entry.ragdollPos[1], entry.ragdollPos[2]);
                  entry.group.rotation.x += simDt * 9.5;
                  entry.group.rotation.z += simDt * 7.2;
                }
                continue;
              } else if (entry.deathProgress >= 1) {
                // Already settled on the ground — skip 7x terrain queries & pose math every frame!
                continue;
              }
              entry.deathProgress = Math.min(1, entry.deathProgress + simDt / 0.68);
              const dp = entry.deathProgress;

              entry.group.visible = true;
              entry.group.scale.y = 1;
              const fallSide = unit.index % 2 === 0 ? 1 : -1;
              const startYaw = Math.atan2(unit.heading[0], unit.heading[1]);
              const fallYaw = startYaw + fallSide * 0.35;
              const bodyDirX = Math.sin(fallYaw) * fallSide;
              const bodyDirZ = Math.cos(fallYaw) * fallSide;
              const px = unit.pos[0];
              const pz = unit.pos[1];

              let slopeAngle = 0;
              let baseY = unit.altitude + 5.2;
              let decalX = px + bodyDirX * 14;
              let decalZ = pz + bodyDirZ * 14;
              let decalY = unit.altitude + 1.4;
              let decalTiltX = 0;
              let decalTiltZ = 0;

              if (unit.floor === 0) {
                const hFeet = sim.getGroundHeight(px, pz);
                const hMid = sim.getGroundHeight(
                  px + bodyDirX * 16,
                  pz + bodyDirZ * 16,
                );
                const hHead = sim.getGroundHeight(
                  px + bodyDirX * 32,
                  pz + bodyDirZ * 32,
                );
                // Only apply terrain slope when outdoors on terrain (not on an elevated flat building slab)
                if (Math.abs(unit.altitude - hFeet) < 6) {
                  slopeAngle = Math.max(
                    -0.65,
                    Math.min(0.65, Math.atan2(hHead - hFeet, 32)),
                  );
                  const expectedMid = hFeet + 16 * Math.sin(slopeAngle);
                  const bulge = Math.max(0, hMid - expectedMid);
                  baseY = Math.max(unit.altitude, hFeet) + bulge + 5.6;

                  const hXp = sim.getGroundHeight(decalX + 10, decalZ);
                  const hXm = sim.getGroundHeight(decalX - 10, decalZ);
                  const hZp = sim.getGroundHeight(decalX, decalZ + 10);
                  const hZm = sim.getGroundHeight(decalX, decalZ - 10);
                  decalY = hMid + 1.5;
                  decalTiltX = Math.atan2(hZp - hZm, 20);
                  decalTiltZ = -Math.atan2(hXp - hXm, 20);
                }
              }

              // Phase curves: stagger (0..0.24), accelerating gravity fall (0.24..0.84), damped ground settle (0.84..1)
              const targetPitch = fallSide * (Math.PI / 2 - slopeAngle);
              let curPitch = 0;
              let curRoll = 0;
              let curY = unit.altitude;
              if (dp < 0.24) {
                const u = dp / 0.24;
                const stagger = Math.sin(u * Math.PI * 0.5);
                curPitch = -fallSide * 0.14 * stagger;
                curRoll = fallSide * 0.09 * stagger;
                curY = unit.altitude - stagger * 3.0;
              } else if (dp < 0.84) {
                const u = (dp - 0.24) / 0.6;
                const fallCurve = u * u; // gravity acceleration
                curPitch = -fallSide * 0.14 * (1 - u) + targetPitch * fallCurve;
                curRoll = fallSide * 0.12 * Math.sin(u * Math.PI);
                curY = unit.altitude - 3.0 * (1 - u) + (baseY - unit.altitude) * fallCurve;
              } else {
                const u = (dp - 0.84) / 0.16;
                const bounce = Math.sin(u * Math.PI) * 0.055;
                curPitch = targetPitch - fallSide * bounce;
                curRoll = 0;
                curY = baseY + Math.sin(u * Math.PI) * 1.1;
              }

              const curYaw = startYaw + fallSide * 0.35 * Math.min(1, dp * 1.25);
              entry.group.position.set(px, curY, pz);
              entry.group.rotation.set(curPitch, curYaw, curRoll);

              if (entry.leftLeg && entry.rightLeg) {
                const buckle = dp < 0.4 ? Math.sin((dp / 0.4) * Math.PI * 0.5) * 0.65 : 0.65 * (1 - (dp - 0.4) / 0.6);
                entry.leftLeg.rotation.x = 0.25 * dp - buckle * 0.4;
                entry.rightLeg.rotation.x = -0.18 * dp + buckle * 0.55;
              }
              if (entry.weaponGroup) {
                entry.weaponGroup.rotation.x = 0.62 * Math.min(1, dp * 1.3);
                entry.weaponGroup.rotation.z = fallSide * 0.28 * Math.min(1, dp * 1.2);
              }

              // Crimson decal fades/expands smoothly once the body hits the ground
              if (dp > 0.58) {
                const decalGrow = Math.min(1, (dp - 0.58) / 0.42);
                const easeGrow = 1 - (1 - decalGrow) * (1 - decalGrow);
                entry.corpseDecal.visible = true;
                entry.corpseDecal.scale.setScalar(0.15 + easeGrow * 0.85);
                entry.corpseDecal.position.set(decalX, decalY, decalZ);
                entry.corpseDecal.rotation.set(decalTiltX, 0, decalTiltZ);
              } else {
                entry.corpseDecal.visible = false;
              }
            } else if (unit.role === "tank" || unit.role === "truck") {
              if (unit.unitClass === "cavalry") {
                // Fallen warhorse & rider topple onto their side (NO fire, NO smoke, NO oil!)
                if (entry.wasAlive) {
                  entry.wasAlive = false;
                  entry.deathProgress = 0;
                }
                entry.deathProgress = Math.min(1, entry.deathProgress + simDt / 0.6);
                const dp = entry.deathProgress;
                const groundZ = sim.getGroundHeight(unit.pos[0], unit.pos[1]);
                const vYaw = Math.atan2(-unit.heading[1], unit.heading[0]);
                const ease = 1 - (1 - dp) * (1 - dp);
                const side = unit.index % 2 === 0 ? 1 : -1;
                entry.group.visible = true;
                entry.group.position.set(unit.pos[0], groundZ + 9 * (1 - ease) + 5 * ease, unit.pos[1]);
                entry.group.rotation.set(side * Math.PI * 0.48 * ease, vYaw, 0);
                entry.corpseDecal.visible = true;
                entry.corpseDecal.scale.setScalar(1.4 * ease);
                entry.corpseDecal.position.set(unit.pos[0], groundZ + 1.4, unit.pos[1]);
                if (entry.wreckFire) entry.wreckFire.visible = false;
                continue;
              }
              // Destroyed armored vehicle: cook-off shudder -> tilted charred wreck + dark oil/soot crater + rising fire & black smoke (NO blood!)
              if (entry.wasAlive) {
                entry.wasAlive = false;
                entry.deathProgress = 0;
                entry.wreckSmokeAccum = 0.25;
              }
              entry.deathProgress = Math.min(1, entry.deathProgress + simDt / 0.55);
              const dp = entry.deathProgress;
              const groundZ = sim.getGroundHeight(unit.pos[0], unit.pos[1]);
              const vYaw = Math.atan2(-unit.heading[1], unit.heading[0]);

              // Animated cook-off jolt then settle tilted onto blown tracks/tires
              const jolt = dp < 0.45 ? Math.sin((dp / 0.45) * Math.PI) * 7.5 : 0;
              const settleEase = 1 - (1 - dp) * (1 - dp);
              entry.group.visible = true;
              entry.group.position.set(
                unit.pos[0],
                groundZ - 2.5 * settleEase + jolt,
                unit.pos[1],
              );
              entry.group.rotation.set(
                0.15 * settleEase,
                vYaw + 0.08 * settleEase,
                -0.11 * settleEase,
              );

              // Dark charred oil/soot scorch stain underneath wreck
              entry.corpseDecal.visible = true;
              entry.corpseDecal.scale.setScalar(
                (unit.role === "tank" ? 3.2 : 2.5) * (0.4 + 0.6 * settleEase),
              );
              entry.corpseDecal.position.set(unit.pos[0], groundZ + 1.4, unit.pos[1]);

              // Flickering fire glow on engine deck / turret (frozen when paused)
              if (entry.wreckFire) {
                entry.wreckFire.visible = true;
                const flick = 0.78 + Math.sin(simTimeSec * 18 + unit.index * 3.1) * 0.22;
                const fireSc = (unit.role === "tank" ? 56 : 44) * flick;
                entry.wreckFire.scale.set(fireSc, fireSc * 1.15, 1);
                entry.wreckFire.position.set(
                  unit.pos[0],
                  groundZ + (unit.role === "tank" ? 42 : 38),
                  unit.pos[1],
                );
                entry.wreckFire.material.opacity = 0.55 + flick * 0.35;
              }

              // Continuous billowing black smoke column rising from burning wreck
              entry.wreckSmokeAccum += simDt;
              if (entry.wreckSmokeAccum >= 0.32 && envParticles.length < 130) {
                entry.wreckSmokeAccum = 0;
                const sMat = new THREE.SpriteMaterial({
                  map: smokeSpriteTex,
                  color: 0x171513,
                  transparent: true,
                  opacity: 0.62,
                  depthWrite: false,
                });
                const sp = new THREE.Sprite(sMat);
                const sc = (unit.role === "tank" ? 44 : 34) + Math.random() * 18;
                sp.scale.set(sc, sc, 1);
                sp.position.set(
                  unit.pos[0] + (Math.random() - 0.5) * 20,
                  groundZ + 38,
                  unit.pos[1] + (Math.random() - 0.5) * 20,
                );
                debrisGroup.add(sp);
                envParticles.push({
                  mesh: sp,
                  vx: 14 + (Math.random() - 0.5) * 16,
                  vy: 48 + Math.random() * 28,
                  vz: (Math.random() - 0.5) * 16,
                  age: 0,
                  maxAge: 2.2 + Math.random() * 1.0,
                  kind: "smoke",
                  baseScale: sc,
                  spinX: 0,
                  spinZ: 0,
                });
              }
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
                entry.group.rotation.x += simDt * 7.5 * tiltSign;
                entry.group.rotation.z += simDt * 9.5 * tiltSign;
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

          entry.wasAlive = true;
          entry.deathProgress = 0;
          entry.blastBlownUp = false;
          entry.ragdollLanded = false;
          entry.ragdollBounces = 0;
          entry.group.scale.set(1, 1, 1);
          if (entry.wreckFire) entry.wreckFire.visible = false;

          // Detect truck boarding / dismounting transitions for hop-in & jump-out animations
          const curMounted = unit.mountedInId ?? null;
          if (unit.role === "combatant" && curMounted !== entry.wasMountedInId) {
            if (curMounted) {
              const carrier = unitById.get(curMounted);
              entry.mountEntering = true;
              entry.mountAnim = 0.001;
              entry.mountFrom = [
                entry.group.position.x,
                entry.group.position.y,
                entry.group.position.z,
              ];
              entry.mountTo = carrier
                ? [carrier.pos[0], carrier.altitude + 24, carrier.pos[1]]
                : [unit.pos[0], unit.altitude + 20, unit.pos[1]];
            } else if (entry.wasMountedInId) {
              const oldCarrier = unitById.get(entry.wasMountedInId);
              entry.mountEntering = false;
              entry.mountAnim = 0.001;
              entry.mountFrom = oldCarrier
                ? [oldCarrier.pos[0], oldCarrier.altitude + 22, oldCarrier.pos[1]]
                : [unit.pos[0], unit.altitude + 20, unit.pos[1]];
              entry.mountTo = [unit.pos[0], unit.altitude + 0.6, unit.pos[1]];
            }
            entry.wasMountedInId = curMounted;
          }

          // Animate combatant hopping into the open truck rear, then seated visibly inside (+ X-ray outline through canvas!)
          if (unit.mountedInId) {
            const carrier = unitById.get(unit.mountedInId);
            const passengers = carrier?.passengers ?? [];
            const slotIdx = Math.max(0, passengers.indexOf(unit.id));
            // Compute bench seat inside open-back truck bed (local +X = truck nose, -X = open rear)
            const hx = carrier?.heading[0] ?? 1;
            const hz = carrier?.heading[1] ?? 0;
            const rx = -hz;
            const rz = hx;
            const benchSide = slotIdx % 2 === 0 ? -1 : 1;
            const rowIdx = Math.floor(slotIdx / 2);
            const localBack = -12 - rowIdx * 20;
            const localSide = benchSide * 14;
            const seatX = (carrier?.pos[0] ?? unit.pos[0]) + hx * localBack + rx * localSide;
            const seatZ = (carrier?.pos[1] ?? unit.pos[1]) + hz * localBack + rz * localSide;
            const seatY = (carrier?.altitude ?? unit.altitude) + 21;

            if (entry.mountEntering && entry.mountAnim > 0 && entry.mountAnim < 1) {
              entry.mountAnim = Math.min(1, entry.mountAnim + simDt / 0.34);
              const t = entry.mountAnim;
              const arcY = Math.sin(t * Math.PI) * 14;
              entry.group.visible = true;
              entry.group.position.set(
                entry.mountFrom[0] + (seatX - entry.mountFrom[0]) * t,
                entry.mountFrom[1] + (seatY - entry.mountFrom[1]) * t + arcY,
                entry.mountFrom[2] + (seatZ - entry.mountFrom[2]) * t,
              );
              const sc = 1 - t * 0.16;
              entry.group.scale.set(sc, sc, sc);
              entry.group.rotation.x = 0.25 * Math.sin(t * Math.PI);
              if (entry.leftLeg && entry.rightLeg) {
                entry.leftLeg.rotation.x = -0.95 * Math.sin(t * Math.PI);
                entry.rightLeg.rotation.x = -0.65 * Math.sin(t * Math.PI);
              }
            } else {
              // Seated on the interior troop bench facing inward across the open-back bed
              entry.group.visible = true;
              entry.group.scale.set(0.84, 0.84, 0.84);
              entry.group.position.set(seatX, seatY, seatZ);
              const faceInX = -rx * benchSide;
              const faceInZ = -rz * benchSide;
              entry.group.rotation.set(0, Math.atan2(faceInX, faceInZ), 0);
              if (entry.leftLeg && entry.rightLeg) {
                entry.leftLeg.rotation.x = -1.15;
                entry.rightLeg.rotation.x = -1.15;
              }
              if (entry.weaponGroup) {
                entry.weaponGroup.rotation.x = -0.25;
              }
            }
            // Show crisp team-colored X-ray outline through the truck canopy walls/roof
            if (entry.xrayGroup) {
              entry.xrayGroup.visible = true;
            }
            entry.selectRing.visible = false;
            entry.hpBarBg.visible = false;
            entry.hpBarFill.visible = false;
            entry.reloadBar.visible = false;
            entry.corpseDecal.visible = false;
            entry.prevAlt = unit.altitude;
            continue;
          }

          entry.group.scale.x = 1;
          entry.group.scale.z = 1;
          entry.group.visible = true;
          if (entry.xrayGroup && (frameCount + unit.index) % 8 === 0) {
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

          // Smooth rate-limited angular turning (no instant teleportation spins!)
          const targetYaw =
            unit.role === "tank" || unit.role === "truck"
              ? Math.atan2(-unit.heading[1], unit.heading[0])
              : Math.atan2(unit.heading[0], unit.heading[1]);
          let dYaw = targetYaw - entry.renderYaw;
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          const turnRate =
            unit.role === "tank"
              ? 1.75
              : unit.role === "truck"
                ? 2.85
                : unit.role === "drone"
                  ? 8.5
                  : 7.5;
          const maxTurnStep = turnRate * simDt;
          entry.renderYaw += Math.max(-maxTurnStep, Math.min(maxTurnStep, dYaw));
          entry.group.rotation.y = entry.renderYaw;

          if (unit.shotsFired > entry.prevShotsFired) {
            entry.prevShotsFired = unit.shotsFired;
            entry.attackAnim = 1.0;
          } else if (entry.attackAnim > 0) {
            entry.attackAnim = Math.max(0, entry.attackAnim - simDt * 2.5);
          }

          if (sim.era === "space") {
            // Pure zero-G 3D starship flight (NO ground height clamping, NO sand tracks!)
            entry.group.position.set(unit.pos[0], unit.altitude, unit.pos[1]);
            const pitch3d = Math.max(-0.55, Math.min(0.55, unit.vz * 0.0022));
            const bankRoll = Math.max(-0.55, Math.min(0.55, -dYaw * 0.65));
            if (unit.role === "tank" || unit.role === "truck") {
              entry.group.rotation.set(bankRoll, entry.renderYaw, pitch3d);
              if (entry.tankTurret) {
                const th = unit.turretHeading ?? unit.heading;
                const targetTurretYaw = Math.atan2(-th[1], th[0]);
                let dTur = targetTurretYaw - entry.renderTurretYaw;
                while (dTur > Math.PI) dTur -= Math.PI * 2;
                while (dTur < -Math.PI) dTur += Math.PI * 2;
                entry.renderTurretYaw += Math.max(-3.2 * simDt, Math.min(3.2 * simDt, dTur));
                entry.tankTurret.rotation.y = entry.renderTurretYaw - entry.renderYaw;
              }
            } else {
              entry.group.rotation.set(-pitch3d, entry.renderYaw, bankRoll);
            }
          } else if (unit.role === "tank" || unit.role === "truck") {
            // 4-corner wheel/track sampling for true 3D pitch + roll + crest clearance on uneven terrain
            const hx = Math.cos(entry.renderYaw);
            const hz = -Math.sin(entry.renderYaw);
            const rx = -hz;
            const rz = hx;
            const halfLen = unit.role === "tank" ? 64 : 62;
            const halfW = unit.role === "tank" ? 32 : 26;
            const hFL = sim.getGroundHeight(unit.pos[0] + hx * halfLen - rx * halfW, unit.pos[1] + hz * halfLen - rz * halfW);
            const hFR = sim.getGroundHeight(unit.pos[0] + hx * halfLen + rx * halfW, unit.pos[1] + hz * halfLen + rz * halfW);
            const hRL = sim.getGroundHeight(unit.pos[0] - hx * halfLen - rx * halfW, unit.pos[1] - hz * halfLen - rz * halfW);
            const hRR = sim.getGroundHeight(unit.pos[0] - hx * halfLen + rx * halfW, unit.pos[1] - hz * halfLen + rz * halfW);
            const hFront = (hFL + hFR) * 0.5;
            const hBack = (hRL + hRR) * 0.5;
            const hRight = (hFR + hRR) * 0.5;
            const hLeft = (hFL + hRL) * 0.5;
            const avg4 = (hFL + hFR + hRL + hRR) * 0.25;
            const slopePitch = Math.max(-0.35, Math.min(0.35, Math.atan2(hFront - hBack, halfLen * 2)));
            const slopeRoll = Math.max(-0.28, Math.min(0.28, Math.atan2(hRight - hLeft, halfW * 2)));
            entry.group.position.set(
              unit.pos[0],
              Math.max(y, avg4) + 1.8,
              unit.pos[1],
            );
            entry.group.rotation.set(slopeRoll, entry.renderYaw, slopePitch);

            // Cavalry gallop bounce + 4-leg articulated gallop stride + lance thrust!
            if (unit.unitClass === "cavalry") {
              const spd = Math.hypot(unit.vel[0], unit.vel[1]);
              if (spd > 15) {
                entry.stridePhase += simDt * (spd * 0.055);
                entry.group.position.y += Math.abs(Math.sin(entry.stridePhase)) * 5.2;
                entry.group.rotation.z += Math.sin(entry.stridePhase) * 0.085;
                if (entry.leftLeg && entry.rightLeg) {
                  entry.leftLeg.rotation.z = Math.sin(entry.stridePhase) * 0.68;
                  entry.rightLeg.rotation.z = Math.sin(entry.stridePhase + 2.15) * 0.68;
                }
              } else if (entry.leftLeg && entry.rightLeg) {
                entry.leftLeg.rotation.z *= Math.exp(-10 * simDt);
                entry.rightLeg.rotation.z *= Math.exp(-10 * simDt);
              }
              if (entry.weaponGroup) {
                const thrust = Math.sin(entry.attackAnim * Math.PI);
                entry.weaponGroup.position.x = 2 + thrust * 16;
                entry.weaponGroup.rotation.z = -thrust * 0.22;
              }
            } else if (unit.unitClass === "catapult" && entry.weaponGroup) {
              if (entry.attackAnim > 0) {
                entry.weaponGroup.rotation.z = -1.25 * Math.sin(entry.attackAnim * Math.PI * 0.85);
              } else if (unit.reloadTimer > 0) {
                const crankFrac = Math.min(1, unit.reloadTimer / 5.0);
                entry.weaponGroup.rotation.z = -0.75 * crankFrac;
              } else {
                entry.weaponGroup.rotation.z = 0;
              }
            }

            // Leave twin caterpillar tread / 6x6 tire trails in the sand when driving off-road!
            const trkDist = Math.hypot(
              unit.pos[0] - entry.lastTrackPos[0],
              unit.pos[1] - entry.lastTrackPos[1],
            );
            if (trkDist >= 20 && unit.unitClass !== "cavalry") {
              entry.lastTrackPos[0] = unit.pos[0];
              entry.lastTrackPos[1] = unit.pos[1];
              if (!isOnAsphaltRoad(unit.pos[0], unit.pos[1])) {
                const trackOff = unit.role === "tank" ? 32 : 24;
                const markLen = unit.role === "tank" ? 21 : 19;
                const markWid = unit.role === "tank" ? 13 : 6.5;
                for (const side of [-1, 1]) {
                  const tx = unit.pos[0] + rx * side * trackOff;
                  const tz = unit.pos[1] + rz * side * trackOff;
                  const ty = sim.getGroundHeight(tx, tz) + 0.95;
                  stampSandTrack(tx, ty, tz, entry.renderYaw, markLen, markWid);
                }
              }
            }

            // Animate physical wheel steering, wheel rolling, and tank metal caterpillar treads! (frozen when paused)
            const fwdSpeed = unit.vel[0] * hx + unit.vel[1] * hz;
            const wheelR = unit.role === "tank" ? 8.2 : 13.5;
            const spinDelta = (fwdSpeed / wheelR) * simDt;
            for (const w of entry.vehicleWheels) {
              w.rotation.z -= spinDelta;
            }
            if (unit.role === "truck") {
              const steerVis = -(unit.steerAngle ?? 0);
              for (const pivot of entry.frontSteerPivots) {
                pivot.rotation.y = steerVis;
              }
            } else {
              // Independently rotate the tank's armored turret & 120mm cannon toward its firing aim!
              if (entry.tankTurret) {
                const th = unit.turretHeading ?? unit.heading;
                const targetTurretYaw = Math.atan2(-th[1], th[0]);
                let dTur = targetTurretYaw - entry.renderTurretYaw;
                while (dTur > Math.PI) dTur -= Math.PI * 2;
                while (dTur < -Math.PI) dTur += Math.PI * 2;
                const maxTurStep = 3.2 * simDt;
                entry.renderTurretYaw += Math.max(-maxTurStep, Math.min(maxTurStep, dTur));
                entry.tankTurret.rotation.y = entry.renderTurretYaw - entry.renderYaw;
              }
              if (entry.tankTreads.length > 0) {
              // Roll metallic caterpillar track plates continuously around the track loop
              entry.treadPhase = (entry.treadPhase + (fwdSpeed * simDt) / 316) % 1;
              if (entry.treadPhase < 0) entry.treadPhase += 1;
              const topLen = 136;
              const loopHalf = topLen + 22;
              for (const tp of entry.tankTreads) {
                const u = (tp.u + entry.treadPhase) % 1;
                const s = u * loopHalf * 2;
                const tz = tp.side * 33.5;
                if (s < topLen) {
                  tp.mesh.position.set(-topLen / 2 + s, 17.5, tz);
                  tp.mesh.rotation.z = 0;
                } else if (s < loopHalf) {
                  const a = ((s - topLen) / 22) * Math.PI;
                  tp.mesh.position.set(topLen / 2 + Math.sin(a) * 8.5, 9.5 + Math.cos(a) * 8, tz);
                  tp.mesh.rotation.z = -a;
                } else if (s < loopHalf + topLen) {
                  const sb = s - loopHalf;
                  tp.mesh.position.set(topLen / 2 - sb, 1.5, tz);
                  tp.mesh.rotation.z = 0;
                } else {
                  const a = ((s - loopHalf - topLen) / 22) * Math.PI;
                  tp.mesh.position.set(-topLen / 2 - Math.sin(a) * 8.5, 9.5 - Math.cos(a) * 8, tz);
                  tp.mesh.rotation.z = -a;
                }
              }
            }
            }
          } else if (unit.role === "drone") {
            entry.group.position.y = y + Math.sin(simTimeSec * 12 + unit.index) * 2.2;
            // Nose-down dive / nose-up climb pitch from vertical velocity & forward speed
            const horizSpeed = Math.hypot(unit.vel[0], unit.vel[1]);
            const divePitch = Math.max(
              -0.55,
              Math.min(0.65, horizSpeed * 0.0012 - unit.vz * 0.0032),
            );
            entry.group.rotation.x = divePitch;
            for (const r of entry.rotors) {
              r.rotation.y += simDt * 28;
            }
            // Flapping wings for Medieval War Hawks!
            if (unit.unitClass === "hawk" && entry.leftLeg && entry.rightLeg) {
              const flap = Math.sin(simTimeSec * 14 + unit.index * 2.1) * 0.55;
              entry.leftLeg.rotation.z = flap;
              entry.rightLeg.rotation.z = -flap;
            }
          } else if (entry.leftLeg && entry.rightLeg) {
            // Smooth articulated crouch transition + high-knee stair climbing + truck jump-out hop
            const targetCrouch = unit.crouching ? 1 : 0;
            entry.crouchBlend += (targetCrouch - entry.crouchBlend) * (1 - Math.exp(-11 * simDt));
            const cb = entry.crouchBlend;

            const speed = Math.hypot(unit.vel[0], unit.vel[1]);
            const altVel = simDt > 0 ? (unit.altitude - entry.prevAlt) / Math.max(0.001, simDt) : 0;
            const isClimbingStairs = unit.buildingId !== null && Math.abs(altVel) > 22;

            entry.group.scale.y = 1 - cb * 0.06;
            const crouchDrop = cb * 5.0;

            if (!entry.mountEntering && entry.mountAnim > 0 && entry.mountAnim < 1) {
              // Dismount jump-out hop arc from truck tailgate to ground
              entry.mountAnim = Math.min(1, entry.mountAnim + simDt / 0.3);
              const t = entry.mountAnim;
              const hopY = Math.sin(t * Math.PI) * 14;
              entry.group.position.set(
                entry.mountFrom[0] + (unit.pos[0] - entry.mountFrom[0]) * t,
                entry.mountFrom[1] + (y + 0.6 - entry.mountFrom[1]) * t + hopY,
                entry.mountFrom[2] + (unit.pos[1] - entry.mountFrom[2]) * t,
              );
              entry.leftLeg.rotation.x = -0.65 * Math.sin(t * Math.PI);
              entry.rightLeg.rotation.x = 0.45 * Math.sin(t * Math.PI);
              entry.group.rotation.x = 0.25 * Math.sin(t * Math.PI);
            } else if (isClimbingStairs) {
              // High-knee stair stepping cadence (lean forward climbing up, brace back descending)
              const goingUp = altVel > 0;
              entry.stridePhase += simDt * 16;
              const stepSwing = Math.sin(entry.stridePhase) * 0.78;
              entry.leftLeg.rotation.x = (goingUp ? -0.35 : -0.1) + stepSwing;
              entry.rightLeg.rotation.x = (goingUp ? -0.35 : -0.1) - stepSwing;
              entry.group.position.y = y + Math.abs(Math.sin(entry.stridePhase)) * 2.2;
              entry.group.rotation.x = goingUp ? 0.26 : -0.14;
              if (entry.weaponGroup) {
                entry.weaponGroup.rotation.x = goingUp ? -0.22 : 0.16;
              }
            } else if (speed > 10) {
              entry.stridePhase += simDt * (speed * 0.085);
              const swing =
                Math.sin(entry.stridePhase) *
                (unit.sprinting ? 0.78 : 0.55 - cb * 0.2);
              entry.leftLeg.rotation.x = -cb * 0.35 + swing;
              entry.rightLeg.rotation.x = cb * 0.32 - swing;
              // Natural knee bend during stride & sprint (trailing/lifting leg bends cleanly at the knee!)
              const leftKnee = entry.leftLeg.getObjectByName("knee");
              const rightKnee = entry.rightLeg.getObjectByName("knee");
              const bendAmp = unit.sprinting ? 1.05 : 0.72;
              if (leftKnee) {
                leftKnee.rotation.x = Math.max(0, -Math.sin(entry.stridePhase - 0.55)) * bendAmp + cb * 0.45;
              }
              if (rightKnee) {
                rightKnee.rotation.x = Math.max(0, Math.sin(entry.stridePhase - 0.55)) * bendAmp + cb * 0.45;
              }
              entry.group.position.y =
                y -
                crouchDrop +
                Math.abs(Math.sin(entry.stridePhase)) *
                  (unit.sprinting ? 2.0 : 1.2 - cb * 0.55);
              entry.group.rotation.x =
                (unit.sprinting ? 0.14 : 0) + cb * 0.18;
            } else {
              // Idle tactical stance: smoothly transition into kneeling/crouched firing stance
              const idleLeft = -cb * 0.58;
              const idleRight = cb * 0.54;
              entry.leftLeg.rotation.x += (idleLeft - entry.leftLeg.rotation.x) * (1 - Math.exp(-12 * simDt));
              entry.rightLeg.rotation.x += (idleRight - entry.rightLeg.rotation.x) * (1 - Math.exp(-12 * simDt));
              const leftKnee = entry.leftLeg.getObjectByName("knee");
              const rightKnee = entry.rightLeg.getObjectByName("knee");
              if (leftKnee) {
                leftKnee.rotation.x += (cb * 1.05 - leftKnee.rotation.x) * (1 - Math.exp(-12 * simDt));
              }
              if (rightKnee) {
                rightKnee.rotation.x += (cb * 0.95 - rightKnee.rotation.x) * (1 - Math.exp(-12 * simDt));
              }
              entry.group.position.y = y + 0.6 - crouchDrop;
              entry.group.rotation.x = cb * 0.2;
            }
            if (entry.weaponGroup && !isClimbingStairs) {
              if (unit.unitClass === "knight") {
                // Dramatic overhead-to-diagonal broadsword slash animation!
                const slash = Math.sin(entry.attackAnim * Math.PI);
                entry.weaponGroup.rotation.x = -1.45 * slash;
                entry.weaponGroup.rotation.z = -0.55 * slash;
              } else if (unit.unitClass === "archer") {
                // Visible longbow draw-back during 1.45s arrow reload + release snap!
                if (entry.attackAnim > 0) {
                  const recoil = Math.sin(entry.attackAnim * Math.PI);
                  entry.weaponGroup.rotation.x = -0.28 * recoil;
                  entry.weaponGroup.position.z = 4.5 + 2.2 * recoil;
                } else if (unit.reloadTimer > 0) {
                  const drawFrac = Math.min(1, 1 - unit.reloadTimer / 1.45);
                  entry.weaponGroup.rotation.x = -0.18 * drawFrac;
                  entry.weaponGroup.position.z = 4.5 - 2.6 * drawFrac;
                } else {
                  entry.weaponGroup.rotation.x = 0;
                  entry.weaponGroup.position.z = 4.5;
                }
              } else {
                const targetWepX = isReloading ? 0.45 : -cb * 0.1;
                entry.weaponGroup.rotation.x += (targetWepX - entry.weaponGroup.rotation.x) * (1 - Math.exp(-12 * simDt));
                if (isSimRunning) entry.weaponGroup.rotation.z *= 0.85;
              }
            }
          }
          entry.prevAlt = unit.altitude;

          if (isSelected) {
            const markerY =
              unit.role === "drone"
                ? sim.getGroundHeight(unit.pos[0], unit.pos[1]) + 2.0
                : y + 1.8;
            const ringScale = unit.role === "tank" ? 2.6 : unit.role === "truck" ? 2.1 : 1;
            entry.selectRing.scale.setScalar(ringScale);
            entry.selectRing.position.set(unit.pos[0], markerY + 0.7, unit.pos[1]);
            sensorRing.visible = true;
            sensorRing.position.set(unit.pos[0], markerY + 0.9, unit.pos[1]);
            sensorRingMat.color.setHex(
              unit.team === "blue" ? blueColor : redColor,
            );
          }

          if (showHp) {
            const hpPct = Math.max(0.02, unit.hp / unit.maxHp);
            const barY =
              y +
              (unit.role === "drone"
                ? 18
                : unit.role === "tank"
                  ? 76
                  : unit.role === "truck"
                    ? 78
                    : 44);
            const barScale = unit.role === "tank" ? 2.2 : unit.role === "truck" ? 1.7 : 1;
            entry.hpBarBg.scale.set(barScale, barScale, 1);
            entry.hpBarBg.position.set(unit.pos[0], barY, unit.pos[1]);
            entry.hpBarBg.lookAt(camera.position);

            entry.hpBarFill.position.set(unit.pos[0], barY, unit.pos[1]);
            entry.hpBarFill.scale.set(hpPct * barScale, barScale, 1);
            entry.hpBarFill.lookAt(camera.position);
            (entry.hpBarFill.material as THREE.MeshBasicMaterial).color.setHex(
              hpPct > 0.45 ? 0x34d399 : 0xf43f5e,
            );
          }

          if (isReloading) {
            const isTankUnit = unit.role === "tank";
            const barY = y + (isTankUnit ? 86 : 49);
            const totalReload = isTankUnit ? 5.5 : 1.6;
            const barWidthScale = isTankUnit ? 2.2 : 1;
            entry.reloadBar.position.set(unit.pos[0], barY, unit.pos[1]);
            entry.reloadBar.scale.set(
              Math.max(0.08, 1 - unit.reloadTimer / totalReload) * barWidthScale,
              isTankUnit ? 1.6 : 1,
              1,
            );
            entry.reloadBar.lookAt(camera.position);
          }
        }

        // Update pooled 3D tracer bolts, AT rockets, shells, arrows, boulders, lasers & plasma torpedoes!
        let projIdx = 0;
        for (const p of sim.projectiles) {
          const isRocket = p.kind === "rocket";
          const isShell = p.kind === "shell";
          const isArrow = p.kind === "arrow";
          const isBoulder = p.kind === "boulder";
          const isLaser = p.kind === "laser";
          const isTorpedo = p.kind === "torpedo";
          const targetGeo = isShell
            ? shellGeo
            : isRocket
              ? rocketGeo
              : isArrow
                ? arrowGeo
                : isBoulder
                  ? boulderGeo
                  : isTorpedo
                    ? torpedoGeo
                    : isLaser
                      ? laserGeo
                      : tracerGeo;
          const targetMat = isShell
            ? shellMat
            : isRocket
              ? rocketMat
              : isArrow
                ? arrowMat
                : isBoulder
                  ? boulderMat
                  : isTorpedo
                    ? torpedoMat
                    : isLaser
                      ? p.team === "blue"
                        ? blueLaserMat
                        : redLaserMat
                      : p.team === "blue"
                        ? blueTracerMat
                        : redTracerMat;

          let m = projPool[projIdx];
          if (!m) {
            m = new THREE.Mesh(targetGeo, targetMat);
            projPool.push(m);
            projGroup.add(m);
          } else {
            if (m.geometry !== targetGeo) m.geometry = targetGeo;
            if (m.material !== targetMat) m.material = targetMat;
          }
          m.visible = true;
          m.position.set(p.pos[0], p.altitude, p.pos[1]);
          m.lookAt(p.pos[0] + p.vel[0], p.altitude + p.vz, p.pos[1] + p.vel[1]);
          projIdx += 1;

          // Bright smoke/fire contrail behind shells, rockets, flaming boulders & torpedoes so they're unmistakable!
          if (isSimRunning && (isShell || isRocket || isBoulder || isTorpedo) && frameCount % 2 === 0 && envParticles.length < 130) {
            const trailMat = new THREE.SpriteMaterial({
              map: smokeSpriteTex,
              color: isBoulder ? 0xff7b29 : isTorpedo ? 0xc084fc : isShell ? 0xf5d080 : 0xd4c8b8,
              transparent: true,
              opacity: isBoulder || isTorpedo ? 0.58 : 0.48,
              depthWrite: false,
            });
            const trailSp = new THREE.Sprite(trailMat);
            const sc = isBoulder || isTorpedo ? 22 : isShell ? 18 : 13;
            trailSp.scale.set(sc, sc, 1);
            trailSp.position.set(p.pos[0], p.altitude, p.pos[1]);
            debrisGroup.add(trailSp);
            envParticles.push({
              mesh: trailSp,
              vx: (Math.random() - 0.5) * 8,
              vy: isTorpedo ? 0 : 8 + Math.random() * 6,
              vz: (Math.random() - 0.5) * 8,
              age: 0,
              maxAge: 0.55,
              kind: "smoke",
              baseScale: sc,
              spinX: 0,
              spinZ: 0,
            });
          }
        }
        for (let i = projIdx; i < projPool.length; i++) {
          projPool[i].visible = false;
        }

        // Update pooled 3D ballistic frag grenades (+ pulsing crimson-orange danger ring so they're clearly visible!)
        let gIdx = 0;
        for (const g of sim.grenades) {
          let gMesh = grenadeBodyPool[gIdx];
          let led = grenadeLedPool[gIdx];
          let halo = grenadeHaloPool[gIdx];
          if (!gMesh) {
            gMesh = new THREE.Mesh(grenadeBodyGeo, grenadeBodyMat);
            grenadeBodyPool.push(gMesh);
            grenadeGroup.add(gMesh);
            led = new THREE.Mesh(grenadeLedGeo, grenadeLedOnMat);
            grenadeLedPool.push(led);
            grenadeGroup.add(led);
            halo = new THREE.Mesh(grenadeHaloGeo, grenadeHaloMat);
            grenadeHaloPool.push(halo);
            grenadeGroup.add(halo);
          }
          gMesh.visible = true;
          gMesh.position.set(g.pos[0], g.altitude, g.pos[1]);

          const blink = Math.floor(g.age * 12) % 2 === 0;
          led.visible = true;
          led.material = blink ? grenadeLedOnMat : grenadeLedOffMat;
          led.position.set(g.pos[0], g.altitude + 7.2, g.pos[1]);

          halo.visible = true;
          const pulse = 1 + Math.sin(g.age * 18) * 0.35;
          halo.scale.setScalar(pulse);
          halo.position.set(g.pos[0], Math.max(sim.getGroundHeight(g.pos[0], g.pos[1]) + 2.5, g.altitude), g.pos[1]);
          gIdx += 1;
        }
        for (let i = gIdx; i < grenadeBodyPool.length; i++) {
          grenadeBodyPool[i].visible = false;
          grenadeLedPool[i].visible = false;
          grenadeHaloPool[i].visible = false;
        }

        // Update pooled volumetric explosion & impact sprites (zero material creation/disposal per frame!)
        const acquireFxSprite = (
          tex: THREE.Texture,
          hex: number,
          opacity: number,
          additive: boolean,
        ): THREE.Sprite => {
          let sp = fxSpritePool[fxIdx];
          if (!sp) {
            const mat = new THREE.SpriteMaterial({
              map: tex,
              color: hex,
              transparent: true,
              opacity,
              blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
              depthWrite: false,
            });
            sp = new THREE.Sprite(mat);
            fxSpritePool.push(sp);
            fxGroup.add(sp);
          } else {
            const mat = sp.material;
            if (mat.map !== tex) {
              mat.map = tex;
              mat.needsUpdate = true;
            }
            const nextBlend = additive ? THREE.AdditiveBlending : THREE.NormalBlending;
            if (mat.blending !== nextBlend) {
              mat.blending = nextBlend;
              mat.needsUpdate = true;
            }
            mat.color.setHex(hex);
            mat.opacity = opacity;
          }
          sp.visible = true;
          fxIdx += 1;
          return sp;
        };

        let fxIdx = 0;
        for (const exp of sim.explosions) {
          if (!seenExplosionIds.has(exp.id)) {
            seenExplosionIds.add(exp.id);
            const groundZ = sim.getGroundHeight(exp.pos[0], exp.pos[1]);
            spawnEnvReaction(exp, groundZ);
          }
          const t = exp.age / exp.maxAge;
          if (exp.isBlast) {
            const coreScale = 28 + t * exp.scale * 2.1;
            const fireSp = acquireFxSprite(
              fireballSpriteTex,
              0xffffff,
              Math.max(0, (1 - t) * 0.95),
              true,
            );
            fireSp.position.set(exp.pos[0], exp.altitude + 10 + t * 22, exp.pos[1]);
            fireSp.scale.set(coreScale, coreScale * 0.85, 1);

            // In Space 3D vacuum, skip dark atmospheric smoke clouds — render clean plasma shockwave glow only!
            if (sim.era !== "space") {
              const cloudScale = 44 + t * exp.scale * 2.7;
              const cloudSp = acquireFxSprite(
                smokeSpriteTex,
                t < 0.35 ? 0xd97706 : 0x3f3a36,
                Math.max(0, (1 - t * 0.85) * 0.65),
                false,
              );
              cloudSp.position.set(exp.pos[0], exp.altitude + 16 + t * 34, exp.pos[1]);
              cloudSp.scale.set(cloudScale, cloudScale * 0.9, 1);
            }
          } else {
            const s = 10 + t * exp.scale * 1.4;
            const sp = acquireFxSprite(
              fireballSpriteTex,
              exp.team === "blue" ? 0xbae6fd : 0xfca5a5,
              Math.max(0, (1 - t) * 0.85),
              true,
            );
            sp.position.set(exp.pos[0], exp.altitude, exp.pos[1]);
            sp.scale.set(s, s, 1);
          }
        }
        for (let i = fxIdx; i < fxSpritePool.length; i++) {
          fxSpritePool[i].visible = false;
        }

        // Spawn 3D expanding radio wave rings + floating callout speech bubbles above transmitting units!
        const unitByName = new Map<string, ShipState>();
        for (const u of sim.ships) unitByName.set(u.name, u);

        for (const m of sim.recentTransmissions.slice(-8)) {
          if (seenRadioMsgIds.has(m.id)) continue;
          seenRadioMsgIds.add(m.id);
          const speaker = unitByName.get(m.from);
          if (!speaker || !speaker.alive) continue;

          const waveMat = new THREE.MeshBasicMaterial({
            color: m.team === "blue" ? 0x38bdf8 : 0xf87171,
            transparent: true,
            opacity: 0.78,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          const wave = new THREE.Mesh(radioWaveGeo, waveMat);
          wave.position.set(speaker.pos[0], speaker.altitude + 24, speaker.pos[1]);
          wave.scale.setScalar(18);
          radioFxGroup.add(wave);
          radioWaves.push({ mesh: wave, age: 0, maxAge: 1.05, unitName: speaker.name });

          // Keep at most 1 active speech bubble per speaker (and 6 total for clean visuals)
          for (let bi = radioBubbles.length - 1; bi >= 0; bi--) {
            if (radioBubbles[bi].unitName === speaker.name || radioBubbles.length >= 6) {
              radioBubbles[bi].tex.dispose();
              radioBubbles[bi].sprite.material.dispose();
              radioFxGroup.remove(radioBubbles[bi].sprite);
              radioBubbles.splice(bi, 1);
            }
          }
          const { sprite, tex } = createRadioBubbleSprite(
            formatRadioMessageBody(m),
            m.team === "blue",
          );
          const hOff = speaker.role === "tank" || speaker.role === "truck" ? 102 : 70;
          sprite.position.set(speaker.pos[0], speaker.altitude + hOff, speaker.pos[1]);
          radioFxGroup.add(sprite);
          radioBubbles.push({ sprite, tex, age: 0, maxAge: 2.6, unitName: speaker.name });
        }
        if (seenRadioMsgIds.size > 200) seenRadioMsgIds.clear();

        if (isSimRunning) {
          for (let i = radioWaves.length - 1; i >= 0; i--) {
            const rw = radioWaves[i];
            rw.age += simDt;
            if (rw.age >= rw.maxAge) {
              (rw.mesh.material as THREE.Material).dispose();
              radioFxGroup.remove(rw.mesh);
              radioWaves.splice(i, 1);
              continue;
            }
            const t = rw.age / rw.maxAge;
            const spk = unitByName.get(rw.unitName);
            if (spk) {
              rw.mesh.position.set(spk.pos[0], spk.altitude + 24 + t * 18, spk.pos[1]);
            }
            rw.mesh.scale.setScalar(18 + t * 145);
            (rw.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.78;
          }
          for (let i = radioBubbles.length - 1; i >= 0; i--) {
            const rb = radioBubbles[i];
            rb.age += simDt;
            if (rb.age >= rb.maxAge) {
              rb.tex.dispose();
              rb.sprite.material.dispose();
              radioFxGroup.remove(rb.sprite);
              radioBubbles.splice(i, 1);
              continue;
            }
            const t = rb.age / rb.maxAge;
            const spk = unitByName.get(rb.unitName);
            if (spk) {
              const hOff = spk.role === "tank" || spk.role === "truck" ? 104 : 72;
              rb.sprite.position.set(spk.pos[0], spk.altitude + hOff + t * 14, spk.pos[1]);
            }
            rb.sprite.material.opacity = t > 0.75 ? (1 - t) / 0.25 : 0.96;
          }
        }

        // Update circling overhead birds (tied to simulation clock so they freeze when paused!)
        const tSec = simTimeSec;
        for (const b of birds) {
          const ang = b.phase + tSec * b.speed;
          const bx = b.cx + Math.cos(ang) * b.orbitR;
          const bz = b.cz + Math.sin(ang) * b.orbitR;
          b.root.position.set(bx, b.alt + Math.sin(tSec * 0.8 + b.phase) * 14, bz);
          b.root.rotation.y = -ang;
          const flap = Math.sin(tSec * 7.5 + b.phase * 3) * 0.45;
          b.leftWing.rotation.z = flap;
          b.rightWing.rotation.z = -flap;
        }

        // Decay blast flash light & update flying debris / volumetric smoke plumes (frozen when paused!)
        if (isSimRunning) {
          if (blastFlashIntensity > 0.02) {
            blastFlashIntensity *= Math.exp(-12 * simDt);
            blastFlashLight.intensity = blastFlashIntensity;
          } else {
            blastFlashLight.intensity = 0;
          }

          for (let i = envParticles.length - 1; i >= 0; i--) {
            const p = envParticles[i];
            p.age += simDt;
            if (p.age >= p.maxAge) {
              if (p.kind === "smoke" && p.mesh instanceof THREE.Sprite) {
                p.mesh.material.dispose();
              }
              debrisGroup.remove(p.mesh);
              envParticles.splice(i, 1);
              continue;
            }
            const t = p.age / p.maxAge;
            if (p.kind === "smoke") {
              p.mesh.position.x += p.vx * simDt;
              p.mesh.position.y += p.vy * simDt;
              p.mesh.position.z += p.vz * simDt;
              p.vy *= Math.exp(-0.65 * simDt);
              const sc = p.baseScale * (1 + t * 2.2);
              p.mesh.scale.set(sc, sc, 1);
              if (p.mesh instanceof THREE.Sprite) {
                p.mesh.material.opacity = (1 - t) * 0.62;
              }
            } else {
              p.vy -= 380 * simDt;
              p.mesh.position.x += p.vx * simDt;
              p.mesh.position.y += p.vy * simDt;
              p.mesh.position.z += p.vz * simDt;
              p.mesh.rotation.x += p.spinX * simDt;
              p.mesh.rotation.z += p.spinZ * simDt;
              const gZ = sim.getGroundHeight(p.mesh.position.x, p.mesh.position.z) + (p.kind === "part" ? 3.2 : 1.5);
              if (p.mesh.position.y < gZ) {
                p.mesh.position.y = gZ;
                if (Math.abs(p.vy) > 45) {
                  p.vy = -p.vy * (p.kind === "part" ? 0.42 : 0.35);
                } else {
                  p.vy = 0;
                  p.spinX *= 0.2;
                  p.spinZ *= 0.2;
                }
                p.vx *= 0.58;
                p.vz *= 0.58;
              }
              if (p.kind !== "part") {
                p.mesh.scale.setScalar(Math.max(0.05, p.baseScale * (1 - t * 0.7)));
              }
            }
          }
        }
        // FPV camera tracking vs RTS overview camera
        const wantFpv = fpvRef.current && selectedRef.current !== null;
        const fpvUnit = wantFpv
          ? sim.ships.find((s) => s.id === selectedRef.current) ?? null
          : null;

        if (wantFpv && fpvUnit) {
          if (!wasFpv || fpvUnitId !== fpvUnit.id) {
            fpvInitialized = false;
            fpvYawOffset = 0;
            fpvPitchOffset = 0;
            fpvUnitId = fpvUnit.id;
            fpvPrevAmmo = fpvUnit.ammo;
            fpvRecoilZ = 0;
            fpvRecoilPitch = 0;
            fpvRecoilYaw = 0;
            fpvFlashTimer = 0;
          }
          wasFpv = true;

          // Hide watched unit's own model & HUD markers (except tanks, so you see the 120mm cannon barrel in FPV!)
          const watchedEntry = unitEntries.get(fpvUnit.id);
          if (watchedEntry && fpvUnit.alive) {
            if (fpvUnit.role !== "tank") {
              watchedEntry.group.visible = false;
            }
            watchedEntry.selectRing.visible = false;
            watchedEntry.hpBarBg.visible = false;
            watchedEntry.hpBarFill.visible = false;
            watchedEntry.reloadBar.visible = false;
            sensorRing.visible = false;
          }

          const baseFov = fpvUnit.role === "drone" ? 76 : fpvUnit.role === "tank" ? 68 : 64;
          const nextFov = Math.max(42, Math.min(98, baseFov + fpvFovZoom));
          const targetNear = fpvUnit.role === "combatant" ? 0.18 : 2;
          if (Math.abs(camera.fov - nextFov) > 0.1 || camera.near !== targetNear) {
            camera.fov = nextFov;
            camera.near = targetNear;
            camera.updateProjectionMatrix();
          }

          const aimVec =
            fpvUnit.role === "tank"
              ? (fpvUnit.turretHeading ?? fpvUnit.heading)
              : fpvUnit.heading;
          const baseYaw = Math.atan2(aimVec[0], aimVec[1]) + fpvYawOffset;
          const dirX = Math.sin(baseYaw);
          const dirZ = Math.cos(baseYaw);
          const horizSpd = Math.hypot(fpvUnit.vel[0], fpvUnit.vel[1]);

          if (fpvUnit.role === "tank") {
            fpvWeapon.root.visible = false;
            fpvWeapon.muzzleLight.intensity = 0;
            // Commander/gunner sight mounted on top of the rotating turret looking right down the 120mm barrel!
            const turretX = fpvUnit.pos[0] + fpvUnit.heading[0] * 8;
            const turretZ = fpvUnit.pos[1] + fpvUnit.heading[1] * 8;
            fpvDesiredPos.set(
              turretX + dirX * 22,
              fpvUnit.altitude + 57,
              turretZ + dirZ * 22,
            );
            const lookPitch = Math.max(-0.55, Math.min(0.45, -0.075 + fpvPitchOffset));
            const lookDist = 360;
            fpvDesiredLook.set(
              fpvDesiredPos.x + dirX * Math.cos(lookPitch) * lookDist,
              fpvDesiredPos.y + Math.sin(lookPitch) * lookDist,
              fpvDesiredPos.z + dirZ * Math.cos(lookPitch) * lookDist,
            );
          } else if (fpvUnit.role === "truck") {
            fpvWeapon.root.visible = false;
            fpvWeapon.muzzleLight.intensity = 0;
            fpvDesiredPos.set(
              fpvUnit.pos[0] + dirX * 22,
              fpvUnit.altitude + 58,
              fpvUnit.pos[1] + dirZ * 22,
            );
            const lookPitch = Math.max(-0.55, Math.min(0.45, -0.05 + fpvPitchOffset));
            const lookDist = 360;
            fpvDesiredLook.set(
              fpvDesiredPos.x + dirX * Math.cos(lookPitch) * lookDist,
              fpvDesiredPos.y + Math.sin(lookPitch) * lookDist,
              fpvDesiredPos.z + dirZ * Math.cos(lookPitch) * lookDist,
            );
          } else if (fpvUnit.role === "drone") {
            fpvWeapon.root.visible = false;
            fpvWeapon.muzzleLight.intensity = 0;
            // Nose-mounted FPV drone camera with dynamic dive pitch
            const divePitch = Math.max(
              -0.75,
              Math.min(0.55, fpvUnit.vz * 0.004 - horizSpd * 0.00055 + fpvPitchOffset),
            );
            fpvDesiredPos.set(
              fpvUnit.pos[0] + dirX * 9,
              fpvUnit.altitude + 2.5,
              fpvUnit.pos[1] + dirZ * 9,
            );
            const lookDist = 260;
            fpvDesiredLook.set(
              fpvDesiredPos.x + dirX * Math.cos(divePitch) * lookDist,
              fpvDesiredPos.y + Math.sin(divePitch) * lookDist,
              fpvDesiredPos.z + dirZ * Math.cos(divePitch) * lookDist,
            );
          } else {
            // Soldier helmet-cam + first-person carbine viewmodel with smooth crouch & death-collapse transitions
            const cb = watchedEntry?.crouchBlend ?? (fpvUnit.crouching ? 1 : 0);
            const dp = watchedEntry?.deathProgress ?? (fpvUnit.alive ? 0 : 1);
            const eyeBase = 30.2 - cb * 8.6;
            const stridePhase = watchedEntry?.stridePhase ?? 0;
            const strideBob =
              fpvUnit.alive && horizSpd > 10
                ? Math.sin(stridePhase * 2) * (fpvUnit.sprinting ? 1.15 : 0.6)
                : 0;
            const eyeY = fpvUnit.alive
              ? fpvUnit.altitude + eyeBase + strideBob
              : fpvUnit.altitude + eyeBase * (1 - dp * dp * 0.72);
            fpvDesiredPos.set(
              fpvUnit.pos[0] + dirX * 4.5,
              eyeY,
              fpvUnit.pos[1] + dirZ * 4.5,
            );
            const deathTiltPitch = fpvUnit.alive ? 0 : -dp * dp * 0.35;
            const lookPitch = Math.max(-0.65, Math.min(0.65, -0.04 + fpvPitchOffset + deathTiltPitch));
            const lookDist = 280;
            fpvDesiredLook.set(
              fpvDesiredPos.x + dirX * Math.cos(lookPitch) * lookDist,
              fpvDesiredPos.y + Math.sin(lookPitch) * lookDist,
              fpvDesiredPos.z + dirZ * Math.cos(lookPitch) * lookDist,
            );

            // Detect soldier firing a shot from ammo decrement
            if (fpvUnit.alive && fpvPrevAmmo >= 0 && fpvUnit.ammo < fpvPrevAmmo) {
              fpvRecoilZ = Math.min(0.18, fpvRecoilZ + 0.11);
              fpvRecoilPitch = Math.min(0.16, fpvRecoilPitch + 0.085);
              fpvRecoilYaw = (Math.random() - 0.5) * 0.04;
              fpvFlashTimer = 0.075;
              const fScale = 0.36 + Math.random() * 0.24;
              fpvWeapon.muzzleFlash.scale.set(fScale, fScale, 1);
              fpvWeapon.muzzleFlash.material.rotation = Math.random() * Math.PI * 2;

              // Eject spinning brass shell casing from right ejection port
              if (fpvShells.length < 16) {
                const shell = new THREE.Mesh(fpvWeapon.shellGeo, fpvWeapon.shellMat);
                shell.position.set(0.42, -0.31, -0.84);
                shell.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
                fpvWeapon.shellsGroup.add(shell);
                fpvShells.push({
                  mesh: shell,
                  vx: 0.9 + Math.random() * 0.55,
                  vy: 0.65 + Math.random() * 0.45,
                  vz: 0.15 + Math.random() * 0.25,
                  age: 0,
                });
              }
            }
            fpvPrevAmmo = fpvUnit.ammo;

            // Spring-recover recoil & muzzle flash (frozen when paused)
            const recDecay = Math.exp(-18 * simDt);
            fpvRecoilZ *= recDecay;
            fpvRecoilPitch *= recDecay;
            fpvRecoilYaw *= recDecay;
            if (fpvFlashTimer > 0) {
              fpvFlashTimer = Math.max(0, fpvFlashTimer - simDt);
              const fAlpha = fpvFlashTimer / 0.075;
              fpvWeapon.muzzleFlash.visible = true;
              fpvWeapon.muzzleFlash.material.opacity = fAlpha;
              fpvWeapon.muzzleLight.intensity = fAlpha * 5.5;
            } else {
              fpvWeapon.muzzleFlash.visible = false;
              fpvWeapon.muzzleLight.intensity = 0;
            }

            // Reload & sprint weapon poses + subtle movement sway
            const wantReload = fpvUnit.reloadTimer > 0 ? 1 : 0;
            fpvReloadTilt += (wantReload - fpvReloadTilt) * Math.min(1, simDt * 10);
            const sprintFactor = fpvUnit.sprinting && horizSpd > 20 ? 1 : 0;
            const moveAmp = fpvUnit.alive && horizSpd > 10 ? (fpvUnit.sprinting ? 0.022 : 0.011) : 0.002;
            const swayX = Math.cos(stridePhase) * moveAmp;
            const swayY = Math.abs(Math.sin(stridePhase)) * moveAmp * 1.1;

            fpvWeapon.root.visible = fpvUnit.alive;
            // Counter-rotate weapon root by free-look head offset so spinning the FPV camera
            // turns your head independently without spinning the soldier's rifle!
            fpvWeapon.root.rotation.order = "YXZ";
            fpvWeapon.root.rotation.set(-fpvPitchOffset, -fpvYawOffset, 0);
            fpvWeapon.gunPivot.position.set(
              0.32 + swayX - fpvReloadTilt * 0.08,
              -0.33 - swayY - (fpvUnit.crouching ? 0.02 : 0) - fpvReloadTilt * 0.09 - sprintFactor * 0.04,
              -0.78 + fpvRecoilZ,
            );
            fpvWeapon.gunPivot.rotation.set(
              0.02 + fpvRecoilPitch + fpvReloadTilt * 0.45 - sprintFactor * 0.14,
              0.06 + fpvRecoilYaw + fpvReloadTilt * 0.32 + sprintFactor * 0.28,
              -0.02 + fpvReloadTilt * 0.55 + sprintFactor * 0.18,
            );

            // Animate ejected brass shells in camera space (frozen when paused)
            if (isSimRunning) {
              for (let i = fpvShells.length - 1; i >= 0; i--) {
                const sh = fpvShells[i];
                sh.age += simDt;
                if (sh.age > 0.55) {
                  fpvWeapon.shellsGroup.remove(sh.mesh);
                  fpvShells.splice(i, 1);
                  continue;
                }
                sh.vy -= 4.8 * simDt;
                sh.mesh.position.x += sh.vx * simDt;
                sh.mesh.position.y += sh.vy * simDt;
                sh.mesh.position.z += sh.vz * simDt;
                sh.mesh.rotation.x += simDt * 18;
                sh.mesh.rotation.z += simDt * 14;
              }
            }
          }

          if (!fpvInitialized) {
            fpvPos.copy(fpvDesiredPos);
            fpvLook.copy(fpvDesiredLook);
            fpvInitialized = true;
          } else {
            const posAlpha = 1 - Math.exp(-22 * dt);
            const lookAlpha = 1 - Math.exp(-14 * dt);
            fpvPos.lerp(fpvDesiredPos, posAlpha);
            fpvLook.lerp(fpvDesiredLook, lookAlpha);
          }
          camera.position.copy(fpvPos);
          camera.lookAt(fpvLook);
        } else if (wasFpv) {
          wasFpv = false;
          fpvUnitId = null;
          fpvInitialized = false;
          fpvYawOffset = 0;
          fpvPitchOffset = 0;
          fpvFovZoom = 0;
          fpvPrevAmmo = -1;
          fpvFlashTimer = 0;
          fpvWeapon.root.visible = false;
          fpvWeapon.muzzleFlash.visible = false;
          fpvWeapon.muzzleLight.intensity = 0;
          camera.fov = 42;
          camera.near = 15;
          camera.updateProjectionMatrix();
          updateCamera();
        }
      }

      // Dynamically focus the shadow frustum around the camera target / FPV unit for razor-sharp shadows!
      const shadowFocusX = wasFpv ? camera.position.x : target.x;
      const shadowFocusZ = wasFpv ? camera.position.z : target.z;
      const nextShadowHalf = wasFpv
        ? 1150
        : Math.max(1200, Math.min(4800, radius * 0.62));
      if (Math.abs(sun.shadow.camera.right - nextShadowHalf) > 40) {
        sun.shadow.camera.left = -nextShadowHalf;
        sun.shadow.camera.right = nextShadowHalf;
        sun.shadow.camera.top = nextShadowHalf;
        sun.shadow.camera.bottom = -nextShadowHalf;
        sun.shadow.camera.updateProjectionMatrix();
      }
      sun.target.position.set(shadowFocusX, 0, shadowFocusZ);
      sun.position.set(
        shadowFocusX + sunDir.x * 6400,
        sunDir.y * 6400,
        shadowFocusZ + sunDir.z * 6400,
      );

      renderer.render(scene, camera);

      // Update live Compass HUD dial directly from camera forward heading (-Z = North = 0°)
      const camFwd = new THREE.Vector3();
      camera.getWorldDirection(camFwd);
      const headingRad = Math.atan2(camFwd.x, -camFwd.z);
      const headingDeg = ((Math.round((headingRad * 180) / Math.PI) % 360) + 360) % 360;
      if (compassDialRef.current) {
        compassDialRef.current.style.transform = `rotate(${-headingDeg}deg)`;
      }
      if (compassDegRef.current) {
        compassDegRef.current.textContent = `${String(headingDeg).padStart(3, "0")}°`;
      }

      // Update live FPS + draw-call badge directly via DOM ref (zero React re-renders!)
      const fpsElapsed = now - fpsLastSample;
      if (fpsElapsed >= 400) {
        const fps = Math.round((fpsFrames * 1000) / fpsElapsed);
        fpsFrames = 0;
        fpsLastSample = now;
        const el = fpsRef?.current;
        if (el) {
          el.textContent = `${fps} FPS · ${renderer.info.render.calls} dc`;
          el.style.color =
            fps >= 50 ? "#4ade80" : fps >= 30 ? "#fbbf24" : "#f87171";
        }
      }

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
      window.removeEventListener("pointerup", onPointerUpOrCancel);
      window.removeEventListener("pointercancel", onPointerUpOrCancel);
      domEl.removeEventListener("wheel", onWheel);
      domEl.removeEventListener("contextmenu", onContextMenu);
      domEl.removeEventListener("dblclick", onDblClick);
      clearEnvEffects();
      for (const sp of fxSpritePool) sp.material.dispose();
      debrisGeo.dispose();
      debrisMat.dispose();
      blastChunkMat.dispose();
      blastGearMat.dispose();
      partUpperTorsoGeo.dispose();
      partLowerBodyGeo.dispose();
      partLimbGeo.dispose();
      partHelmetGeo.dispose();
      partRifleGeo.dispose();
      partBlueUniformMat.dispose();
      partRedUniformMat.dispose();
      partBlueHelmetMat.dispose();
      partRedHelmetMat.dispose();
      sparkMat.dispose();
      fpvWeapon.dispose();
      fireballSpriteTex.dispose();
      smokeSpriteTex.dispose();
      birdWingGeo.dispose();
      birdMat.dispose();
      scorchDecalGeo.dispose();
      scorchDecalMat.dispose();
      radioWaveGeo.dispose();
      craterPitTex.dispose();
      craterRimGeo.dispose();
      craterRimMat.dispose();
      trackMarkGeo.dispose();
      trackMarkMat.dispose();
      bulletMarkMat.dispose();
      if (terrainMesh) {
        terrainMesh.geometry.dispose();
        (terrainMesh.material as THREE.Material).dispose();
      }
      skyDomeGeo.dispose();
      skyDomeMat.dispose();
      skyDomeTex.dispose();
      envRT.dispose();
      outerGroundMat.dispose();
      if (compoundGroup) {
        disposeGroupGeometries(compoundGroup);
      }
      if (streetscapeGroup) {
        disposeGroupGeometries(streetscapeGroup);
      }
      disposeCompoundMaterials(compoundMats);
      disposeStreetscapeMaterials(streetMats);
      terrainTex.dispose();
      renderer.dispose();
    };
  }, [simRef, theme]);

  return (
    <div className="relative w-full h-full">
      <div
        ref={containerRef}
        className="w-full h-full cursor-grab active:cursor-grabbing select-none touch-none"
        aria-label="Tilted 3D tactical combat arena"
      />
      {/* Live 3D Camera Compass (top-right, clear of map pills & bottom-left event log) */}
      <button
        type="button"
        onClick={() => snapNorthRef.current?.()}
        title="Click to snap North-up"
        className="absolute top-14 right-3 z-20 flex flex-col items-center gap-0.5 select-none group cursor-pointer"
      >
        <div className="relative w-12 h-12 rounded-full bg-slate-950/75 border border-slate-700/80 backdrop-blur-sm shadow-lg flex items-center justify-center group-hover:border-sky-400/80 transition-colors">
          {/* Fixed top lubber triangle */}
          <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-0 h-0 border-l-[4px] border-r-[4px] border-b-[5px] border-l-transparent border-r-transparent border-b-sky-400" />
          {/* Rotating cardinal rose */}
          <div
            ref={compassDialRef}
            className="relative w-full h-full will-change-transform"
          >
            <span className="absolute top-0.5 left-1/2 -translate-x-1/2 text-[9px] font-bold text-rose-400 leading-none">
              N
            </span>
            <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 text-[8px] font-semibold text-slate-400 leading-none">
              S
            </span>
            <span className="absolute right-1 top-1/2 -translate-y-1/2 text-[8px] font-semibold text-slate-400 leading-none">
              E
            </span>
            <span className="absolute left-1 top-1/2 -translate-y-1/2 text-[8px] font-semibold text-slate-400 leading-none">
              W
            </span>
            {/* Center needle */}
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-1 h-4 flex flex-col">
              <div className="w-full h-1/2 bg-rose-500 rounded-t-full" />
              <div className="w-full h-1/2 bg-slate-400 rounded-b-full" />
            </div>
          </div>
        </div>
        <span
          ref={compassDegRef}
          className="text-[10px] font-mono font-semibold text-slate-200 bg-slate-950/75 px-1.5 py-0.5 rounded border border-slate-800/80 leading-none"
        >
          000°
        </span>
      </button>
    </div>
  );
}
