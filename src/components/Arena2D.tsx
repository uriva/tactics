import { useEffect, useRef } from "react";
import {
  ARENA_RADIUS,
  SENSOR_RANGE,
  type BattleSimulation,
} from "../sim/engine.ts";

interface Arena2DProps {
  simRef: React.RefObject<BattleSimulation>;
  selectedShipId: string | null;
  onSelectShip: (shipId: string | null) => void;
  onFrameUiSync: () => void;
  speedMultiplier: number;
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

    let camX = 0;
    let camY = 0;
    let zoom = 1;
    let width = canvas.clientWidth;
    let height = Math.max(1, canvas.clientHeight);
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const fitScale = () => Math.min(width, height) / (ARENA_RADIUS * 2.16);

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
          let bestDist = 52 / zoom;
          for (const unit of sim.ships) {
            if (!unit.alive) continue;
            const d = Math.hypot(unit.pos[0] - wx, unit.pos[1] - wy);
            if (d < bestDist) {
              bestDist = d;
              bestId = unit.id;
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

      // 1. Aerial drone overwatch outer backdrop
      ctx.fillStyle = "#0b0e13";
      ctx.fillRect(0, 0, width, height);

      const scale = fitScale() * zoom;

      ctx.translate(width / 2, height / 2);
      ctx.scale(scale, scale);
      ctx.translate(-camX, -camY);

      // 2. Circular operational zone ground (tactical matte asphalt/concrete)
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, ARENA_RADIUS, 0, Math.PI * 2);
      ctx.clip();

      const groundGrad = ctx.createRadialGradient(
        0,
        0,
        120,
        0,
        0,
        ARENA_RADIUS,
      );
      groundGrad.addColorStop(0, "#191e26");
      groundGrad.addColorStop(0.75, "#151920");
      groundGrad.addColorStop(1, "#10141a");
      ctx.fillStyle = groundGrad;
      ctx.fillRect(-ARENA_RADIUS, -ARENA_RADIUS, ARENA_RADIUS * 2, ARENA_RADIUS * 2);

      // Subtle 200u tactical map grid
      ctx.strokeStyle = "rgba(148, 163, 184, 0.065)";
      ctx.lineWidth = 1.2 / scale;
      for (let g = -1000; g <= 1000; g += 200) {
        ctx.beginPath();
        ctx.moveTo(g, -ARENA_RADIUS);
        ctx.lineTo(g, ARENA_RADIUS);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-ARENA_RADIUS, g);
        ctx.lineTo(ARENA_RADIUS, g);
        ctx.stroke();
      }

      // Subtle tactical sector labels painted on the ground
      ctx.fillStyle = "rgba(148, 163, 184, 0.14)";
      ctx.font = `600 32px "JetBrains Mono", monospace`;
      ctx.textAlign = "center";
      ctx.fillText("CT ZONE", -720, -210);
      ctx.fillText("T ZONE", 720, -210);
      ctx.fillText("NORTH LANE", 0, -700);
      ctx.fillText("SOUTH LANE", 0, 740);
      ctx.fillText("MID", 0, 12);

      // Subtle road/corridor lane markings
      ctx.strokeStyle = "rgba(226, 232, 240, 0.045)";
      ctx.lineWidth = 2.5 / scale;
      ctx.setLineDash([28, 22]);
      ctx.beginPath();
      ctx.moveTo(-980, 0);
      ctx.lineTo(980, 0);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.restore();

