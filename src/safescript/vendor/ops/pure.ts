import { z } from "zod/v4";
import { op } from "../op.ts";

export const MAX_STRING_LENGTH = 8 * 1024 * 1024;
export const MAX_ARRAY_LENGTH = 100_000;
export const MAX_REGEX_PATTERN_LENGTH = 1_000;
export const MAX_REGEX_TEXT_LENGTH = 1_000_000;

const FORBIDDEN_OBJECT_KEYS = new Set([
  "__proto__",
  "prototype",
  "constructor",
]);

const defineSafeProp = (
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void => {
  if (key === "then" && typeof value === "function") {
    throw new Error("Function-valued 'then' property (thenable) is forbidden");
  }
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
};

const bytesToBase64Url = (bytes: Uint8Array): string => {
  const chunkSize = 8192;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(""))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
};

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const sha256Bytes = async (value: string): Promise<Uint8Array> =>
  new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );

const base64UrlToBytes = (encoded: string): Uint8Array => {
  const padded = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

const sanitizeMultipartParam = (value: string): string =>
  value.replace(/[\r\n"]/g, "");

const randomBoundary = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return `----SafescriptMultipartBoundary${hex}`;
};

type RegexAtom =
  | { readonly kind: "atom" }
  | { readonly kind: "quantifier" }
  | {
    readonly kind: "group";
    readonly hasQuantifier: boolean;
    readonly hasAlternation: boolean;
    readonly overlappingBranches: boolean;
  };

type GroupFrame = {
  hasQuantifier: boolean;
  hasAlternation: boolean;
  isLookaround: boolean;
  branchFirstChars: string[];
  currentBranchFirst: string | null;
};

export const validateSafeRegex = (pattern: string, text: string): void => {
  if (pattern.length > MAX_REGEX_PATTERN_LENGTH) {
    throw new Error(
      `Regex pattern length ${pattern.length} exceeds maximum ${MAX_REGEX_PATTERN_LENGTH}`,
    );
  }
  if (text.length > MAX_REGEX_TEXT_LENGTH) {
    throw new Error(
      `Regex input text length ${text.length} exceeds maximum ${MAX_REGEX_TEXT_LENGTH}`,
    );
  }

  const stack: GroupFrame[] = [];
  const state: {
    inCharClass: boolean;
    lastAtom: RegexAtom | null;
    repeatQuantifiers: number;
  } = {
    inCharClass: false,
    lastAtom: null,
    repeatQuantifiers: 0,
  };

  const recordBranchStart = (token: string): void => {
    const top = stack[stack.length - 1];
    if (top && top.currentBranchFirst === null) {
      top.currentBranchFirst = token;
    }
  };

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];

    if (state.inCharClass) {
      if (ch === "\\") {
        i++;
      } else if (ch === "]") {
        state.inCharClass = false;
      }
      continue;
    }

    if (ch === "\\") {
      const next = pattern[i + 1];
      if (!next) {
        throw new Error("Invalid trailing escape in regex pattern");
      }
      if ((next >= "1" && next <= "9") || next === "k") {
        throw new Error("Unsafe regex: backreferences are not permitted");
      }
      const isWildcardEscape = "dDwWsSbB".includes(next);
      recordBranchStart(isWildcardEscape ? "*" : `lit:${next}`);
      state.lastAtom = { kind: "atom" };
      i++;
      continue;
    }

    if (ch === "[") {
      recordBranchStart("*");
      state.inCharClass = true;
      state.lastAtom = { kind: "atom" };
      continue;
    }

    if (ch === "(") {
      recordBranchStart("*");
      const rest = pattern.slice(i + 1);
      const isLookaround = rest.startsWith("?=") ||
        rest.startsWith("?!") ||
        rest.startsWith("?<=") ||
        rest.startsWith("?<!");
      const namedGroupMatch = !isLookaround ? /^\?<[^>=!]+>/.exec(rest) : null;
      if (rest.startsWith("?<=") || rest.startsWith("?<!")) {
        i += 3;
      } else if (
        rest.startsWith("?:") ||
        rest.startsWith("?=") ||
        rest.startsWith("?!")
      ) {
        i += 2;
      } else if (namedGroupMatch) {
        i += namedGroupMatch[0].length;
      }
      stack.push({
        hasQuantifier: false,
        hasAlternation: false,
        isLookaround,
        branchFirstChars: [],
        currentBranchFirst: null,
      });
      state.lastAtom = null;
      continue;
    }

    if (ch === "|") {
      const top = stack[stack.length - 1];
      if (top) {
        top.hasAlternation = true;
        top.branchFirstChars.push(top.currentBranchFirst ?? "*");
        top.currentBranchFirst = null;
      }
      state.lastAtom = null;
      continue;
    }

    if (ch === ")") {
      const group = stack.pop();
      if (!group) {
        throw new Error("Unbalanced ')' in regex pattern");
      }
      if (group.hasAlternation) {
        group.branchFirstChars.push(group.currentBranchFirst ?? "*");
      }
      if (group.isLookaround && group.hasQuantifier) {
        throw new Error(
          "Unsafe regex: quantifiers inside lookaround assertions are not permitted",
        );
      }
      if (group.hasQuantifier && stack.length > 0) {
        stack[stack.length - 1].hasQuantifier = true;
      }
      const overlappingBranches = group.hasAlternation &&
        (group.branchFirstChars.includes("*") ||
          new Set(group.branchFirstChars).size !==
            group.branchFirstChars.length);
      state.lastAtom = {
        kind: "group",
        hasQuantifier: group.hasQuantifier,
        hasAlternation: group.hasAlternation,
        overlappingBranches,
      };
      continue;
    }

    const braceMatch = ch === "{"
      ? /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(i))
      : null;

    if (ch === "*" || ch === "+" || ch === "?" || braceMatch !== null) {
      if (!state.lastAtom || state.lastAtom.kind === "quantifier") {
        throw new Error("Unsafe regex: invalid or stacked quantifier");
      }
      const isRepeated = braceMatch
        ? (() => {
          const min = Number(braceMatch[1]);
          const hasComma = braceMatch[2] !== undefined;
          const maxStr = braceMatch[3];
          const max = maxStr ? Number(maxStr) : (hasComma ? Infinity : min);
          if (min > 1000 || (Number.isFinite(max) && max > 1000)) {
            throw new Error(
              "Unsafe regex: repetition quantifier bound exceeds 1000",
            );
          }
          i += braceMatch[0].length - 1;
          return max > 1;
        })()
        : ch === "*" || ch === "+";

      if (pattern[i + 1] === "?") {
        i++;
      }

      if (state.lastAtom.kind === "group") {
        if (state.lastAtom.hasQuantifier) {
          throw new Error(
            "Unsafe regex: nested quantifiers risk catastrophic backtracking",
          );
        }
        if (isRepeated && state.lastAtom.overlappingBranches) {
          throw new Error(
            "Unsafe regex: quantified overlapping alternation risks catastrophic backtracking",
          );
        }
      }

      for (const frame of stack) {
        frame.hasQuantifier = true;
      }
      if (isRepeated) {
        state.repeatQuantifiers++;
        if (state.repeatQuantifiers > 10) {
          throw new Error("Unsafe regex: too many repetition quantifiers");
        }
      }
      state.lastAtom = { kind: "quantifier" };
      continue;
    }

    if (ch === "." || ch === "^" || ch === "$") {
      if (ch === ".") recordBranchStart("*");
      state.lastAtom = { kind: "atom" };
      continue;
    }

    recordBranchStart(`lit:${ch}`);
    state.lastAtom = { kind: "atom" };
  }
};

