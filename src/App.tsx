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
  Terminal,
  Users,
} from "lucide-react";
import { Arena3D } from "./components/Arena3D.tsx";
import { EmailModal } from "./components/EmailModal.tsx";
import {
  createRoom,
  fetchFleetByCode,
  fetchMe,
  fetchPublicFleets,
  fetchRoom,
  postRoomTelemetry,
  postRoomUserMessage,
  recordMatch,
  saveFleetToServer,
  signInWithEmail,
  signOut,
  type AccountInfo,
  type RoomMessage,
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
type OpponentMode = "computer" | "local_llm" | "player";

const THEME_STORAGE_KEY = "spaceships-theme";
const GUEST_FLEET_KEY = "spaceships-guest-fleet-v5";
const ROOM_STORAGE_KEY = "spaceships-agent-room-v1";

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
    return { name: "CT Breach Squad", script: DEFAULT_PLAYER_SCRIPT };
  }
  try {
    const raw = window.localStorage.getItem(GUEST_FLEET_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { name?: string; script?: string };
      if (parsed.script && compileShipScript(parsed.script).ok) {
        return {
          name: parsed.name || "CT Breach Squad",
          script: parsed.script,
        };
      }
    }
  } catch {
    // ignore
  }
  return { name: "CT Breach Squad", script: DEFAULT_PLAYER_SCRIPT };
}

