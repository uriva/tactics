import { useEffect, useRef } from "react";
import * as THREE from "three";
import {
  ARENA_RADIUS,
  SENSOR_RANGE,
  type BattleSimulation,
} from "../sim/engine.ts";
import type { ArenaStructure, ShipState } from "../sim/types.ts";

interface Arena3DProps {
  simRef: React.RefObject<BattleSimulation>;
  theme: "light" | "dark";
  selectedShipId: string | null;
  onSelectShip: (shipId: string | null) => void;
  onFrameUiSync: () => void;
  speedMultiplier: number;
}

function createCombatantMesh(colorHex: number, helmetHex: number): THREE.Group {
  const group = new THREE.Group();

  // Tactical torso / vest
  const torso = new THREE.Mesh(
    new THREE.CylinderGeometry(8.5, 10, 22, 10),
    new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.55,
      metalness: 0.15,
    }),
  );
  torso.position.y = 13;
  torso.castShadow = true;
  torso.receiveShadow = true;
  group.add(torso);

  // Helmet
  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(6.8, 12, 10),
    new THREE.MeshStandardMaterial({
      color: helmetHex,
      roughness: 0.4,
      metalness: 0.25,
    }),
  );
  helmet.position.y = 28;
  helmet.castShadow = true;
  group.add(helmet);

  // Rifle barrel pointing along +Z
  const rifle = new THREE.Mesh(
    new THREE.BoxGeometry(2.8, 3.0, 26),
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.35,
      metalness: 0.65,
    }),
  );
  rifle.position.set(5.5, 19, 12);
  rifle.castShadow = true;
  group.add(rifle);

  return group;
}

function createDroneMesh(colorHex: number): {
  group: THREE.Group;
  rotors: THREE.Mesh[];
} {
  const group = new THREE.Group();

  // Central FPV chassis + payload
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(14, 6, 18),
    new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.4,
      metalness: 0.5,
    }),
  );
  body.castShadow = true;
  group.add(body);

  // Team beacon LED on top
  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(4.2, 10, 8),
    new THREE.MeshBasicMaterial({ color: colorHex }),
  );
  beacon.position.y = 4.2;
  group.add(beacon);

  // X-frame arms + 4 spinning rotor discs
  const armMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.5,
  });
  const arm1 = new THREE.Mesh(new THREE.BoxGeometry(34, 2.2, 2.6), armMat);
  arm1.rotation.y = Math.PI / 4;
  group.add(arm1);
  const arm2 = new THREE.Mesh(new THREE.BoxGeometry(34, 2.2, 2.6), armMat);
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

  return { group, rotors };
}

function createTerrainTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;

  // Arid earth / dusty tarmac base
  ctx.fillStyle = isDark ? "#26282b" : "#b8ad9b";
  ctx.fillRect(0, 0, 512, 512);

  // Fine mineral / soil noise grain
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
        ? "rgba(10,12,16,0.22)"
        : "rgba(92,80,64,0.16)"
      : isDark
        ? "rgba(85,82,74,0.14)"
        : "rgba(230,220,200,0.18)";
    ctx.fillRect(x, y, r, r);
  }

  // Subtle concrete paving joint lines
  ctx.strokeStyle = isDark ? "rgba(255,255,255,0.035)" : "rgba(60,52,42,0.08)";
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
  tex.repeat.set(9, 9);
  return tex;
}

function createConcreteTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = isDark ? "#5b6068" : "#aba396";
  ctx.fillRect(0, 0, 256, 256);

  // Subtle weathered concrete panels & window slits
  for (let y = 0; y < 256; y += 32) {
    ctx.fillStyle = y % 64 === 0 ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.04)";
    ctx.fillRect(0, y, 256, 2);
  }
  ctx.fillStyle = isDark ? "rgba(15,20,28,0.55)" : "rgba(45,50,58,0.45)";
  for (let row = 44; row < 210; row += 76) {
    for (let col = 20; col < 230; col += 48) {
      ctx.fillRect(col, row, 24, 18);
    }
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

function buildCompoundMeshes(
  structures: ArenaStructure[],
  isDark: boolean,
): THREE.Group {
  const group = new THREE.Group();

  const concreteTex = createConcreteTexture(isDark);
  const buildingMat = new THREE.MeshStandardMaterial({
    map: concreteTex,
    roughness: 0.9,
    metalness: 0.05,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x383c42 : 0x7a756c,
    roughness: 0.95,
  });
  const parapetMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x565c64 : 0xa59d90,
    roughness: 0.9,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x64686e : 0x9e978b,
    roughness: 0.94,
  });
  const oliveCrateMat = new THREE.MeshStandardMaterial({
    map: createContainerTexture(isDark ? "#4a5948" : "#5d6e58"),
    roughness: 0.78,
    metalness: 0.22,
  });
  const rustCrateMat = new THREE.MeshStandardMaterial({
    map: createContainerTexture(isDark ? "#6b483d" : "#875849"),
    roughness: 0.8,
    metalness: 0.2,
  });

  structures.forEach((st, idx) => {
    const mat =
      st.kind === "building"
        ? buildingMat
        : st.kind === "wall"
          ? wallMat
          : idx % 2 === 0
            ? oliveCrateMat
            : rustCrateMat;

    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(st.w, st.height, st.h),
      mat,
    );
    mesh.position.set(st.pos[0], st.height / 2, st.pos[1]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    if (st.kind === "building") {
      // Dark gravel roof + raised parapet walls + rooftop HVAC & comms mast
      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(st.w - 14, 3, st.h - 14),
        roofMat,
      );
      roof.position.set(st.pos[0], st.height + 1.5, st.pos[1]);
      roof.receiveShadow = true;
      group.add(roof);

      const pH = 7;
      const pT = 7;
      const pN = new THREE.Mesh(new THREE.BoxGeometry(st.w, pH, pT), parapetMat);
      pN.position.set(st.pos[0], st.height + pH / 2, st.pos[1] - st.h / 2 + pT / 2);
      const pS = pN.clone();
      pS.position.z = st.pos[1] + st.h / 2 - pT / 2;
      const pW = new THREE.Mesh(new THREE.BoxGeometry(pT, pH, st.h), parapetMat);
      pW.position.set(st.pos[0] - st.w / 2 + pT / 2, st.height + pH / 2, st.pos[1]);
      const pE = pW.clone();
      pE.position.x = st.pos[0] + st.w / 2 - pT / 2;
      group.add(pN, pS, pW, pE);

      const hvac = new THREE.Mesh(
        new THREE.BoxGeometry(36, 14, 24),
        wallMat,
      );
      hvac.position.set(
        st.pos[0] - st.w * 0.24,
        st.height + 9,
        st.pos[1] - st.h * 0.16,
      );
      hvac.castShadow = true;
      group.add(hvac);

      const mast = new THREE.Mesh(
        new THREE.CylinderGeometry(1.2, 1.8, 36, 6),
        wallMat,
      );
      mast.position.set(
        st.pos[0] + st.w * 0.3,
        st.height + 18,
        st.pos[1] + st.h * 0.2,
      );
      group.add(mast);
    }
  });

  // Subtle decorative arid scrub & boulders around outer perimeter for Earth realism
  const bushMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x354032 : 0x5c6b4d,
    roughness: 0.95,
  });
  const rockMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x45423d : 0x877e71,
    roughness: 0.95,
    flatShading: true,
  });
  for (let i = 0; i < 34; i++) {
    const angle = (i / 34) * Math.PI * 2 + (i % 3) * 0.12;
    const dist = ARENA_RADIUS + 45 + (i % 5) * 95;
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

    const isDark = theme === "dark";
    const scene = new THREE.Scene();
    const skyColor = isDark ? 0x141922 : 0xd5dce6;
    scene.background = new THREE.Color(skyColor);
    scene.fog = new THREE.FogExp2(skyColor, 0.00014);

    const camera = new THREE.PerspectiveCamera(
      42,
      container.clientWidth / Math.max(1, container.clientHeight),
      10,
      12000,
    );

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    // Earth daylight lighting + crisp cast shadows
    const hemi = new THREE.HemisphereLight(
      isDark ? 0x94a3b8 : 0xf8fafc,
      isDark ? 0x1e293b : 0x64748b,
      isDark ? 0.72 : 0.85,
    );
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff7ed, isDark ? 1.45 : 1.55);
    sun.position.set(-900, 1400, -700);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 2048;
    sun.shadow.mapSize.height = 2048;
    sun.shadow.camera.near = 200;
    sun.shadow.camera.far = 4200;
    const dShadow = 1350;
    sun.shadow.camera.left = -dShadow;
    sun.shadow.camera.right = dShadow;
    sun.shadow.camera.top = dShadow;
    sun.shadow.camera.bottom = -dShadow;
    sun.shadow.bias = -0.0005;
    scene.add(sun);

    // Earth terrain plain outside operational perimeter
    const terrainTex = createTerrainTexture(isDark);
    const outerGround = new THREE.Mesh(
      new THREE.PlaneGeometry(12000, 12000),
      new THREE.MeshStandardMaterial({
        color: isDark ? 0x1b1d20 : 0xa99c87,
        roughness: 0.97,
      }),
    );
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.y = -2;
    outerGround.receiveShadow = true;
    scene.add(outerGround);

    // Circular urban operational zone with textured arid earth/concrete
    const arenaDisc = new THREE.Mesh(
      new THREE.CircleGeometry(ARENA_RADIUS, 72),
      new THREE.MeshStandardMaterial({
        map: terrainTex,
        roughness: 0.94,
      }),
    );
    arenaDisc.rotation.x = -Math.PI / 2;
    arenaDisc.receiveShadow = true;
    scene.add(arenaDisc);

    // Weathered mid asphalt road strip with center dashes
    const midRoad = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA_RADIUS * 1.9, 104),
      new THREE.MeshStandardMaterial({
        color: isDark ? 0x1a1d22 : 0x5c5b59,
        roughness: 0.96,
      }),
    );
    midRoad.rotation.x = -Math.PI / 2;
    midRoad.position.y = 0.5;
    midRoad.receiveShadow = true;
    scene.add(midRoad);

    const dashMat = new THREE.MeshBasicMaterial({
      color: isDark ? 0x9ca3af : 0xe5dec9,
      transparent: true,
      opacity: 0.35,
    });
    for (let dx = -920; dx <= 920; dx += 110) {
      const dash = new THREE.Mesh(new THREE.PlaneGeometry(52, 6), dashMat);
      dash.rotation.x = -Math.PI / 2;
      dash.position.set(dx, 0.9, 0);
      scene.add(dash);
    }

    // Subtle 200u tactical grid on the Earth ground plane
    const grid = new THREE.GridHelper(
      ARENA_RADIUS * 2,
      11,
      isDark ? 0x334155 : 0x94a3b8,
      isDark ? 0x27303f : 0xb8c2cf,
    );
    grid.position.y = 0.8;
    const gridMat = grid.material as THREE.Material;
    gridMat.transparent = true;
    gridMat.opacity = isDark ? 0.25 : 0.35;
    scene.add(grid);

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

    // 3D compound buildings, walls, and cargo crates
    if (simRef.current) {
      scene.add(buildCompoundMeshes(simRef.current.structures, isDark));
    }

    // Selected unit sensor range ring on ground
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
        rotors: THREE.Mesh[];
        groundMarker: THREE.Mesh;
        selectRing: THREE.Mesh;
        hpBarBg: THREE.Mesh;
        hpBarFill: THREE.Mesh;
      }
    >();

    const projGroup = new THREE.Group();
    const fxGroup = new THREE.Group();
    scene.add(projGroup);
    scene.add(fxGroup);

    const tracerGeo = new THREE.CylinderGeometry(1.4, 1.4, 28, 6);
    tracerGeo.rotateX(Math.PI / 2);
    const blueTracerMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd });
    const redTracerMat = new THREE.MeshBasicMaterial({ color: 0xfca5a5 });
    const blastGeo = new THREE.SphereGeometry(1, 18, 14);

    // Tilted 3D RTS camera on Earth (looking south-to-north at ~52 deg tilt)
    let yaw = 0.0;
    let pitch = 0.88; // ~50 deg tilted view down onto the Earth compound
    let radius = 2150;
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
      isPanning = e.button === 2 || e.shiftKey;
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
        target.x = Math.max(-900, Math.min(900, target.x));
        target.z = Math.max(-900, Math.min(900, target.z));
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
        const roots = [...unitEntries.values()]
          .filter((u) => u.group.visible)
          .map((u) => u.group);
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
      radius = Math.max(550, Math.min(3800, radius + e.deltaY * 1.4));
      updateCamera();
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    const onDblClick = () => {
      yaw = 0;
      pitch = 0.88;
      radius = 2150;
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
      let rotors: THREE.Mesh[] = [];
      if (unit.role === "drone") {
        const built = createDroneMesh(color);
        group = built.group;
        rotors = built.rotors;
      } else {
        group = createCombatantMesh(color, helmetColor);
      }
      group.userData.unitId = unit.id;
      scene.add(group);

      // Ground marker dot (crucial for reading drone altitude & ground position)
      const markerGeo = new THREE.RingGeometry(10, 14, 20);
      markerGeo.rotateX(-Math.PI / 2);
      const groundMarker = new THREE.Mesh(
        markerGeo,
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: unit.role === "drone" ? 0.5 : 0.25,
          side: THREE.DoubleSide,
        }),
      );
      groundMarker.position.y = 1.5;
      scene.add(groundMarker);

      // Selection halo on ground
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

      // Compact floating HP bar above damaged unit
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

      const entry = {
        group,
        rotors,
        groundMarker,
        selectRing,
        hpBarBg,
        hpBarFill,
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
          for (let i = 0; i < speedRef.current; i++) {
            sim.stepFrame(dt);
          }
        }

        sensorRing.visible = false;

        for (const unit of sim.ships) {
          const entry = ensureUnitEntry(unit);
          entry.group.visible = unit.alive;
          entry.groundMarker.visible = unit.alive;
          const isSelected = unit.alive && selectedRef.current === unit.id;
          entry.selectRing.visible = isSelected;

          const showHp = unit.alive && unit.hp < unit.maxHp;
          entry.hpBarBg.visible = showHp;
          entry.hpBarFill.visible = showHp;

          if (!unit.alive) continue;

          const y = unit.role === "drone" ? unit.altitude : 0;
          entry.group.position.set(unit.pos[0], y, unit.pos[1]);
          // Rotate to face 2D heading [hx, hy] -> Three.js (x, z)
          entry.group.rotation.y = Math.atan2(unit.heading[0], unit.heading[1]);

          if (unit.role === "drone") {
            // Subtle hover bob + spinning rotors
            entry.group.position.y = y + Math.sin(now * 0.012 + unit.index) * 2.5;
            for (const r of entry.rotors) {
              r.rotation.y += dt * 28;
            }
          }

          entry.groundMarker.position.set(unit.pos[0], 1.5, unit.pos[1]);

          if (isSelected) {
            entry.selectRing.position.set(unit.pos[0], 2.2, unit.pos[1]);
            sensorRing.visible = true;
            sensorRing.position.set(unit.pos[0], 2.4, unit.pos[1]);
            sensorRingMat.color.setHex(
              unit.team === "blue" ? blueColor : redColor,
            );
          }

          if (showHp) {
            const hpPct = Math.max(0.02, unit.hp / unit.maxHp);
            const barY = y + (unit.role === "drone" ? 18 : 42);
            entry.hpBarBg.position.set(unit.pos[0], barY, unit.pos[1]);
            entry.hpBarBg.lookAt(camera.position);

            entry.hpBarFill.position.set(unit.pos[0], barY, unit.pos[1]);
            entry.hpBarFill.scale.x = hpPct;
            entry.hpBarFill.lookAt(camera.position);
            (entry.hpBarFill.material as THREE.MeshBasicMaterial).color.setHex(
              hpPct > 0.45 ? 0x34d399 : 0xf43f5e,
            );
          }
        }

        // Update tracer bolts
        while (projGroup.children.length > 0) {
          projGroup.remove(projGroup.children[0]);
        }
        for (const p of sim.projectiles) {
          const m = new THREE.Mesh(
            tracerGeo,
            p.team === "blue" ? blueTracerMat : redTracerMat,
          );
          m.position.set(p.pos[0], p.altitude, p.pos[1]);
          m.rotation.y = Math.atan2(p.vel[0], p.vel[1]);
          projGroup.add(m);
        }

        // Update explosions & suicide drone blasts (no distracting radio ripples)
        while (fxGroup.children.length > 0) {
          const child = fxGroup.children[0] as THREE.Mesh;
          if (child.material instanceof THREE.Material) {
            child.material.dispose();
          }
          fxGroup.remove(child);
        }
        for (const exp of sim.explosions) {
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