const isValidJsonEscape = (seq: string) =>
  seq === '\\"' ||
  seq === "\\\\" ||
  seq === "\\/" ||
  seq === "\\b" ||
  seq === "\\f" ||
  seq === "\\n" ||
  seq === "\\r" ||
  seq === "\\t" ||
  /^\\u[\da-fA-F]{4}$/.test(seq);

const repairJson = (text: string): string =>
  text.replace(
    /\\(?:u[\da-fA-F]{4}|.|$)/gs,
    (match) => isValidJsonEscape(match) ? match : "\\" + match,
  );

const maxJsonParseErrorPreviewLength = 200;

const formatJsonParseError = (text: string): Error => {
  const normalized = text.replace(/\s+/g, " ").trim();
  const preview = normalized.length > maxJsonParseErrorPreviewLength
    ? `${normalized.slice(0, maxJsonParseErrorPreviewLength)}...`
    : normalized;
  return normalized.startsWith("REQUEST_TIMEOUT:")
    ? new Error(
      `jsonParse failed on timed-out HTTP response (${preview}). Check res.status == 200 before calling jsonParse(res.body).`,
    )
    : new Error(
      `jsonParse failed — input is not valid JSON: "${preview}". If parsing an httpRequest response, check res.status == 200 before calling jsonParse(res.body).`,
    );
};

const safeJsonParse = (text: string): unknown => {
  if (text.length > MAX_STRING_LENGTH) {
    throw new Error(
      `jsonParse input exceeds maximum string length (${MAX_STRING_LENGTH})`,
    );
  }
  try {
    return JSON.parse(text);
  } catch {
    try {
      return JSON.parse(repairJson(text));
    } catch {
      throw formatJsonParseError(text);
    }
  }
};

export const jsonParse = op({
  input: z.object({ text: z.string() }),
  output: z.unknown(),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text }) => safeJsonParse(text),
});

export const tryJsonParse = op({
  input: z.object({ text: z.string() }),
  output: z.object({
    ok: z.boolean(),
    value: z.unknown(),
    error: z.string(),
  }),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text }) => {
    try {
      return { ok: true, value: safeJsonParse(text), error: "" };
    } catch (e) {
      return {
        ok: false,
        value: null,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  },
});

export const jsonStringify = op({
  input: z.object({ value: z.unknown() }),
  output: z.string(),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: async ({ value }) => {
    const out = JSON.stringify(value);
    if (out.length > MAX_STRING_LENGTH) {
      throw new Error(
        `jsonStringify result exceeds maximum string length (${MAX_STRING_LENGTH})`,
      );
    }
    return out;
  },
});

