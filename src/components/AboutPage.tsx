import {
  ArrowRight,
  Bot,
  Building2,
  Cpu,
  Eye,
  Lock,
  Radio,
  ShieldCheck,
  Sparkles,
  Swords,
  Zap,
} from "lucide-react";

interface AboutPageProps {
  onEnterArena: () => void;
  hasVisitedArena?: boolean;
}

export function AboutPage({
  onEnterArena,
  hasVisitedArena = false,
}: AboutPageProps) {
  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 pb-16 pt-4 sm:pt-8">
      <div className="max-w-4xl mx-auto space-y-12">
        {/* Hero */}
        <section className="space-y-5 text-center sm:text-left">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/5 text-xs font-mono-code text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Autonomous 3D Squad Tactics · Powered by SafeScript</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight leading-[1.1]">
            Don&apos;t click units.
            <br />
            <span className="text-neutral-400 dark:text-neutral-500">
              Engineer the brain that commands them.
            </span>
          </h1>

          <p className="text-sm sm:text-base text-neutral-600 dark:text-neutral-400 leading-relaxed max-w-2xl">
            <strong className="text-neutral-900 dark:text-neutral-100">
              Tactics
            </strong>{" "}
            is a real-time 3D combat simulation where Blue and Red squads fight
            across randomized multi-floor urban compounds. There is no manual
            unit control—every soldier and FPV drone is driven by a verified{" "}
            <a
              href="https://safescript.cc"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 text-emerald-700 dark:text-emerald-400 font-medium"
            >
              SafeScript
            </a>{" "}
            brain that you write directly or evolve live with your own local LLM
            coach.
          </p>

          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3 pt-1">
            <button
              type="button"
              onClick={onEnterArena}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200 text-sm font-medium transition-colors cursor-pointer shadow-sm"
            >
              <span>{hasVisitedArena ? "Back to Arena" : "Enter the Arena"}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <a
              href="https://safescript.cc"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-sm font-medium transition-colors"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <span>Explore SafeScript</span>
            </a>
            <a
              href="/llms.txt"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-xs font-mono-code text-neutral-600 dark:text-neutral-300 transition-colors"
            >
              <span>/llms.txt spec</span>
            </a>
          </div>
        </section>

        {/* Why SafeScript? */}
        <section className="rounded-3xl border border-emerald-500/25 bg-emerald-500/[0.03] dark:bg-emerald-500/[0.04] p-6 sm:p-8 space-y-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-mono-code uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-4 h-4" />
              <span>Why Tactics runs on SafeScript</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-semibold tracking-tight">
              Untrusted AI code, executed safely in your browser at 10 Hz.
            </h2>
            <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed max-w-2xl">
              Running user-submitted and LLM-generated squad brains head-to-head
              in the browser normally requires heavy sandboxes or server-side
              containers.{" "}
              <a
                href="https://safescript.cc"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 text-emerald-700 dark:text-emerald-400"
              >
                SafeScript
              </a>{" "}
              solves this at the language level before a single round starts:
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#111111] p-4 space-y-2">
              <div className="inline-flex items-center gap-2 text-sm font-semibold">
                <Zap className="w-4 h-4 text-emerald-500" />
                <span>Guaranteed to Halt</span>
              </div>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                SafeScript is intentionally Turing-incomplete—no unbounded
                loops or recursion. Every brain&apos;s worst-case cost is
                statically verified, so 48 units can think simultaneously without
                ever freezing a match.
              </p>
            </div>

            <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#111111] p-4 space-y-2">
              <div className="inline-flex items-center gap-2 text-sm font-semibold">
                <Lock className="w-4 h-4 text-sky-500" />
                <span>Zero Side-Effects</span>
              </div>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Static capability analysis proves every squad script has zero
                network hosts and zero DOM/storage access. You can challenge any
                player&apos;s brain directly in your browser with complete
                safety.
              </p>
            </div>

            <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#111111] p-4 space-y-2">
              <div className="inline-flex items-center gap-2 text-sm font-semibold">
                <Bot className="w-4 h-4 text-amber-500" />
                <span>Built for LLM Coaching</span>
              </div>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Connect Claude Code, Antigravity, Codex, or Cursor to your live
                room. Your agent reads round telemetry, writes SafeScript, gets
                instant compiler verification, and pushes upgraded brains live.
              </p>
            </div>
          </div>
        </section>

        {/* General Arena Schema */}
        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold tracking-tight">
              The Battlefield &amp; General Schema
            </h2>
            <p className="text-xs sm:text-sm text-neutral-500 dark:text-neutral-400">
              High-level concepts behind every match—every unique brain also
              gets a deterministic global codename (like{" "}
              <code className="font-mono-code text-neutral-800 dark:text-neutral-200">
                cobalt-falcon
              </code>
              ) so anyone can share and recognize it.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-5 space-y-2.5">
              <div className="inline-flex items-center gap-2 text-sm font-semibold">
                <Building2 className="w-4 h-4 text-sky-500" />
                <span>Dynamic Multi-Floor Arena</span>
              </div>
              <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Every round generates a fresh, balanced layout of multi-story
                buildings, blast walls, and cargo containers. Buildings are
                enterable through ground-floor doorways, with interior
                staircases leading to upper floors and open rooftops for
                high-ground sightlines and cover.
              </p>
            </div>

            <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-5 space-y-2.5">
              <div className="inline-flex items-center gap-2 text-sm font-semibold">
                <Swords className="w-4 h-4 text-red-500" />
                <span>Combined-Arms Squads</span>
              </div>
              <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Blue and Red each field ground combatants and aerial FPV suicide
                drones. Combatants carry long-range rifles (with realistic
                distance and movement spread), can crouch for steady accuracy or
                sprint in short stamina bursts, and manage limited magazines
                plus frag grenades. Drones fly over low cover to scout and
                dive-bomb targets.
              </p>
            </div>

            <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-5 space-y-2.5">
              <div className="inline-flex items-center gap-2 text-sm font-semibold">
                <Eye className="w-4 h-4 text-amber-500" />
                <span>Local Perception (No Omniscience)</span>
              </div>
              <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Units never see the whole map. Each unit only perceives what
                falls within its local sensor range, with 3D line-of-sight
                checked against walls, crates, doorways, windows, and building
                floors. Units also detect nearby incoming bullets, live
                grenades, and nearby cover or stairwells.
              </p>
            </div>

            <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-5 space-y-2.5">
              <div className="inline-flex items-center gap-2 text-sm font-semibold">
                <Radio className="w-4 h-4 text-emerald-500" />
                <span>Squad Radio &amp; Memory</span>
              </div>
              <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Units coordinate by broadcasting structured messages over team
                radio channels—such as a high-flying drone spotting enemies
                behind cover for ground infantry to flank or grenade. Each unit
                also maintains its own persistent memory across ticks.
              </p>
            </div>
          </div>
        </section>

        {/* General Decision Loop Schema */}
        <section className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Cpu className="w-4 h-4 text-neutral-500" />
            <span>General Decision Loop Schema</span>
          </div>
          <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
            Every decision tick, each living unit runs a pure{" "}
            <code className="font-mono-code text-neutral-900 dark:text-neutral-200">
              step(state)
            </code>{" "}
            function that maps its local perception to an action intent:
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl bg-neutral-50 dark:bg-neutral-900/70 border border-neutral-200/70 dark:border-neutral-800 p-4 space-y-2">
              <div className="text-[11px] font-mono-code uppercase tracking-wider text-neutral-500">
                Input: state
              </div>
              <ul className="text-xs text-neutral-700 dark:text-neutral-300 space-y-1.5">
                <li>
                  <code className="font-mono-code font-medium">self</code> — own
                  role, position, floor, stance, health, stamina, ammo, and
                  grenades
                </li>
                <li>
                  <code className="font-mono-code font-medium">sensors</code> —
                  nearby enemies, allies (with 3D line-of-sight), projectiles,
                  grenades, and structures (doors &amp; stairs)
                </li>
                <li>
                  <code className="font-mono-code font-medium">inbox</code> —
                  radio messages received from teammates
                </li>
                <li>
                  <code className="font-mono-code font-medium">memory</code> —
                  unit&apos;s own saved state from the previous tick
                </li>
              </ul>
            </div>

            <div className="rounded-xl bg-neutral-50 dark:bg-neutral-900/70 border border-neutral-200/70 dark:border-neutral-800 p-4 space-y-2">
              <div className="text-[11px] font-mono-code uppercase tracking-wider text-neutral-500">
                Output: command
              </div>
              <ul className="text-xs text-neutral-700 dark:text-neutral-300 space-y-1.5">
                <li>
                  <code className="font-mono-code font-medium">
                    move / sprint / crouch
                  </code>{" "}
                  — desired movement and stance
                </li>
                <li>
                  <code className="font-mono-code font-medium">
                    fire / reload / grenade
                  </code>{" "}
                  — rifle aim, tactical reload, or frag throw
                </li>
                <li>
                  <code className="font-mono-code font-medium">floor</code> —
                  climb or descend stairs when inside a building
                </li>
                <li>
                  <code className="font-mono-code font-medium">detonate</code> —
                  trigger suicide drone blast
                </li>
                <li>
                  <code className="font-mono-code font-medium">
                    transmit / memory
                  </code>{" "}
                  — broadcast to squad radio and persist local state
                </li>
              </ul>
            </div>
          </div>

          <div className="pt-2 flex items-center justify-between gap-4 border-t border-neutral-100 dark:border-neutral-800/80">
            <span className="text-xs text-neutral-500 inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              <span>Track every brain&apos;s ELO rating against presets or other players.</span>
            </span>
            <button
              type="button"
              onClick={onEnterArena}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200 text-xs font-medium transition-colors cursor-pointer shrink-0"
            >
              <span>Launch Arena</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
