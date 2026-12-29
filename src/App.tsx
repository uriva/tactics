import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Cpu,
  Eye,
  FastForward,
  History,
  Info,
  LogOut,
  Mail,
  MessageSquare,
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
  Volume2,
  VolumeX,
} from "lucide-react";
import { AboutPage } from "./components/AboutPage.tsx";
import { Arena3D } from "./components/Arena3D.tsx";
import { EmailModal } from "./components/EmailModal.tsx";
import {
  SAFEAPP_URL,
  SAFESCRIPT_BLOG_URL,
  SAFESCRIPT_URL,
  capturePageview,
  trackAgentPromptCopied,
  trackBattleStarted,
  trackCoachMessageSent,
  trackCtaClick,
  trackEraSwitched,
  trackScriptEdited,
  trackScriptSaved,
} from "./lib/analytics.ts";
import {
  formatRadioMessageBody,
  formatSpeakerName,
  radioTts,
} from "./lib/radioTts.ts";
import { combatSfx } from "./lib/sfx.ts";
import {
  createRoom,
  fetchFleetByCode,
  fetchGlobalBrains,
  fetchMe,
  fetchPublicFleets,
  fetchRecentMatches,
  fetchRoom,
  postRoomTelemetry,
  postRoomUserMessage,
  recordMatch,
  requestEmailCode,
  saveFleetToServer,
  signOut,
  verifyEmailCode,
  type AccountInfo,
  type GlobalBrain,
  type GlobalMatch,
  type RoomMessage,
  type SavedFleet,
} from "./lib/api.ts";
import { compileShipScript } from "./safescript/engine.ts";
import { getBrainId } from "./safescript/brainId.ts";
import {
  COMPUTER_PRESETS,
  DEFAULT_PLAYER_SCRIPT,
  getDefaultScriptForEra,
} from "./safescript/presets.ts";
import { BattleSimulation, MAP_PRESETS, type EraId, type MapId } from "./sim/engine.ts";
import type { BattleSnapshot } from "./sim/types.ts";

type Theme = "light" | "dark";
type PanelTab = "coach" | "script" | "opponents";
type OpponentMode = "computer" | "local_llm" | "player";

interface BrainVersion {
  version: number;
  label: string;
  script: string;
  complexity: string;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
  createdAt: number;
}

function calcEloDelta(myElo: number, oppElo: number, score: number): number {
  const expected = 1 / (1 + Math.pow(10, (oppElo - myElo) / 400));
  return Math.round(32 * (score - expected));
}

