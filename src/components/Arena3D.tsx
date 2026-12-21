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

function buildCompoundMeshes(
  structures: ArenaStructure[],
  isDark: boolean,
): THREE.Group {
  const group = new THREE.Group();

  const buildingMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x475569 : 0x94a3b8,
    roughness: 0.88,
    metalness: 0.08,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x334155 : 0x64748b,
    roughness: 0.92,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x525a66 : 0x9ca3af,
    roughness: 0.92,
  });
  const crateMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x4d5d4e : 0x6b7c68,
    roughness: 0.82,
    metalness: 0.15,
  });

  for (const st of structures) {
    const mat =
      st.kind === "building"
        ? buildingMat
        : st.kind === "wall"
          ? wallMat
          : crateMat;

    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(st.w, st.height, st.h),
      mat,
    );
    mesh.position.set(st.pos[0], st.height / 2, st.pos[1]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    if (st.kind === "building") {
      // Recessed roof slab + subtle HVAC unit
      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(st.w - 16, 4, st.h - 16),
        roofMat,
      );
      roof.position.set(st.pos[0], st.height + 1.5, st.pos[1]);
      roof.receiveShadow = true;
      group.add(roof);

      const hvac = new THREE.Mesh(
        new THREE.BoxGeometry(34, 14, 24),
        wallMat,
      );
      hvac.position.set(
        st.pos[0] - st.w * 0.25,
        st.height + 9,
        st.pos[1] - st.h * 0.18,
      );
      hvac.castShadow = true;
      group.add(hvac);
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
    const outerGround = new THREE.Mesh(
      new THREE.PlaneGeometry(12000, 12000),
      new THREE.MeshStandardMaterial({
        color: isDark ? 0x181d25 : 0xc4ccd6,
        roughness: 0.96,
      }),
    );
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.y = -2;
    outerGround.receiveShadow = true;
    scene.add(outerGround);

    // Circular urban operational zone tarmac
    const arenaDisc = new THREE.Mesh(
      new THREE.CircleGeometry(ARENA_RADIUS, 72),
      new THREE.MeshStandardMaterial({
        color: isDark ? 0x222833 : 0xdbe1e8,
        roughness: 0.92,
      }),
    );
    arenaDisc.rotation.x = -Math.PI / 2;
    arenaDisc.receiveShadow = true;
    scene.add(arenaDisc);

    // Subtle mid asphalt road strip
    const midRoad = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA_RADIUS * 1.85, 96),
      new THREE.MeshStandardMaterial({
        color: isDark ? 0x1c212b : 0xcbd2dc,
        roughness: 0.95,
      }),
    );
    midRoad.rotation.x = -Math.PI / 2;
    midRoad.position.y = 0.5;
    midRoad.receiveShadow = true;
    scene.add(midRoad);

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
    const redColor = 0xf59e0b;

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
    const redTracerMat = new THREE.MeshBasicMaterial({ color: 0xfde68a });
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
      const helmetColor = unit.team === "blue" ? 0x0c4a6e : 0x78350f;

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
                : 0xfde68a,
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