const QUICK_PROMPTS = [
  "Send all 3 suicide drones to flank north and dive-bomb enemy combatants",
  "Have combatants prioritize shooting down incoming enemy suicide drones",
  "Hold cover behind mid crates and crossfire targets spotted by our drones",
  "Keep 1 drone scouting high & relaying #contact before diving when enemy HP < 60",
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

  // Account & saved squads
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [myFleets, setMyFleets] = useState<SavedFleet[]>([]);
  const [activeFleetId, setActiveFleetId] = useState<string | null>(null);
  const [activeShareCode, setActiveShareCode] = useState<string | null>(null);
  const [publicFleets, setPublicFleets] = useState<SavedFleet[]>([]);

  // Player (CT / Blue) squad state
  const initialGuest = useMemo(() => loadGuestFleet(), []);
  const [fleetName, setFleetName] = useState(initialGuest.name);
  const [blueScript, setBlueScript] = useState(initialGuest.script);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Opponent (T / Red) squad state
  const [opponentMode, setOpponentMode] = useState<OpponentMode>("computer");
  const [opponentName, setOpponentName] = useState(COMPUTER_PRESETS[0].name);
  const [opponentFleetId, setOpponentFleetId] = useState<string | null>(null);
  const [redScript, setRedScript] = useState(COMPUTER_PRESETS[0].script);

  // Local LLM Room (chess.uriv.me-style /llms.txt + HTTP polling)
  const [roomInfo, setRoomInfo] = useState<{
    room: string;
    token: string;
  } | null>(null);
  const [agentConnected, setAgentConnected] = useState(false);
  const [chatMessages, setChatMessages] = useState<RoomMessage[]>([
    {
      id: "welcome",
      role: "system",
      text: "Connect your local LLM (Claude Code, Antigravity, Codex, Cursor, or curl) using the prompt above so it can read round telemetry and push verified SafeScript live.",
      at: Date.now(),
    },
  ]);
  const [coachInput, setCoachInput] = useState("");
  const [sendingMsg, setSendingMsg] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const lastRoomUpdatedAtRef = useRef<number>(0);
  const chatEndRef = useRef<HTMLDivElement>(null);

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

  const blueCompile = useMemo(
    () => compileShipScript(blueScript),
    [blueScript],
  );
  const redCompile = useMemo(() => compileShipScript(redScript), [redScript]);

  // Sync theme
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

  // Persist guest squad locally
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

  // Keep simulation scripts synced
  useEffect(() => {
    if (blueCompile.ok && redCompile.ok) {
      simRef.current.setScripts(blueScript, redScript);
    }
  }, [blueScript, redScript, blueCompile.ok, redCompile.ok]);

  // Initialize or restore local-LLM Room
  useEffect(() => {
    let cancelled = false;
    const initRoom = async () => {
      try {
        const savedRaw = window.localStorage.getItem(ROOM_STORAGE_KEY);
        if (savedRaw) {
          const saved = JSON.parse(savedRaw) as {
            room?: string;
            token?: string;
          };
          if (saved.room && saved.token) {
            const existing = await fetchRoom(saved.room);
            if (existing && !cancelled) {
              setRoomInfo({ room: saved.room, token: saved.token });
              setAgentConnected(existing.agentConnected);
              setChatMessages(existing.messages);
              lastRoomUpdatedAtRef.current = existing.updatedAt;
              if (existing.blueScript && compileShipScript(existing.blueScript).ok) {
                setBlueScript(existing.blueScript);
              }
              return;
            }
          }
        }
      } catch {
        // create fresh room below
      }

      try {
        const created = await createRoom({
          blueName: fleetName,
          blueScript,
          redName: opponentName,
          redScript,
        });
        if (cancelled) return;
        const info = { room: created.room, token: created.token };
        setRoomInfo(info);
        setChatMessages(created.messages);
        lastRoomUpdatedAtRef.current = created.updatedAt;
        try {
          window.localStorage.setItem(ROOM_STORAGE_KEY, JSON.stringify(info));
        } catch {
          // ignore
        }
      } catch {
        // offline fallback
      }
    };
    void initRoom();
    return () => {
      cancelled = true;
    };
  }, []);

  // Poll room every 1.5s to receive live SafeScript pushes & messages from the local LLM
  useEffect(() => {
    if (!roomInfo) return;
    const timer = window.setInterval(async () => {
      const state = await fetchRoom(roomInfo.room).catch(() => null);
      if (!state) return;
      if (state.updatedAt <= lastRoomUpdatedAtRef.current) return;

      lastRoomUpdatedAtRef.current = state.updatedAt;
      setAgentConnected(state.agentConnected);
      setChatMessages(state.messages);

      if (
        state.blueScript &&
        state.blueScript !== blueScript &&
        compileShipScript(state.blueScript).ok
      ) {
        setBlueScript(state.blueScript);
      }
      if (
        state.redScript &&
        state.redScript !== redScript &&
        compileShipScript(state.redScript).ok
      ) {
        setRedScript(state.redScript);
      }
    }, 1500);

    return () => window.clearInterval(timer);
  }, [roomInfo, blueScript, redScript]);

  // Load account, public ladder, and /challenge/:code URL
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

    const match = window.location.pathname.match(
      /^\/challenge\/([a-z0-9_-]+)\/?$/i,
    );
    if (match) {
      const code = match[1];
      void fetchFleetByCode(code).then((fleet) => {
        if (!fleet) return;
        setOpponentMode("player");
        setOpponentName(`${fleet.name} (${fleet.authorName})`);
        setOpponentFleetId(fleet.id);
        setRedScript(fleet.script);
      });
    }
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages]);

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

      // Push round telemetry to the room so the connected local LLM wakes up immediately
      if (roomInfo) {
        void postRoomTelemetry({
          room: roomInfo.room,
          token: roomInfo.token,
          summary,
          blueScript,
          redScript,
        });
      }
    }
  }, [
    activeFleetId,
    opponentFleetId,
    opponentMode,
    roomInfo,
    blueScript,
    redScript,
  ]);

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

  // Send instruction to your connected local LLM via the live room
  const handleSendCoach = async (instructionText?: string) => {
    const text = (instructionText ?? coachInput).trim();
    if (!text || sendingMsg || !roomInfo) return;

    setCoachInput("");
    setSendingMsg(true);
    try {
      const res = await postRoomUserMessage({
        room: roomInfo.room,
        token: roomInfo.token,
        text,
        blueScript,
        redScript,
      });
      lastRoomUpdatedAtRef.current = res.updatedAt;
      setChatMessages(res.messages);
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "system",
          text:
            err instanceof Error
              ? err.message
              : "Failed to post message to room.",
          at: Date.now(),
        },
      ]);
    } finally {
      setSendingMsg(false);
    }
  };

  const agentPrompt = roomInfo
    ? `Read ${window.location.origin}/llms.txt and connect to room ${roomInfo.room} with Bearer token ${roomInfo.token}. Poll for my instructions and round telemetry, and push verified SafeScript updates to my squad live.`
    : "";

  const handleCopyAgentPrompt = async () => {
    if (!agentPrompt) return;
    await navigator.clipboard.writeText(agentPrompt).catch(() => {});
    setCopiedPrompt(true);
    window.setTimeout(() => setCopiedPrompt(false), 2200);
  };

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
          <a href="/" className="inline-flex items-center gap-2 shrink-0">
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
            <span>5 combatants + 3 drones · safescript + /llms.txt</span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="/llms.txt"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-[11px] font-mono-code text-neutral-500 hover:text-black dark:hover:text-white transition-colors"
          >
            <Terminal className="w-3 h-3" />
            <span>/llms.txt</span>
          </a>

          <button
            type="button"
            onClick={() => setTab("opponents")}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-xs font-medium transition-colors cursor-pointer"
          >
            {opponentMode === "local_llm" ? (
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            ) : opponentMode === "player" ? (
              <Users className="w-3.5 h-3.5 text-amber-500" />
            ) : (
              <Cpu className="w-3.5 h-3.5 text-neutral-500" />
            )}
            <span className="truncate max-w-[150px]">vs {opponentName}</span>
          </button>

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
              <span>Keep squad</span>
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
        {/* Left Column: Tilted 3D Earth Battlefield + Live Squad Radio */}
        <section className="lg:col-span-7 xl:col-span-8 flex flex-col gap-4">
          <div className="border border-neutral-200 dark:border-neutral-800 rounded-2xl overflow-hidden bg-white dark:bg-[#111111] flex flex-col">
            {/* Arena Top Bar */}
            <div className="px-4 py-2.5 border-b border-neutral-100 dark:border-neutral-800/80 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 text-xs">
                <span className="font-mono-code font-medium px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300">
                  R{snapshot.round}
                </span>

                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 font-medium text-sky-600 dark:text-sky-400">
                    <span className="w-2 h-2 rounded-full bg-sky-500" />
                    <span className="truncate max-w-[100px]">{fleetName}</span>
                    <span className="font-mono-code">
                      {snapshot.blueStats.combatantsAlive}c·
                      {snapshot.blueStats.dronesAlive}d
                    </span>
                  </span>
                  <span className="text-neutral-300 dark:text-neutral-700">
                    vs
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-amber-600 dark:text-amber-400">
                    <span className="w-2 h-2 rounded-full bg-amber-500" />
                    <span className="truncate max-w-[100px]">
                      {opponentName}
                    </span>
                    <span className="font-mono-code">
                      {snapshot.redStats.combatantsAlive}c·
                      {snapshot.redStats.dronesAlive}d
                    </span>
                  </span>
                </div>

                <span className="hidden sm:inline font-mono-code text-neutral-400 dark:text-neutral-500">
                  {formatTime(snapshot.elapsed)} / {formatTime(snapshot.duration)}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleStartOrToggle}
                  disabled={!blueCompile.ok || !redCompile.ok}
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
                        {snapshot.status === "paused"
                          ? "Resume"
                          : "Launch Round"}
                      </span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setSpeedMultiplier((s) => (s === 1 ? 2 : 1))}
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

            {/* Tilted 3D Earth Battlefield Viewport */}
            <div className="relative h-[460px] sm:h-[540px] w-full">
              <Arena3D
                simRef={simRef}
                theme={theme}
                selectedShipId={selectedShipId}
                onSelectShip={setSelectedShipId}
                onFrameUiSync={handleFrameUiSync}
                speedMultiplier={speedMultiplier}
              />

              <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-2">
                <div className="px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-sm border border-white/10 text-[11px] font-mono-code text-neutral-200">
                  Series {score.blue}–{score.red}
                  {score.draws > 0 ? ` (${score.draws}D)` : ""}
                </div>
                <div className="hidden sm:block px-2.5 py-1 rounded-full bg-black/45 backdrop-blur-sm border border-white/10 text-[11px] text-neutral-200">
                  Drag to orbit · Right-drag to pan · Scroll to zoom · Click unit
                </div>
              </div>

              {selectedShip && (
                <div className="absolute top-3 right-3 w-56 rounded-xl bg-white/90 dark:bg-[#111111]/90 backdrop-blur-md border border-neutral-200 dark:border-neutral-800 p-3 text-xs space-y-2 shadow-lg animate-msg">
                  <div className="flex items-center justify-between">
                    <span
                      className={`font-semibold ${
                        selectedShip.team === "blue"
                          ? "text-sky-600 dark:text-sky-400"
                          : "text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {selectedShip.name}
                    </span>
                    <span className="font-mono-code text-[10px] uppercase text-neutral-400">
                      {selectedShip.role}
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
                      ALT:{" "}
                      <span className="text-neutral-900 dark:text-neutral-100">
                        {selectedShip.altitude}m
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
                        CT dmg {snapshot.summary.blue.damageDealt} · tx{" "}
                        {snapshot.summary.blue.transmissionsSent}
                      </span>
                      <span>
                        T dmg {snapshot.summary.red.damageDealt} · tx{" "}
                        {snapshot.summary.red.transmissionsSent}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setTab("coach")}
                      className="px-3.5 py-2 rounded-full border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-xs font-medium transition-colors cursor-pointer"
                    >
                      Coach squad
                    </button>
                    <button
                      type="button"
                      onClick={handleStartOrToggle}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200 text-xs font-medium transition-colors cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Next Round</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Live Squad Radio Transmissions Feed */}
          <div className="border border-neutral-200 dark:border-neutral-800 rounded-2xl bg-white dark:bg-[#111111] overflow-hidden">
            <div className="px-4 py-2 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-neutral-700 dark:text-neutral-300">
                <Radio className="w-3.5 h-3.5 text-neutral-400" />
                <span>Live Squad Radio</span>
              </span>
              <span className="font-mono-code text-[11px] text-neutral-400">
                CT {snapshot.blueStats.transmissionsSent} tx · T{" "}
                {snapshot.redStats.transmissionsSent} tx
              </span>
            </div>
            <div className="px-4 py-2.5 h-28 overflow-y-auto space-y-1.5 font-mono-code text-[11px]">
              {snapshot.recentTransmissions.length === 0 ? (
                <div className="text-neutral-400 dark:text-neutral-500 py-4 text-center">
                  Launch a round to intercept squad &amp; drone radio callouts.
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
                          : "text-amber-600 dark:text-amber-400"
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

        {/* Right Column: Crush-styled Local LLM Coach / SafeScript / Opponents Panel */}
        <section className="lg:col-span-5 xl:col-span-4 border border-neutral-200 dark:border-neutral-800 rounded-2xl bg-white dark:bg-[#111111] flex flex-col overflow-hidden h-[660px] lg:h-[708px]">
          <div className="p-2 border-b border-neutral-100 dark:border-neutral-800/80 grid grid-cols-3 gap-1">
            {(
              [
                { id: "coach", label: "Local LLM", icon: Bot },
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

          {/* TAB 1: Local LLM Room Chat (like chess.uriv.me) */}
          {tab === "coach" && (
            <div className="flex-1 flex flex-col min-h-0">
              {/* Connect Local LLM Banner */}
              <div className="px-3.5 py-2.5 border-b border-neutral-100 dark:border-neutral-800/80 bg-neutral-50/70 dark:bg-[#0d0d0d] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        agentConnected
                          ? "bg-emerald-500"
                          : "bg-amber-400 animate-pulse"
                      }`}
                    />
                    <span>
                      {agentConnected
                        ? "Local LLM connected"
                        : "Connect your local LLM"}
                    </span>
                  </div>
                  {roomInfo && (
                    <div className="font-mono-code text-[10px] text-neutral-400 truncate">
                      room {roomInfo.room} · /llms.txt
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  disabled={!roomInfo}
                  onClick={() => void handleCopyAgentPrompt()}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] text-[11px] font-medium hover:opacity-90 transition-opacity disabled:opacity-40 cursor-pointer"
                >
                  {copiedPrompt ? (
                    <Check className="w-3 h-3 text-emerald-400 dark:text-emerald-600" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>
                    {copiedPrompt ? "Copied prompt" : "Copy agent prompt"}
                  </span>
                </button>
              </div>

              {/* Chat Thread */}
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
                <div ref={chatEndRef} />
              </div>

              {/* Quick Tactic Chips */}
              <div className="px-3 pb-2 flex gap-1.5 overflow-x-auto">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={sendingMsg || !roomInfo}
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
                  placeholder="Tell your local LLM how to change your squad..."
                  className="flex-1 px-3.5 py-2 rounded-full border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0a0a0a] text-sm outline-none focus:border-black dark:focus:border-white transition-colors"
                />
                <button
                  type="submit"
                  disabled={sendingMsg || !coachInput.trim() || !roomInfo}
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
                  placeholder="Squad name"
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

              <textarea
                value={blueScript}
                onChange={(e) => setBlueScript(e.target.value)}
                spellCheck={false}
                className="flex-1 w-full p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0a0a0a] font-mono-code text-xs leading-relaxed resize-none outline-none focus:border-black dark:focus:border-white"
              />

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

          {/* TAB 3: Opponents (Computer Base SafeScripts, Local LLM Rival, PvP) */}
          {tab === "opponents" && (
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              <div className="space-y-2">
                <div className="text-[11px] font-mono-code uppercase tracking-wider text-neutral-400">
                  vs Local LLM Rival (API)
                </div>
                <button
                  type="button"
                  onClick={() =>
                    selectOpponentPreset(
                      "local_llm",
                      "Local LLM Rival",
                      COMPUTER_PRESETS[0].script,
                    )
                  }
                  className={`w-full text-left p-3.5 rounded-2xl border transition-colors cursor-pointer space-y-1 ${
                    opponentMode === "local_llm"
                      ? "border-black dark:border-white bg-neutral-50 dark:bg-neutral-900/60"
                      : "border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                      <span>Local LLM Rival</span>
                    </span>
                    <span className="font-mono-code text-[11px] text-amber-500">
                      team: &quot;red&quot;
                    </span>
                  </div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                    Connect a local LLM agent via /llms.txt to push enemy
                    SafeScript updates (`team: &quot;red&quot;`) between rounds!
                  </p>
                </button>
              </div>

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
                    <p>No player squads published yet.</p>
                    <p className="text-[11px] text-neutral-400">
                      Save your squad in the SafeScript tab to be the first on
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