      // 3. Slightly transparent drone-overwatch perimeter ring + compass ticks
      ctx.strokeStyle = "rgba(148, 163, 184, 0.34)";
      ctx.lineWidth = 2.2 / scale;
      ctx.beginPath();
      ctx.arc(0, 0, ARENA_RADIUS, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = "rgba(148, 163, 184, 0.18)";
      ctx.lineWidth = 1.5 / scale;
      for (let deg = 0; deg < 360; deg += 15) {
        const rad = (deg * Math.PI) / 180;
        const len = deg % 90 === 0 ? 34 : 16;
        ctx.beginPath();
        ctx.moveTo(Math.cos(rad) * ARENA_RADIUS, Math.sin(rad) * ARENA_RADIUS);
        ctx.lineTo(
          Math.cos(rad) * (ARENA_RADIUS + len),
          Math.sin(rad) * (ARENA_RADIUS + len),
        );
        ctx.stroke();
      }

      if (sim) {
        // 4. Architectural top-down buildings, concrete walls, and cargo crates
        for (const st of sim.structures) {
          const x = st.pos[0] - st.w / 2;
          const y = st.pos[1] - st.h / 2;

          // Cast aerial drop-shadow (sun from top-left)
          const shadowOff = st.kind === "building" ? 20 : st.kind === "wall" ? 11 : 10;
          ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
          ctx.fillRect(x + shadowOff, y + shadowOff, st.w, st.h);

          if (st.kind === "building") {
            // Concrete roof
            ctx.fillStyle = "#2b323d";
            ctx.fillRect(x, y, st.w, st.h);
            // Parapet inner roof recess
            ctx.fillStyle = "#222832";
            ctx.fillRect(x + 12, y + 12, st.w - 24, st.h - 24);
            // Roof outline
            ctx.strokeStyle = "rgba(226, 232, 240, 0.22)";
            ctx.lineWidth = 1.6 / scale;
            ctx.strokeRect(x, y, st.w, st.h);
            // Subtle rooftop HVAC detail
            ctx.fillStyle = "#313a47";
            ctx.fillRect(x + 26, y + 24, 34, 24);
            ctx.strokeStyle = "rgba(148, 163, 184, 0.2)";
            ctx.strokeRect(x + 26, y + 24, 34, 24);
          } else if (st.kind === "wall") {
            // Reinforced concrete blast wall
            ctx.fillStyle = "#39414e";
            ctx.fillRect(x, y, st.w, st.h);
            ctx.strokeStyle = "rgba(226, 232, 240, 0.26)";
            ctx.lineWidth = 1.4 / scale;
            ctx.strokeRect(x, y, st.w, st.h);
          } else {
            // Tactical shipping container / crate
            ctx.fillStyle = "#3b443b";
            ctx.fillRect(x, y, st.w, st.h);
            ctx.strokeStyle = "rgba(203, 213, 225, 0.24)";
            ctx.lineWidth = 1.4 / scale;
            ctx.strokeRect(x, y, st.w, st.h);
            // Corrugation ribs
            ctx.strokeStyle = "rgba(15, 23, 42, 0.32)";
            ctx.lineWidth = 1.2 / scale;
            if (st.w >= st.h) {
              for (let rx = x + 16; rx < x + st.w - 10; rx += 16) {
                ctx.beginPath();
                ctx.moveTo(rx, y + 4);
                ctx.lineTo(rx, y + st.h - 4);
                ctx.stroke();
              }
            } else {
              for (let ry = y + 16; ry < y + st.h - 10; ry += 16) {
                ctx.beginPath();
                ctx.moveTo(x + 4, ry);
                ctx.lineTo(x + st.w - 4, ry);
                ctx.stroke();
              }
            }
          }
        }

        // 5. Encrypted squad radio callout pulses
        for (const pulse of sim.radioPulses) {
          const t = pulse.age / pulse.maxAge;
          const r = 24 + t * 250;
          const alpha = (1 - t) * 0.65;
          const rgb =
            pulse.team === "blue" ? "56, 189, 248" : "245, 158, 11";

          ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
          ctx.lineWidth = 2.0 / scale;
          ctx.beginPath();
          ctx.arc(pulse.pos[0], pulse.pos[1], r, 0, Math.PI * 2);
          ctx.stroke();

          if (t < 0.7) {
            ctx.fillStyle = `rgba(${rgb}, ${alpha * 1.3})`;
            ctx.font = `500 ${Math.max(11, 11 / scale)}px "JetBrains Mono", monospace`;
            ctx.textAlign = "left";
            ctx.fillText(
              `#${pulse.channel}`,
              pulse.pos[0] + r * 0.65,
              pulse.pos[1] - r * 0.65,
            );
          }
        }

        // 6. Selected operative sensor range circle
        if (selectedRef.current) {
          const sel = sim.ships.find(
            (s) => s.id === selectedRef.current && s.alive,
          );
          if (sel) {
            ctx.save();
            ctx.strokeStyle =
              sel.team === "blue"
                ? "rgba(56, 189, 248, 0.32)"
                : "rgba(245, 158, 11, 0.32)";
            ctx.setLineDash([12 / scale, 10 / scale]);
            ctx.lineWidth = 1.5 / scale;
            ctx.beginPath();
            ctx.arc(sel.pos[0], sel.pos[1], SENSOR_RANGE, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        }

        // 7. Operatives (CT = Blue, T = Amber)
        for (const unit of sim.ships) {
          const isBlue = unit.team === "blue";
          const color = isBlue ? "#38bdf8" : "#f59e0b";
          const rgb = isBlue ? "56, 189, 248" : "245, 158, 11";

          // Subtle KIA marker for fallen operatives
          if (!unit.alive) {
            ctx.strokeStyle = `rgba(${rgb}, 0.25)`;
            ctx.lineWidth = 2.2 / scale;
            const s = 10;
            ctx.beginPath();
            ctx.moveTo(unit.pos[0] - s, unit.pos[1] - s);
            ctx.lineTo(unit.pos[0] + s, unit.pos[1] + s);
            ctx.moveTo(unit.pos[0] + s, unit.pos[1] - s);
            ctx.lineTo(unit.pos[0] - s, unit.pos[1] + s);
            ctx.stroke();
            continue;
          }

          // Subtle tactical movement trail
          if (unit.trail.length > 1) {
            for (let i = 1; i < unit.trail.length; i++) {
              const a = (i / unit.trail.length) * 0.28;
              ctx.strokeStyle = `rgba(${rgb}, ${a})`;
              ctx.lineWidth = 2.0 / scale;
              ctx.beginPath();
              ctx.moveTo(unit.trail[i - 1][0], unit.trail[i - 1][1]);
              ctx.lineTo(unit.trail[i][0], unit.trail[i][1]);
              ctx.stroke();
            }
          }

          // Top-down tactical operative silhouette
          const angle = Math.atan2(unit.heading[1], unit.heading[0]);
          ctx.save();
          ctx.translate(unit.pos[0], unit.pos[1]);
          ctx.rotate(angle);

          // Rifle barrel pointing forward
          ctx.strokeStyle = "#e2e8f0";
          ctx.lineWidth = 3.4;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(4, 5);
          ctx.lineTo(26, 5);
          ctx.stroke();

          // Shoulders / tactical vest
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.ellipse(0, 0, 12, 16, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#0f172a";
          ctx.lineWidth = 2;
          ctx.stroke();

          // Helmet
          ctx.fillStyle = isBlue ? "#0c4a6e" : "#78350f";
          ctx.beginPath();
          ctx.arc(2, 0, 8.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.4;
          ctx.globalAlpha = 0.75;
          ctx.stroke();
          ctx.globalAlpha = 1;

          ctx.restore();

          // Compact unit callsign
          ctx.fillStyle = "rgba(241, 245, 249, 0.72)";
          ctx.font = `500 ${Math.max(10, 10 / scale)}px "JetBrains Mono", monospace`;
          ctx.textAlign = "center";
          ctx.fillText(unit.name, unit.pos[0], unit.pos[1] - 25);

          // HP arc around wounded operative
          if (unit.hp < unit.maxHp) {
            const pct = Math.max(0, unit.hp / unit.maxHp);
            ctx.strokeStyle =
              pct > 0.45 ? "rgba(52, 211, 153, 0.85)" : "rgba(251, 113, 133, 0.95)";
            ctx.lineWidth = 2.6 / scale;
            ctx.beginPath();
            ctx.arc(
              unit.pos[0],
              unit.pos[1],
              22,
              -Math.PI / 2,
              -Math.PI / 2 + Math.PI * 2 * pct,
            );
            ctx.stroke();
          }

          // Selection ring
          if (selectedRef.current === unit.id) {
            ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
            ctx.lineWidth = 2 / scale;
            ctx.beginPath();
            ctx.arc(unit.pos[0], unit.pos[1], 29, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        // 8. High-velocity rifle tracer rounds
        for (const p of sim.projectiles) {
          const isBlue = p.team === "blue";
          const speed = Math.hypot(p.vel[0], p.vel[1]) || 1;
          const tailX = p.pos[0] - (p.vel[0] / speed) * 34;
          const tailY = p.pos[1] - (p.vel[1] / speed) * 34;

          ctx.strokeStyle = isBlue ? "#bae6fd" : "#fde68a";
          ctx.lineWidth = 2.4 / scale;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(p.pos[0], p.pos[1]);
          ctx.stroke();

          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.arc(p.pos[0], p.pos[1], 2 / scale, 0, Math.PI * 2);
          ctx.fill();
        }

        // 9. Concrete ricochet sparks & elimination bursts
        for (const exp of sim.explosions) {
          const t = exp.age / exp.maxAge;
          const r = 4 + t * exp.scale;
          const rgb = exp.team === "blue" ? "125, 211, 252" : "251, 191, 36";
          ctx.strokeStyle = `rgba(${rgb}, ${(1 - t) * 0.9})`;
          ctx.fillStyle = `rgba(${rgb}, ${(1 - t) * 0.25})`;
          ctx.lineWidth = 1.8 / scale;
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
      aria-label="Aerial modern combat tactical arena"
    />
  );
}
