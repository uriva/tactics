declare global {
  interface Window {
    posthog?: {
      capture?: (event: string, properties?: Record<string, unknown>) => void;
    };
  }
}

export const captureEvent = (
  event: string,
  properties?: Record<string, unknown>,
): void => {
  if (typeof window === "undefined") return;
  try {
    window.posthog?.capture?.(event, properties);
  } catch {
    // Analytics must never break UI interactions.
  }
};

export const capturePageview = (view: "arena" | "about"): void => {
  if (typeof window === "undefined") return;
  captureEvent("$pageview", {
    $current_url: window.location.href,
    view,
  });
};

export const SAFESCRIPT_URL =
  "https://safescript.cc/?utm_source=tactics&utm_medium=referral&utm_campaign=wave2";
export const SAFESCRIPT_BLOG_URL =
  "https://safescript.cc/blog/letting-agents-script-your-app?utm_source=tactics&utm_medium=referral&utm_campaign=wave2";
export const SAFEAPP_URL =
  "https://app.safescript.cc/?utm_source=tactics&utm_medium=referral&utm_campaign=wave2";

export const trackCtaClick = (
  destination: "safescript.cc" | "app.safescript.cc",
  placement: string,
  href: string,
): void => {
  captureEvent("cta_clicked", {
    destination,
    target: destination,
    placement,
    href,
  });
};

export const trackBattleStarted = (params: {
  era: string;
  mapId: string;
  opponentMode: string;
  round: number;
}): void => {
  captureEvent("battle_started", {
    era: params.era,
    map_id: params.mapId,
    opponent_mode: params.opponentMode,
    round: params.round,
  });
};

export const trackScriptSaved = (params: {
  brainId: string;
  complexity: string;
  era: string;
}): void => {
  captureEvent("script_saved", {
    brain_id: params.brainId,
    complexity: params.complexity,
    era: params.era,
  });
};

export const trackScriptEdited = (params: {
  valid: boolean;
  era: string;
}): void => {
  captureEvent("script_edited", {
    valid: params.valid,
    era: params.era,
  });
};

export const trackAgentPromptCopied = (params: {
  room: string;
  era: string;
}): void => {
  captureEvent("agent_prompt_copied", {
    room: params.room,
    era: params.era,
  });
};

export const trackCoachMessageSent = (params: {
  viaQuickPrompt: boolean;
  era: string;
}): void => {
  captureEvent("coach_message_sent", {
    via_quick_prompt: params.viaQuickPrompt,
    era: params.era,
  });
};

export const trackEraSwitched = (era: string): void => {
  captureEvent("era_switched", { era });
};
