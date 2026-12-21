import { useEffect, useRef } from "react";
import * as THREE from "three";
import { ARENA_RADIUS, type BattleSimulation } from "../sim/engine.ts";
import type { ArenaStructure, ShipState } from "../sim/types.ts";

interface Arena3DProps {
  simRef: React.RefObject<BattleSimulation>;
  theme: "light" | "dark";
  selectedShipId: string | null;
  onSelectShip: (shipId: string | null) => void;
  onFrameUiSync: () => void;
  speedMultiplier: number;
}

function createShipGeometry(): THREE.BufferGeometry {
  // Sleek delta-wing spacecraft scaled for the R=1200 spherical arena
  const geom = new THREE.ConeGeometry(9.5, 34, 4);
  geom.rotateX(Math.PI / 2);
  geom.scale(1.3, 0.52, 1.0);
  return geom;
}

function createAsteroidGeometry(
  radius: number,
  seed: number,
): THREE.BufferGeometry {
  // Multi-octave displaced icosahedron for craggy rocky asteroids
  const geo = new THREE.IcosahedronGeometry(radius, 3);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();

  const p1 = seed * 0.17;
  const p2 = seed * 0.31;
  const p3 = seed * 0.53;

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const dir = v.clone().normalize();
    // Coarse lumpy shape + medium ridges + fine craters
    const n1 =
      Math.sin(dir.x * 2.3 + p1) *
      Math.cos(dir.y * 2.1 + p2) *
      Math.sin(dir.z * 2.4 + p3);
    const n2 =
      Math.sin(dir.x * 5.2 - p2) * Math.sin(dir.y * 4.8 + p3) +
      Math.cos(dir.z * 5.6 + p1);
    const n3 = Math.sin(dir.x * 11.0 + dir.y * 9.5 + dir.z * 10.2 + p2);
    // Subtle crater indentation
    const crater = Math.max(0, Math.sin(dir.x * 3.7 + p3) * Math.cos(dir.z * 3.3 - p1) - 0.55);

    const disp = 1 + n1 * 0.16 + n2 * 0.045 + n3 * 0.02 - crater * 0.22;
    v.copy(dir).multiplyScalar(radius * disp);
    pos.setXYZ(i, v.x, v.y, v.z);
  }

  geo.computeVertexNormals();
  return geo;
}

function createNebulaTexture(
  innerColor: string,
  outerColor: string,
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(128, 128, 8, 128, 128, 128);
  grad.addColorStop(0, innerColor);
  grad.addColorStop(0.45, outerColor);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function buildTransparentSphere(radius: number): THREE.Group {
  const group = new THREE.Group();

  // Slightly transparent outer containment dome
  const shellGeo = new THREE.SphereGeometry(radius, 48, 32);
  const shellMat = new THREE.MeshPhongMaterial({
    color: 0x38bdf8,
    emissive: 0x0c4a6e,
    emissiveIntensity: 0.22,
    specular: 0xbae6fd,
    shininess: 60,
    transparent: true,
    opacity: 0.075,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  group.add(new THREE.Mesh(shellGeo, shellMat));

  // Delicate latitude & longitude grid lines
  const lineMat = new THREE.LineBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.11,
  });

  const segments = 96;
  for (let i = 0; i < 16; i++) {
    const phi = (i / 16) * Math.PI;
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      pts.push(
        new THREE.Vector3(
          radius * Math.sin(theta) * Math.cos(phi),
          radius * Math.cos(theta),
          radius * Math.sin(theta) * Math.sin(phi),
        ),
      );
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    group.add(new THREE.Line(geo, lineMat));
  }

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
            color: 0xbae6fd,
            transparent: true,
            opacity: 0.22,
          })
        : lineMat;
    group.add(new THREE.Line(geo, mat));
  }

  return group;
}