export const stringStringify = op({
  input: z.object({ value: z.unknown() }),
  output: z.object({ text: z.string() }),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: async ({ value }) => {
    const text = JSON.stringify(value);
    if (text.length > MAX_STRING_LENGTH) {
      throw new Error(
        `stringStringify result exceeds maximum string length (${MAX_STRING_LENGTH})`,
      );
    }
    return { text };
  },
});

export const stringConcat = op({
  input: z.object({ parts: z.array(z.string()) }),
  output: z.object({ result: z.string() }),
  tags: ["pure"],
  resources: { memoryBytes: 1024, runtimeMs: 1, diskBytes: 0 },
  run: async ({ parts }) => {
    const state = { total: 0 };
    for (let i = 0; i < parts.length; i++) {
      if (typeof parts[i] !== "string") {
        throw new TypeError(
          `stringConcat expects string parts, got ${typeof parts[
            i
          ]} at index ${i}`,
        );
      }
      state.total += parts[i].length;
      if (state.total > MAX_STRING_LENGTH) {
        throw new Error(
          `stringConcat result exceeds maximum string length (${MAX_STRING_LENGTH})`,
        );
      }
    }
    return { result: parts.join("") };
  },
});

export const stringIncludes = op({
  input: z.object({
    haystack: z.unknown().optional(),
    array: z.array(z.unknown()).optional(),
    text: z.string().optional(),
    value: z.unknown().optional(),
    s: z.string().optional(),
    needle: z.unknown().optional(),
    item: z.unknown().optional(),
    search: z.unknown().optional(),
    substring: z.string().optional(),
  }),
  output: z.object({ result: z.boolean() }),
  tags: ["pure"],
  resources: { memoryBytes: 1024, runtimeMs: 1, diskBytes: 0 },
  run: async (
    { haystack, array, text, value, s, needle, item, search, substring },
  ) => {
    const target = array ?? haystack ?? text ?? value ?? s ?? "";
    const targetNeedle = needle ?? item ?? search ?? substring;
    if (Array.isArray(target)) {
      return { result: target.includes(targetNeedle) };
    }
    return {
      result: String(target).includes(
        targetNeedle === undefined ? "" : String(targetNeedle),
      ),
    };
  },
});

export const arrayIncludes = op({
  input: z.object({
    array: z.array(z.unknown()),
    item: z.unknown(),
  }),
  output: z.boolean(),
  tags: ["pure"],
  resources: { memoryBytes: 1024, runtimeMs: 1, diskBytes: 0 },
  run: async ({ array, item }) => array.includes(item),
});

export const indexBy = op({
  input: z.object({
    array: z.array(z.unknown()),
    key: z.string(),
  }),
  output: z.record(z.string(), z.unknown()),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 2, diskBytes: 0 },
  run: async ({ array, key }) => {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      throw new Error(`Forbidden property access: '${key}'`);
    }
    if (array.length > MAX_ARRAY_LENGTH) {
      throw new Error(
        `Array length exceeds maximum allowed (${MAX_ARRAY_LENGTH})`,
      );
    }
    const out: Record<string, unknown> = {};
    for (const item of array) {
      if (item !== null && typeof item === "object" && !Array.isArray(item)) {
        const rec = item as Record<string, unknown>;
        if (Object.hasOwn(rec, key)) {
          const rawKey = rec[key];
          if (
            typeof rawKey === "string" ||
            typeof rawKey === "number" ||
            typeof rawKey === "boolean"
          ) {
            const k = String(rawKey);
            if (!FORBIDDEN_OBJECT_KEYS.has(k)) {
              defineSafeProp(out, k, item);
            }
          }
        }
      }
    }
    return out;
  },
});

export const stringReplace = op({
  input: z.object({
    haystack: z.string(),
    needle: z.string(),
    replacement: z.string(),
    all: z.boolean().optional(),
  }),
  output: z.object({ result: z.string(), count: z.number() }),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: async ({ haystack, needle, replacement, all }) => {
    if (needle === "") throw new Error("needle must not be empty");
    const count = haystack.split(needle).length - 1;
    const replaceAll = all ?? true;
    const applied = replaceAll ? count : Math.min(count, 1);
    const expectedLen = haystack.length +
      applied * (replacement.length - needle.length);
    if (expectedLen > MAX_STRING_LENGTH) {
      throw new Error(
        `stringReplace result exceeds maximum string length (${MAX_STRING_LENGTH})`,
      );
    }
    return {
      result: replaceAll
        ? haystack.replaceAll(needle, replacement)
        : haystack.replace(needle, replacement),
      count,
    };
  },
});

export const stringLower = op({
  input: z.object({ text: z.string() }),
  output: z.object({ result: z.string() }),
  tags: ["pure"],
  resources: { memoryBytes: 1024, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text }) => ({ result: text.toLowerCase() }),
});

export const urlEncode = op({
  input: z.object({ text: z.string() }),
  output: z.object({ encoded: z.string() }),
  tags: ["pure"],
  resources: { memoryBytes: 1024, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text }) => {
    const encoded = encodeURIComponent(text);
    if (encoded.length > MAX_STRING_LENGTH) {
      throw new Error(
        `urlEncode result exceeds maximum string length (${MAX_STRING_LENGTH})`,
      );
    }
    return { encoded };
  },
});

