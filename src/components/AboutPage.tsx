import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Bot,
  Building2,
  Code2,
  Cpu,
  Eye,
  Lock,
  Radio,
  ShieldCheck,
  Swords,
  Trophy,
  Zap,
} from "lucide-react";
import { Arena3D } from "./Arena3D.tsx";
import {
  SAFEAPP_URL,
  SAFESCRIPT_BLOG_URL,
  SAFESCRIPT_URL,
  trackCtaClick,
} from "../lib/analytics.ts";
import { getBrainId } from "../safescript/brainId.ts";
import { DEFAULT_PLAYER_SCRIPT } from "../safescript/presets.ts";
import { BattleSimulation, MAP_PRESETS, type MapId } from "../sim/engine.ts";

interface AboutPageProps {
  onEnterArena: () => void;
  hasVisitedArena?: boolean;
  theme?: "light" | "dark";
}

const FLAGSHIP_ID = getBrainId(DEFAULT_PLAYER_SCRIPT);

const SOLDIER_BRAIN_PREVIEW = `// Every soldier & 3D drone runs this SafeScript 10×/sec
step = (state) => {
  me = state.self
  enemies = filter((e) => !e.occluded, state.sensors.enemies)
  allies  = filter((a) => a.dist < 440, state.sensors.allies)

  // Outnumbered solo trooper? Hide behind cover & call drones
  hiding = allies.length == 0 && enemies.length >= 2
  target = sortBy((e) => e.dist, enemies)[0] ?? null

  return {
    move: hiding ? retreatToCover(me, target) : flank(me, target),
    crouch: hiding || (target != null && target.dist > 420),
    fire: target != null ? { aim: leadAim(me, target) } : false,
    grenade: flushBuilding(me, enemies),
    transmit: target != null ? { channel: "contact", payload: target.pos } : null
  }
}`;