function getBrainTitle(v: BrainVersion): string {
  const firstLine = (v.script.split("\n")[0] ?? "").replace(/^\/\/\s*/, "").trim();
  if (firstLine) return firstLine.slice(0, 56);
  return v.label;
}

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return mins === 1 ? "1 min ago" : `${mins} mins ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs === 1 ? "1 hour ago" : `${hrs} hours ago`;
  const days = Math.floor(hrs / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

const THEME_STORAGE_KEY = "spaceships-theme";
const GUEST_FLEET_KEY = "spaceships-guest-fleet-v5";
const ROOM_STORAGE_KEY = "spaceships-agent-room-v1";
const BRAIN_HISTORY_KEY = "spaceships-brain-history-v1";
const SEEN_LANDING_KEY = "tactics-seen-landing-v1";

function loadBrainHistory(
  team: "blue" | "red",
  latestDefaultScript: string,
  latestDefaultLabel: string,
): { versions: BrainVersion[]; activeVersion: number } {
  const initialComplexity = compileShipScript(latestDefaultScript).compiled?.complexity ?? "O(n)";
  const initial: BrainVersion = {
    version: 1,
    label: latestDefaultLabel,
    script: latestDefaultScript,
    complexity: initialComplexity,
    elo: 1200,
    wins: 0,
    losses: 0,
    draws: 0,
    createdAt: Date.now(),
  };
  if (typeof window === "undefined") {
    return { versions: [initial], activeVersion: 1 };
  }
  try {
    const raw = window.localStorage.getItem(`${BRAIN_HISTORY_KEY}-${team}`);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        versions?: BrainVersion[];
        activeVersion?: number;
      };
      if (Array.isArray(parsed.versions) && parsed.versions.length > 0) {
        const hydrated = parsed.versions.map((v) => ({
          ...v,
          elo: typeof v.elo === "number" ? v.elo : 1200,
          wins: typeof v.wins === "number" ? v.wins : 0,
          losses: typeof v.losses === "number" ? v.losses : 0,
          draws: typeof v.draws === "number" ? v.draws : 0,
        }));
        // If a newer built-in flagship brain shipped since the user's last visit, append & activate it
        // so the dropdown shows the new brain ("just now") while preserving older history below it!
        const hasLatest = hydrated.some((v) => v.script === latestDefaultScript);
        if (!hasLatest) {
          const nextNum = (hydrated[hydrated.length - 1]?.version ?? 0) + 1;
          hydrated.push({
            version: nextNum,
            label: latestDefaultLabel,
            script: latestDefaultScript,
            complexity: initialComplexity,
            elo: 1200,
            wins: 0,
            losses: 0,
            draws: 0,
            createdAt: Date.now(),
          });
          return {
            versions: hydrated.slice(-20),
            activeVersion: nextNum,
          };
        }
        return {
          versions: hydrated,
          activeVersion:
            parsed.activeVersion ?? hydrated[hydrated.length - 1].version,
        };
      }
    }
  } catch {
    // ignore
  }
  return { versions: [initial], activeVersion: 1 };
}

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
    return { name: "Blue", script: DEFAULT_PLAYER_SCRIPT };
  }
  try {
    const raw = window.localStorage.getItem(GUEST_FLEET_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { name?: string; script?: string };
      if (parsed.script && compileShipScript(parsed.script).ok) {
        const cleanName =
          !parsed.name || parsed.name === "CT Breach Squad"
            ? "Blue"
            : parsed.name;
        return {
          name: cleanName,
          script: parsed.script,
        };
      }
    }
  } catch {
    // ignore
  }
  return { name: "Blue", script: DEFAULT_PLAYER_SCRIPT };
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

export function App() {
  const [hasVisitedArena, setHasVisitedArena] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return (
        window.localStorage.getItem(SEEN_LANDING_KEY) === "1" ||
        Boolean(window.localStorage.getItem(ROOM_STORAGE_KEY))
      );
    } catch {
      return false;
    }
  });
  const [page, setPage] = useState<"arena" | "about">(() => {
    if (typeof window === "undefined") return "arena";
    if (/^\/about\/?$/i.test(window.location.pathname)) return "about";
    if (/^\/challenge\//i.test(window.location.pathname)) return "arena";
    try {
      const seen =
        window.localStorage.getItem(SEEN_LANDING_KEY) === "1" ||
        Boolean(window.localStorage.getItem(ROOM_STORAGE_KEY));
      return seen ? "arena" : "about";
    } catch {
      return "arena";
    }
  });
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [tab, setTab] = useState<PanelTab>("coach");
  const [mobileView, setMobileView] = useState<"game" | "chat">("game");
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const fpsBadgeRef = useRef<HTMLSpanElement>(null);

  const navigateTo = useCallback((next: "arena" | "about") => {
    setPage(next);
    if (next === "arena") {
      setHasVisitedArena(true);
      try {
        window.localStorage.setItem(SEEN_LANDING_KEY, "1");
      } catch {
        // ignore
      }
    }
    if (typeof window !== "undefined") {
      const targetPath = next === "about" ? "/about" : "/";
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, "", targetPath);
      }
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setPage(/^\/about\/?$/i.test(window.location.pathname) ? "about" : "arena");
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const prevPageRef = useRef(page);
  useEffect(() => {
    if (prevPageRef.current === page) return;
    prevPageRef.current = page;
    capturePageview(page);
  }, [page]);

  // Account & saved squads
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [myFleets, setMyFleets] = useState<SavedFleet[]>([]);
  const [activeFleetId, setActiveFleetId] = useState<string | null>(null);
  const [activeShareCode, setActiveShareCode] = useState<string | null>(null);
  const [publicFleets, setPublicFleets] = useState<SavedFleet[]>([]);
  const [globalBrains, setGlobalBrains] = useState<GlobalBrain[]>([]);
  const [recentMatches, setRecentMatches] = useState<GlobalMatch[]>([]);

  // Player (CT / Blue) squad state & brain version history
  const initialGuest = useMemo(() => loadGuestFleet(), []);
  const initialBlueHist = useMemo(
    () => loadBrainHistory("blue", DEFAULT_PLAYER_SCRIPT, initialGuest.name),
    [initialGuest],
  );
  const initialRedHist = useMemo(
    () =>
      loadBrainHistory(
        "red",
        COMPUTER_PRESETS[0].script,
        COMPUTER_PRESETS[0].name,
      ),
    [],
  );

  const [fleetName, setFleetName] = useState(initialGuest.name);
  const [blueVersions, setBlueVersions] = useState<BrainVersion[]>(
    initialBlueHist.versions,
  );
  const [blueVersionNum, setBlueVersionNum] = useState<number>(
    initialBlueHist.activeVersion,
  );
  const [blueScript, setBlueScript] = useState(() => {
    const active = initialBlueHist.versions.find(
      (v) => v.version === initialBlueHist.activeVersion,
    );
    return active?.script ?? initialGuest.script;
  });
  const lastTrackedScriptRef = useRef<string>(blueScript);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Opponent (T / Red) squad state & brain version history
  const [opponentMode, setOpponentMode] = useState<OpponentMode>("computer");
  const [opponentName, setOpponentName] = useState(COMPUTER_PRESETS[0].name);
  const [opponentFleetId, setOpponentFleetId] = useState<string | null>(null);
  const [redVersions, setRedVersions] = useState<BrainVersion[]>(
    initialRedHist.versions,
  );
  const [redVersionNum, setRedVersionNum] = useState<number>(
    initialRedHist.activeVersion,
  );
  const [redScript, setRedScript] = useState(() => {
    const active = initialRedHist.versions.find(
      (v) => v.version === initialRedHist.activeVersion,
    );
    return active?.script ?? COMPUTER_PRESETS[0].script;
  });
  const [versionMenuTeam, setVersionMenuTeam] = useState<"blue" | "red" | null>(
    null,
  );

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
    new BattleSimulation(blueScript, redScript),
  );
  const [snapshot, setSnapshot] = useState<BattleSnapshot>(() =>
    simRef.current.getSnapshot(),
  );
  const [selectedShipId, setSelectedShipId] = useState<string | null>(null);
  const [fpvMode, setFpvMode] = useState<boolean>(false);
  const [era, setEra] = useState<EraId>("modern");
  const [mapId, setMapId] = useState<MapId>("random");

  const handleEraChange = useCallback(
    (nextEra: EraId) => {
      setEra(nextEra);
      trackEraSwitched(nextEra);
      const nextScript = getDefaultScriptForEra(nextEra);
      lastTrackedScriptRef.current = nextScript;
      setBlueScript(nextScript);
      setRedScript(nextScript);
      setSelectedShipId(null);
      setFpvMode(false);
      simRef.current.setScripts(nextScript, nextScript);
      simRef.current.setEra(nextEra);
      setSnapshot(simRef.current.getSnapshot());
      if (page === "about") {
        navigateTo("arena");
      }
    },
    [page, navigateTo],
  );
  const [speedMultiplier, setSpeedMultiplier] = useState<number>(1);
  const [sfxEnabled, setSfxEnabled] = useState<boolean>(true);
  const [ttsEnabled, setTtsEnabled] = useState<boolean>(true);
  const [score, setScore] = useState({ blue: 0, red: 0, draws: 0 });
  const lastRecordedRoundRef = useRef<number>(0);

  // Keyboard shortcuts: Shift + > speeds up, Shift + < slows down (like YouTube)
  useEffect(() => {
    const SPEEDS = [0.25, 0.5, 1, 2, 5, 10];
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === ">" || (e.shiftKey && e.code === "Period")) {
        e.preventDefault();
        setSpeedMultiplier((cur) => {
          const idx = SPEEDS.indexOf(cur);
          return SPEEDS[Math.min(SPEEDS.length - 1, (idx < 0 ? 2 : idx) + 1)];
        });
      } else if (e.key === "<" || (e.shiftKey && e.code === "Comma")) {
        e.preventDefault();
        setSpeedMultiplier((cur) => {
          const idx = SPEEDS.indexOf(cur);
          return SPEEDS[Math.max(0, (idx < 0 ? 2 : idx) - 1)];
        });
      } else if (e.key === "v" || e.key === "V") {
        e.preventDefault();
        setFpvMode((cur) => {
          if (cur) return false;
          const ships = simRef.current.ships;
          const alive = ships.filter((s) => s.alive);
          setSelectedShipId((sel) => {
            if (sel && alive.some((s) => s.id === sel)) return sel;
            const pick =
              alive.find((s) => s.team === "blue" && s.role === "drone") ??
              alive.find((s) => s.team === "blue") ??
              alive[0];
            return pick?.id ?? null;
          });
          return true;
        });
      } else if (e.key === "Escape") {
        setFpvMode(false);
      } else if (e.key === "ArrowRight" || e.key === "]") {
        setFpvMode((cur) => {
          if (!cur) return cur;
          e.preventDefault();
          const alive = simRef.current.ships.filter((s) => s.alive);
          if (alive.length > 0) {
            setSelectedShipId((sel) => {
              const idx = alive.findIndex((s) => s.id === sel);
              return alive[(idx + 1 + alive.length) % alive.length].id;
            });
          }
          return cur;
        });
      } else if (e.key === "ArrowLeft" || e.key === "[") {
        setFpvMode((cur) => {
          if (!cur) return cur;
          e.preventDefault();
          const alive = simRef.current.ships.filter((s) => s.alive);
          if (alive.length > 0) {
            setSelectedShipId((sel) => {
              const idx = alive.findIndex((s) => s.id === sel);
              return alive[(idx - 1 + alive.length) % alive.length].id;
            });
          }
          return cur;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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

  // Persist brain version histories locally
  useEffect(() => {
    try {
      window.localStorage.setItem(
        `${BRAIN_HISTORY_KEY}-blue`,
        JSON.stringify({ versions: blueVersions, activeVersion: blueVersionNum }),
      );
    } catch {
      // ignore
    }
  }, [blueVersions, blueVersionNum]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        `${BRAIN_HISTORY_KEY}-red`,
        JSON.stringify({ versions: redVersions, activeVersion: redVersionNum }),
      );
    } catch {
      // ignore
    }
  }, [redVersions, redVersionNum]);

  const pushBrainVersion = useCallback(
    (team: "blue" | "red", script: string, label: string) => {
      const check = compileShipScript(script);
      if (!check.ok || !check.compiled) return;
      const complexity = check.compiled.complexity;

      if (team === "blue") {
        setBlueVersions((prev) => {
          const existing = prev.find((v) => v.script === script);
          if (existing) {
            setBlueVersionNum(existing.version);
            return prev;
          }
          const nextNum = (prev[prev.length - 1]?.version ?? 0) + 1;
          setBlueVersionNum(nextNum);
          return [
            ...prev.slice(-19),
            {
              version: nextNum,
              label: label.slice(0, 48),
              script,
              complexity,
              elo: 1200,
              wins: 0,
              losses: 0,
              draws: 0,
              createdAt: Date.now(),
            },
          ];
        });
        setBlueScript(script);
      } else {
        setRedVersions((prev) => {
          const existing = prev.find((v) => v.script === script);
          if (existing) {
            setRedVersionNum(existing.version);
            return prev;
          }
          const nextNum = (prev[prev.length - 1]?.version ?? 0) + 1;
          setRedVersionNum(nextNum);
          return [
            ...prev.slice(-19),
            {
              version: nextNum,
              label: label.slice(0, 48),
              script,
              complexity,
              elo: 1200,
              wins: 0,
              losses: 0,
              draws: 0,
              createdAt: Date.now(),
            },
          ];
        });
        setRedScript(script);
      }
    },
    [],
  );

  const restoreBrainVersion = (team: "blue" | "red", v: BrainVersion) => {
    if (team === "blue") {
      setBlueVersionNum(v.version);
      setBlueScript(v.script);
    } else {
      setRedVersionNum(v.version);
      setRedScript(v.script);
    }
    setVersionMenuTeam(null);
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
            const existing = await fetchRoom(saved.room, saved.token);
            if (existing && !cancelled) {
              setRoomInfo({ room: saved.room, token: saved.token });
              setAgentConnected(existing.agentConnected);
              setChatMessages(existing.messages);
              lastRoomUpdatedAtRef.current = existing.updatedAt;
              if (existing.blueScript && compileShipScript(existing.blueScript).ok) {
                setBlueScript(existing.blueScript);
              }
              if (existing.redScript && compileShipScript(existing.redScript).ok) {
                setRedScript(existing.redScript);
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
      const state = await fetchRoom(roomInfo.room, roomInfo.token).catch(
        () => null,
      );
      if (!state) return;
      setAgentConnected(state.agentConnected);
      if (state.updatedAt <= lastRoomUpdatedAtRef.current) return;

      lastRoomUpdatedAtRef.current = state.updatedAt;
      setChatMessages(state.messages);

      if (
        state.blueScript &&
        state.blueScript !== blueScript &&
        compileShipScript(state.blueScript).ok
      ) {
        const lastAgentMsg = [...state.messages]
          .reverse()
          .find((m) => m.role === "agent");
        pushBrainVersion(
          "blue",
          state.blueScript,
          lastAgentMsg?.text.slice(0, 36) || "LLM update",
        );
      }
      if (
        state.redScript &&
        state.redScript !== redScript &&
        compileShipScript(state.redScript).ok
      ) {
        const lastAgentMsg = [...state.messages]
          .reverse()
          .find((m) => m.role === "agent");
        pushBrainVersion(
          "red",
          state.redScript,
          lastAgentMsg?.text.slice(0, 36) || "Rival LLM update",
        );
      }
    }, 1500);

    return () => window.clearInterval(timer);
  }, [roomInfo, blueScript, redScript, pushBrainVersion]);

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
        // Only load saved fleet script if there is no active room session
        const hasRoom = Boolean(window.localStorage.getItem(ROOM_STORAGE_KEY));
        if (!hasRoom && top.script) setBlueScript(top.script);
      }
    });

    void fetchPublicFleets().then(setPublicFleets);
    void fetchGlobalBrains().then(setGlobalBrains);
    void fetchRecentMatches().then(setRecentMatches);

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
        if (fleet.script) setRedScript(fleet.script);
      });
    }
  }, []);

  const prevChatLenRef = useRef<number>(chatMessages.length);
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    if (mobileView === "game" && chatMessages.length > prevChatLenRef.current) {
      const added = chatMessages.slice(prevChatLenRef.current);
      const nonUser = added.filter((m) => m.role !== "user").length;
      if (nonUser > 0) {
        setUnreadChatCount((c) => c + nonUser);
      }
    }
    prevChatLenRef.current = chatMessages.length;
  }, [chatMessages, mobileView]);

  useEffect(() => {
    if (mobileView === "chat") {
      setUnreadChatCount(0);
    }
  }, [mobileView]);

  // Sync simulation snapshot into React UI (~8 Hz) & drive radio TTS
  const handleFrameUiSync = useCallback(() => {
    const snap = simRef.current.getSnapshot();
    setSnapshot(snap);

    if (snap.status === "running" && snap.recentTransmissions.length > 0) {
      radioTts.ingest(snap.recentTransmissions);
    }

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

      // Update per-brain ELO ratings for active Blue & Red brain versions
      const activeBlueElo =
        blueVersions.find((v) => v.version === blueVersionNum)?.elo ?? 1200;
      const activeRedElo =
        redVersions.find((v) => v.version === redVersionNum)?.elo ?? 1200;
      const blueScore =
        summary.winner === "blue" ? 1 : summary.winner === "red" ? 0 : 0.5;
      const delta = calcEloDelta(activeBlueElo, activeRedElo, blueScore);

      setBlueVersions((prev) =>
        prev.map((v) =>
          v.version === blueVersionNum
            ? {
                ...v,
                elo: v.elo + delta,
                wins: v.wins + (summary.winner === "blue" ? 1 : 0),
                losses: v.losses + (summary.winner === "red" ? 1 : 0),
                draws: v.draws + (summary.winner === "draw" ? 1 : 0),
              }
            : v,
        ),
      );
      setRedVersions((prev) =>
        prev.map((v) =>
          v.version === redVersionNum
            ? {
                ...v,
                elo: v.elo - delta,
                wins: v.wins + (summary.winner === "red" ? 1 : 0),
                losses: v.losses + (summary.winner === "blue" ? 1 : 0),
                draws: v.draws + (summary.winner === "draw" ? 1 : 0),
              }
            : v,
        ),
      );

      const blueBrainId = getBrainId(blueScript);
      const redBrainId = getBrainId(redScript);
      if (account) {
        void recordMatch({
          blueFleetId: activeFleetId,
          redFleetId: opponentFleetId,
          blueBrainId,
          redBrainId,
          blueComplexity: blueCompile.compiled?.complexity ?? "O(n)",
          redComplexity: redCompile.compiled?.complexity ?? "O(n)",
          opponentType: opponentMode,
          winner: summary.winner,
          durationSec: summary.durationSec,
          summary,
        }).then(() => {
          void fetchGlobalBrains().then(setGlobalBrains);
          void fetchRecentMatches().then(setRecentMatches);
        });
      }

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
    account,
    activeFleetId,
    opponentFleetId,
    opponentMode,
    roomInfo,
    blueScript,
    redScript,
    blueVersions,
    redVersions,
    blueVersionNum,
    redVersionNum,
  ]);

  const handleStartOrToggle = () => {
    combatSfx.unlock();
    radioTts.unlock();
    const sim = simRef.current;
    if (sim.status === "idle") {
      sim.start();
      trackBattleStarted({ era, mapId, opponentMode, round: sim.round });
    } else if (sim.status === "running") {
      sim.pause();
    } else if (sim.status === "paused") {
      sim.resume();
    } else if (sim.status === "finished") {
      sim.reset(sim.round + 1);
      sim.start();
      trackBattleStarted({ era, mapId, opponentMode, round: sim.round });
    }
    setSnapshot(sim.getSnapshot());
  };

  const handleSelectMap = (nextMap: MapId) => {
    setMapId(nextMap);
    radioTts.reset();
    combatSfx.reset();
    simRef.current.setMap(nextMap);
    lastRecordedRoundRef.current = 0;
    setSnapshot(simRef.current.getSnapshot());
  };

  const handleReset = () => {
    radioTts.reset();
    combatSfx.reset();
    simRef.current.reset(simRef.current.round);
    setSnapshot(simRef.current.getSnapshot());
  };

  const toggleSfx = () => {
    combatSfx.unlock();
    radioTts.unlock();
    const next = !sfxEnabled;
    setSfxEnabled(next);
    combatSfx.setEnabled(next);
  };

  const toggleTts = () => {
    const next = !ttsEnabled;
    setTtsEnabled(next);
    radioTts.setEnabled(next);
  };

  // Send instruction to your connected local LLM via the live room
  const handleSendCoach = async (instructionText?: string) => {
    const text = (instructionText ?? coachInput).trim();
    if (!text || sendingMsg || !roomInfo) return;

    setCoachInput("");
    setSendingMsg(true);
    trackCoachMessageSent({
      viaQuickPrompt: Boolean(instructionText),
      era,
    });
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
    if (!agentPrompt || !roomInfo) return;
    await navigator.clipboard.writeText(agentPrompt).catch(() => {});
    trackAgentPromptCopied({ room: roomInfo.room, era });
    setCopiedPrompt(true);
    window.setTimeout(() => setCopiedPrompt(false), 2200);
  };

  const handleSaveFleet = async () => {
    if (!blueCompile.ok) return;
    lastTrackedScriptRef.current = blueScript;
    trackScriptSaved({
      brainId: blueBrainId,
      complexity: blueCompile.compiled?.complexity ?? "O(n)",
      era,
    });
    pushBrainVersion("blue", blueScript, `${fleetName} (manual)`);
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

  const handleRequestEmailCode = async (email: string) => {
    await requestEmailCode(email);
  };

  const handleVerifyEmailCode = async (
    email: string,
    code: string,
    displayName?: string,
  ) => {
    const res = await verifyEmailCode({
      email,
      code,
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
    pushBrainVersion("red", script, name);
    simRef.current.setScripts(blueScript, script);
    simRef.current.reset(1);
    lastRecordedRoundRef.current = 0;
    setScore({ blue: 0, red: 0, draws: 0 });
    setSnapshot(simRef.current.getSnapshot());
  };

  const activeBlueBrain = useMemo(
    () => blueVersions.find((v) => v.version === blueVersionNum),
    [blueVersions, blueVersionNum],
  );
  const activeRedBrain = useMemo(
    () => redVersions.find((v) => v.version === redVersionNum),
    [redVersions, redVersionNum],
  );

  const blueBrainId = useMemo(() => getBrainId(blueScript), [blueScript]);
  const redBrainId = useMemo(() => getBrainId(redScript), [redScript]);
  const globalBlueBrain = useMemo(
    () => globalBrains.find((b) => b.id === blueBrainId),
    [globalBrains, blueBrainId],
  );
  const globalRedBrain = useMemo(
    () => globalBrains.find((b) => b.id === redBrainId),
    [globalBrains, redBrainId],
  );

  const selectedShip = useMemo(
    () => snapshot.ships.find((s) => s.id === selectedShipId) ?? null,
    [snapshot.ships, selectedShipId],
  );

  const toggleFpvMode = useCallback(() => {
    setFpvMode((cur) => {
      if (cur) return false;
      const alive = simRef.current.ships.filter((s) => s.alive);
      const currentAlive = selectedShipId
        ? alive.find((s) => s.id === selectedShipId)
        : null;
      if (!currentAlive) {
        const pick =
          alive.find((s) => s.team === "blue" && s.role === "drone") ??
          alive.find((s) => s.team === "blue") ??
          alive[0] ??
          simRef.current.ships[0];
        if (pick) setSelectedShipId(pick.id);
      }
      return true;
    });
  }, [selectedShipId]);

  const cycleFpvUnit = useCallback(
    (delta: 1 | -1) => {
      const alive = snapshot.ships.filter((s) => s.alive);
      if (alive.length === 0) return;
      const idx = alive.findIndex((s) => s.id === selectedShipId);
      const next =
        idx < 0
          ? alive[0]
          : alive[(idx + delta + alive.length) % alive.length];
      setSelectedShipId(next.id);
    },
    [snapshot.ships, selectedShipId],
  );

  // If the watched FPV unit dies or detonates, briefly show SIGNAL LOST then switch to next alive teammate
  useEffect(() => {
    if (!fpvMode || !selectedShip || selectedShip.alive) return;
    const alive = snapshot.ships.filter((s) => s.alive);
    if (alive.length === 0) return;
    const timer = window.setTimeout(() => {
      const next =
        alive.find((s) => s.team === selectedShip.team && s.role === selectedShip.role) ??
        alive.find((s) => s.team === selectedShip.team) ??
        alive[0];
      if (next) setSelectedShipId(next.id);
    }, 950);
    return () => window.clearTimeout(timer);
  }, [fpvMode, selectedShip, snapshot.ships]);

  return (
    <div
      className={`${
        page === "about"
          ? "min-h-screen"
          : "h-[100dvh] overflow-hidden overscroll-none"
      } flex flex-col bg-white text-[#0a0a0a] dark:bg-[#0a0a0a] dark:text-neutral-100`}
    >
      {/* Header — full-width responsive landscape */}
      <header className="w-full px-3 sm:px-6 pt-2.5 sm:pt-3.5 pb-2 sm:pb-2.5 flex flex-wrap items-center justify-between gap-x-2 sm:gap-x-3 gap-y-2 shrink-0">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigateTo("arena");
          }}
          className="inline-flex items-center gap-2 shrink-0 order-1"
        >
          <img
            src="/favicon.svg"
            alt="Tactics"
            className="w-6 h-6 rounded-lg dark:ring-1 dark:ring-white/15"
          />
          <span className="text-base font-semibold tracking-tight">
            tactics
          </span>
        </a>

        <div className="w-full lg:w-auto lg:mr-auto order-3 lg:order-2 flex items-center justify-between lg:justify-start gap-2 sm:gap-3 min-w-0">
          {/* Era Switcher: Modern | Medieval | Space 3D */}
          <div className="inline-flex items-center p-0.5 rounded-full border border-neutral-200 dark:border-neutral-800 bg-neutral-100/80 dark:bg-neutral-900/80 text-[11px] font-medium shrink-0">
            {(
              [
                { id: "modern", label: "Modern" },
                { id: "medieval", label: "Medieval" },
                { id: "space", label: "Space 3D" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleEraChange(item.id)}
                className={`px-2.5 py-1 rounded-full transition-colors cursor-pointer ${
                  era === item.id
                    ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a] shadow-sm"
                    : "text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <a
            href={SAFESCRIPT_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() =>
              trackCtaClick("safescript.cc", "header_badge", SAFESCRIPT_URL)
            }
            aria-label="Powered by SafeScript"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/5 hover:border-emerald-500/60 text-[11px] font-mono-code text-emerald-700 dark:text-emerald-400 transition-colors shrink-0"
          >
            <ShieldCheck className="w-3 h-3 shrink-0" />
            <span className="sm:hidden">SafeScript</span>
            <span className="hidden sm:inline">Powered by SafeScript</span>
          </a>
          <a
            href="https://github.com/uriva/tactics"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden xl:inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-[11px] font-mono-code text-neutral-500 hover:text-black dark:hover:text-white transition-colors shrink-0"
          >
            <Code2 className="w-3 h-3" />
            <span>Open Source</span>
          </a>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 order-2 lg:order-3">
          <button
            type="button"
            onClick={() => navigateTo(page === "about" ? "arena" : "about")}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-[11px] font-medium transition-colors cursor-pointer ${
              page === "about"
                ? "border-black dark:border-white bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                : "border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white"
            }`}
          >
            <Info className="w-3 h-3" />
            <span>About</span>
          </button>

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
            onClick={() => {
              setTab("opponents");
              setMobileView("chat");
            }}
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

      {/* Main Workspace or Landing/About Page */}
      {page === "about" ? (
        <AboutPage
          onEnterArena={() => navigateTo("arena")}
          hasVisitedArena={hasVisitedArena}
          theme={theme}
        />
      ) : (
      <>
      {/* Mobile Game / Chat Toggle Bar */}
      <div className="lg:hidden px-3 pb-2 shrink-0">
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-100/80 dark:bg-[#141414]">
          <button
            type="button"
            onClick={() => setMobileView("game")}
            className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              mobileView === "game"
                ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                : "text-neutral-600 dark:text-neutral-400"
            }`}
          >
            <Swords className="w-3.5 h-3.5" />
            <span>Game</span>
            {snapshot.status === "running" && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setMobileView("chat")}
            className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              mobileView === "chat"
                ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                : "text-neutral-600 dark:text-neutral-400"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Chat</span>
            {unreadChatCount > 0 && mobileView !== "chat" && (
              <span className="px-1.5 rounded-full bg-emerald-500 text-white text-[10px] font-mono-code leading-tight">
                {unreadChatCount}
              </span>
            )}
          </button>
        </div>
      </div>

      <main className="flex-1 min-h-0 w-full px-2 sm:px-6 pb-2 sm:pb-4 pt-0 sm:pt-1 flex flex-col lg:grid lg:grid-cols-12 lg:gap-4 overflow-hidden">
        {/* Left Column: Full-height Tilted 3D Earth Battlefield */}
        <section
          className={`${
            mobileView === "game" ? "flex flex-1" : "hidden"
          } lg:flex lg:col-span-8 xl:col-span-9 flex-col min-h-0`}
        >
          <div className="flex-1 min-h-0 border border-neutral-200 dark:border-neutral-800 rounded-2xl overflow-hidden bg-white dark:bg-[#111111] flex flex-col">
            {/* Arena Top Bar */}
            <div className="px-2.5 sm:px-4 py-2 sm:py-2.5 border-b border-neutral-100 dark:border-neutral-800/80 flex flex-wrap items-center justify-between gap-2 sm:gap-3 shrink-0">
              <div className="flex items-center gap-2 sm:gap-3 text-xs">
                <select
                  aria-label="Select arena map"
                  value={mapId}
                  onChange={(e) => handleSelectMap(e.target.value as MapId)}
                  title={
                    MAP_PRESETS.find((m) => m.id === mapId)?.subtitle ??
                    "Select arena map"
                  }
                  className="font-mono-code text-[11px] px-2 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#141414] text-neutral-700 dark:text-neutral-200 hover:border-black dark:hover:border-white transition-colors cursor-pointer outline-none"
                >
                  {MAP_PRESETS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-2 relative">
                  <div className="inline-flex items-center gap-1.5 font-medium text-sky-600 dark:text-sky-400">
                    <span className="w-2 h-2 rounded-full bg-sky-500" />
                    <span>Blue</span>
                    <button
                      type="button"
                      onClick={() =>
                        setVersionMenuTeam((cur) =>
                          cur === "blue" ? null : "blue",
                        )
                      }
                      title="Switch Blue brain"
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-sky-500/10 hover:bg-sky-500/20 text-sky-600 dark:text-sky-300 font-mono-code text-[11px] transition-colors cursor-pointer"
                    >
                      <History className="w-2.5 h-2.5" />
                      <span>{blueBrainId}</span>
                      <span className="hidden sm:inline opacity-70">
                        · {globalBlueBrain?.elo ?? activeBlueBrain?.elo ?? 1200}
                      </span>
                    </button>
                  </div>
                  <span className="text-neutral-300 dark:text-neutral-700">
                    vs
                  </span>
                  <div className="inline-flex items-center gap-1.5 font-medium text-red-600 dark:text-red-400">
                    <span className="w-2 h-2 rounded-full bg-red-500" />
                    <span>Red</span>
                    <button
                      type="button"
                      onClick={() =>
                        setVersionMenuTeam((cur) =>
                          cur === "red" ? null : "red",
                        )
                      }
                      title="Switch Red brain"
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-300 font-mono-code text-[11px] transition-colors cursor-pointer"
                    >
                      <History className="w-2.5 h-2.5" />
                      <span>{redBrainId}</span>
                      <span className="hidden sm:inline opacity-70">
                        · {globalRedBrain?.elo ?? activeRedBrain?.elo ?? 1200}
                      </span>
                    </button>
                  </div>

                  {/* Brain Version Switcher Popover */}
                  {versionMenuTeam && (
                    <div className="absolute left-0 top-8 z-30 w-64 sm:w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#141414] shadow-2xl p-2.5 space-y-1.5 animate-msg">
                      <div className="px-2 py-1 flex items-center justify-between text-[11px] font-mono-code text-neutral-400">
                        <span>
                          {versionMenuTeam === "blue"
                            ? "Blue Brain Versions"
                            : "Red Brain Versions"}
                        </span>
                        <button
                          type="button"
                          onClick={() => setVersionMenuTeam(null)}
                          className="hover:text-black dark:hover:text-white cursor-pointer"
                        >
                          Close
                        </button>
                      </div>
                      <div className="max-h-56 overflow-y-auto space-y-1">
                        {[
                          ...(versionMenuTeam === "blue"
                            ? blueVersions
                            : redVersions),
                        ]
                          .reverse()
                          .map((v) => {
                            const active =
                              (versionMenuTeam === "blue"
                                ? blueVersionNum
                                : redVersionNum) === v.version;
                            return (
                              <button
                                key={v.version}
                                type="button"
                                onClick={() =>
                                  restoreBrainVersion(versionMenuTeam, v)
                                }
                                className={`w-full text-left px-2.5 py-2 rounded-xl text-xs transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                                  active
                                    ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                                    : "hover:bg-neutral-100 dark:hover:bg-neutral-900 text-neutral-700 dark:text-neutral-200"
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="font-mono-code font-semibold">
                                    {getBrainId(v.script)}{" "}
                                    <span className="font-normal opacity-80">
                                      ({v.elo} ELO)
                                    </span>
                                  </div>
                                  <div className="text-[11px] opacity-75 truncate">
                                    {getBrainTitle(v)}
                                  </div>
                                  <div className="text-[10px] opacity-55">
                                    {formatRelativeTime(v.createdAt)}
                                  </div>
                                </div>
                                <span className="font-mono-code text-[10px] opacity-70 shrink-0">
                                  {active ? "Active" : "Restore"}
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}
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
                      <span>Play</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      <span>
                        {snapshot.status === "paused"
                          ? "Resume"
                          : "Play"}
                      </span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setSpeedMultiplier((s) =>
                      s === 1
                        ? 2
                        : s === 2
                          ? 5
                          : s === 5
                            ? 10
                            : s === 10
                              ? 0.25
                              : s === 0.25
                                ? 0.5
                                : 1,
                    )
                  }
                  title="Simulation speed (0.25×, 0.5×, 1×, 2×, 5×, 10×)"
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs font-mono-code transition-colors cursor-pointer ${
                    speedMultiplier !== 1
                      ? "border-black dark:border-white text-black dark:text-white"
                      : "border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-black dark:hover:text-white"
                  }`}
                >
                  <FastForward className="w-3 h-3" />
                  <span>{speedMultiplier}×</span>
                </button>

                <button
                  type="button"
                  onClick={toggleSfx}
                  title={sfxEnabled ? "Mute combat SFX" : "Unmute combat SFX"}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs transition-colors cursor-pointer ${
                    sfxEnabled
                      ? "border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 hover:border-black dark:hover:border-white"
                      : "border-neutral-200 dark:border-neutral-800 text-neutral-400"
                  }`}
                >
                  {sfxEnabled ? (
                    <Volume2 className="w-3.5 h-3.5" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">SFX</span>
                </button>

                <button
                  type="button"
                  onClick={toggleTts}
                  title={ttsEnabled ? "Mute radio TTS" : "Unmute radio TTS"}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs transition-colors cursor-pointer ${
                    ttsEnabled
                      ? "border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 hover:border-black dark:hover:border-white"
                      : "border-neutral-200 dark:border-neutral-800 text-neutral-400"
                  }`}
                >
                  {ttsEnabled ? (
                    <Volume2 className="w-3.5 h-3.5" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">Radio</span>
                </button>

                <button
                  type="button"
                  onClick={toggleFpvMode}
                  title="First-Person View camera (V)"
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs font-medium transition-colors cursor-pointer ${
                    fpvMode
                      ? "border-black bg-black text-white dark:border-white dark:bg-white dark:text-[#0a0a0a]"
                      : "border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 hover:border-black dark:hover:border-white"
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>FPV</span>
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
            <div className="relative flex-1 min-h-0 w-full">
              <Arena3D
                simRef={simRef}
                theme={theme}
                selectedShipId={selectedShipId}
                onSelectShip={setSelectedShipId}
                onFrameUiSync={handleFrameUiSync}
                speedMultiplier={speedMultiplier}
                fpvMode={fpvMode}
                fpsRef={fpsBadgeRef}
              />

              <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-2">
                <div className="px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-sm border border-white/10 text-[11px] font-mono-code text-neutral-200">
                  {score.blue}–{score.red}
                  {score.draws > 0 ? ` (${score.draws}D)` : ""}
                </div>
                <div className="px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-sm border border-white/10 text-[11px] font-mono-code text-emerald-400">
                  <span ref={fpsBadgeRef}>-- FPS</span>
                </div>
                {!fpvMode && (
                  <>
                    <div className="hidden sm:block px-2.5 py-1 rounded-full bg-black/45 backdrop-blur-sm border border-white/10 text-[11px] text-neutral-200">
                      Drag to pan · Right-drag to rotate · Scroll to zoom · Click unit
                    </div>
                    <div className="sm:hidden px-2 py-1 rounded-full bg-black/45 backdrop-blur-sm border border-white/10 text-[10px] text-neutral-200">
                      Drag pan · Pinch zoom · 2-finger angle
                    </div>
                  </>
                )}
              </div>

              {/* FPV Reticle & Bottom Tactical OSD */}
              {fpvMode && selectedShip && (
                <>
                  {/* Center reticle */}
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    {selectedShip.alive ? (
                      selectedShip.role === "drone" ? (
                        <div className="relative w-24 h-16 flex items-center justify-center">
                          <div className="absolute left-0 top-0 bottom-0 w-2 border-l-2 border-t-2 border-b-2 border-emerald-400/75" />
                          <div className="absolute right-0 top-0 bottom-0 w-2 border-r-2 border-t-2 border-b-2 border-emerald-400/75" />
                          <div className="w-1.5 h-1.5 rounded-full bg-emerald-400/90" />
                        </div>
                      ) : (
                        <div className="relative w-6 h-6 flex items-center justify-center">
                          <div className="absolute w-5 h-[1.5px] bg-white/75" />
                          <div className="absolute h-5 w-[1.5px] bg-white/75" />
                        </div>
                      )
                    ) : (
                      <div className="px-3.5 py-1.5 rounded-lg bg-red-950/80 border border-red-500/60 font-mono-code text-xs text-red-200 tracking-wider animate-pulse">
                        SIGNAL LOST · SWITCHING FEED…
                      </div>
                    )}
                  </div>

                  {/* Bottom FPV Switcher & Telemetry Bar */}
                  <div className="absolute inset-x-3 bottom-3 z-20 flex items-center justify-between gap-2 px-2.5 py-2 rounded-2xl bg-black/75 backdrop-blur-md border border-white/15 text-white text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => cycleFpvUnit(-1)}
                        aria-label="Previous unit"
                        className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 transition-colors cursor-pointer shrink-0"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => cycleFpvUnit(1)}
                        aria-label="Next unit"
                        className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 transition-colors cursor-pointer shrink-0"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                      <div className="min-w-0 pl-1">
                        <div className="flex items-center gap-1.5 font-semibold truncate">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              selectedShip.team === "blue"
                                ? "bg-sky-400"
                                : "bg-red-400"
                            }`}
                          />
                          <span className="truncate">{selectedShip.name}</span>
                          <span className="font-mono-code text-[10px] uppercase text-neutral-400 shrink-0">
                            {selectedShip.role}
                          </span>
                        </div>
                        <div className="font-mono-code text-[10px] text-neutral-300 flex items-center gap-2.5">
                          <span>HP {Math.round(selectedShip.hp)}</span>
                          <span>ALT {Math.round(selectedShip.altitude)}u</span>
                          {selectedShip.role === "combatant" && (
                            <span>
                              {selectedShip.reloadTimer > 0
                                ? "RELOADING"
                                : `AMMO ${selectedShip.ammo}/${selectedShip.reserveAmmo}`}
                            </span>
                          )}
                          {selectedShip.role === "tank" && (
                            <span>
                              {selectedShip.reloadTimer > 0
                                ? `RELOADING ${selectedShip.reloadTimer.toFixed(1)}s`
                                : `SHELLS ${selectedShip.ammo}/${selectedShip.maxAmmo}`}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setFpvMode(false)}
                      className="shrink-0 px-3 py-1.5 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-medium transition-colors cursor-pointer"
                    >
                      Exit FPV
                    </button>
                  </div>
                </>
              )}

              {!fpvMode && snapshot.recentTransmissions.length > 0 && (
                <div className="absolute bottom-3 left-3 z-10 w-72 sm:w-96 max-w-[calc(100%-1.5rem)] rounded-xl bg-black/65 backdrop-blur-md border border-white/10 px-2.5 py-2 text-[10px] sm:text-[11px] text-neutral-200 space-y-1.5 shadow-lg">
                  <div className="flex items-center justify-between text-[9px] uppercase tracking-wider text-neutral-400 font-mono-code">
                    <span className="inline-flex items-center gap-1">
                      <Radio className="w-2.5 h-2.5 text-emerald-400" />
                      Battle &amp; Radio Log
                    </span>
                    <span>{snapshot.recentTransmissions.length} EVENTS</span>
                  </div>
                  <div className="space-y-1">
                    {snapshot.recentTransmissions.slice(-5).map((m) => (
                      <div key={m.id} className="flex items-baseline gap-1.5 leading-snug">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 translate-y-[-1px] ${
                            m.channel === "event"
                              ? "bg-amber-400"
                              : m.team === "blue"
                                ? "bg-sky-400"
                                : "bg-red-400"
                          }`}
                        />
                        <span
                          className={`font-semibold shrink-0 ${
                            m.channel === "event"
                              ? "text-amber-300"
                              : m.team === "blue"
                                ? "text-sky-300"
                                : "text-red-300"
                          }`}
                        >
                          {formatSpeakerName(m.from, m.team)}:
                        </span>
                        <span className="text-neutral-100/95">
                          {formatRadioMessageBody(m)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!fpvMode && selectedShip && (
                <div className="absolute top-3 right-3 w-44 sm:w-56 rounded-xl bg-white/90 dark:bg-[#111111]/90 backdrop-blur-md border border-neutral-200 dark:border-neutral-800 p-2.5 sm:p-3 text-xs space-y-1.5 sm:space-y-2 shadow-lg animate-msg">
                  <div className="flex items-center justify-between">
                    <span
                      className={`font-semibold ${
                        selectedShip.team === "blue"
                          ? "text-sky-600 dark:text-sky-400"
                          : "text-red-600 dark:text-red-400"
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
                        {Math.round(selectedShip.altitude)}u{selectedShip.role === "combatant" ? ` (F${selectedShip.floor + 1})` : ""}
                      </span>
                    </div>
                    {(selectedShip.role === "combatant" ||
                      selectedShip.role === "tank" ||
                      selectedShip.role === "truck") && (
                      <>
                        {selectedShip.role !== "truck" && (
                          <div className="text-neutral-500">
                            Ammo:{" "}
                            <span className="text-neutral-900 dark:text-neutral-100">
                              {selectedShip.reloadTimer > 0
                                ? "RLD"
                                : selectedShip.role === "tank"
                                  ? `${selectedShip.ammo} HE`
                                  : `${selectedShip.ammo}/${selectedShip.reserveAmmo}`}
                            </span>
                          </div>
                        )}
                        {selectedShip.role === "truck" && (
                          <div className="text-neutral-500">
                            Crew:{" "}
                            <span className="text-neutral-900 dark:text-neutral-100">
                              {selectedShip.passengers?.length ?? 0}/5
                              {selectedShip.mountMode ? " (LOAD)" : ""}
                            </span>
                          </div>
                        )}
                        {selectedShip.role === "combatant" && (
                          <>
                            {selectedShip.mountedInId && (
                              <div className="col-span-2 text-emerald-600 dark:text-emerald-400 font-semibold">
                                Mounted in truck
                              </div>
                            )}
                            <div className="text-neutral-500">
                              Frags:{" "}
                              <span className="text-neutral-900 dark:text-neutral-100">
                                {selectedShip.grenades}
                              </span>
                            </div>
                            {selectedShip.rockets > 0 && (
                              <div className="text-neutral-500">
                                AT Rkt:{" "}
                                <span className="text-amber-600 dark:text-amber-400 font-semibold">
                                  {selectedShip.rockets}
                                </span>
                              </div>
                            )}
                            <div className="text-neutral-500">
                              Stamina:{" "}
                              <span className="text-neutral-900 dark:text-neutral-100">
                                {Math.round(selectedShip.stamina)}%
                              </span>
                            </div>
                          </>
                        )}
                      </>
                    )}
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
                  <button
                    type="button"
                    onClick={() => setFpvMode(true)}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-black text-white dark:bg-white dark:text-[#0a0a0a] text-[11px] font-medium hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    <Eye className="w-3 h-3" />
                    <span>Watch FPV</span>
                  </button>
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
                          ? "Blue won"
                          : snapshot.summary.winner === "red"
                            ? "Red won"
                            : "Draw"}
                      </span>
                      <span className="font-mono-code text-[11px] text-neutral-400">
                        {snapshot.summary.durationSec}s
                        {snapshot.summary.stalemate ? " · stalemate" : ""}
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
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleStartOrToggle}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200 text-xs font-medium transition-colors cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Play Again</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Right Column: Crush-styled Local LLM Coach / SafeScript / Opponents Panel */}
        <section
          className={`${
            mobileView === "chat" ? "flex flex-1" : "hidden"
          } lg:flex lg:col-span-4 xl:col-span-3 border border-neutral-200 dark:border-neutral-800 rounded-2xl bg-white dark:bg-[#111111] flex-col overflow-hidden min-h-0 h-full`}
        >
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
                  className="flex-1 px-3.5 py-2 rounded-full border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0a0a0a] text-base sm:text-sm outline-none focus:border-black dark:focus:border-white transition-colors"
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
                onBlur={() => {
                  if (blueScript !== lastTrackedScriptRef.current) {
                    lastTrackedScriptRef.current = blueScript;
                    trackScriptEdited({ valid: blueCompile.ok, era });
                  }
                }}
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
                        if (f.script) setBlueScript(f.script);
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

              <div className="pt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                <a
                  href={SAFESCRIPT_BLOG_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackCtaClick(
                      "safescript.cc",
                      "script_tab_blog",
                      SAFESCRIPT_BLOG_URL,
                    )
                  }
                  className="inline-flex items-center gap-1 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
                >
                  <span>Read how the 125-line SafeScript sandbox works</span>
                  <ArrowUpRight className="w-3 h-3 opacity-70" />
                </a>
                <a
                  href={SAFEAPP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackCtaClick(
                      "app.safescript.cc",
                      "script_tab_footer",
                      SAFEAPP_URL,
                    )
                  }
                  className="inline-flex items-center gap-1 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
                >
                  <span>Build your own SafeScript mini app on SafeApp</span>
                  <ArrowUpRight className="w-3 h-3 opacity-70" />
                </a>
              </div>
            </div>
          )}

          {/* TAB 3: Brain ELO Scoreboard & Opponents */}
          {tab === "opponents" && (
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* Global Brain ELO Scoreboard (shared DB, private code) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono-code uppercase tracking-wider text-neutral-400">
                    Global Brain ELO
                  </span>
                  <span className="text-[10px] font-mono-code text-neutral-400">
                    code private
                  </span>
                </div>
                {globalBrains.length === 0 ? (
                  <div className="p-3 rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500 text-center">
                    Finish a round to record global brain ELO ratings.
                  </div>
                ) : (
                  <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-100 dark:divide-neutral-800/80 overflow-hidden">
                    {globalBrains.slice(0, 10).map((b, idx) => (
                      <div
                        key={b.id}
                        className="w-full px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono-code text-[11px] text-neutral-400 w-4">
                            #{idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-medium truncate font-mono-code">
                              {b.id}
                            </div>
                            <div className="font-mono-code text-[10px] text-neutral-400">
                              {b.wins}W–{b.losses}L
                              {b.draws > 0 ? `–${b.draws}D` : ""} ·{" "}
                              {b.complexity}
                            </div>
                          </div>
                        </div>
                        <span className="font-mono-code text-xs font-semibold shrink-0">
                          {b.elo}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Global Matches */}
              {recentMatches.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-mono-code uppercase tracking-wider text-neutral-400">
                    Recent Matches
                  </div>
                  <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-100 dark:divide-neutral-800/80 overflow-hidden">
                    {recentMatches.slice(0, 6).map((m) => (
                      <div
                        key={m.id}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-[11px] font-mono-code"
                      >
                        <div className="truncate min-w-0">
                          <span
                            className={
                              m.winner === "blue"
                                ? "text-sky-600 dark:text-sky-400 font-semibold"
                                : "text-neutral-500"
                            }
                          >
                            {m.blueBrainId}
                          </span>
                          <span className="text-neutral-400"> vs </span>
                          <span
                            className={
                              m.winner === "red"
                                ? "text-red-600 dark:text-red-400 font-semibold"
                                : "text-neutral-500"
                            }
                          >
                            {m.redBrainId}
                          </span>
                        </div>
                        <span className="text-[10px] text-neutral-400 shrink-0">
                          {Math.round(m.durationSec)}s
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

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
                  vs Computer Presets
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
                        <div
                          key={fleet.id}
                          className="w-full text-left p-3 rounded-2xl border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate font-mono-code">
                              {fleet.brainId ?? fleet.name}
                            </div>
                            <div className="text-[11px] text-neutral-500 font-mono-code">
                              by {fleet.authorName} · {fleet.complexity}
                            </div>
                          </div>
                          <div className="text-right shrink-0 font-mono-code text-xs">
                            <div className="font-semibold">
                              {fleet.elo ?? 1200} ELO
                            </div>
                            <div className="text-[10px] text-neutral-400">
                              {fleet.wins}W / {fleet.losses}L
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </main>
      </>
      )}

      <EmailModal
        open={emailModalOpen}
        onClose={() => setEmailModalOpen(false)}
        onRequestCode={handleRequestEmailCode}
        onVerifyCode={handleVerifyEmailCode}
      />
    </div>
  );
}