export const base64urlEncode = op({
  input: z.object({ text: z.string() }),
  output: z.object({ encoded: z.string() }),
  tags: ["pure"],
  resources: { memoryBytes: 2048, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text }) => {
    if (text.length > MAX_STRING_LENGTH) {
      throw new Error(
        `base64urlEncode input exceeds maximum string length (${MAX_STRING_LENGTH})`,
      );
    }
    const bytes = new TextEncoder().encode(text);
    return { encoded: bytesToBase64Url(bytes) };
  },
});

export const base64urlDecode = op({
  input: z.object({ encoded: z.string() }),
  output: z.object({ text: z.string() }),
  tags: ["pure"],
  resources: { memoryBytes: 2048, runtimeMs: 1, diskBytes: 0 },
  run: async ({ encoded }) => {
    if (encoded.length > MAX_STRING_LENGTH) {
      throw new Error(
        `base64urlDecode input exceeds maximum string length (${MAX_STRING_LENGTH})`,
      );
    }
    const bytes = base64UrlToBytes(encoded);
    return { text: new TextDecoder().decode(bytes) };
  },
});

export const pick = op({
  input: z.object({ obj: z.record(z.string(), z.unknown()), keys: z.array(z.string()) }),
  output: z.object({
    obj: z.record(z.string(), z.unknown()),
    result: z.record(z.string(), z.unknown()),
  }),
  tags: ["pure"],
  resources: { memoryBytes: 1024, runtimeMs: 1, diskBytes: 0 },
  run: async ({ obj, keys }) => {
    const picked: Record<string, unknown> = {};
    for (const k of keys) {
      if (FORBIDDEN_OBJECT_KEYS.has(k)) {
        throw new Error(`Forbidden property access: '${k}'`);
      }
      if (Object.hasOwn(obj, k)) {
        defineSafeProp(picked, k, obj[k]);
      }
    }
    return { obj: picked, result: picked };
  },
});

export const arrayAppend = op({
  input: z.object({ array: z.array(z.unknown()), element: z.unknown() }),
  output: z.object({ array: z.array(z.unknown()) }),
  tags: ["pure"],
  resources: { memoryBytes: 1024, runtimeMs: 1, diskBytes: 0 },
  run: async ({ array, element }) => {
    if (array.length + 1 > MAX_ARRAY_LENGTH) {
      throw new Error(
        `Array length exceeds maximum allowed (${MAX_ARRAY_LENGTH})`,
      );
    }
    return { array: [...array, element] };
  },
});

export const merge = op({
  input: z.object({
    a: z.record(z.string(), z.unknown()),
    b: z.record(z.string(), z.unknown()),
  }),
  output: z.object({ result: z.record(z.string(), z.unknown()) }),
  tags: ["pure"],
  resources: { memoryBytes: 2048, runtimeMs: 1, diskBytes: 0 },
  run: async ({ a, b }) => {
    const merged: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(a)) {
      if (!FORBIDDEN_OBJECT_KEYS.has(k)) defineSafeProp(merged, k, v);
    }
    for (const [k, v] of Object.entries(b)) {
      if (!FORBIDDEN_OBJECT_KEYS.has(k)) defineSafeProp(merged, k, v);
    }
    return { result: merged };
  },
});

const sanitizeRegexFlags = (
  flags: string | undefined,
  allowGlobal: boolean,
): string => {
  if (!flags) return allowGlobal ? "g" : "";
  const allowed = allowGlobal ? /^[gims]*$/ : /^[ims]*$/;
  if (!allowed.test(flags)) {
    throw new Error(
      `Unsupported regex flags '${flags}' (allowed: ${
        allowGlobal ? "g, i, m, s" : "i, m, s"
      })`,
    );
  }
  return [...new Set(flags.split(""))].join("");
};

const encodeBase64Binary = (bytes: Uint8Array): string => {
  const chunkSize = 8192;
  const chunkCount = Math.ceil(bytes.length / chunkSize);
  const chunks = Array.from(
    { length: chunkCount },
    (_, idx) =>
      String.fromCharCode(
        ...bytes.subarray(idx * chunkSize, (idx + 1) * chunkSize),
      ),
  );
  return btoa(chunks.join(""));
};

const decodeBase64Binary = (encoded: string): Uint8Array => {
  const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
};

export const sha256 = op({
  input: z.object({
    data: z.string(),
    encoding: z.enum(["base64url", "hex"]).optional(),
  }),
  output: z.object({ hash: z.string() }),
  tags: ["pure"],
  resources: { memoryBytes: 1024, runtimeMs: 5, diskBytes: 0 },
  run: async ({ data, encoding }) => {
    const digest = await sha256Bytes(data);
    return {
      hash: encoding === "hex" ? toHex(digest) : bytesToBase64Url(digest),
    };
  },
});

export const base64Encode = op({
  input: z.object({ text: z.string() }),
  output: z.object({ encoded: z.string() }),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text }) => ({
    encoded: encodeBase64Binary(new TextEncoder().encode(text)),
  }),
});

