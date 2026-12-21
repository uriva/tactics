import { z } from "zod/v4";
import { op } from "../op.ts";
import type { DagOp } from "../types.ts";
import * as pure from "../ops/pure.ts";

export type OpEntry = {
  readonly staticFields: ReadonlySet<string>;
  readonly unaryField: string | null;
  readonly resolveStaticParams?: (
    params: Record<string, unknown>,
  ) => Record<string, unknown>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly create: (staticParams: Record<string, unknown>) => DagOp<any, any>;
};

const direct = (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dagOp: DagOp<any, any>,
  unaryField: string | null = null,
): OpEntry => ({
  staticFields: new Set(),
  unaryField,
  create: () => dagOp,
});

const PURE_RESOURCES = { memoryBytes: 64, runtimeMs: 1, diskBytes: 0 };

// Pure math helpers for 3D ship navigation & ballistics
const mathSqrt = op({
  input: z.object({ value: z.number() }),
  output: z.number(),
  tags: ["pure"],
  resources: PURE_RESOURCES,
  run: async ({ value }) => Math.sqrt(Math.max(0, value)),
});

const mathSin = op({
  input: z.object({ value: z.number() }),
  output: z.number(),
  tags: ["pure"],
  resources: PURE_RESOURCES,
  run: async ({ value }) => Math.sin(value),
});

const mathCos = op({
  input: z.object({ value: z.number() }),
  output: z.number(),
  tags: ["pure"],
  resources: PURE_RESOURCES,
  run: async ({ value }) => Math.cos(value),
});

const mathAtan2 = op({
  input: z.object({ y: z.number(), x: z.number() }),
  output: z.number(),
  tags: ["pure"],
  resources: PURE_RESOURCES,
  run: async ({ y, x }) => Math.atan2(y, x),
});

const mathClamp = op({
  input: z.object({ value: z.number(), min: z.number(), max: z.number() }),
  output: z.number(),
  tags: ["pure"],
  resources: PURE_RESOURCES,
  run: async ({ value, min, max }) => Math.max(min, Math.min(max, value)),
});

export const builtinRegistry: ReadonlyMap<string, OpEntry> = new Map<
  string,
  OpEntry
>([
  // Core pure SafeScript ops (zero network I/O, zero secrets)
  ["jsonParse", direct(pure.jsonParse, "text")],
  ["parseJson", direct(pure.jsonParse, "text")],
  ["tryJsonParse", direct(pure.tryJsonParse, "text")],
  ["jsonStringify", direct(pure.jsonStringify, "value")],
  ["stringStringify", direct(pure.stringStringify, "value")],
  ["len", direct(pure.len, "value")],
  ["length", direct(pure.len, "value")],
  ["objectKeys", direct(pure.objectKeys, "obj")],
  ["keys", direct(pure.objectKeys, "obj")],
  ["objectValues", direct(pure.objectValues, "obj")],
  ["values", direct(pure.objectValues, "obj")],
  ["objectEntries", direct(pure.objectEntries, "obj")],
  ["entries", direct(pure.objectEntries, "obj")],
  ["objectFromEntries", direct(pure.objectFromEntries, "entries")],
  ["fromEntries", direct(pure.objectFromEntries, "entries")],
  ["typeOf", direct(pure.typeOf, "value")],
  ["typeof", direct(pure.typeOf, "value")],
  ["stringConcat", direct(pure.stringConcat, "parts")],
  ["stringIncludes", direct(pure.stringIncludes)],
  ["stringReplace", direct(pure.stringReplace)],
  ["stringRegex", direct(pure.stringRegex)],
  ["stringRegexReplace", direct(pure.stringRegexReplace)],
  ["stringSplit", direct(pure.stringSplit)],
  ["split", direct(pure.stringSplit)],
  ["stringSlice", direct(pure.stringSlice)],
  ["slice", direct(pure.stringSlice)],
  ["stringLower", direct(pure.stringLower, "text")],
  ["stringUpper", direct(pure.stringUpper, "text")],
  ["stringTrim", direct(pure.stringTrim, "text")],
  ["trim", direct(pure.stringTrim, "text")],
  ["stringStartsWith", direct(pure.stringStartsWith)],
  ["stringEndsWith", direct(pure.stringEndsWith)],
  ["toString", direct(pure.toString, "value")],
  ["pick", direct(pure.pick)],
  ["arrayAppend", direct(pure.arrayAppend)],
  ["arrayIncludes", direct(pure.arrayIncludes)],
  ["indexBy", direct(pure.indexBy)],
  ["arrayConcat", direct(pure.arrayConcat, "parts")],
  ["arrayReverse", direct(pure.arrayReverse, "array")],
  ["reverse", direct(pure.arrayReverse, "array")],
  ["arraySortBy", direct(pure.arraySortBy)],
  ["range", direct(pure.range, "start")],
  ["arrayJoin", direct(pure.arrayJoin, "array")],
  ["join", direct(pure.arrayJoin, "array")],
  ["assert", direct(pure.assert, "condition")],
  ["doc", direct(pure.doc)],
  ["merge", direct(pure.merge)],
  ["parseNumber", direct(pure.parseNumber, "text")],
  ["mathFloor", direct(pure.mathFloor, "value")],
  ["mathCeil", direct(pure.mathCeil, "value")],
  ["mathRound", direct(pure.mathRound, "value")],
  ["mathAbs", direct(pure.mathAbs, "value")],
  ["mathMin", direct(pure.mathMin)],
  ["mathMax", direct(pure.mathMax)],
  ["mathPow", direct(pure.mathPow)],
  // Ship navigation & guidance math ops
  ["mathSqrt", direct(mathSqrt, "value")],
  ["mathSin", direct(mathSin, "value")],
  ["mathCos", direct(mathCos, "value")],
  ["mathAtan2", direct(mathAtan2)],
  ["mathClamp", direct(mathClamp)],
]);

export const builtinUnaryFields: ReadonlyMap<string, string> = new Map(
  [...builtinRegistry.entries()]
    .filter(([, entry]) => entry.unaryField !== null)
    .map(([name, entry]) => [name, entry.unaryField!]),
);
