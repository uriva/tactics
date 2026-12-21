import { useEffect, useRef } from "react";
import {
  ARENA_RADIUS,
  SENSOR_RANGE,
  type BattleSimulation,
} from "../sim/engine.ts";
import type { ArenaStructure } from "../sim/types.ts";

interface Arena2DProps {
  simRef: React.RefObject<BattleSimulation>;
  selectedShipId: string | null;
  onSelectShip: (shipId: string | null) => void;
  onFrameUiSync: () => void;
  speedMultiplier: number;
}

interface AsteroidPoly {
  points: Array<[number, number]>;
  craters: Array<{ x: number; y: number; r: number }>;
  shade: string;
  highlight: string;
}

function buildAsteroidPoly(st: ArenaStructure): AsteroidPoly {
  const verts = 20;
  const points: Array<[number, number]> = [];
  const p1 = st.seed * 0.19;
  const p2 = st.seed * 0.41;

  for (let i = 0; i < verts; i++) {
    const a = (i / verts) * Math.PI * 2;
    const n1 = Math.sin(a * 3 + p1) * 0.11;
    const n2 = Math.cos(a * 5 - p2) * 0.06;
    const n3 = Math.sin(a * 7 + p1 * 2) * 0.03;
    const r = st.radius * (0.94 + n1 + n2 + n3);
    points.push([Math.cos(a) * r, Math.sin(a) * r]);
  }

  const craters: Array<{ x: number; y: number; r: number }> = [];
  const craterCount = st.radius > 75 ? 4 : 2;
  for (let c = 0; c < craterCount; c++) {
    const angle = st.seed * 0.7 + c * 2.1;
    const dist = st.radius * (0.24 + ((c * 19 + st.seed) % 30) / 100);
    craters.push({
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
      r: st.radius * (0.12 + ((c * 7 + st.seed) % 10) / 100),
    });
  }

  const tone = 34 + (st.seed % 14);
  return {
    points,
    craters,
    shade: `rgb(${tone}, ${tone + 4}, ${tone + 12})`,
    highlight: `rgb(${tone + 26}, ${tone + 31}, ${tone + 42})`,
  };
}

interface Star {
  x: number;
  y: number;
  r: number;
  alpha: number;
  color: string;
  parallax: number;
}

function createStarfield(): Star[] {
  const stars: Star[] = [];
  const palette = ["#ffffff", "#bae6fd", "#fde68a", "#c7d2fe", "#fecdd3"];
  let s = 90210;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < 360; i++) {
    stars.push({
      x: (rand() - 0.5) * 4400,
      y: (rand() - 0.5) * 4400,
      r: 0.7 + rand() * 1.6,
      alpha: 0.25 + rand() * 0.65,
      color: palette[i % palette.length],
      parallax: 0.15 + rand() * 0.35,
    });
  }
  return stars;
}

