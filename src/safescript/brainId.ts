// Deterministic, human-memorable global Brain ID derived from SafeScript source.
// Identical scripts always map to the exact same codename across all browsers, rooms, and players.

const ADJECTIVES = [
  "amber", "apex", "arctic", "ash", "ashen", "astral", "atlas", "aurora",
  "autumn", "azure", "basalt", "birch", "blazing", "bold", "brass", "brave",
  "bright", "brisk", "bronze", "canyon", "carbon", "cedar", "cinder", "clear",
  "cobalt", "cold", "copper", "coral", "crisp", "crimson", "daring", "dawn",
  "deep", "delta", "desert", "drift", "dusk", "eager", "echo", "ember",
  "emerald", "feral", "fierce", "flint", "frost", "gilded", "glacial", "golden",
  "granite", "grave", "gray", "harbor", "heavy", "hidden", "hollow", "hyper",
  "indigo", "iron", "ivory", "jade", "keen", "kinetic", "lapis", "lunar",
  "marble", "marsh", "meadow", "mercury", "misty", "mossy", "muted", "neon",
  "nimble", "noble", "north", "obsidian", "ochre", "olive", "omega", "onyx",
  "opal", "orbit", "pale", "phantom", "pine", "polar", "prime", "prism",
  "quartz", "quick", "quiet", "radiant", "rapid", "redwood", "ridge", "river",
  "rust", "sable", "sage", "scarlet", "shadow", "sharp", "silent", "silver",
  "slate", "smoke", "solar", "solid", "sonic", "south", "stark", "steel",
  "stone", "storm", "stout", "stray", "summit", "swift", "tactical", "tawny",
  "timber", "titan", "umber", "velvet", "vivid", "west", "wild", "winter",
] as const;

const NOUNS = [
  "adder", "aegis", "albatross", "anvil", "archer", "arrow", "badger", "bandit",
  "banner", "bastion", "beacon", "bear", "bison", "blade", "boar", "bolt",
  "breaker", "briar", "buck", "bulwark", "caiman", "caracal", "castle", "cheetah",
  "citadel", "cliff", "cobra", "comet", "condor", "cougar", "coyote", "crane",
  "crest", "crow", "dagger", "dingo", "drake", "eagle", "elk", "falcon",
  "fang", "ferret", "finch", "fjord", "flare", "forge", "fox", "gale",
  "gannet", "garrison", "gazelle", "gecko", "glacier", "griffin", "gull", "hammer",
  "harrier", "hawk", "heron", "hornet", "hound", "hyena", "ibex", "ibis",
  "jackal", "jaguar", "jay", "kestrel", "kite", "knight", "kraken", "lance",
  "lark", "leopard", "lion", "lizard", "lynx", "magpie", "mamba", "mantis",
  "marten", "mastodon", "merlin", "mink", "mongoose", "moose", "mustang", "narwhal",
  "newt", "ocelot", "orca", "oryx", "osprey", "otter", "owl", "panther",
  "pelican", "peregrine", "phoenix", "pike", "plover", "puma", "python", "quail",
  "ram", "ranger", "raptor", "raven", "rhino", "rook", "saber", "salmon",
  "scarab", "scout", "sentinel", "serval", "shark", "shield", "shrike", "sparrow",
  "spear", "spider", "stag", "stallion", "stork", "talon", "tiger", "viper",
] as const;

function fnv1a(input: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function getBrainId(script: string): string {
  const normalized = script.replace(/\r\n/g, "\n").trim();
  const h1 = fnv1a(normalized, 0x811c9dc5);
  const h2 = fnv1a(normalized, 0x9e3779b9);
  const adj = ADJECTIVES[h1 % ADJECTIVES.length];
  const noun = NOUNS[h2 % NOUNS.length];
  return `${adj}-${noun}`;
}