export const base64Decode = op({
  input: z.object({ encoded: z.string() }),
  output: z.object({ ok: z.boolean(), text: z.string(), error: z.string() }),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: async ({ encoded }) => {
    try {
      const bytes = decodeBase64Binary(encoded);
      return {
        ok: true,
        text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        error: "",
      };
    } catch (e) {
      return {
        ok: false,
        text: "",
        error: e instanceof Error ? e.message : String(e),
      };
    }
  },
});

export const base64DecodedSize = op({
  input: z.object({ encoded: z.string() }),
  output: z.object({ ok: z.boolean(), bytes: z.number(), error: z.string() }),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: async ({ encoded }) => {
    try {
      const bytes = decodeBase64Binary(encoded);
      return { ok: true, bytes: bytes.length, error: "" };
    } catch (e) {
      return {
        ok: false,
        bytes: 0,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  },
});

export const dateIso = op({
  input: z.object({ ms: z.number() }),
  output: z.object({ ok: z.boolean(), iso: z.string(), error: z.string() }),
  tags: ["pure"],
  resources: { memoryBytes: 256, runtimeMs: 1, diskBytes: 0 },
  run: async ({ ms }) => {
    const date = new Date(ms);
    if (!Number.isFinite(ms) || Number.isNaN(date.getTime())) {
      return { ok: false, iso: "", error: `Invalid timestamp: ${ms}` };
    }
    return { ok: true, iso: date.toISOString(), error: "" };
  },
});

export const parseUrl = op({
  input: z.object({ url: z.string() }),
  output: z.object({
    ok: z.boolean(),
    protocol: z.string(),
    hostname: z.string(),
    port: z.string(),
    username: z.string(),
    password: z.string(),
    pathname: z.string(),
    search: z.string(),
    href: z.string(),
    error: z.string(),
  }),
  tags: ["pure"],
  resources: { memoryBytes: 1024, runtimeMs: 1, diskBytes: 0 },
  run: async ({ url }) => {
    try {
      const u = new URL(url);
      return {
        ok: true,
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port,
        username: u.username,
        password: u.password,
        pathname: u.pathname,
        search: u.search,
        href: u.href,
        error: "",
      };
    } catch (e) {
      return {
        ok: false,
        protocol: "",
        hostname: "",
        port: "",
        username: "",
        password: "",
        pathname: "",
        search: "",
        href: "",
        error: e instanceof Error ? e.message : String(e),
      };
    }
  },
});

export const parseNumber = op({
  input: z.object({
    text: z.string(),
    radix: z.number().int().min(2).max(36).optional(),
  }),
  output: z.object({ ok: z.boolean(), value: z.number() }),
  tags: ["pure"],
  resources: { memoryBytes: 128, runtimeMs: 0, diskBytes: 0 },
  run: async ({ text, radix }) => {
    const trimmed = text.trim();
    if (trimmed.length === 0) return { ok: false, value: 0 };
    if (radix !== undefined) {
      const digits = "0123456789abcdefghijklmnopqrstuvwxyz".slice(0, radix);
      const body = trimmed.startsWith("-") || trimmed.startsWith("+")
        ? trimmed.slice(1)
        : trimmed;
      if (
        body.length === 0 ||
        !body.toLowerCase().split("").every((ch) => digits.includes(ch))
      ) {
        return { ok: false, value: 0 };
      }
      const n = Number.parseInt(trimmed, radix);
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, value: 0 };
    }
    const n = Number(trimmed);
    return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, value: 0 };
  },
});

export const mathFloor = op({
  input: z.object({ value: z.number() }),
  output: z.number(),
  tags: ["pure"],
  resources: { memoryBytes: 64, runtimeMs: 0, diskBytes: 0 },
  run: async ({ value }) => Math.floor(value),
});

export const mathCeil = op({
  input: z.object({ value: z.number() }),
  output: z.number(),
  tags: ["pure"],
  resources: { memoryBytes: 64, runtimeMs: 0, diskBytes: 0 },
  run: async ({ value }) => Math.ceil(value),
});

export const mathRound = op({
  input: z.object({ value: z.number() }),
  output: z.number(),
  tags: ["pure"],
  resources: { memoryBytes: 64, runtimeMs: 0, diskBytes: 0 },
  run: async ({ value }) => Math.round(value),
});

export const mathAbs = op({
  input: z.object({ value: z.number() }),
  output: z.number(),
  tags: ["pure"],
  resources: { memoryBytes: 64, runtimeMs: 0, diskBytes: 0 },
  run: async ({ value }) => Math.abs(value),
});

export const mathMin = op({
  input: z.object({ a: z.number(), b: z.number() }),
  output: z.number(),
  tags: ["pure"],
  resources: { memoryBytes: 64, runtimeMs: 0, diskBytes: 0 },
  run: async ({ a, b }) => Math.min(a, b),
});

export const mathMax = op({
  input: z.object({ a: z.number(), b: z.number() }),
  output: z.number(),
  tags: ["pure"],
  resources: { memoryBytes: 64, runtimeMs: 0, diskBytes: 0 },
  run: async ({ a, b }) => Math.max(a, b),
});

