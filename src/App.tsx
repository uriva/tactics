import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Check,
  Code2,
  Copy,
  Cpu,
  FastForward,
  LogOut,
  Mail,
  Moon,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  Swords,
  Users,
} from "lucide-react";
import { Arena3D } from "./components/Arena3D.tsx";
import { EmailModal } from "./components/EmailModal.tsx";
import {
  fetchFleetByCode,
  fetchMe,
  fetchPublicFleets,
  recordMatch,
  requestCoachUpdate,
  requestRivalAdapt,
  saveFleetToServer,
  signInWithEmail,
  signOut,
  type AccountInfo,
  type SavedFleet,
} from "./lib/api.ts";
import { compileShipScript } from "./safescript/engine.ts";
import {
  COMPUTER_PRESETS,
  DEFAULT_PLAYER_SCRIPT,
} from "./safescript/presets.ts";
import { BattleSimulation } from "./sim/engine.ts";
import type { BattleSnapshot } from "./sim/types.ts";

type Theme = "light" | "dark";
type PanelTab = "coach" | "script" | "opponents";
type OpponentMode = "computer" | "rival_llm" | "player";

interface ChatMessage {
  id: string;
  role: "user" | "coach" | "system";
  text: string;
  complexity?: string;
}

const THEME_STORAGE_KEY = "spaceships-theme";
const GUEST_FLEET_KEY = "spaceships-guest-fleet-v2";

function getInitialTheme(): Theme {
  if (typeof window === "undefined") return "dark";
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // ignore
  }
  if (document.documentElement.classList.contains("dark")) return "dark";
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function loadGuestFleet(): { name: string; script: string } {
  if (typeof window === "undefined") {
    return { name: "Vanguard Comms", script: DEFAULT_PLAYER_SCRIPT };
  }
  try {
    const raw = window.localStorage.getItem(GUEST_FLEET_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { name?: string; script?: string };
      if (parsed.script && compileShipScript(parsed.script).ok) {
        return {
          name: parsed.name || "Vanguard Comms",
          script: parsed.script,
        };
      }
    }
  } catch {
    // ignore
  }
  return { name: "Vanguard Comms", script: DEFAULT_PLAYER_SCRIPT };
}

const QUICK_PROMPTS = [
  "Use nearby asteroids as cover when HP drops under 50 and broadcast SOS",
  "Focus fire the lowest-HP clear-LOS enemy and relay coords every 4 ticks",
  "Have ships 0 & 1 scout around the central asteroid while 2-4 flank wide",
  "Dodge incoming enemy projectiles perpendicular to their velocity",
];

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatPayloadShort(payload: unknown): string {
  if (payload === null || payload === undefined) return "null";
  if (typeof payload === "string") return payload;
  try {
    const s = JSON.stringify(payload);
    return s.length > 76 ? `${s.slice(0, 76)}…` : s;
  } catch {
    return String(payload);
  }
}