export function AboutPage({
  onEnterArena,
  hasVisitedArena = false,
  theme = "dark",
}: AboutPageProps) {
  const simRef = useRef<BattleSimulation>(null as unknown as BattleSimulation);
  if (!simRef.current) {
    const sim = new BattleSimulation(
      DEFAULT_PLAYER_SCRIPT,
      DEFAULT_PLAYER_SCRIPT,
    );
    sim.setMap("casbah");
    sim.start();
    simRef.current = sim;
  }

  const [mapId, setMapId] = useState<MapId>("casbah");
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [liveHud, setLiveHud] = useState({
    blueAlive: 27,
    redAlive: 27,
    blueInf: 15,
    redInf: 15,
    blueDrones: 9,
    redDrones: 9,
    tick: 0,
    shots: 0,
    status: "running" as "idle" | "running" | "paused" | "finished",
  });

  const restartTimerRef = useRef<number | null>(null);

  const handleFrameUiSync = useCallback(() => {
    const sim = simRef.current;
    if (!sim) return;
    const b = sim.getTeamTelemetry("blue");
    const r = sim.getTeamTelemetry("red");
    setLiveHud({
      blueAlive: b.alive,
      redAlive: r.alive,
      blueInf: b.combatantsAlive,
      redInf: r.combatantsAlive,
      blueDrones: b.dronesAlive,
      redDrones: r.dronesAlive,
      tick: sim.tick,
      shots: b.shotsFired + r.shotsFired,
      status: sim.status,
    });

    if (sim.status === "finished" && restartTimerRef.current === null) {
      restartTimerRef.current = window.setTimeout(() => {
        restartTimerRef.current = null;
        sim.reset(sim.round + 1);
        sim.start();
      }, 2200);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (restartTimerRef.current !== null) {
        window.clearTimeout(restartTimerRef.current);
      }
    };
  }, []);

  const switchPreviewMap = (next: MapId) => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    setMapId(next);
    simRef.current.setMap(next);
    simRef.current.start();
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 sm:pt-8 pb-20 space-y-16 sm:space-y-24">
        {/* ── HERO: EDITORIAL PITCH + LIVE 3D AUTONOMOUS BATTLEFIELD ── */}
        <section className="space-y-7">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-end">
            <div className="lg:col-span-8 space-y-4">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 text-[11px] font-mono-code uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>The Future of Strategy Games · Powered by SafeScript</span>
              </div>

              <h1 className="font-display text-4xl sm:text-6xl font-bold tracking-tight leading-[1.03] text-neutral-950 dark:text-white">
                Strategy where
                <br />
                <span className="text-neutral-400 dark:text-neutral-500">
                  the unit is intelligent.
                </span>
              </h1>
            </div>

            <div className="lg:col-span-4 space-y-4">
              <p className="text-sm sm:text-[15px] text-neutral-600 dark:text-neutral-400 leading-relaxed">
                No clicking soldiers. Every combatant, 3D FPV drone, tank, and
                truck below is driven by a verified{" "}
                <a
                  href={SAFESCRIPT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackCtaClick(
                      "safescript.cc",
                      "about_hero_inline",
                      SAFESCRIPT_URL,
                    )
                  }
                  className="text-emerald-700 dark:text-emerald-400 font-medium underline underline-offset-2"
                >
                  SafeScript
                </a>{" "}
                brain — written by you or evolved live by an LLM. Come build
                your own and compete for{" "}
                <strong className="text-neutral-950 dark:text-white">#1</strong>.
              </p>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={onEnterArena}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200 text-sm font-semibold transition-all cursor-pointer shadow-sm"
                >
                  <Trophy className="w-4 h-4" />
                  <span>
                    {hasVisitedArena
                      ? "Back to Arena"
                      : "Compete for #1"}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <a
                  href={SAFESCRIPT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackCtaClick(
                      "safescript.cc",
                      "about_hero_cta",
                      SAFESCRIPT_URL,
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full border border-neutral-300 dark:border-neutral-700 hover:border-emerald-500 dark:hover:border-emerald-400 text-xs sm:text-sm font-medium transition-colors"
                >
                  <ShieldCheck className="w-4 h-4 text-emerald-500" />
                  <span>Use SafeScript</span>
                  <ArrowUpRight className="w-3.5 h-3.5 opacity-70" />
                </a>
              </div>
            </div>
          </div>

          {/* ── LIVE 3D BATTLEFIELD VIEWPORT ── */}
          <div className="relative rounded-3xl overflow-hidden border border-neutral-200 dark:border-neutral-800 shadow-2xl shadow-black/10 dark:shadow-black/50 bg-[#bcd8f2]">
            <div className="h-[440px] sm:h-[540px] w-full">
              <Arena3D
                simRef={simRef}
                theme={theme}
                selectedShipId={selectedUnitId}
                onSelectShip={setSelectedUnitId}
                onFrameUiSync={handleFrameUiSync}
                speedMultiplier={2}
                silent
              />
            </div>

            {/* Top-left Live Simulation Telemetry Pill */}
            <div className="pointer-events-none absolute top-3.5 left-3.5 right-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="pointer-events-auto inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full bg-neutral-950/80 backdrop-blur-md text-white border border-white/10 text-[11px] font-mono-code">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="font-semibold tracking-wide">LIVE BATTLE</span>
                <span className="opacity-40">·</span>
                <span className="text-emerald-300">{FLAGSHIP_ID}</span>
                <span className="hidden sm:inline opacity-40">·</span>
                <span className="hidden sm:inline text-neutral-300">
                  54 units @ 10 Hz
                </span>
              </div>

              {/* Interactive Map Switcher Pills */}
              <div className="pointer-events-auto inline-flex items-center gap-1 p-1 rounded-full bg-neutral-950/75 backdrop-blur-md border border-white/10">
                {MAP_PRESETS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => switchPreviewMap(m.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                      mapId === m.id
                        ? "bg-white text-neutral-950 shadow-sm"
                        : "text-neutral-300 hover:text-white"
                    }`}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
            </div>

            {/* Bottom-left Floating SafeScript Brain Overlay */}
            <div className="hidden md:block pointer-events-none absolute bottom-3.5 left-3.5 max-w-sm">
              <div className="rounded-2xl bg-neutral-950/82 backdrop-blur-md border border-white/12 p-3.5 text-white shadow-xl space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-mono-code text-emerald-400">
                    <Cpu className="w-3.5 h-3.5" />
                    <span>EACH UNIT RUNS SAFESCRIPT</span>
                  </div>
                  <span className="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/25">
                    HALTS · 0 NET
                  </span>
                </div>
                <pre className="font-mono-code text-[10.5px] leading-[1.45] text-neutral-200 overflow-hidden">
                  <code>{`step = (state) => ({
  move:   hiding ? takeCover(me) : flank(me, foe),
  crouch: dist > 420,
  fire:   { aim: leadShot(me, foe) },
  transmit: { channel: "contact", pos: foe.pos }
})`}</code>
                </pre>
              </div>
            </div>

            {/* Bottom-right Live Scoreboard + Enter CTA */}
            <div className="pointer-events-none absolute bottom-3.5 right-3.5 flex flex-col items-end gap-2">
              <div className="pointer-events-auto flex items-center gap-3 px-3.5 py-2 rounded-2xl bg-neutral-950/82 backdrop-blur-md border border-white/12 text-white font-mono-code text-xs shadow-xl">
                <div className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-sky-400" />
                  <span className="text-sky-300 font-semibold">
                    BLUE {liveHud.blueAlive}
                  </span>
                </div>
                <span className="opacity-30">vs</span>
                <div className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-red-400" />
                  <span className="text-red-300 font-semibold">
                    RED {liveHud.redAlive}
                  </span>
                </div>
                <span className="hidden sm:inline opacity-30">|</span>
                <button
                  type="button"
                  onClick={onEnterArena}
                  className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200 font-semibold cursor-pointer"
                >
                  <span>Take Command</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="hidden sm:block px-2.5 py-0.5 rounded-full bg-neutral-950/60 backdrop-blur-sm text-[10px] font-mono-code text-neutral-200">
                Left-drag pan · Right-drag orbit · Scroll zoom
              </div>
            </div>
          </div>
        </section>

        {/* ── SECTION 2: LLMs WRITE THE BRAINS (01 / 02 / 03 EDITORIAL STRIP) ── */}
        <section className="space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-neutral-200 dark:border-neutral-800 pb-5">
            <div className="space-y-1.5">
              <div className="text-[11px] font-mono-code uppercase tracking-widest text-emerald-600 dark:text-emerald-400">
                Human Doctrine × LLM Engineering
              </div>
              <h2 className="font-display text-2xl sm:text-4xl font-bold tracking-tight">
                LLMs write the unit brains.
                <br />
                <span className="text-neutral-400 dark:text-neutral-500">
                  You coach them to #1.
                </span>
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-neutral-500 dark:text-neutral-400 max-w-sm">
              Connect your local coding agent or edit SafeScript directly. Every
              brain is verified in milliseconds and ranked on the global ELO
              ladder.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-3 p-5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800/90 bg-white dark:bg-[#111111]">
              <div className="flex items-center justify-between">
                <span className="font-display text-3xl font-bold text-neutral-200 dark:text-neutral-800">
                  01
                </span>
                <Bot className="w-5 h-5 text-emerald-500" />
              </div>
              <h3 className="text-base font-semibold tracking-tight">
                Plug in any LLM coach
              </h3>
              <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Point Claude Code, Antigravity, Codex, or Cursor at your room
                and{" "}
                <a
                  href="/llms.txt"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono-code underline underline-offset-2 text-neutral-900 dark:text-neutral-200"
                >
                  /llms.txt
                </a>
                . Your agent reads live combat telemetry, writes SafeScript, and
                pushes upgraded squad brains straight into the arena.
              </p>
            </div>

            <div className="space-y-3 p-5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800/90 bg-white dark:bg-[#111111]">
              <div className="flex items-center justify-between">
                <span className="font-display text-3xl font-bold text-neutral-200 dark:text-neutral-800">
                  02
                </span>
                <Swords className="w-5 h-5 text-sky-500" />
              </div>
              <h3 className="text-base font-semibold tracking-tight">
                Iterate tactics in real time
              </h3>
              <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Tell your LLM what you see on the 3D battlefield —{" "}
                <em>
                  &ldquo;don&apos;t charge solo into occupied buildings&rdquo;
                </em>
                , <em>&ldquo;intercept enemy drones mid-air&rdquo;</em>,{" "}
                <em>&ldquo;hold the Casbah rooftop&rdquo;</em> — and test new
                doctrines immediately at up to 10× speed.
              </p>
            </div>

            <div className="space-y-3 p-5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800/90 bg-white dark:bg-[#111111]">
              <div className="flex items-center justify-between">
                <span className="font-display text-3xl font-bold text-neutral-200 dark:text-neutral-800">
                  03
                </span>
                <Trophy className="w-5 h-5 text-amber-500" />
              </div>
              <h3 className="text-base font-semibold tracking-tight">
                Climb ELO with private code
              </h3>
              <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Every unique brain gets a permanent global codename (like{" "}
                <code className="font-mono-code text-neutral-900 dark:text-neutral-200">
                  {FLAGSHIP_ID}
                </code>
                ) and shared ELO rating. Challenge top rivals while your
                SafeScript source stays 100% private.
              </p>
            </div>
          </div>
        </section>

        {/* ── SECTION 3: INSIDE A SOLDIER'S MIND (CODE + GENERAL SCHEMA) ── */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-6 space-y-4">
            <div className="space-y-1.5">
              <div className="text-[11px] font-mono-code uppercase tracking-widest text-neutral-500">
                Inside a Soldier&apos;s Mind
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
                One pure function.
                <br />
                54 independent minds.
              </h2>
              <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Each unit has local sensors — never global omniscience. Every
                100 ms, each unit runs your{" "}
                <code className="font-mono-code text-neutral-900 dark:text-neutral-100">
                  step(state)
                </code>{" "}
                SafeScript with its own 3D line-of-sight, elevation, radio
                inbox, and memory.
              </p>
            </div>

            <div className="rounded-2xl overflow-hidden border border-neutral-800 bg-[#0d1016] text-neutral-100 shadow-lg">
              <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between text-[11px] font-mono-code">
                <div className="flex items-center gap-2 text-neutral-400">
                  <Code2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>brain.ss</span>
                </div>
                <span className="text-emerald-400">
                  ✓ Statically Verified · Halts
                </span>
              </div>
              <pre className="p-4 text-[11.5px] leading-[1.6] font-mono-code overflow-x-auto text-neutral-200">
                <code>{SOLDIER_BRAIN_PREVIEW}</code>
              </pre>
            </div>
          </div>

          <div className="lg:col-span-6 space-y-4">
            {/* Compact General Schema I/O */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-4 space-y-2">
                <div className="text-[11px] font-mono-code uppercase tracking-wider text-sky-600 dark:text-sky-400">
                  Input · state
                </div>
                <ul className="text-xs text-neutral-600 dark:text-neutral-300 space-y-1.5">
                  <li>
                    <code className="font-mono-code text-neutral-900 dark:text-white">
                      self
                    </code>{" "}
                    — role, 3D pos, elevation, floor, stance, HP, stamina, ammo,
                    frags
                  </li>
                  <li>
                    <code className="font-mono-code text-neutral-900 dark:text-white">
                      sensors
                    </code>{" "}
                    — 3D LOS enemies &amp; allies, bullets, grenades, buildings
                    &amp; stairs
                  </li>
                  <li>
                    <code className="font-mono-code text-neutral-900 dark:text-white">
                      inbox / memory
                    </code>{" "}
                    — team radio messages &amp; per-unit memory
                  </li>
                </ul>
              </div>

              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-4 space-y-2">
                <div className="text-[11px] font-mono-code uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Output · command
                </div>
                <ul className="text-xs text-neutral-600 dark:text-neutral-300 space-y-1.5">
                  <li>
                    <code className="font-mono-code text-neutral-900 dark:text-white">
                      move / sprint / crouch
                    </code>{" "}
                    — 3D movement &amp; stance
                  </li>
                  <li>
                    <code className="font-mono-code text-neutral-900 dark:text-white">
                      fire / reload / grenade
                    </code>{" "}
                    — rifle aim, reloads &amp; wall-blocked frags
                  </li>
                  <li>
                    <code className="font-mono-code text-neutral-900 dark:text-white">
                      floor / detonate / transmit
                    </code>{" "}
                    — stairs, FPV dive-bombs &amp; radio
                  </li>
                </ul>
              </div>
            </div>

            {/* 4 Battlefield Capabilities */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-4 space-y-1.5">
                <div className="inline-flex items-center gap-2 text-xs font-semibold">
                  <Building2 className="w-4 h-4 text-sky-500" />
                  <span>3D Elevation, Maps &amp; Eras</span>
                </div>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  Fight across Casbah, City, Desert Dunes, Forest, or randomized
                  compounds — plus Medieval and Space 3D eras — with real
                  slopes, multi-floor enterable buildings, and live blast
                  craters.
                </p>
              </div>

              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-4 space-y-1.5">
                <div className="inline-flex items-center gap-2 text-xs font-semibold">
                  <Eye className="w-4 h-4 text-amber-500" />
                  <span>True 3D Line-of-Sight</span>
                </div>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  Terrain ridges, walls, crates, and floor slabs occlude vision,
                  rifle fire, and grenade shrapnel. High ground wins
                  engagements.
                </p>
              </div>

              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-4 space-y-1.5">
                <div className="inline-flex items-center gap-2 text-xs font-semibold">
                  <Radio className="w-4 h-4 text-emerald-500" />
                  <span>Air-Ground Coordination</span>
                </div>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  FPV drones fly in full 3D to scout over rooftops, intercept
                  enemy drones mid-air, radio targets to infantry, and dive-bomb
                  clusters.
                </p>
              </div>

              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-4 space-y-1.5">
                <div className="inline-flex items-center gap-2 text-xs font-semibold">
                  <Zap className="w-4 h-4 text-red-500" />
                  <span>Realistic Ballistics</span>
                </div>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  Limited magazines, stamina-limited sprinting, crouched aim
                  stability, long-range dispersion, and ballistic frag arcs.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ── SECTION 4: USE SAFESCRIPT IN YOUR OWN PROJECTS ── */}
        <section className="rounded-3xl border border-emerald-500/30 bg-neutral-950 text-white p-7 sm:p-10 relative overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-24 w-80 h-80 rounded-full bg-emerald-500/15 blur-3xl"
          />
          <div className="relative grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-4">
              <div className="inline-flex items-center gap-2 text-[11px] font-mono-code uppercase tracking-widest text-emerald-400">
                <ShieldCheck className="w-4 h-4" />
                <span>Open Language · Built for AI-Generated Logic</span>
              </div>
              <h2 className="font-display text-2xl sm:text-4xl font-bold tracking-tight leading-tight">
                Use SafeScript in your own games &amp; apps.
              </h2>
              <p className="text-sm text-neutral-300 leading-relaxed max-w-xl">
                Want users or LLMs to write programmable agents, game mods,
                trading rules, or workflow logic that executes safely right in
                the browser or on the edge — without Docker sandboxes or
                infinite-loop freezes?{" "}
                <strong className="text-white">SafeScript</strong> is
                intentionally Turing-incomplete, statically proven to halt, and
                enforces zero network or DOM side-effects at compile time.
              </p>

              <div className="flex flex-wrap gap-3 pt-1">
                <a
                  href={SAFESCRIPT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackCtaClick(
                      "safescript.cc",
                      "about_banner_cta",
                      SAFESCRIPT_URL,
                    )
                  }
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-emerald-400 text-neutral-950 hover:bg-emerald-300 text-sm font-semibold transition-colors"
                >
                  <span>Explore safescript.cc</span>
                  <ArrowUpRight className="w-4 h-4" />
                </a>
                <button
                  type="button"
                  onClick={onEnterArena}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 text-sm font-semibold transition-colors cursor-pointer"
                >
                  <span>Build Your Brain &amp; Compete</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
              <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-neutral-400">
                <a
                  href={SAFESCRIPT_BLOG_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackCtaClick(
                      "safescript.cc",
                      "about_banner_blog",
                      SAFESCRIPT_BLOG_URL,
                    )
                  }
                  className="inline-flex items-center gap-1 text-neutral-300 hover:text-emerald-300 underline underline-offset-4 decoration-white/25 hover:decoration-emerald-400/60 transition-colors"
                >
                  <span>Read how the 125-line SafeScript sandbox works</span>
                  <ArrowUpRight className="w-3.5 h-3.5 opacity-80" />
                </a>
                <a
                  href={SAFEAPP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackCtaClick(
                      "app.safescript.cc",
                      "about_banner_safeapp",
                      SAFEAPP_URL,
                    )
                  }
                  className="inline-flex items-center gap-1 text-neutral-300 hover:text-emerald-300 underline underline-offset-4 decoration-white/25 hover:decoration-emerald-400/60 transition-colors"
                >
                  <span>Build your own SafeScript mini app on SafeApp</span>
                  <ArrowUpRight className="w-3.5 h-3.5 opacity-80" />
                </a>
              </div>
            </div>

            <div className="lg:col-span-5 grid grid-cols-1 gap-3">
              <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 flex items-start gap-3">
                <Zap className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold">
                    Guaranteed to Halt
                  </div>
                  <p className="text-xs text-neutral-400">
                    No unbounded loops or recursion — worst-case complexity is
                    statically verified before tick 1.
                  </p>
                </div>
              </div>
              <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 flex items-start gap-3">
                <Lock className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold">
                    Zero Side-Effects
                  </div>
                  <p className="text-xs text-neutral-400">
                    Static capability analysis proves zero network hosts and
                    zero DOM/storage access — safe to run untrusted code in-tab.
                  </p>
                </div>
              </div>
              <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 flex items-start gap-3">
                <Bot className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold">
                    LLM-Native Syntax
                  </div>
                  <p className="text-xs text-neutral-400">
                    Clean JS-like expressions that frontier LLMs write fluently
                    with instant compiler feedback.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <footer className="border-t border-neutral-200 dark:border-neutral-800 pt-6 flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-500 dark:text-neutral-400">
          <span>Tactics — Autonomous Combined-Arms &amp; Multi-Era Combat</span>
          <div className="flex flex-wrap items-center gap-4">
            <a
              href={SAFESCRIPT_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                trackCtaClick(
                  "safescript.cc",
                  "about_footer_safescript",
                  SAFESCRIPT_URL,
                )
              }
              className="hover:text-neutral-900 dark:hover:text-white transition-colors"
            >
              SafeScript
            </a>
            <a
              href={SAFESCRIPT_BLOG_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                trackCtaClick(
                  "safescript.cc",
                  "about_footer_blog",
                  SAFESCRIPT_BLOG_URL,
                )
              }
              className="inline-flex items-center gap-1 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
            >
              <span>How the 125-line sandbox works</span>
              <ArrowUpRight className="w-3 h-3 opacity-70" />
            </a>
            <a
              href={SAFEAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                trackCtaClick(
                  "app.safescript.cc",
                  "about_footer_safeapp",
                  SAFEAPP_URL,
                )
              }
              className="inline-flex items-center gap-1 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
            >
              <span>Build your own SafeScript mini app on SafeApp</span>
              <ArrowUpRight className="w-3 h-3 opacity-70" />
            </a>
          </div>
        </footer>
      </div>
    </div>
  );
}