export const objectEntries = op({
  input: z.object({ obj: z.record(z.string(), z.unknown()) }),
  output: z.array(z.tuple([z.string(), z.unknown()])),
  tags: ["pure"],
  resources: { memoryBytes: 2048, runtimeMs: 1, diskBytes: 0 },
  run: async ({ obj }) =>
    Object.entries(obj).filter(([k]) => !FORBIDDEN_OBJECT_KEYS.has(k)),
});

export const assert = op({
  input: z.object({ condition: z.boolean(), message: z.string().optional() }),
  output: z.object({ ok: z.literal(true) }),
  tags: ["pure"],
  resources: { memoryBytes: 256, runtimeMs: 1, diskBytes: 0 },
  run: async ({ condition, message }) => {
    if (!condition) throw new Error(message ?? "assertion failed");
    return { ok: true as const };
  },
});

export const stringRegex = op({
  input: z.object({
    text: z.string(),
    pattern: z.string(),
    flags: z.string().optional(),
  }),
  output: z.object({ match: z.boolean(), groups: z.array(z.string()) }),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text, pattern, flags }) => {
    validateSafeRegex(pattern, text);
    const safeFlags = sanitizeRegexFlags(flags, false);
    const match = new RegExp(pattern, safeFlags).exec(text);
    return match
      ? { match: true, groups: [...match].slice(1).map((g) => g ?? "") }
      : { match: false, groups: [] };
  },
});

export const stringRegexReplace = op({
  input: z.object({
    text: z.string(),
    pattern: z.string(),
    replacement: z.string(),
    flags: z.string().optional(),
  }),
  output: z.object({ result: z.string() }),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text, pattern, replacement, flags }) => {
    validateSafeRegex(pattern, text);
    const safeFlags = sanitizeRegexFlags(flags, true);
    const result = text.replace(new RegExp(pattern, safeFlags), replacement);
    if (result.length > MAX_STRING_LENGTH) {
      throw new Error(
        `stringRegexReplace result exceeds maximum string length (${MAX_STRING_LENGTH})`,
      );
    }
    return { result };
  },
});

export const stringSplit = op({
  input: z.object({
    text: z.string().optional(),
    haystack: z.string().optional(),
    delimiter: z.string(),
  }),
  output: z.object({ parts: z.array(z.string()) }),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text, haystack, delimiter }) => {
    const src = text ?? haystack ?? "";
    if (delimiter === "" && src.length > MAX_ARRAY_LENGTH) {
      throw new Error(
        `stringSplit result exceeds maximum array length (${MAX_ARRAY_LENGTH})`,
      );
    }
    const parts = src.split(delimiter);
    if (parts.length > MAX_ARRAY_LENGTH) {
      throw new Error(
        `stringSplit result exceeds maximum array length (${MAX_ARRAY_LENGTH})`,
      );
    }
    return { parts };
  },
});

export const stringSlice = op({
  input: z.object({
    text: z.unknown().optional(),
    haystack: z.string().optional(),
    array: z.array(z.unknown()).optional(),
    value: z.unknown().optional(),
    start: z.number(),
    end: z.number().optional(),
  }),
  output: z.unknown(),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text, haystack, array, value, start, end }) => {
    const target = array ?? text ?? haystack ?? value ?? "";
    if (Array.isArray(target)) {
      return end !== undefined ? target.slice(start, end) : target.slice(start);
    }
    const s = String(target);
    return end !== undefined ? s.slice(start, end) : s.slice(start);
  },
});

export const objectKeys = op({
  input: z.object({
    obj: z.unknown().optional(),
    value: z.unknown().optional(),
  }),
  output: z.array(z.string()),
  tags: ["pure"],
  resources: { memoryBytes: 1024, runtimeMs: 1, diskBytes: 0 },
  run: async ({ obj, value }) => {
    const target = obj ?? value;
    return target && typeof target === "object" && !Array.isArray(target)
      ? Object.keys(target as Record<string, unknown>).filter((k) =>
        !FORBIDDEN_OBJECT_KEYS.has(k)
      )
      : [];
  },
});

export const typeOf = op({
  input: z.object({ value: z.unknown() }),
  output: z.string(),
  tags: ["pure"],
  resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
  run: async ({ value }) =>
    value === null ? "null" : Array.isArray(value) ? "array" : typeof value,
});

export const doc = op({
  input: z.object({
    target: z.unknown().optional(),
    text: z.string(),
  }),
  output: z.object({}),
  tags: ["pure"],
  resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
  run: async () => ({}),
});