export function Arena2D({
  simRef,
  selectedShipId,
  onSelectShip,
  onFrameUiSync,
  speedMultiplier,
}: Arena2DProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const speedRef = useRef(speedMultiplier);
  const selectedRef = useRef(selectedShipId);
  const onSelectRef = useRef(onSelectShip);
  const onSyncRef = useRef(onFrameUiSync);

  speedRef.current = speedMultiplier;
  selectedRef.current = selectedShipId;
  onSelectRef.current = onSelectShip;
  onSyncRef.current = onFrameUiSync;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const stars = createStarfield();
    const asteroidCache = new Map<string, AsteroidPoly>();

    // Camera state in world coordinates (pan + zoom)
    let camX = 0;
    let camY = 0;
    let zoom = 1;
    let width = canvas.clientWidth;
    let height = Math.max(1, canvas.clientHeight);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const fitScale = () => Math.min(width, height) / (ARENA_RADIUS * 2.18);

    const resize = () => {
      width = canvas.clientWidth;
      height = Math.max(1, canvas.clientHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    };
    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);

    const screenToWorld = (sx: number, sy: number): [number, number] => {
      const scale = fitScale() * zoom;
      return [
        (sx - width / 2) / scale + camX,
        (sy - height / 2) / scale + camY,
      ];
    };

    let dragging = false;
    let downPos = { x: 0, y: 0 };
    let lastPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      downPos = { x: e.clientX, y: e.clientY };
      lastPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastPos.x;
      const dy = e.clientY - lastPos.y;
      lastPos = { x: e.clientX, y: e.clientY };
      const scale = fitScale() * zoom;
      camX -= dx / scale;
      camY -= dy / scale;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      if (moved < 5) {
        const rect = canvas.getBoundingClientRect();
        const [wx, wy] = screenToWorld(
          e.clientX - rect.left,
          e.clientY - rect.top,
        );
        const sim = simRef.current;
        if (sim) {
          let bestId: string | null = null;
          let bestDist = 55 / zoom;
          for (const ship of sim.ships) {
            if (!ship.alive) continue;
            const d = Math.hypot(ship.pos[0] - wx, ship.pos[1] - wy);
            if (d < bestDist) {
              bestDist = d;
              bestId = ship.id;
            }
          }
          onSelectRef.current(bestId);
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const [beforeX, beforeY] = screenToWorld(mx, my);
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoom = Math.max(0.65, Math.min(4.5, zoom * factor));
      const [afterX, afterY] = screenToWorld(mx, my);
      camX += beforeX - afterX;
      camY += beforeY - afterY;
    };

    const onDblClick = () => {
      camX = 0;
      camY = 0;
      zoom = 1;
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("dblclick", onDblClick);

    let animId = 0;
    let lastTime = performance.now();
    let uiSyncAccum = 0;

    const render = (now: number) => {
      animId = requestAnimationFrame(render);
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const sim = simRef.current;
      if (sim && sim.status === "running") {
        for (let i = 0; i < speedRef.current; i++) {
          sim.stepFrame(dt);
        }
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // 1. Deep cosmic space backdrop + subtle nebula atmosphere
      ctx.fillStyle = "#05070f";
      ctx.fillRect(0, 0, width, height);

      const neb1 = ctx.createRadialGradient(
        width * 0.22,
        height * 0.28,
        10,
        width * 0.22,
        height * 0.28,
        width * 0.55,
      );
      neb1.addColorStop(0, "rgba(56, 189, 248, 0.085)");
      neb1.addColorStop(0.55, "rgba(30, 58, 138, 0.035)");
      neb1.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = neb1;
      ctx.fillRect(0, 0, width, height);

      const neb2 = ctx.createRadialGradient(
        width * 0.78,
        height * 0.72,
        10,
        width * 0.78,
        height * 0.72,
        width * 0.5,
      );
      neb2.addColorStop(0, "rgba(244, 63, 94, 0.07)");
      neb2.addColorStop(0.55, "rgba(88, 28, 135, 0.03)");
      neb2.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = neb2;
      ctx.fillRect(0, 0, width, height);

      const scale = fitScale() * zoom;

      // 2. Parallax stars
      for (const star of stars) {
        const sx = width / 2 + (star.x - camX * star.parallax) * fitScale();
        const sy = height / 2 + (star.y - camY * star.parallax) * fitScale();
        if (sx < -4 || sx > width + 4 || sy < -4 || sy > height + 4) continue;
        ctx.globalAlpha = star.alpha;
        ctx.fillStyle = star.color;
        ctx.beginPath();
        ctx.arc(sx, sy, star.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Enter world space transform
      ctx.translate(width / 2, height / 2);
      ctx.scale(scale, scale);
      ctx.translate(-camX, -camY);

      // 3. Slightly transparent circular containment dome + subtle polar grid
      const domeGrad = ctx.createRadialGradient(
        0,
        0,
        ARENA_RADIUS * 0.55,
        0,
        0,
        ARENA_RADIUS,
      );
      domeGrad.addColorStop(0, "rgba(14, 165, 233, 0.015)");
      domeGrad.addColorStop(0.85, "rgba(56, 189, 248, 0.04)");
      domeGrad.addColorStop(1, "rgba(125, 211, 252, 0.11)");
      ctx.fillStyle = domeGrad;
      ctx.beginPath();
      ctx.arc(0, 0, ARENA_RADIUS, 0, Math.PI * 2);
      ctx.fill();

      // Subtle range rings & axes inside container
      ctx.strokeStyle = "rgba(148, 163, 184, 0.09)";
      ctx.lineWidth = 1.5 / scale;
      for (const frac of [0.33, 0.66]) {
        ctx.beginPath();
        ctx.arc(0, 0, ARENA_RADIUS * frac, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(-ARENA_RADIUS, 0);
      ctx.lineTo(ARENA_RADIUS, 0);
      ctx.moveTo(0, -ARENA_RADIUS);
      ctx.lineTo(0, ARENA_RADIUS);
      ctx.stroke();

      // Outer luminous rim
      ctx.strokeStyle = "rgba(125, 211, 252, 0.34)";
      ctx.lineWidth = 2.2 / scale;
      ctx.beginPath();
      ctx.arc(0, 0, ARENA_RADIUS, 0, Math.PI * 2);
      ctx.stroke();

      if (sim) {
        // 4. Craggy 2D rocky asteroids
        for (const st of sim.structures) {
          let poly = asteroidCache.get(st.id);
          if (!poly) {
            poly = buildAsteroidPoly(st);
            asteroidCache.set(st.id, poly);
          }

          ctx.save();
          ctx.translate(st.pos[0], st.pos[1]);

          const grad = ctx.createRadialGradient(
            -st.radius * 0.32,
            -st.radius * 0.32,
            st.radius * 0.1,
            0,
            0,
            st.radius * 1.08,
          );
          grad.addColorStop(0, poly.highlight);
          grad.addColorStop(0.65, poly.shade);
          grad.addColorStop(1, "#111521");

          ctx.beginPath();
          poly.points.forEach(([px, py], i) => {
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.closePath();
          ctx.fillStyle = grad;
          ctx.fill();
          ctx.strokeStyle = "rgba(226, 232, 240, 0.18)";
          ctx.lineWidth = 1.4 / scale;
          ctx.stroke();

          // Subtle craters
          ctx.fillStyle = "rgba(8, 11, 20, 0.38)";
          for (const c of poly.craters) {
            ctx.beginPath();
            ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.restore();
        }

        // 5. Radio transmission waves (expanding circles + #channel tag)
        for (const pulse of sim.radioPulses) {
          const t = pulse.age / pulse.maxAge;
          const r = 24 + t * 280;
          const alpha = (1 - t) * 0.62;
          const rgb =
            pulse.team === "blue" ? "56, 189, 248" : "251, 113, 133";

          ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
          ctx.lineWidth = 2.0 / scale;
          ctx.beginPath();
          ctx.arc(pulse.pos[0], pulse.pos[1], r, 0, Math.PI * 2);
          ctx.stroke();

          if (t < 0.65) {
            ctx.fillStyle = `rgba(${rgb}, ${alpha * 1.25})`;
            ctx.font = `${Math.max(10, 11 / scale)}px "JetBrains Mono", monospace`;
            ctx.fillText(
              `#${pulse.channel}`,
              pulse.pos[0] + r * 0.65,
              pulse.pos[1] - r * 0.65,
            );
          }
        }

        // 6. Selected ship sensor radius ring
        if (selectedRef.current) {
          const sel = sim.ships.find(
            (s) => s.id === selectedRef.current && s.alive,
          );
          if (sel) {
            ctx.save();
            ctx.strokeStyle =
              sel.team === "blue"
                ? "rgba(56, 189, 248, 0.28)"
                : "rgba(251, 113, 133, 0.28)";
            ctx.setLineDash([12 / scale, 10 / scale]);
            ctx.lineWidth = 1.5 / scale;
            ctx.beginPath();
            ctx.arc(sel.pos[0], sel.pos[1], SENSOR_RANGE, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        }

        // 7. Ship trails & sleek delta hulls
        for (const ship of sim.ships) {
          if (!ship.alive) continue;
          const isBlue = ship.team === "blue";
          const color = isBlue ? "#38bdf8" : "#fb7185";
          const rgb = isBlue ? "56, 189, 248" : "251, 113, 133";

          // Flight trail
          if (ship.trail.length > 1) {
            for (let i = 1; i < ship.trail.length; i++) {
              const a = (i / ship.trail.length) * 0.45;
              ctx.strokeStyle = `rgba(${rgb}, ${a})`;
              ctx.lineWidth = (2.2 * (i / ship.trail.length)) / scale;
              ctx.beginPath();
              ctx.moveTo(ship.trail[i - 1][0], ship.trail[i - 1][1]);
              ctx.lineTo(ship.trail[i][0], ship.trail[i][1]);
              ctx.stroke();
            }
          }

          // Ship body
          const angle = Math.atan2(ship.heading[1], ship.heading[0]);
          ctx.save();
          ctx.translate(ship.pos[0], ship.pos[1]);
          ctx.rotate(angle);

          // Subtle thruster flame when thrusting
          const thrustMag = Math.hypot(ship.thrust[0], ship.thrust[1]);
          if (thrustMag > 0.15) {
            ctx.fillStyle = isBlue
              ? "rgba(186, 230, 253, 0.75)"
              : "rgba(254, 205, 211, 0.75)";
            ctx.beginPath();
            ctx.moveTo(-14, -4.5);
            ctx.lineTo(-14 - 16 * thrustMag, 0);
            ctx.lineTo(-14, 4.5);
            ctx.closePath();
            ctx.fill();
          }

          // Sleek interceptor silhouette
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(22, 0);
          ctx.lineTo(-15, -13);
          ctx.lineTo(-9, 0);
          ctx.lineTo(-15, 13);
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.2 / scale;
          ctx.globalAlpha = 0.7;
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.restore();

          // HP arc around damaged ship
          if (ship.hp < ship.maxHp) {
            const pct = Math.max(0, ship.hp / ship.maxHp);
            ctx.strokeStyle =
              pct > 0.45 ? "rgba(52, 211, 153, 0.8)" : "rgba(251, 113, 133, 0.9)";
            ctx.lineWidth = 2.4 / scale;
            ctx.beginPath();
            ctx.arc(
              ship.pos[0],
              ship.pos[1],
              27,
              -Math.PI / 2,
              -Math.PI / 2 + Math.PI * 2 * pct,
            );
            ctx.stroke();
          }

          // Selection ring
          if (selectedRef.current === ship.id) {
            ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
            ctx.lineWidth = 2 / scale;
            ctx.beginPath();
            ctx.arc(ship.pos[0], ship.pos[1], 33, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        // 8. Plasma projectiles
        for (const p of sim.projectiles) {
          const isBlue = p.team === "blue";
          const speed = Math.hypot(p.vel[0], p.vel[1]) || 1;
          const tailX = p.pos[0] - (p.vel[0] / speed) * 28;
          const tailY = p.pos[1] - (p.vel[1] / speed) * 28;

          ctx.strokeStyle = isBlue ? "#7dd3fc" : "#fda4af";
          ctx.lineWidth = 3.2 / scale;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(p.pos[0], p.pos[1]);
          ctx.stroke();

          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.arc(p.pos[0], p.pos[1], 2.5 / scale, 0, Math.PI * 2);
          ctx.fill();
        }

        // 9. Explosions & impact sparks
        for (const exp of sim.explosions) {
          const t = exp.age / exp.maxAge;
          const r = 6 + t * exp.scale;
          const rgb = exp.team === "blue" ? "56, 189, 248" : "251, 113, 133";
          ctx.strokeStyle = `rgba(${rgb}, ${(1 - t) * 0.9})`;
          ctx.fillStyle = `rgba(${rgb}, ${(1 - t) * 0.25})`;
          ctx.lineWidth = 2 / scale;
          ctx.beginPath();
          ctx.arc(exp.pos[0], exp.pos[1], r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }

      ctx.restore();

      uiSyncAccum += dt;
      if (uiSyncAccum >= 0.12) {
        uiSyncAccum = 0;
        onSyncRef.current();
      }
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("dblclick", onDblClick);
    };
  }, [simRef]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-full block cursor-grab active:cursor-grabbing select-none"
      aria-label="2D circular space battle arena"
    />
  );
}