function buildSpaceAtmosphere(scene: THREE.Scene): void {
  // Multi-colored deep starfield
  const starCount = 1600;
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const palette = [
    new THREE.Color(0xffffff),
    new THREE.Color(0xbae6fd),
    new THREE.Color(0xfde68a),
    new THREE.Color(0xc7d2fe),
    new THREE.Color(0xfecdd3),
  ];

  for (let i = 0; i < starCount; i++) {
    const r = ARENA_RADIUS * 1.45 + Math.random() * 4200;
    const u = Math.random();
    const v = Math.random();
    const theta = 2 * Math.PI * u;
    const phi = Math.acos(2 * v - 1);
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

    const c = palette[i % palette.length];
    const brightness = 0.55 + Math.random() * 0.45;
    colors[i * 3] = c.r * brightness;
    colors[i * 3 + 1] = c.g * brightness;
    colors[i * 3 + 2] = c.b * brightness;
  }

  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  starGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const starMat = new THREE.PointsMaterial({
    size: 8.5,
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    sizeAttenuation: true,
  });
  scene.add(new THREE.Points(starGeo, starMat));

  // Subtle cosmic nebula clouds in the distant background
  const nebulae: Array<{
    pos: [number, number, number];
    scale: number;
    inner: string;
    outer: string;
  }> = [
    {
      pos: [-2400, 900, -2800],
      scale: 3400,
      inner: "rgba(56, 189, 248, 0.14)",
      outer: "rgba(30, 58, 138, 0.05)",
    },
    {
      pos: [2600, -750, -2200],
      scale: 3200,
      inner: "rgba(244, 63, 94, 0.11)",
      outer: "rgba(88, 28, 135, 0.05)",
    },
    {
      pos: [400, 1900, 2600],
      scale: 2800,
      inner: "rgba(99, 102, 241, 0.12)",
      outer: "rgba(15, 23, 42, 0.03)",
    },
  ];

  for (const n of nebulae) {
    const tex = createNebulaTexture(n.inner, n.outer);
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(n.pos[0], n.pos[1], n.pos[2]);
    sprite.scale.set(n.scale, n.scale, 1);
    scene.add(sprite);
  }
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

    const scene = new THREE.Scene();
    // Always preserve a rich cosmic space atmosphere inside the 3D viewport
    const bgHex = theme === "dark" ? 0x04060c : 0x090e1a;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, 0.000095);

    const camera = new THREE.PerspectiveCamera(
      46,
      container.clientWidth / Math.max(1, container.clientHeight),
      5,
      14000,
    );

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    // Space lighting: crisp warm solar key + cool cosmic rim + subtle bounce
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x1e1b4b, 0.55);
    scene.add(hemi);
    const sunLight = new THREE.DirectionalLight(0xfff5e4, 1.65);
    sunLight.position.set(1800, 1400, 1600);
    scene.add(sunLight);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
    rimLight.position.set(-1600, -1100, -1400);
    scene.add(rimLight);

    // Deep space stars & nebula atmosphere
    buildSpaceAtmosphere(scene);

    // 10x larger slightly transparent spherical container
    const sphereCage = buildTransparentSphere(ARENA_RADIUS);
    scene.add(sphereCage);

    // Build rocky 3D asteroids from simulation structures
    const asteroidMeshes: Array<{ mesh: THREE.Mesh; spin: [number, number] }> = [];
    const buildAsteroids = (structures: ArenaStructure[]) => {
      for (const st of structures) {
        const geo = createAsteroidGeometry(st.radius, st.seed);
        // Subtle stony mineral variation per asteroid
        const shade = 0x3b3f4c + ((st.seed % 5) * 0x070708);
        const mat = new THREE.MeshStandardMaterial({
          color: shade,
          roughness: 0.92,
          metalness: 0.14,
          flatShading: true,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(st.pos[0], st.pos[1], st.pos[2]);
        scene.add(mesh);
        asteroidMeshes.push({
          mesh,
          spin: [
            ((st.seed % 7) - 3) * 0.015,
            ((st.seed % 5) - 2) * 0.018,
          ],
        });
      }
    };

    if (simRef.current) {
      buildAsteroids(simRef.current.structures);
    }

    // Shared geometries & materials
    const shipGeo = createShipGeometry();
    const blueColor = 0x38bdf8;
    const redColor = 0xfb7185;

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

    const projGeo = new THREE.CylinderGeometry(1.8, 1.8, 22, 6);
    projGeo.rotateX(Math.PI / 2);
    const blueProjMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc });
    const redProjMat = new THREE.MeshBasicMaterial({ color: 0xfda4af });
    const pulseGeo = new THREE.RingGeometry(0.94, 1.0, 36);
    const expGeo = new THREE.IcosahedronGeometry(1, 1);

    // Orbital camera state sized for R=1200 sphere
    let yaw = 0.52;
    let pitch = 0.26;
    let radius = 2750;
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
      radius = Math.max(650, Math.min(5200, radius + e.deltaY * 1.8));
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

    const ensureShipMesh = (ship: ShipState) => {
      const existing = shipMeshes.get(ship.id);
      if (existing) return existing;

      const color = ship.team === "blue" ? blueColor : redColor;
      const mat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.45,
        roughness: 0.28,
        metalness: 0.35,
      });
      const mesh = new THREE.Mesh(shipGeo, mat);
      mesh.userData.shipId = ship.id;
      scene.add(mesh);

      const trailGeo = new THREE.BufferGeometry();
      const trailMat = new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity: 0.6,
      });
      const trail = new THREE.Line(trailGeo, trailMat);
      scene.add(trail);

      const ringGeo = new THREE.RingGeometry(24, 28, 28);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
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

      // Subtle slow tumble on asteroids
      for (const a of asteroidMeshes) {
        a.mesh.rotation.x += a.spin[0] * dt;
        a.mesh.rotation.y += a.spin[1] * dt;
      }

      const sim = simRef.current;
      if (sim) {
        const steps = speedRef.current;
        if (sim.status === "running") {
          for (let i = 0; i < steps; i++) {
            sim.stepFrame(dt);
          }
        }

        if (!isDragging && !userHasDragged) {
          yaw += dt * 0.075;
          updateCamera();
        }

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
          const s = 22 + t * 240;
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
          const s = 4 + t * exp.scale;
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