export function App() {
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [tab, setTab] = useState<PanelTab>("coach");
  const [emailModalOpen, setEmailModalOpen] = useState(false);

  // Account & saved fleets
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [myFleets, setMyFleets] = useState<SavedFleet[]>([]);
  const [activeFleetId, setActiveFleetId] = useState<string | null>(null);
  const [activeShareCode, setActiveShareCode] = useState<string | null>(null);
  const [publicFleets, setPublicFleets] = useState<SavedFleet[]>([]);

  // Player (Blue) fleet state
  const initialGuest = useMemo(() => loadGuestFleet(), []);
  const [fleetName, setFleetName] = useState(initialGuest.name);
  const [blueScript, setBlueScript] = useState(initialGuest.script);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Opponent (Red) fleet state
  const [opponentMode, setOpponentMode] = useState<OpponentMode>("computer");
  const [opponentName, setOpponentName] = useState(COMPUTER_PRESETS[0].name);
  const [opponentFleetId, setOpponentFleetId] = useState<string | null>(null);
  const [redScript, setRedScript] = useState(COMPUTER_PRESETS[0].script);
  const [rivalAdapting, setRivalAdapting] = useState(false);
  const [rivalNote, setRivalNote] = useState<string | null>(null);

  // Battle simulation
  const simRef = useRef<BattleSimulation>(
    new BattleSimulation(initialGuest.script, COMPUTER_PRESETS[0].script),
  );
  const [snapshot, setSnapshot] = useState<BattleSnapshot>(() =>
    simRef.current.getSnapshot(),
  );
  const [selectedShipId, setSelectedShipId] = useState<string | null>(null);
  const [speedMultiplier, setSpeedMultiplier] = useState<number>(1);
  const [score, setScore] = useState({ blue: 0, red: 0, draws: 0 });
  const lastRecordedRoundRef = useRef<number>(0);

  // Coach chat
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "coach",
      text: "Your 5 ships run autonomous SafeScript inside the sphere — no manual piloting. Tell me how to evolve their sensors, flight doctrine, or radio transmissions between rounds.",
    },
  ]);
  const [coachInput, setCoachInput] = useState("");
  const [coachLoading, setCoachLoading] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Live SafeScript compilation check for Blue script
  const blueCompile = useMemo(
    () => compileShipScript(blueScript),
    [blueScript],
  );
  const redCompile = useMemo(() => compileShipScript(redScript), [redScript]);

  // Sync theme to documentElement
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  const toggleTheme = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  };

  // Persist guest fleet locally
  useEffect(() => {
    if (blueCompile.ok) {
      try {
        window.localStorage.setItem(
          GUEST_FLEET_KEY,
          JSON.stringify({ name: fleetName, script: blueScript }),
        );
      } catch {
        // ignore
      }
    }
  }, [fleetName, blueScript, blueCompile.ok]);

  // Keep simulation scripts synced whenever valid scripts change
  useEffect(() => {
    if (blueCompile.ok && redCompile.ok) {
      simRef.current.setScripts(blueScript, redScript);
    }
  }, [blueScript, redScript, blueCompile.ok, redCompile.ok]);

  // Load account, public fleets, and handle /challenge/:code URL
  useEffect(() => {
    void fetchMe().then(({ account: acc, fleets }) => {
      setAccount(acc);
      setMyFleets(fleets);
      if (fleets.length > 0) {
        const top = fleets[0];
        setActiveFleetId(top.id);
        setActiveShareCode(top.shareCode);
        setFleetName(top.name);
        setBlueScript(top.script);
      }
    });

    void fetchPublicFleets().then(setPublicFleets);

    const match = window.location.pathname.match(/^\/challenge\/([a-z0-9_-]+)\/?$/i);
    if (match) {
      const code = match[1];
      void fetchFleetByCode(code).then((fleet) => {
        if (!fleet) return;
        setOpponentMode("player");
        setOpponentName(`${fleet.name} (${fleet.authorName})`);
        setOpponentFleetId(fleet.id);
        setRedScript(fleet.script);
        setChatMessages((prev) => [
          ...prev,
          {
            id: `chal-${Date.now()}`,
            role: "system",
            text: `Loaded PvP challenge: ${fleet.name} by ${fleet.authorName} (${fleet.wins}W–${fleet.losses}L). Launch Round to battle!`,
          },
        ]);
      });
    }
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages, coachLoading]);

  // Sync simulation snapshot into React UI (~8 Hz)
  const handleFrameUiSync = useCallback(() => {
    const snap = simRef.current.getSnapshot();
    setSnapshot(snap);

    if (
      snap.status === "finished" &&
      snap.summary &&
      lastRecordedRoundRef.current !== snap.round
    ) {
      lastRecordedRoundRef.current = snap.round;
      const summary = snap.summary;

      setScore((prev) => ({
        blue: prev.blue + (summary.winner === "blue" ? 1 : 0),
        red: prev.red + (summary.winner === "red" ? 1 : 0),
        draws: prev.draws + (summary.winner === "draw" ? 1 : 0),
      }));

      void recordMatch({
        blueFleetId: activeFleetId,
        redFleetId: opponentFleetId,
        opponentType: opponentMode,
        winner: summary.winner,
        durationSec: summary.durationSec,
        summary,
      });

      // If in Adaptive LLM Rival mode, let the opponent LLM evolve its software for the next round!
      if (opponentMode === "rival_llm") {
        setRivalAdapting(true);
        setRivalNote(null);
        void requestRivalAdapt({
          rivalScript: redScript,
          lastSummary: summary,
          round: snap.round,
        })
          .then((res) => {
            setRedScript(res.script);
            setRivalNote(res.explanation);
            setChatMessages((prev) => [
              ...prev,
              {
                id: `rival-${Date.now()}`,
                role: "system",
                text: `Opponent LLM evolved for Round ${snap.round + 1}: ${res.explanation}`,
              },
            ]);
          })
          .catch(() => {
            setRivalNote("Rival kept its previous SafeScript.");
          })
          .finally(() => setRivalAdapting(false));
      }
    }
  }, [activeFleetId, opponentFleetId, opponentMode, redScript]);

  // Playback observer controls (no manual ship control!)
  const handleStartOrToggle = () => {
    const sim = simRef.current;
    if (sim.status === "idle") {
      sim.start();
    } else if (sim.status === "running") {
      sim.pause();
    } else if (sim.status === "paused") {
      sim.resume();
    } else if (sim.status === "finished") {
      sim.reset(sim.round + 1);
      sim.start();
    }
    setSnapshot(sim.getSnapshot());
  };

  const handleReset = () => {
    simRef.current.reset(simRef.current.round);
    setSnapshot(simRef.current.getSnapshot());
  };

  // Coach LLM submission
  const handleSendCoach = async (instructionText?: string) => {
    const text = (instructionText ?? coachInput).trim();
    if (!text || coachLoading) return;

    setCoachInput("");
    setChatMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", text },
    ]);
    setCoachLoading(true);

    try {
      const res = await requestCoachUpdate({
        instruction: text,
        currentScript: blueScript,
        lastSummary: snapshot.summary,
      });
      setBlueScript(res.script);
      setChatMessages((prev) => [
        ...prev,
        {
          id: `c-${Date.now()}`,
          role: "coach",
          text: res.explanation,
          complexity: res.complexity,
        },
      ]);
      // If battle isn't running, reset cleanly so the new script starts fresh
      if (simRef.current.status !== "running") {
        simRef.current.setScripts(res.script, redScript);
      }
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "system",
          text:
            err instanceof Error
              ? err.message
              : "Could not reach fleet engineer.",
        },
      ]);
    } finally {
      setCoachLoading(false);
    }
  };

  // Save fleet & copy PvP challenge link
  const handleSaveFleet = async () => {
    if (!blueCompile.ok) return;
    setSaveStatus("Saving...");
    try {
      const saved = await saveFleetToServer({
        id: activeFleetId ?? undefined,
        name: fleetName,
        script: blueScript,
        isPublic: true,
      });
      setActiveFleetId(saved.id);
      setActiveShareCode(saved.shareCode);
      setSaveStatus("Saved");
      if (account) {
        setMyFleets((prev) => [
          saved,
          ...prev.filter((f) => f.id !== saved.id),
        ]);
      }
      void fetchPublicFleets().then(setPublicFleets);
      window.setTimeout(() => setSaveStatus(null), 2000);
    } catch (err) {
      setSaveStatus(err instanceof Error ? err.message : "Save failed");
    }
  };

  const handleCopyChallengeLink = async () => {
    let code = activeShareCode;
    if (!code) {
      try {
        const saved = await saveFleetToServer({
          id: activeFleetId ?? undefined,
          name: fleetName,
          script: blueScript,
          isPublic: true,
        });
        setActiveFleetId(saved.id);
        setActiveShareCode(saved.shareCode);
        code = saved.shareCode;
      } catch {
        return;
      }
    }
    const url = `${window.location.origin}/challenge/${code}`;
    await navigator.clipboard.writeText(url).catch(() => {});
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 2200);
  };

  const handleEmailSignIn = async (email: string, displayName?: string) => {
    const res = await signInWithEmail({
      email,
      displayName,
      currentFleet: { name: fleetName, script: blueScript },
    });
    setAccount(res.account);
    setMyFleets(res.fleets);
    if (res.fleets.length > 0) {
      setActiveFleetId(res.fleets[0].id);
      setActiveShareCode(res.fleets[0].shareCode);
    }
  };

  const handleLogout = async () => {
    await signOut();
    setAccount(null);
    setMyFleets([]);
    setActiveFleetId(null);
  };

  const selectOpponentPreset = (
    mode: OpponentMode,
    name: string,
    script: string,
    fleetId: string | null = null,
  ) => {
    setOpponentMode(mode);
    setOpponentName(name);
    setOpponentFleetId(fleetId);
    setRedScript(script);
    setRivalNote(null);
    simRef.current.setScripts(blueScript, script);
    simRef.current.reset(1);
    lastRecordedRoundRef.current = 0;
    setScore({ blue: 0, red: 0, draws: 0 });
    setSnapshot(simRef.current.getSnapshot());
  };

  const selectedShip = useMemo(
    () => snapshot.ships.find((s) => s.id === selectedShipId) ?? null,
    [snapshot.ships, selectedShipId],
  );

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#0a0a0a] dark:bg-[#0a0a0a] dark:text-neutral-100">
      {/* Header — Crush-inspired minimal hairline bar */}
      <header className="w-full max-w-[1320px] mx-auto px-4 sm:px-6 pt-5 pb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <a
            href="/"
            className="inline-flex items-center gap-2 shrink-0"
          >
            <img
              src="/favicon.svg"
              alt="Spaceships"
              className="w-6 h-6 rounded-lg dark:ring-1 dark:ring-white/15"
            />
            <span className="text-base font-semibold tracking-tight">
              spaceships
            </span>
          </a>
          <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-neutral-200 dark:border-neutral-800 text-[11px] font-mono-code text-neutral-500 dark:text-neutral-400">
            <Radio className="w-3 h-3" />
            <span>no manual control · safescript + radio</span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Quick opponent mode badge */}
          <button
            type="button"
            onClick={() => setTab("opponents")}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-xs font-medium transition-colors cursor-pointer"
          >
            {opponentMode === "rival_llm" ? (
              <Sparkles className="w-3.5 h-3.5 text-rose-500" />
            ) : opponentMode === "player" ? (
              <Users className="w-3.5 h-3.5 text-rose-500" />
            ) : (
              <Cpu className="w-3.5 h-3.5 text-neutral-500" />
            )}
            <span className="truncate max-w-[150px]">vs {opponentName}</span>
          </button>

          {/* Guest mode -> Keep ships with email */}
          {account ? (
            <div className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1 rounded-full border border-neutral-200 dark:border-neutral-800 text-xs">
              <span className="font-medium truncate max-w-[120px]">
                {account.displayName}
              </span>
              <button
                type="button"
                onClick={handleLogout}
                title="Sign out to guest mode"
                className="p-1 rounded-full text-neutral-400 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
              >
                <LogOut className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setEmailModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200 text-xs font-medium transition-colors cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Keep ships</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="inline-flex items-center justify-center p-1.5 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
          >
            {theme === "dark" ? (
              <Sun className="w-4 h-4" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 w-full max-w-[1320px] mx-auto px-4 sm:px-6 pb-6 pt-2 grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column: 3D Spherical Container + Live Radio Transmissions */}
        <section className="lg:col-span-7 xl:col-span-8 flex flex-col gap-4">
          <div className="border border-neutral-200 dark:border-neutral-800 rounded-2xl overflow-hidden bg-white dark:bg-[#111111] flex flex-col">
            {/* Arena Top Bar */}
            <div className="px-4 py-2.5 border-b border-neutral-100 dark:border-neutral-800/80 flex flex-wrap items-center justify-between gap-3">
              {/* Match scoreboard */}
              <div className="flex items-center gap-3 text-xs">
                <span className="font-mono-code font-medium px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300">
                  R{snapshot.round}
                </span>

                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 font-medium text-sky-600 dark:text-sky-400">
                    <span className="w-2 h-2 rounded-full bg-sky-500" />
                    <span className="truncate max-w-[100px]">{fleetName}</span>
                    <span className="font-mono-code">
                      {snapshot.blueStats.alive}/{snapshot.blueStats.total}
                    </span>
                  </span>
                  <span className="text-neutral-300 dark:text-neutral-700">
                    vs
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-rose-600 dark:text-rose-400">
                    <span className="w-2 h-2 rounded-full bg-rose-500" />
                    <span className="truncate max-w-[100px]">
                      {opponentName}
                    </span>
                    <span className="font-mono-code">
                      {snapshot.redStats.alive}/{snapshot.redStats.total}
                    </span>
                  </span>
                </div>

                <span className="hidden sm:inline font-mono-code text-neutral-400 dark:text-neutral-500">
                  {formatTime(snapshot.elapsed)} / {formatTime(snapshot.duration)}
                </span>
              </div>

              {/* Observer Playback Controls */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleStartOrToggle}
                  disabled={!blueCompile.ok || !redCompile.ok || rivalAdapting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200 text-xs font-medium transition-colors disabled:opacity-40 cursor-pointer"
                >
                  {snapshot.status === "running" ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pause</span>
                    </>
                  ) : snapshot.status === "finished" ? (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      <span>Next Round</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      <span>
                        {snapshot.status === "paused" ? "Resume" : "Launch Round"}
                      </span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setSpeedMultiplier((s) => (s === 1 ? 2 : 1))
                  }
                  title="Simulation speed"
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs font-mono-code transition-colors cursor-pointer ${
                    speedMultiplier === 2
                      ? "border-black dark:border-white text-black dark:text-white"
                      : "border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-black dark:hover:text-white"
                  }`}
                >
                  <FastForward className="w-3 h-3" />
                  <span>{speedMultiplier}×</span>
                </button>

                <button
                  type="button"
                  onClick={handleReset}
                  title="Reset round"
                  className="p-1.5 rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* 3D Spherical Container Viewport */}
            <div className="relative h-[430px] sm:h-[510px] w-full">
              <Arena3D
                simRef={simRef}
                theme={theme}
                selectedShipId={selectedShipId}
                onSelectShip={setSelectedShipId}
                onFrameUiSync={handleFrameUiSync}
                speedMultiplier={speedMultiplier}
              />

              {/* Subtle bottom-left camera hint & score */}
              <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-2">
                <div className="px-2.5 py-1 rounded-full bg-white/80 dark:bg-[#0a0a0a]/75 backdrop-blur-sm border border-neutral-200/80 dark:border-neutral-800/80 text-[11px] font-mono-code text-neutral-600 dark:text-neutral-300">
                  Series {score.blue}–{score.red}
                  {score.draws > 0 ? ` (${score.draws}D)` : ""}
                </div>
                <div className="hidden sm:block px-2.5 py-1 rounded-full bg-white/75 dark:bg-[#0a0a0a]/70 backdrop-blur-sm border border-neutral-200/70 dark:border-neutral-800/70 text-[11px] text-neutral-500 dark:text-neutral-400">
                  Drag to orbit · Scroll to zoom · Click ship to inspect
                </div>
              </div>

              {/* Selected Ship Read-Only Telemetry Inspector */}
              {selectedShip && (
                <div className="absolute top-3 right-3 w-56 rounded-xl bg-white/90 dark:bg-[#111111]/90 backdrop-blur-md border border-neutral-200 dark:border-neutral-800 p-3 text-xs space-y-2 shadow-lg animate-msg">
                  <div className="flex items-center justify-between">
                    <span
                      className={`font-semibold ${
                        selectedShip.team === "blue"
                          ? "text-sky-600 dark:text-sky-400"
                          : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {selectedShip.name}
                    </span>
                    <span className="font-mono-code text-[11px] text-neutral-400">
                      {selectedShip.alive ? "ONLINE" : "DESTROYED"}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 font-mono-code text-[11px]">
                    <div className="text-neutral-500">
                      HP:{" "}
                      <span className="text-neutral-900 dark:text-neutral-100">
                        {Math.round(selectedShip.hp)}
                      </span>
                    </div>
                    <div className="text-neutral-500">
                      EN:{" "}
                      <span className="text-neutral-900 dark:text-neutral-100">
                        {Math.round(selectedShip.energy)}
                      </span>
                    </div>
                    <div className="text-neutral-500">
                      Sensors:{" "}
                      <span className="text-neutral-900 dark:text-neutral-100">
                        {selectedShip.lastSensorEnemies} foe
                      </span>
                    </div>
                    <div className="text-neutral-500">
                      Inbox:{" "}
                      <span className="text-neutral-900 dark:text-neutral-100">
                        {selectedShip.lastInboxCount} msg
                      </span>
                    </div>
                  </div>
                  <div className="font-mono-code text-[10px] text-neutral-400 truncate">
                    pos [{selectedShip.pos.map((n) => Math.round(n)).join(", ")}]
                  </div>
                  {selectedShip.lastError && (
                    <div className="text-[10px] text-rose-500 break-words">
                      err: {selectedShip.lastError}
                    </div>
                  )}
                </div>
              )}

              {/* Round Finished Overlay */}
              {snapshot.status === "finished" && snapshot.summary && (
                <div className="absolute inset-x-4 bottom-4 rounded-2xl bg-white/95 dark:bg-[#111111]/95 backdrop-blur-md border border-neutral-200 dark:border-neutral-800 p-4 shadow-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 animate-msg">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold">
                        {snapshot.summary.winner === "blue"
                          ? `${fleetName} won Round ${snapshot.summary.round}`
                          : snapshot.summary.winner === "red"
                            ? `${opponentName} won Round ${snapshot.summary.round}`
                            : `Round ${snapshot.summary.round} ended in a Draw`}
                      </span>
                      <span className="font-mono-code text-[11px] text-neutral-400">
                        {snapshot.summary.durationSec}s
                      </span>
                    </div>
                    <div className="text-xs text-neutral-500 dark:text-neutral-400 font-mono-code flex flex-wrap gap-x-3 gap-y-1">
                      <span>
                        Blue dmg {snapshot.summary.blue.damageDealt} · tx{" "}
                        {snapshot.summary.blue.transmissionsSent}
                      </span>
                      <span>
                        Red dmg {snapshot.summary.red.damageDealt} · tx{" "}
                        {snapshot.summary.red.transmissionsSent}
                      </span>
                    </div>
                    {rivalAdapting && (
                      <p className="text-xs text-rose-500">
                        Opponent LLM is analyzing telemetry and rewriting its
                        SafeScript...
                      </p>
                    )}
                    {rivalNote && !rivalAdapting && (
                      <p className="text-xs text-neutral-500 dark:text-neutral-400">
                        Rival adapted: {rivalNote}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setTab("coach")}
                      className="px-3.5 py-2 rounded-full border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-xs font-medium transition-colors cursor-pointer"
                    >
                      Coach ships
                    </button>
                    <button
                      type="button"
                      disabled={rivalAdapting}
                      onClick={handleStartOrToggle}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200 text-xs font-medium transition-colors disabled:opacity-40 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Next Round</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Live Ship Radio Transmissions Feed */}
          <div className="border border-neutral-200 dark:border-neutral-800 rounded-2xl bg-white dark:bg-[#111111] overflow-hidden">
            <div className="px-4 py-2 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-neutral-700 dark:text-neutral-300">
                <Radio className="w-3.5 h-3.5 text-neutral-400" />
                <span>Live Radio Transmissions</span>
              </span>
              <span className="font-mono-code text-[11px] text-neutral-400">
                Blue {snapshot.blueStats.transmissionsSent} tx · Red{" "}
                {snapshot.redStats.transmissionsSent} tx
              </span>
            </div>
            <div className="px-4 py-2.5 h-28 overflow-y-auto space-y-1.5 font-mono-code text-[11px]">
              {snapshot.recentTransmissions.length === 0 ? (
                <div className="text-neutral-400 dark:text-neutral-500 py-4 text-center">
                  Launch a round to intercept ship-to-ship radio transmissions.
                </div>
              ) : (
                snapshot.recentTransmissions.slice(0, 14).map((m) => (
                  <div
                    key={m.id}
                    className="flex items-baseline gap-2 text-neutral-600 dark:text-neutral-400"
                  >
                    <span className="text-neutral-400 shrink-0">
                      t{m.tick}
                    </span>
                    <span
                      className={`font-medium shrink-0 ${
                        m.team === "blue"
                          ? "text-sky-600 dark:text-sky-400"
                          : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {m.from}
                    </span>
                    <span className="px-1.5 py-0.2 rounded bg-neutral-100 dark:bg-neutral-900 text-neutral-500 shrink-0">
                      #{m.channel}
                    </span>
                    <span className="truncate text-neutral-500 dark:text-neutral-400">
                      {formatPayloadShort(m.payload)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>

        {/* Right Column: Crush-styled Coach / SafeScript / Opponents Panel */}
        <section className="lg:col-span-5 xl:col-span-4 border border-neutral-200 dark:border-neutral-800 rounded-2xl bg-white dark:bg-[#111111] flex flex-col overflow-hidden h-[640px] lg:h-[678px]">
          {/* Segmented Tab Bar */}
          <div className="p-2 border-b border-neutral-100 dark:border-neutral-800/80 grid grid-cols-3 gap-1">
            {(
              [
                { id: "coach", label: "Coach", icon: Bot },
                { id: "script", label: "SafeScript", icon: Code2 },
                { id: "opponents", label: "Opponents", icon: Swords },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                      : "text-neutral-500 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* TAB 1: LLM Fleet Coach Chat */}
          {tab === "coach" && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="flex-1 overflow-y-auto p-4 space-y-3 text-sm">
                {chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex animate-msg ${
                      msg.role === "user" ? "justify-end" : "justify-start"
                    }`}
                  >
                    <div
                      className={`rounded-2xl px-3.5 py-2.5 max-w-[88%] space-y-1.5 leading-snug ${
                        msg.role === "user"
                          ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                          : msg.role === "system"
                            ? "bg-neutral-50 dark:bg-neutral-900/80 border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400"
                            : "bg-neutral-100 text-neutral-900 dark:bg-[#1c1c1c] dark:text-neutral-100"
                      }`}
                    >
                      <div className="whitespace-pre-line">{msg.text}</div>
                      {msg.complexity && (
                        <div className="inline-flex items-center gap-1 text-[11px] font-mono-code text-emerald-600 dark:text-emerald-400">
                          <ShieldCheck className="w-3 h-3" />
                          <span>SafeScript verified · {msg.complexity}</span>
                        </div>
                      )}
                    </div>
                  </div>
                ))}

                {coachLoading && (
                  <div className="flex justify-start animate-msg">
                    <div className="bg-neutral-100 dark:bg-[#1c1c1c] rounded-2xl px-3.5 py-2.5 text-xs text-neutral-500 font-mono-code">
                      Rewriting &amp; verifying SafeScript...
                    </div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Quick Tactic Chips */}
              <div className="px-3 pb-2 flex gap-1.5 overflow-x-auto">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={coachLoading}
                    onClick={() => void handleSendCoach(q)}
                    className="shrink-0 px-2.5 py-1 rounded-full border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-[11px] text-neutral-600 dark:text-neutral-400 transition-colors cursor-pointer"
                  >
                    {q.slice(0, 34)}…
                  </button>
                ))}
              </div>

              {/* Chat Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendCoach();
                }}
                className="p-3 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={coachInput}
                  onChange={(e) => setCoachInput(e.target.value)}
                  placeholder="Tell your LLM how to change your ships..."
                  className="flex-1 px-3.5 py-2 rounded-full border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0a0a0a] text-sm outline-none focus:border-black dark:focus:border-white transition-colors"
                />
                <button
                  type="submit"
                  disabled={coachLoading || !coachInput.trim()}
                  aria-label="Send instruction"
                  className="p-2.5 rounded-full bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200 transition-colors disabled:opacity-40 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          )}

          {/* TAB 2: SafeScript Editor & Share */}
          {tab === "script" && (
            <div className="flex-1 flex flex-col min-h-0 p-3.5 gap-3">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={fleetName}
                  onChange={(e) => setFleetName(e.target.value)}
                  maxLength={40}
                  placeholder="Fleet name"
                  className="flex-1 px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0a0a0a] text-xs font-medium outline-none focus:border-black dark:focus:border-white"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveFleet()}
                  disabled={!blueCompile.ok}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] text-xs font-medium disabled:opacity-40 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saveStatus || "Save"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyChallengeLink()}
                  disabled={!blueCompile.ok}
                  title="Copy PvP challenge link"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-xs font-medium disabled:opacity-40 cursor-pointer"
                >
                  {copiedLink ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedLink ? "Copied" : "Share"}</span>
                </button>
              </div>

              {/* Static Verification Status Pill */}
              <div
                className={`px-3 py-2 rounded-xl border text-xs font-mono-code flex items-center justify-between gap-2 ${
                  blueCompile.ok
                    ? "border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300"
                    : "border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300"
                }`}
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  {blueCompile.ok
                    ? `Verified · ${blueCompile.compiled?.complexity} · 0 hosts · halts`
                    : blueCompile.error}
                </span>
              </div>

              {/* Monospace Editor */}
              <textarea
                value={blueScript}
                onChange={(e) => setBlueScript(e.target.value)}
                spellCheck={false}
                className="flex-1 w-full p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0a0a0a] font-mono-code text-xs leading-relaxed resize-none outline-none focus:border-black dark:focus:border-white"
              />

              {/* Saved Fleets quick switcher if signed in */}
              {myFleets.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pt-1">
                  <span className="text-[11px] text-neutral-400 shrink-0">
                    Saved:
                  </span>
                  {myFleets.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setActiveFleetId(f.id);
                        setActiveShareCode(f.shareCode);
                        setFleetName(f.name);
                        setBlueScript(f.script);
                      }}
                      className={`shrink-0 px-2.5 py-1 rounded-full border text-[11px] transition-colors cursor-pointer ${
                        activeFleetId === f.id
                          ? "border-black dark:border-white font-medium"
                          : "border-neutral-200 dark:border-neutral-800 text-neutral-500"
                      }`}
                    >
                      {f.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Opponents (Computer Base SafeScripts, Adaptive LLM Rival, PvP Players) */}
          {tab === "opponents" && (
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* Adaptive LLM Rival */}
              <div className="space-y-2">
                <div className="text-[11px] font-mono-code uppercase tracking-wider text-neutral-400">
                  vs Adaptive LLM
                </div>
                <button
                  type="button"
                  onClick={() =>
                    selectOpponentPreset(
                      "rival_llm",
                      "Adaptive LLM Rival",
                      COMPUTER_PRESETS[0].script,
                    )
                  }
                  className={`w-full text-left p-3.5 rounded-2xl border transition-colors cursor-pointer space-y-1 ${
                    opponentMode === "rival_llm"
                      ? "border-black dark:border-white bg-neutral-50 dark:bg-neutral-900/60"
                      : "border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                      <Sparkles className="w-3.5 h-3.5 text-rose-500" />
                      <span>Adaptive LLM Rival</span>
                    </span>
                    <span className="font-mono-code text-[11px] text-rose-500">
                      Evolves each round
                    </span>
                  </div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                    Starts with Base Sentinel SafeScript, then reads round
                    telemetry and rewrites its own ships between rounds to
                    counter you.
                  </p>
                </button>
              </div>

              {/* Computer Base SafeScript Opponents */}
              <div className="space-y-2">
                <div className="text-[11px] font-mono-code uppercase tracking-wider text-neutral-400">
                  vs Computer (Base SafeScript)
                </div>
                <div className="space-y-2">
                  {COMPUTER_PRESETS.map((preset) => {
                    const selected =
                      opponentMode === "computer" &&
                      opponentName === preset.name;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          selectOpponentPreset(
                            "computer",
                            preset.name,
                            preset.script,
                          )
                        }
                        className={`w-full text-left p-3 rounded-2xl border transition-colors cursor-pointer space-y-1 ${
                          selected
                            ? "border-black dark:border-white bg-neutral-50 dark:bg-neutral-900/60"
                            : "border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium">
                            {preset.name}
                          </span>
                          <span className="font-mono-code text-[10px] px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-900 text-neutral-500">
                            {preset.difficulty}
                          </span>
                        </div>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400">
                          {preset.tagline}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Community PvP Ladder */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono-code uppercase tracking-wider text-neutral-400">
                    vs Other Players (PvP)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyChallengeLink()}
                    className="text-[11px] text-neutral-500 hover:text-black dark:hover:text-white underline underline-offset-2 cursor-pointer"
                  >
                    {copiedLink ? "Link copied!" : "Copy my challenge link"}
                  </button>
                </div>

                {publicFleets.length === 0 ? (
                  <div className="p-4 rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 text-center space-y-2">
                    <p>No player fleets published yet.</p>
                    <p className="text-[11px] text-neutral-400">
                      Save your fleet in the SafeScript tab to be the first on
                      the ladder, or share a challenge link with a friend.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {publicFleets.map((fleet) => {
                      const selected =
                        opponentMode === "player" &&
                        opponentFleetId === fleet.id;
                      return (
                        <button
                          key={fleet.id}
                          type="button"
                          onClick={() =>
                            selectOpponentPreset(
                              "player",
                              `${fleet.name} (${fleet.authorName})`,
                              fleet.script,
                              fleet.id,
                            )
                          }
                          className={`w-full text-left p-3 rounded-2xl border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                            selected
                              ? "border-black dark:border-white bg-neutral-50 dark:bg-neutral-900/60"
                              : "border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">
                              {fleet.name}
                            </div>
                            <div className="text-[11px] text-neutral-500 font-mono-code">
                              by {fleet.authorName} · {fleet.complexity}
                            </div>
                          </div>
                          <div className="text-right shrink-0 font-mono-code text-xs">
                            <span className="text-emerald-600 dark:text-emerald-400">
                              {fleet.wins}W
                            </span>
                            <span className="text-neutral-400"> / </span>
                            <span className="text-rose-500">
                              {fleet.losses}L
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </main>

      <EmailModal
        open={emailModalOpen}
        onClose={() => setEmailModalOpen(false)}
        onSubmit={handleEmailSignIn}
      />
    </div>
  );
}
