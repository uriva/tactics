import { useEffect, useRef } from "react";
import * as THREE from "three";
import { ARENA_RADIUS, type BattleSimulation } from "../sim/engine.ts";
import type { ShipState } from "../sim/types.ts";

interface Arena3DProps {
  simRef: React.RefObject<BattleSimulation>;
  theme: "light" | "dark";
  selectedShipId: string | null;
  onSelectShip: (shipId: string | null) => void;
  onFrameUiSync: () => void;
  speedMultiplier: number;
}

function createShipGeometry(): THREE.BufferGeometry {
  // Sleek delta-wing spacecraft pointing along +Z
  const geom = new THREE.ConeGeometry(2.4, 8.2, 4);
  geom.rotateX(Math.PI / 2);
  geom.scale(1.25, 0.55, 1.0);
  return geom;
}

function buildSphereCage(radius: number, color: number, opacity: number): THREE.Group {
  const group = new THREE.Group();
  const lineMat = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
  });

  // 12 meridian circles
  const segments = 72;
  for (let i = 0; i < 12; i++) {
    const phi = (i / 12) * Math.PI;
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      const x = radius * Math.sin(theta) * Math.cos(phi);
      const y = radius * Math.cos(theta);
      const z = radius * Math.sin(theta) * Math.sin(phi);
      pts.push(new THREE.Vector3(x, y, z));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    group.add(new THREE.Line(geo, lineMat));
  }

  // 5 latitude circles
  const latitudes = [-60, -30, 0, 30, 60];
  for (const deg of latitudes) {
    const rad = (deg * Math.PI) / 180;
    const r = radius * Math.cos(rad);
    const y = radius * Math.sin(rad);
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      pts.push(new THREE.Vector3(r * Math.cos(theta), y, r * Math.sin(theta)));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat =
      deg === 0
        ? new THREE.LineBasicMaterial({
            color,
            transparent: true,
            opacity: Math.min(1, opacity * 1.9),
          })
        : lineMat;
    group.add(new THREE.Line(geo, mat));
  }

  // Subtle translucent glass shell
  const shellGeo = new THREE.SphereGeometry(radius, 36, 24);
  const shellMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: opacity * 0.16,
    side: THREE.BackSide,
    depthWrite: false,
  });
  group.add(new THREE.Mesh(shellGeo, shellMat));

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
  const themeRef = useRef(theme);
  const onSelectRef = useRef(onSelectShip);
  const onSyncRef = useRef(onFrameUiSync);

  speedRef.current = speedMultiplier;
  selectedRef.current = selectedShipId;
  themeRef.current = theme;
  onSelectRef.current = onSelectShip;
  onSyncRef.current = onFrameUiSync;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const isDark = themeRef.current === "dark";
    scene.background = new THREE.Color(isDark ? 0x09090b : 0xf8fafc);

    const camera = new THREE.PerspectiveCamera(
      46,
      container.clientWidth / Math.max(1, container.clientHeight),
      1,
      2000,
    );

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    // Lighting
    const ambient = new THREE.AmbientLight(0xffffff, isDark ? 0.7 : 0.95);
    scene.add(ambient);
    const keyLight = new THREE.DirectionalLight(0xffffff, isDark ? 1.15 : 0.9);
    keyLight.position.set(180, 240, 200);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.45);
    rimLight.position.set(-200, -140, -180);
    scene.add(rimLight);

    // Spherical container
    const sphereCage = buildSphereCage(
      ARENA_RADIUS,
      isDark ? 0xffffff : 0x0f172a,
      isDark ? 0.13 : 0.12,
    );
    scene.add(sphereCage);

    // Subtle ambient starfield outside the container
    const starPositions = new Float32Array(320 * 3);
    for (let i = 0; i < 320; i++) {
      const r = ARENA_RADIUS * 1.65 + Math.random() * 280;
      const u = Math.random();
      const v = Math.random();
      const theta = 2 * Math.PI * u;
      const phi = Math.acos(2 * v - 1);
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({
      color: isDark ? 0x71717a : 0x94a3b8,
      size: 1.5,
      transparent: true,
      opacity: isDark ? 0.55 : 0.4,
    });
    scene.add(new THREE.Points(starGeo, starMat));

    // Shared geometries & materials
    const shipGeo = createShipGeometry();
    const blueColor = isDark ? 0x38bdf8 : 0x2563eb;
    const redColor = isDark ? 0xfb7185 : 0xe11d48;

    const shipMeshes = new Map<
      string,
      {
        mesh: THREE.Mesh;
        trail: THREE.Line;
        selectRing: THREE.Mesh;
      }
    >();

    const projGroup = new THREE.Group();
    const fxGroup = new THREE.Group();
    scene.add(projGroup);
    scene.add(fxGroup);

    const projGeo = new THREE.CylinderGeometry(0.45, 0.45, 5.2, 6);
    projGeo.rotateX(Math.PI / 2);
    const blueProjMat = new THREE.MeshBasicMaterial({ color: blueColor });
    const redProjMat = new THREE.MeshBasicMaterial({ color: redColor });
    const pulseGeo = new THREE.RingGeometry(0.92, 1.0, 32);
    const expGeo = new THREE.IcosahedronGeometry(1, 1);

    // Orbital camera state
    let yaw = 0.55;
    let pitch = 0.28;
    let radius = 385;
    let isDragging = false;
    let pointerDownPos = { x: 0, y: 0 };
    let lastPos = { x: 0, y: 0 };
    let userHasDragged = false;

    const updateCamera = () => {
      const clampedPitch = Math.max(-1.35, Math.min(1.35, pitch));
      camera.position.set(
        radius * Math.cos(clampedPitch) * Math.sin(yaw),
        radius * Math.sin(clampedPitch),
        radius * Math.cos(clampedPitch) * Math.cos(yaw),
      );
      camera.lookAt(0, 0, 0);
    };
    updateCamera();

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();

    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      pointerDownPos = { x: e.clientX, y: e.clientY };
      lastPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      const dx = e.clientX - lastPos.x;
      const dy = e.clientY - lastPos.y;
      lastPos = { x: e.clientX, y: e.clientY };
      if (Math.hypot(dx, dy) > 1) userHasDragged = true;
      yaw -= dx * 0.006;
      pitch += dy * 0.006;
      pitch = Math.max(-1.35, Math.min(1.35, pitch));
      updateCamera();
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!isDragging) return;
      isDragging = false;
      const moved = Math.hypot(
        e.clientX - pointerDownPos.x,
        e.clientY - pointerDownPos.y,
      );
      if (moved < 5) {
        // Click to inspect ship (read-only telemetry)
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const meshes = [...shipMeshes.values()]
          .map((entry) => entry.mesh)
          .filter((m) => m.visible);
        const hits = raycaster.intersectObjects(meshes, false);
        if (hits.length > 0) {
          const hitId = hits[0].object.userData.shipId as string | undefined;
          onSelectRef.current(hitId ?? null);
        } else {
          onSelectRef.current(null);
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      radius = Math.max(210, Math.min(620, radius + e.deltaY * 0.25));
      updateCamera();
    };

    const domEl = renderer.domElement;
    domEl.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    domEl.addEventListener("wheel", onWheel, { passive: false });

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

    // Helper to ensure ship mesh exists
    const ensureShipMesh = (ship: ShipState) => {
      const existing = shipMeshes.get(ship.id);
      if (existing) return existing;

      const color = ship.team === "blue" ? blueColor : redColor;
      const mat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: isDark ? 0.35 : 0.15,
        roughness: 0.32,
        metalness: 0.25,
      });
      const mesh = new THREE.Mesh(shipGeo, mat);
      mesh.userData.shipId = ship.id;
      scene.add(mesh);

      const trailGeo = new THREE.BufferGeometry();
      const trailMat = new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity: isDark ? 0.55 : 0.45,
      });
      const trail = new THREE.Line(trailGeo, trailMat);
      scene.add(trail);

      const ringGeo = new THREE.RingGeometry(5.2, 6.2, 24);
      const ringMat = new THREE.MeshBasicMaterial({
        color: isDark ? 0xffffff : 0x0a0a0a,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      });
      const selectRing = new THREE.Mesh(ringGeo, ringMat);
      selectRing.visible = false;
      scene.add(selectRing);

      const entry = { mesh, trail, selectRing };
      shipMeshes.set(ship.id, entry);
      return entry;
    };

    let animId = 0;
    let lastTime = performance.now();
    let uiSyncAccum = 0;
    const lookTarget = new THREE.Vector3();

    const animate = (now: number) => {
      animId = requestAnimationFrame(animate);
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const sim = simRef.current;
      if (sim) {
        const steps = speedRef.current;
        if (sim.status === "running") {
          for (let i = 0; i < steps; i++) {
            sim.stepFrame(dt);
          }
        }

        // Gentle orbital rotation when user hasn't grabbed the camera
        if (!isDragging && !userHasDragged) {
          yaw += dt * 0.09;
          updateCamera();
        }

        // Sync ships
        for (const ship of sim.ships) {
          const entry = ensureShipMesh(ship);
          entry.mesh.visible = ship.alive;
          entry.trail.visible = ship.alive && ship.trail.length > 1;
          entry.selectRing.visible =
            ship.alive && selectedRef.current === ship.id;

          if (ship.alive) {
            entry.mesh.position.set(ship.pos[0], ship.pos[1], ship.pos[2]);
            lookTarget.set(
              ship.pos[0] + ship.heading[0],
              ship.pos[1] + ship.heading[1],
              ship.pos[2] + ship.heading[2],
            );
            entry.mesh.lookAt(lookTarget);

            if (entry.selectRing.visible) {
              entry.selectRing.position.copy(entry.mesh.position);
              entry.selectRing.lookAt(camera.position);
            }

            if (ship.trail.length > 1) {
              const pts = ship.trail.map(
                (p) => new THREE.Vector3(p[0], p[1], p[2]),
              );
              entry.trail.geometry.dispose();
              entry.trail.geometry = new THREE.BufferGeometry().setFromPoints(
                pts,
              );
            }
          }
        }

        // Rebuild dynamic projectiles
        while (projGroup.children.length > 0) {
          projGroup.remove(projGroup.children[0]);
        }
        for (const p of sim.projectiles) {
          const m = new THREE.Mesh(
            projGeo,
            p.team === "blue" ? blueProjMat : redProjMat,
          );
          m.position.set(p.pos[0], p.pos[1], p.pos[2]);
          lookTarget.set(
            p.pos[0] + p.vel[0],
            p.pos[1] + p.vel[1],
            p.pos[2] + p.vel[2],
          );
          m.lookAt(lookTarget);
          projGroup.add(m);
        }

        // Rebuild dynamic FX (radio pulses + explosions)
        while (fxGroup.children.length > 0) {
          const child = fxGroup.children[0] as THREE.Mesh;
          if (child.material instanceof THREE.Material) {
            child.material.dispose();
          }
          fxGroup.remove(child);
        }

        for (const pulse of sim.radioPulses) {
          const t = pulse.age / pulse.maxAge;
          const mat = new THREE.MeshBasicMaterial({
            color: pulse.team === "blue" ? blueColor : redColor,
            transparent: true,
            opacity: (1 - t) * 0.65,
            side: THREE.DoubleSide,
          });
          const ring = new THREE.Mesh(pulseGeo, mat);
          ring.position.set(pulse.pos[0], pulse.pos[1], pulse.pos[2]);
          const s = 4 + t * 44;
          ring.scale.set(s, s, s);
          ring.lookAt(camera.position);
          fxGroup.add(ring);
        }

        for (const exp of sim.explosions) {
          const t = exp.age / exp.maxAge;
          const mat = new THREE.MeshBasicMaterial({
            color: exp.team === "blue" ? blueColor : redColor,
            wireframe: true,
            transparent: true,
            opacity: (1 - t) * 0.9,
          });
          const sphere = new THREE.Mesh(expGeo, mat);
          sphere.position.set(exp.pos[0], exp.pos[1], exp.pos[2]);
          const s = 1 + t * exp.scale;
          sphere.scale.set(s, s, s);
          fxGroup.add(sphere);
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
      renderer.dispose();
    };
  }, [simRef, theme]);

  return (
    <div
      ref={containerRef}
      className="w-full h-full cursor-grab active:cursor-grabbing select-none"
      aria-label="3D spherical spaceship battle arena"
    />
  );
}