export const buildMultipartBody = op({
  input: z.object({
    fields: z.record(z.string(), z.string()).optional(),
    files: z.array(
      z.object({
        name: z.string(),
        filename: z.string(),
        content: z.string(),
        contentType: z.string(),
      }),
    ).optional(),
  }),
  output: z.object({ body: z.string(), boundary: z.string() }),
  tags: ["pure"],
  resources: { memoryBytes: 65536, runtimeMs: 5, diskBytes: 0 },
  run: async ({ fields, files }) => {
    const boundary = randomBoundary();
    const parts: string[] = [];
    const lenState = { total: 0 };
    const pushPart = (part: string): void => {
      lenState.total += part.length;
      if (lenState.total > MAX_STRING_LENGTH) {
        throw new Error(
          `buildMultipartBody exceeds maximum string length (${MAX_STRING_LENGTH})`,
        );
      }
      parts.push(part);
    };
    if (fields) {
      for (const [name, value] of Object.entries(fields)) {
        const safeName = sanitizeMultipartParam(name);
        pushPart(
          `--${boundary}\r\nContent-Disposition: form-data; name="${safeName}"\r\n\r\n${value}\r\n`,
        );
      }
    }
    if (files) {
      for (const file of files) {
        const safeName = sanitizeMultipartParam(file.name);
        const safeFilename = sanitizeMultipartParam(file.filename);
        const safeContentType = sanitizeMultipartParam(file.contentType);
        pushPart(
          `--${boundary}\r\nContent-Disposition: form-data; name="${safeName}"; filename="${safeFilename}"\r\nContent-Type: ${safeContentType}\r\n\r\n${file.content}\r\n`,
        );
      }
    }
    pushPart(`--${boundary}--\r\n`);
    return { body: parts.join(""), boundary };
  },
});

export const len = op({
  input: z.object({ value: z.unknown() }),
  output: z.object({ length: z.number() }),
  tags: ["pure"],
  resources: { memoryBytes: 0, runtimeMs: 0, diskBytes: 0 },
  run: async ({ value }) => ({
    length: Array.isArray(value) || typeof value === "string"
      ? value.length
      : 0,
  }),
});

export const toString = op({
  input: z.object({ value: z.unknown() }),
  output: z.string(),
  tags: ["pure"],
  resources: { memoryBytes: 256, runtimeMs: 0, diskBytes: 0 },
  run: async ({ value }) => {
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") {
      return String(value);
    }
    if (value === null || value === undefined) return "";
    throw new TypeError(
      `toString expects a primitive value (string, number, boolean, null, undefined), got ${
        Array.isArray(value) ? "array" : typeof value
      }. Use jsonStringify(...) to serialize objects or arrays.`,
    );
  },
});

export const stringUpper = op({
  input: z.object({ text: z.string() }),
  output: z.string(),
  tags: ["pure"],
  resources: { memoryBytes: 1024, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text }) => text.toUpperCase(),
});

export const stringTrim = op({
  input: z.object({ text: z.string() }),
  output: z.string(),
  tags: ["pure"],
  resources: { memoryBytes: 1024, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text }) => text.trim(),
});

export const stringStartsWith = op({
  input: z.object({ text: z.string(), prefix: z.string() }),
  output: z.boolean(),
  tags: ["pure"],
  resources: { memoryBytes: 256, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text, prefix }) => text.startsWith(prefix),
});

export const stringEndsWith = op({
  input: z.object({ text: z.string(), suffix: z.string() }),
  output: z.boolean(),
  tags: ["pure"],
  resources: { memoryBytes: 256, runtimeMs: 1, diskBytes: 0 },
  run: async ({ text, suffix }) => text.endsWith(suffix),
});

export const arrayJoin = op({
  input: z.object({
    array: z.array(z.unknown()),
    delimiter: z.string().optional(),
  }),
  output: z.string(),
  tags: ["pure"],
  resources: { memoryBytes: 2048, runtimeMs: 1, diskBytes: 0 },
  run: async ({ array, delimiter }) => {
    if (array.length > MAX_ARRAY_LENGTH) {
      throw new Error(
        `arrayJoin input exceeds maximum array length (${MAX_ARRAY_LENGTH})`,
      );
    }
    const delim = delimiter ?? ",";
    const lenState = { total: 0 };
    const strs = array.map((el, idx) => {
      const s = (() => {
        if (typeof el === "string") return el;
        if (typeof el === "number" || typeof el === "boolean") {
          return String(el);
        }
        if (el === null || el === undefined) return "";
        throw new TypeError(
          `arrayJoin expects primitive elements, got ${typeof el}`,
        );
      })();
      lenState.total += s.length + (idx > 0 ? delim.length : 0);
      if (lenState.total > MAX_STRING_LENGTH) {
        throw new Error(
          `arrayJoin result exceeds maximum string length (${MAX_STRING_LENGTH})`,
        );
      }
      return s;
    });
    return strs.join(delim);
  },
});

export const arrayConcat = op({
  input: z.object({ parts: z.array(z.array(z.unknown())) }),
  output: z.array(z.unknown()),
  tags: ["pure"],
  resources: { memoryBytes: 2048, runtimeMs: 1, diskBytes: 0 },
  run: async ({ parts }) => {
    const out: unknown[] = [];
    for (let i = 0; i < parts.length; i++) {
      const segment = parts[i];
      if (!Array.isArray(segment)) {
        throw new TypeError(
          `arrayConcat expects array segments, got ${typeof segment} at index ${i}`,
        );
      }
      if (out.length + segment.length > MAX_ARRAY_LENGTH) {
        throw new Error(
          `arrayConcat result exceeds maximum array length (${MAX_ARRAY_LENGTH})`,
        );
      }
      for (let j = 0; j < segment.length; j++) {
        out.push(segment[j]);
      }
    }
    return out;
  },
});

