import {
  ArrowLeft,
  Building2,
  Cpu,
  Eye,
  Radio,
  ShieldCheck,
  Sparkles,
  Swords,
} from "lucide-react";

interface AboutPageProps {
  onBack: () => void;
}

export function AboutPage({ onBack }: AboutPageProps) {
  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 pb-12 pt-2">
      <div className="max-w-3xl mx-auto space-y-8">
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-xs font-medium transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Arena</span>
          </button>
          <a
            href="/llms.txt"
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-mono-code text-neutral-500 hover:text-black dark:hover:text-white underline underline-offset-4"
          >
            Full technical spec (/llms.txt)
          </a>
        </div>

        {/* Hero */}
        <section className="space-y-3">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
            How Tactics Works
          </h1>
          <p className="text-sm sm:text-base text-neutral-600 dark:text-neutral-400 leading-relaxed">
            <strong className="text-neutral-900 dark:text-neutral-100">
              Tactics
            </strong>{" "}
            is an autonomous squad-vs-squad combat arena. There is no manual
            unit control—instead, every soldier and drone is piloted by a
            sandboxed{" "}
            <a
              href="https://safescript.cc"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 text-emerald-700 dark:text-emerald-400"
            >
              SafeScript
            </a>{" "}
            brain that you write or evolve with your own local LLM coach.
          </p>
        </section>

        {/* General Architecture Grid */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-5 space-y-2.5">
            <div className="inline-flex items-center gap-2 text-sm font-semibold">
              <Building2 className="w-4 h-4 text-sky-500" />
              <span>Dynamic Multi-Floor Arena</span>
            </div>
            <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Every round generates a fresh, balanced layout of multi-story
              buildings, blast walls, and cargo containers. Buildings are
              enterable through ground-floor doorways, with interior staircases
              leading to upper floors and open rooftops for high-ground
              sightlines and cover.
            </p>
          </div>

          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-5 space-y-2.5">
            <div className="inline-flex items-center gap-2 text-sm font-semibold">
              <Swords className="w-4 h-4 text-red-500" />
              <span>Combined-Arms Squads</span>
            </div>
            <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Each team fields ground combatants and aerial FPV suicide drones.
              Combatants carry long-range rifles (with realistic angular spread
              that gets less accurate with distance and movement), can crouch
              for slow, steady high-accuracy fire or sprint in short stamina
              bursts, and carry limited magazines with reloading plus frag
              grenades for flushing cover. Drones fly over low cover to scout,
              relay enemy positions, and dive-bomb targets.
            </p>
          </div>

          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-5 space-y-2.5">
            <div className="inline-flex items-center gap-2 text-sm font-semibold">
              <Eye className="w-4 h-4 text-amber-500" />
              <span>Local Perception (No Omniscience)</span>
            </div>
            <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Units never see the whole map. Each unit only perceives what falls
              within its local sensor range, with 3D line-of-sight checked
              against walls, crates, doorways, windows, and building floors.
              Units also detect nearby incoming bullets, live grenades, and
              nearby cover or stairwells.
            </p>
          </div>

          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-5 space-y-2.5">
            <div className="inline-flex items-center gap-2 text-sm font-semibold">
              <Radio className="w-4 h-4 text-emerald-500" />
              <span>Squad Radio &amp; Memory</span>
            </div>
            <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Units coordinate by broadcasting structured messages over team
              radio channels—such as a high-flying drone spotting enemies behind
              cover for ground infantry to flank or grenade. Each unit also
              maintains its own persistent memory across ticks.
            </p>
          </div>
        </section>

        {/* General Decision Schema */}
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
                  role, position, floor, health, ammo/reload, and grenades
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
                  <code className="font-mono-code font-medium">move</code> —
                  desired movement direction
                </li>
                <li>
                  <code className="font-mono-code font-medium">
                    fire / reload / grenade
                  </code>{" "}
                  — combatant rifle aim, tactical reload, or frag throw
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
        </section>

        {/* SafeScript & Coaching */}
        <section className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Sparkles className="w-4 h-4 text-amber-500" />
            <span>SafeScript Verification &amp; Coaching</span>
          </div>
          <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
            Every squad script is statically verified by{" "}
            <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5 inline" />
              SafeScript
            </span>{" "}
            before running—guaranteeing bounded execution with no infinite loops
            or network access. You can iterate on scripts manually, connect a
            local LLM agent to study round telemetry and push new tactics live,
            and track every brain version&apos;s ELO rating against presets or
            other players.
          </p>
        </section>
      </div>
    </div>
  );
}