export const objectValues = op({
  input: z.object({ obj: z.unknown() }),
  output: z.array(z.unknown()),
  tags: ["pure"],
  resources: { memoryBytes: 2048, runtimeMs: 1, diskBytes: 0 },
  run: ({ obj }) => {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      return Promise.resolve([]);
    }
    const rec = obj as Record<string, unknown>;
    return Promise.resolve(
      Object.entries(rec)
        .filter(([k]) => !FORBIDDEN_OBJECT_KEYS.has(k))
        .map(([, v]) => v),
    );
  },
});

export const objectFromEntries = op({
  input: z.object({ entries: z.array(z.unknown()) }),
  output: z.record(z.string(), z.unknown()),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: ({ entries }) => {
    if (entries.length > MAX_ARRAY_LENGTH) {
      return Promise.reject(
        new Error(
          `objectFromEntries input exceeds maximum array length (${MAX_ARRAY_LENGTH})`,
        ),
      );
    }
    const out: Record<string, unknown> = {};
    for (const pair of entries) {
      if (!Array.isArray(pair) || pair.length < 2) {
        return Promise.reject(
          new TypeError("objectFromEntries expects [key, value] pairs"),
        );
      }
      const key = String(pair[0]);
      if (FORBIDDEN_OBJECT_KEYS.has(key)) continue;
      defineSafeProp(out, key, pair[1]);
    }
    return Promise.resolve(out);
  },
});

export const arrayReverse = op({
  input: z.object({ array: z.array(z.unknown()) }),
  output: z.array(z.unknown()),
  tags: ["pure"],
  resources: { memoryBytes: 2048, runtimeMs: 1, diskBytes: 0 },
  run: ({ array }) => {
    if (array.length > MAX_ARRAY_LENGTH) {
      return Promise.reject(
        new Error(
          `arrayReverse input exceeds maximum array length (${MAX_ARRAY_LENGTH})`,
        ),
      );
    }
    return Promise.resolve([...array].reverse());
  },
});

const compareSortKeys = (a: unknown, b: unknown): number => {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (Array.isArray(a) && Array.isArray(b)) {
    const minLen = Math.min(a.length, b.length);
    for (let i = 0; i < minLen; i++) {
      const cmp = compareSortKeys(a[i], b[i]);
      if (cmp !== 0) return cmp;
    }
    return a.length - b.length;
  }
  if (typeof a === "number" && typeof b === "number") {
    if (Number.isNaN(a) && Number.isNaN(b)) return 0;
    if (Number.isNaN(a)) return 1;
    if (Number.isNaN(b)) return -1;
    return a - b;
  }
  if (typeof a === "boolean" && typeof b === "boolean") {
    return (a ? 1 : 0) - (b ? 1 : 0);
  }
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
};

export const arraySortBy = op({
  input: z.object({
    items: z.array(z.unknown()),
    keys: z.array(z.unknown()),
  }),
  output: z.array(z.unknown()),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 2, diskBytes: 0 },
  run: ({ items, keys }) => {
    if (items.length > MAX_ARRAY_LENGTH) {
      return Promise.reject(
        new Error(
          `arraySortBy input exceeds maximum array length (${MAX_ARRAY_LENGTH})`,
        ),
      );
    }
    if (items.length !== keys.length) {
      return Promise.reject(
        new Error(
          `arraySortBy expects items and keys of equal length, got ${items.length} and ${keys.length}`,
        ),
      );
    }
    const indices = items.map((_, i) => i);
    indices.sort((i, j) => compareSortKeys(keys[i], keys[j]) || i - j);
    return Promise.resolve(indices.map((i) => items[i]));
  },
});

export const range = op({
  input: z.object({
    start: z.number().optional(),
    end: z.number().optional(),
  }),
  output: z.array(z.number()),
  tags: ["pure"],
  resources: { memoryBytes: 4096, runtimeMs: 1, diskBytes: 0 },
  run: ({ start, end }) => {
    const from = end === undefined ? 0 : (start ?? 0);
    const to = end === undefined ? (start ?? 0) : end;
    if (!Number.isInteger(from) || !Number.isInteger(to)) {
      return Promise.reject(
        new RangeError(`range expects integer bounds, got (${from}, ${to})`),
      );
    }
    const count = to - from;
    if (count <= 0) return Promise.resolve([]);
    if (count > MAX_ARRAY_LENGTH) {
      return Promise.reject(
        new RangeError(
          `range length (${count}) exceeds maximum allowed (${MAX_ARRAY_LENGTH})`,
        ),
      );
    }
    return Promise.resolve(Array.from({ length: count }, (_, i) => from + i));
  },
});

export const mathPow = op({
  input: z.object({ a: z.number(), b: z.number() }),
  output: z.number(),
  tags: ["pure"],
  resources: { memoryBytes: 128, runtimeMs: 0, diskBytes: 0 },
  run: ({ a, b }) => Promise.resolve(Math.pow(a, b)),
});
