import type { Token, TokenKind } from "./lexer.ts";
import type {
  BinaryOp,
  DefaultValue,
  FnDef,
  ImportDecl,
  Param,
  Program,
  Statement,
  TypeExpr,
  Value,
} from "./ast.ts";

export type UserFnMeta = {
  readonly names: readonly string[];
  readonly hasDefaults: boolean;
};

const MAX_TOKENS = 200_000;
const MAX_PARSE_DEPTH = 256;

const RESERVED_IDENTIFIERS: ReadonlySet<string> = new Set([
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "enum",
  "export",
  "extends",
  "finally",
  "for",
  "implements",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "package",
  "private",
  "protected",
  "public",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "try",
  "var",
  "void",
  "while",
  "with",
  "yield",
  "await",
  "async",
  "eval",
  "arguments",
  "def",
  "del",
  "elif",
  "except",
  "exec",
  "global",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "and",
  "pass",
  "raise",
  "True",
  "False",
  "None",
  "ExecutionContext",
  "globalThis",
  "Deno",
  "window",
  "Bun",
  "Function",
  "Proxy",
  "Reflect",
]);

export const validateUserIdentifier = (
  name: string,
  role: string,
  loc?: { readonly line: number; readonly col: number },
  allowCompilerInternal = false,
): void => {
  const at = loc ? ` at ${loc.line}:${loc.col}` : "";
  if (
    allowCompilerInternal &&
    (name === "__ret" || /^__lambda_\d+$/.test(name) ||
      /^__void_\d+$/.test(name))
  ) {
    return;
  }
  if (name.startsWith("_") && !(name === "_" && role === "parameter")) {
    throw new Error(
      `Invalid ${role} '${name}'${at}: identifiers starting with '_' are reserved`,
    );
  }
  if (name.includes("$")) {
    throw new Error(
      `Invalid ${role} '${name}'${at}: identifiers containing '$' are only permitted as object keys or property names`,
    );
  }
  if (RESERVED_IDENTIFIERS.has(name)) {
    throw new Error(
      `Invalid ${role} '${name}'${at}: '${name}' is a reserved identifier`,
    );
  }
};

type ParserState = {
  readonly tokens: readonly Token[];
  readonly unaryFields: ReadonlyMap<string, string>;
  readonly userFns: ReadonlyMap<string, UserFnMeta>;
  readonly typeAliases: Map<string, TypeExpr>;
  // Top-level pure value bindings (`name = expr`), evaluated in topological
  // order so declarations are order-independent. Function parameters shadow
  // bindings of the same name.
  consts: Map<string, Value>;
  // Names that refer to runtime values inside the current fn body — params
  // and assignments. Tracked so `localName(args)` can be parsed as a Dag
  // application (`dag_call` with a reference fn) instead of a builtin op.
  // Populated and reset per FnDef.
  params: Set<string>;
  locals: Set<string>;
  localLambdaFns: Map<string, UserFnMeta>;
  capturedOuterLocals: Set<string>;
  allowLambdaCapture: boolean;
  currentCaptures: Set<string> | null;
  lambdaCaptures: Map<string, readonly string[]>;
  pos: number;
  depth: number;
  lambdas: FnDef[];
  lambdaCounter: number;
};

const withDepth = <T>(s: ParserState, fn: () => T): T => {
  s.depth++;
  if (s.depth > MAX_PARSE_DEPTH) {
    const tok = s.tokens[s.pos];
    throw new Error(
      `Maximum nesting depth (${MAX_PARSE_DEPTH}) exceeded${
        tok ? ` at ${tok.line}:${tok.col}` : ""
      }`,
    );
  }
  try {
    return fn();
  } finally {
    s.depth--;
  }
};

const peek = (s: ParserState): Token => s.tokens[s.pos];

const advance = (s: ParserState): Token => {
  const tok = s.tokens[s.pos];
  s.pos++;
  return tok;
};

const isIdentLike = (kind: TokenKind): boolean =>
  kind === "ident" || kind === "from" || kind === "as" || kind === "perms" ||
  kind === "hash";

const expectIdent = (s: ParserState): Token => {
  const tok = peek(s);
  if (!isIdentLike(tok.kind)) {
    throw new Error(
      `Expected 'ident' but got '${tok.kind}' ("${tok.value}") at ${tok.line}:${tok.col}. Check syntax reference: safescript/safescript-language-reference.`,
    );
  }
  return advance(s);
};

const expect = (s: ParserState, kind: TokenKind): Token => {
  const tok = advance(s);
  if (tok.kind !== kind) {
    throw new Error(
      `Expected '${kind}' but got '${tok.kind}' ("${tok.value}") at ${tok.line}:${tok.col}. Check syntax reference: safescript/safescript-language-reference.`,
    );
  }
  return tok;
};

// --- Types ---

const parseType = (s: ParserState): TypeExpr =>
  withDepth(s, () => {
    const tok = peek(s);
    let base: TypeExpr;
    if (tok.kind === "{") {
      advance(s);
      const fields: Array<{ name: string; type: TypeExpr }> = [];
      while (peek(s).kind !== "}") {
        if (fields.length > 0) expect(s, ",");
        const name = expectFieldName(s);
        expect(s, ":");
        const type = parseType(s);
        fields.push({ name, type });
      }
      expect(s, "}");
      base = { kind: "object", fields };
    } else if (
      tok.kind === "ident" &&
      (tok.value === "string" || tok.value === "number" ||
        tok.value === "boolean")
    ) {
      advance(s);
      base = { kind: "primitive", name: tok.value };
    } else if (
      tok.kind === "ident" &&
      (tok.value === "any" || tok.value === "unknown")
    ) {
      advance(s);
      base = { kind: "primitive", name: "inferred" };
    } else if (tok.kind === "ident" && s.typeAliases.has(tok.value)) {
      advance(s);
      base = s.typeAliases.get(tok.value)!;
    } else if (tok.kind === "ident" && tok.value === "object") {
      throw new Error(
        `Type 'object' is not supported at ${tok.line}:${tok.col}. In Safescript, type annotations are optional — omit the type annotation (Safescript will infer it automatically) or specify explicit object fields like '{ fieldName: string }'.`,
      );
    } else {
      throw new Error(
        `Expected type at ${tok.line}:${tok.col}, got '${tok.kind}' ("${tok.value}")`,
      );
    }
    while (peek(s).kind === "[") {
      advance(s);
      expect(s, "]");
      base = { kind: "array", element: base };
    }
    return base;
  });

const parseLiteralValue = (s: ParserState): DefaultValue => {
  const tok = peek(s);
  if (tok.kind === "string") {
    advance(s);
    return { kind: "string", value: tok.value };
  }
  if (tok.kind === "number") {
    advance(s);
    return { kind: "number", value: Number(tok.value) };
  }
  if (tok.kind === "true") {
    advance(s);
    return { kind: "boolean", value: true };
  }
  if (tok.kind === "false") {
    advance(s);
    return { kind: "boolean", value: false };
  }
  if (tok.kind === "null") {
    advance(s);
    return { kind: "null", value: null };
  }
  if (tok.kind === "undefined") {
    advance(s);
    return { kind: "undefined", value: undefined };
  }
  throw new Error(
    `Expected literal default value at ${tok.line}:${tok.col}, got '${tok.kind}'`,
  );
};

const resolveConstExpr = (
  name: string,
  rawConsts: ReadonlyMap<string, Value>,
  resolved: Map<string, Value>,
  visiting: Set<string>,
  externalConsts?: ReadonlyMap<string, Value>,
): Value => {
  const cached = resolved.get(name);
  if (cached !== undefined) return cached;
  if (visiting.has(name)) {
    throw new Error(`Circular top-level binding detected involving '${name}'`);
  }
  const raw = rawConsts.get(name);
  if (raw === undefined) {
    throw new Error(`Unknown constant '${name}'`);
  }
  visiting.add(name);
  const inlineValue = (v: Value): Value => {
    switch (v.kind) {
      case "string":
      case "number":
      case "boolean":
      case "null":
      case "undefined":
        return v;
      case "reference":
        if (rawConsts.has(v.name)) {
          return resolveConstExpr(
            v.name,
            rawConsts,
            resolved,
            visiting,
            externalConsts,
          );
        }
        if (externalConsts?.has(v.name)) {
          return externalConsts.get(v.name)!;
        }
        throw new Error(
          `Top-level binding '${name}' must be a pure constant expression (cannot reference '${v.name}')`,
        );
      case "array":
        return { kind: "array", elements: v.elements.map(inlineValue) };
      case "object":
        return {
          kind: "object",
          fields: v.fields.map((f) => ({
            key: f.key,
            value: inlineValue(f.value),
          })),
        };
      case "dot_access":
        return { ...v, base: inlineValue(v.base) };
      case "index_access":
        return {
          ...v,
          base: inlineValue(v.base),
          index: inlineValue(v.index),
        };
      case "unary_op":
        return { kind: "unary_op", op: v.op, operand: inlineValue(v.operand) };
      case "binary_op":
        return {
          kind: "binary_op",
          op: v.op,
          left: inlineValue(v.left),
          right: inlineValue(v.right),
        };
      case "ternary":
        return {
          kind: "ternary",
          condition: inlineValue(v.condition),
          then: inlineValue(v.then),
          else: inlineValue(v.else),
        };
      default:
        throw new Error(
          `Top-level binding '${name}' must be a pure constant expression (no calls or lambdas)`,
        );
    }
  };
  const result = inlineValue(raw);
  visiting.delete(name);
  resolved.set(name, result);
  return result;
};

type ParsedParams = {
  readonly params: readonly Param[];
  readonly prologue: readonly Statement[];
  readonly boundNames: readonly string[];
};

const parseDestructureBindings = (
  s: ParserState,
  base: Value,
  checkAssignGuards: boolean,
): { readonly stmts: readonly Statement[]; readonly names: readonly string[] } => {
  const stmts: Statement[] = [];
  const names: string[] = [];
  const bind = (tok: Token, value: Value) => {
    validateUserIdentifier(tok.value, "variable", tok);
    if (checkAssignGuards) {
      if (s.params.has(tok.value)) {
        throw new Error(
          `Cannot reassign parameter '${tok.value}' at ${tok.line}:${tok.col}`,
        );
      }
      if (s.capturedOuterLocals.has(tok.value)) {
        throw new Error(
          `Cannot reassign outer variable '${tok.value}' inside lambda at ${tok.line}:${tok.col}`,
        );
      }
    }
    stmts.push({ kind: "assignment", name: tok.value, value });
    names.push(tok.value);
  };

  if (peek(s).kind === "[") {
    advance(s);
    let idx = 0;
    while (peek(s).kind !== "]") {
      if (peek(s).kind === ",") {
        advance(s);
        idx++;
        continue;
      }
      const elemTok = expectIdent(s);
      if (elemTok.value !== "_") {
        bind(elemTok, {
          kind: "index_access",
          base,
          index: { kind: "number", value: idx },
        });
      }
      idx++;
      if (peek(s).kind === ",") {
        advance(s);
      } else {
        break;
      }
    }
    expect(s, "]");
    return { stmts, names };
  }

  expect(s, "{");
  while (peek(s).kind !== "}") {
    const keyTok = peek(s);
    const field = keyTok.kind === "string"
      ? advance(s).value
      : expectFieldName(s);
    let bindTok = keyTok;
    if (peek(s).kind === ":") {
      advance(s);
      bindTok = expectIdent(s);
    }
    if (bindTok.value !== "_") {
      bind(bindTok, { kind: "dot_access", base, field });
    }
    if (peek(s).kind === ",") {
      advance(s);
    } else {
      break;
    }
  }
  expect(s, "}");
  return { stmts, names };
};

const parseParams = (s: ParserState): ParsedParams => {
  expect(s, "(");
  const params: Param[] = [];
  const prologue: Statement[] = [];
  const boundNames: string[] = [];
  const seen = new Set<string>();
  while (peek(s).kind !== ")") {
    if (params.length > 0) expect(s, ",");
    if (peek(s).kind === ")") break;
    if (peek(s).kind === "[" || peek(s).kind === "{") {
      const synthName = `dparam${params.length}`;
      const { stmts, names } = parseDestructureBindings(
        s,
        { kind: "reference", name: synthName },
        false,
      );
      for (const n of names) {
        if (seen.has(n)) {
          throw new Error(`Duplicate destructured parameter '${n}'`);
        }
        seen.add(n);
        boundNames.push(n);
      }
      prologue.push(...stmts);
      const type = peek(s).kind === ":"
        ? (advance(s), parseType(s))
        : { kind: "primitive" as const, name: "inferred" as const };
      params.push({ name: synthName, type });
      continue;
    }
    const nameTok = expectIdent(s);
    const name = nameTok.value;
    validateUserIdentifier(name, "parameter", nameTok);
    if (seen.has(name)) {
      throw new Error(
        `Duplicate parameter '${name}' at ${nameTok.line}:${nameTok.col}`,
      );
    }
    seen.add(name);
    const type = peek(s).kind === ":"
      ? (advance(s), parseType(s))
      : { kind: "primitive" as const, name: "inferred" as const };
    const defaultValue = peek(s).kind === "="
      ? (advance(s), parseLiteralValue(s))
      : undefined;
    params.push({ name, type, defaultValue });
  }
  expect(s, ")");
  return { params, prologue, boundNames };
};

// --- Expressions (precedence climbing) ---
// Precedence (low to high):
//   ternary: cond ? then : else
//   nullish coalescing: ??
//   logical OR: ||
//   logical AND: &&
//   comparison: == != < > <= >=
//   additive: + -
//   multiplicative: * / %
//   unary: - !
//   postfix: .field, (call)
//   primary: literals, references, arrays, objects

const parseExpr = (s: ParserState): Value =>
  withDepth(s, () => parseTernary(s));

const parseTernary = (s: ParserState): Value => {
  const condition = parseNullishCoalesce(s);
  if (peek(s).kind !== "?") return condition;
  advance(s);
  const then = parseExpr(s);
  expect(s, ":");
  const elseVal = parseExpr(s);
  return { kind: "ternary", condition, then, else: elseVal };
};

const parseNullishCoalesce = (s: ParserState): Value => {
  let left = parseLogicalOr(s);
  while (peek(s).kind === "??") {
    advance(s);
    const right = parseLogicalOr(s);
    left = { kind: "binary_op", op: "??", left, right };
  }
  return left;
};

const parseLogicalOr = (s: ParserState): Value => {
  let left = parseLogicalAnd(s);
  while (peek(s).kind === "||") {
    advance(s);
    const right = parseLogicalAnd(s);
    left = { kind: "binary_op", op: "||", left, right };
  }
  return left;
};

const parseLogicalAnd = (s: ParserState): Value => {
  let left = parseComparison(s);
  while (peek(s).kind === "&&") {
    advance(s);
    const right = parseComparison(s);
    left = { kind: "binary_op", op: "&&", left, right };
  }
  return left;
};

const comparisonOps: ReadonlySet<string> = new Set([
  "==",
  "!=",
  "<",
  ">",
  "<=",
  ">=",
]);

const parseComparison = (s: ParserState): Value => {
  let left = parseAdditive(s);
  while (comparisonOps.has(peek(s).kind)) {
    const op = advance(s).kind as BinaryOp;
    const right = parseAdditive(s);
    left = { kind: "binary_op", op, left, right };
  }
  return left;
};

const parseAdditive = (s: ParserState): Value => {
  let left = parseMultiplicative(s);
  while (peek(s).kind === "+" || peek(s).kind === "-") {
    const op = advance(s).kind as BinaryOp;
    const right = parseMultiplicative(s);
    left = { kind: "binary_op", op, left, right };
  }
  return left;
};

const parseMultiplicative = (s: ParserState): Value => {
  let left = parseUnary(s);
  while (peek(s).kind === "*" || peek(s).kind === "/" || peek(s).kind === "%") {
    const op = advance(s).kind as BinaryOp;
    const right = parseUnary(s);
    left = { kind: "binary_op", op, left, right };
  }
  return left;
};

const parseUnary = (s: ParserState): Value =>
  withDepth(s, () => {
    if (peek(s).kind === "-") {
      advance(s);
      const operand = parseUnary(s);
      return { kind: "unary_op", op: "-", operand };
    }
    if (peek(s).kind === "!") {
      advance(s);
      const operand = parseUnary(s);
      return { kind: "unary_op", op: "!", operand };
    }
    if (
      peek(s).kind === "ident" &&
      (peek(s).value === "typeof" || peek(s).value === "typeOf") &&
      s.tokens[s.pos + 1]?.kind !== "("
    ) {
      advance(s);
      const operand = parseUnary(s);
      return {
        kind: "call",
        op: "typeOf",
        args: [{ key: "value", value: operand }],
      };
    }
    return parsePostfix(s);
  });

const expectFieldName = (s: ParserState): string => {
  const tok = advance(s);
  if (
    tok.kind === "ident" || tok.kind === "hash" || tok.kind === "return" ||
    tok.kind === "true" || tok.kind === "false" || tok.kind === "null" ||
    tok.kind === "undefined" || tok.kind === "function" || tok.kind === "if" ||
    tok.kind === "else" ||
    tok.kind === "import" || tok.kind === "from" || tok.kind === "as" ||
    tok.kind === "perms" || tok.kind === "map" || tok.kind === "filter" ||
    tok.kind === "reduce"
  ) {
    return tok.value;
  }
  throw new Error(
    `Expected field name but got '${tok.kind}' ("${tok.value}") at ${tok.line}:${tok.col}`,
  );
};

const parseCallArgsList = (s: ParserState): Value[] => {
  const args: Value[] = [];
  if (peek(s).kind !== ")") {
    args.push(parseExpr(s));
    while (peek(s).kind === ",") {
      advance(s);
      if (peek(s).kind === ")") break;
      args.push(parseExpr(s));
    }
  }
  expect(s, ")");
  return args;
};

const parseMethodOrNamespaceCall = (
  s: ParserState,
  base: Value,
  field: string,
  line: number,
  col: number,
): Value => {
  advance(s); // consume '('
  if (
    base.kind === "reference" && base.name === "Object" && field === "keys"
  ) {
    const args = parseCallArgsList(s);
    if (args.length !== 1) {
      throw new Error(
        `Object.keys expects 1 argument, got ${args.length} at ${line}:${col}`,
      );
    }
    return {
      kind: "call",
      op: "objectKeys",
      args: [{ key: "obj", value: args[0] }],
    };
  }
  if (
    base.kind === "reference" && base.name === "Object" && field === "entries"
  ) {
    const args = parseCallArgsList(s);
    if (args.length !== 1) {
      throw new Error(
        `Object.entries expects 1 argument, got ${args.length} at ${line}:${col}`,
      );
    }
    return {
      kind: "call",
      op: "objectEntries",
      args: [{ key: "obj", value: args[0] }],
    };
  }
  if (
    base.kind === "reference" && base.name === "Object" && field === "values"
  ) {
    const args = parseCallArgsList(s);
    if (args.length !== 1) {
      throw new Error(
        `Object.values expects 1 argument, got ${args.length} at ${line}:${col}`,
      );
    }
    return {
      kind: "call",
      op: "objectValues",
      args: [{ key: "obj", value: args[0] }],
    };
  }
  if (
    base.kind === "reference" && base.name === "Object" &&
    field === "fromEntries"
  ) {
    const args = parseCallArgsList(s);
    if (args.length !== 1) {
      throw new Error(
        `Object.fromEntries expects 1 argument, got ${args.length} at ${line}:${col}`,
      );
    }
    return {
      kind: "call",
      op: "objectFromEntries",
      args: [{ key: "entries", value: args[0] }],
    };
  }
  if (
    base.kind === "reference" && base.name === "Array" && field === "isArray"
  ) {
    const args = parseCallArgsList(s);
    if (args.length !== 1) {
      throw new Error(
        `Array.isArray expects 1 argument, got ${args.length} at ${line}:${col}`,
      );
    }
    return {
      kind: "binary_op",
      op: "==",
      left: {
        kind: "call",
        op: "typeOf",
        args: [{ key: "value", value: args[0] }],
      },
      right: { kind: "string", value: "array" },
    };
  }
  if (base.kind === "reference" && base.name === "Math") {
    const unaryMath: Record<string, string> = {
      floor: "mathFloor",
      ceil: "mathCeil",
      round: "mathRound",
      abs: "mathAbs",
    };
    const binaryMath: Record<string, string> = {
      min: "mathMin",
      max: "mathMax",
      pow: "mathPow",
    };
    if (Object.hasOwn(unaryMath, field)) {
      const args = parseCallArgsList(s);
      if (args.length !== 1) {
        throw new Error(
          `Math.${field} expects 1 argument, got ${args.length} at ${line}:${col}`,
        );
      }
      return {
        kind: "call",
        op: unaryMath[field],
        args: [{ key: "value", value: args[0] }],
      };
    }
    if (Object.hasOwn(binaryMath, field)) {
      const args = parseCallArgsList(s);
      if (args.length !== 2) {
        throw new Error(
          `Math.${field} expects 2 arguments, got ${args.length} at ${line}:${col}`,
        );
      }
      return {
        kind: "call",
        op: binaryMath[field],
        args: [
          { key: "a", value: args[0] },
          { key: "b", value: args[1] },
        ],
      };
    }
  }
  if (base.kind === "reference" && base.name === "JSON") {
    if (field === "parse") {
      const args = parseCallArgsList(s);
      if (args.length < 1) {
        throw new Error(`JSON.parse expects 1 argument at ${line}:${col}`);
      }
      return {
        kind: "call",
        op: "jsonParse",
        args: [{ key: "text", value: args[0] }],
      };
    }
    if (field === "stringify") {
      const args = parseCallArgsList(s);
      if (args.length < 1) {
        throw new Error(`JSON.stringify expects 1 argument at ${line}:${col}`);
      }
      return {
        kind: "call",
        op: "jsonStringify",
        args: [{ key: "value", value: args[0] }],
      };
    }
  }
  if (field === "slice" || field === "substring") {
    const args = parseCallArgsList(s);
    const callArgs: Array<{ key: string; value: Value }> = [
      { key: "text", value: base },
      { key: "start", value: args[0] ?? { kind: "number", value: 0 } },
    ];
    if (args[1]) callArgs.push({ key: "end", value: args[1] });
    return { kind: "call", op: "stringSlice", args: callArgs };
  }
  if (field === "split") {
    const args = parseCallArgsList(s);
    return {
      kind: "dot_access",
      base: {
        kind: "call",
        op: "stringSplit",
        args: [
          { key: "text", value: base },
          { key: "delimiter", value: args[0] ?? { kind: "string", value: "" } },
        ],
      },
      field: "parts",
    };
  }
  if (field === "includes") {
    const args = parseCallArgsList(s);
    return {
      kind: "dot_access",
      base: {
        kind: "call",
        op: "stringIncludes",
        args: [
          { key: "haystack", value: base },
          { key: "needle", value: args[0] ?? { kind: "string", value: "" } },
        ],
      },
      field: "result",
    };
  }
  if (field === "toLowerCase") {
    parseCallArgsList(s);
    return {
      kind: "dot_access",
      base: {
        kind: "call",
        op: "stringLower",
        args: [{ key: "text", value: base }],
      },
      field: "result",
    };
  }
  if (field === "toUpperCase") {
    parseCallArgsList(s);
    return {
      kind: "call",
      op: "stringUpper",
      args: [{ key: "text", value: base }],
    };
  }
  if (field === "trim") {
    parseCallArgsList(s);
    return {
      kind: "call",
      op: "stringTrim",
      args: [{ key: "text", value: base }],
    };
  }
  if (field === "startsWith") {
    const args = parseCallArgsList(s);
    return {
      kind: "call",
      op: "stringStartsWith",
      args: [
        { key: "text", value: base },
        { key: "prefix", value: args[0] ?? { kind: "string", value: "" } },
      ],
    };
  }
  if (field === "endsWith") {
    const args = parseCallArgsList(s);
    return {
      kind: "call",
      op: "stringEndsWith",
      args: [
        { key: "text", value: base },
        { key: "suffix", value: args[0] ?? { kind: "string", value: "" } },
      ],
    };
  }
  if (field === "join") {
    const args = parseCallArgsList(s);
    const callArgs: Array<{ key: string; value: Value }> = [
      { key: "array", value: base },
    ];
    if (args[0]) callArgs.push({ key: "delimiter", value: args[0] });
    return { kind: "call", op: "arrayJoin", args: callArgs };
  }
  if (field === "reverse") {
    parseCallArgsList(s);
    return {
      kind: "call",
      op: "arrayReverse",
      args: [{ key: "array", value: base }],
    };
  }
  if (field === "replace" || field === "replaceAll") {
    const args = parseCallArgsList(s);
    return {
      kind: "dot_access",
      base: {
        kind: "call",
        op: "stringReplace",
        args: [
          { key: "haystack", value: base },
          { key: "needle", value: args[0] ?? { kind: "string", value: "" } },
          {
            key: "replacement",
            value: args[1] ?? { kind: "string", value: "" },
          },
          {
            key: "all",
            value: { kind: "boolean", value: field === "replaceAll" },
          },
        ],
      },
      field: "result",
    };
  }
  if (field === "map" || field === "filter") {
    throw new Error(
      `Method '.${field}(...)' is not supported at ${line}:${col}. In Safescript, use the top-level '${field}(fn, array)' form instead (e.g. ${field}((x) => ..., arr)). Check syntax reference: safescript/safescript-language-reference.`,
    );
  }
  if (field === "reduce") {
    throw new Error(
      `Method '.reduce(...)' is not supported at ${line}:${col}. In Safescript, use the top-level 'reduce(fn, initial, array)' form instead. Check syntax reference: safescript/safescript-language-reference.`,
    );
  }
  if (field === "indexOf") {
    throw new Error(
      `Method '.indexOf(...)' is not supported at ${line}:${col}. Use 'str.includes(needle)' (returns boolean directly; note 'stringIncludes(...)' returns { result: boolean }) or 'stringRegex(str, pattern)'. Check syntax reference: safescript/safescript-language-reference.`,
    );
  }
  throw new Error(
    `Method call '.${field}(...)' is not supported in Safescript at ${line}:${col}. Use built-in string/array syntax (such as str.includes(needle), str.toLowerCase(), str.slice(start, end), str.split(delim)) or top-level ops (keys(obj), slice(str, start, end), split(str, delim), stringIncludes({ haystack, needle }).result). Check syntax reference: safescript/safescript-language-reference.`,
  );
};

const parsePostfix = (s: ParserState): Value => {
  let base = parsePrimary(s);
  while (
    peek(s).kind === "." || peek(s).kind === "?." || peek(s).kind === "["
  ) {
    if (peek(s).kind === "?.") {
      advance(s);
      if (peek(s).kind === "[") {
        advance(s);
        const index = parseExpr(s);
        expect(s, "]");
        base = { kind: "index_access", base, index, optional: true };
      } else {
        const field = expectFieldName(s);
        base = { kind: "dot_access", base, field, optional: true };
      }
    } else if (peek(s).kind === ".") {
      const dotTok = advance(s);
      const field = expectFieldName(s);
      if (peek(s).kind === "(") {
        base = parseMethodOrNamespaceCall(
          s,
          base,
          field,
          dotTok.line,
          dotTok.col,
        );
      } else {
        base = { kind: "dot_access", base, field };
      }
    } else {
      advance(s);
      const index = parseExpr(s);
      expect(s, "]");
      base = { kind: "index_access", base, index };
    }
  }
  return base;
};

const recordLambdaCapture = (
  s: ParserState,
  name: string,
  line: number,
  col: number,
): void => {
  if (s.capturedOuterLocals.has(name) && !s.locals.has(name)) {
    if (!s.currentCaptures) {
      throw new Error(
        `Lambda function cannot capture outer variable '${name}' at ${line}:${col}. Inline the arrow function directly inside map/filter/reduce or pass '${name}' as an explicit parameter.`,
      );
    }
    s.currentCaptures.add(name);
  }
};

const parseObjectFields = (
  s: ParserState,
): ReadonlyArray<{ key: string; value: Value }> => {
  expect(s, "{");
  const fields: Array<{ key: string; value: Value }> = [];
  while (peek(s).kind !== "}") {
    if (fields.length > 0) {
      expect(s, ",");
      if (peek(s).kind === "}") break;
    }
    const keyTok = peek(s);
    const key = keyTok.kind === "string"
      ? advance(s).value
      : expectFieldName(s);
    if (key.startsWith("__arg")) {
      throw new Error(
        `Reserved key '${key}' is not permitted in object or call arguments at ${keyTok.line}:${keyTok.col}`,
      );
    }
    if (peek(s).kind === ":") {
      advance(s);
      fields.push({ key, value: parseExpr(s) });
    } else {
      validateUserIdentifier(key, "reference", keyTok);
      const constant = !s.locals.has(key) ? s.consts.get(key) : undefined;
      if (constant !== undefined) {
        fields.push({ key, value: constant });
      } else {
        recordLambdaCapture(s, key, keyTok.line, keyTok.col);
        fields.push({ key, value: { kind: "reference", name: key } });
      }
    }
  }
  expect(s, "}");
  return fields;
};

const parseObjectLiteral = (s: ParserState): Value => {
  expect(s, "{");
  const segments: Value[] = [];
  let currentFields: Array<{ key: string; value: Value }> = [];
  let hasSpread = false;

  const flushFields = () => {
    if (currentFields.length > 0) {
      segments.push({ kind: "object", fields: currentFields });
      currentFields = [];
    }
  };

  let first = true;
  while (peek(s).kind !== "}") {
    if (!first) expect(s, ",");
    first = false;
    if (peek(s).kind === "}") break;
    if (peek(s).kind === "...") {
      hasSpread = true;
      advance(s);
      flushFields();
      segments.push(parseExpr(s));
      continue;
    }
    if (peek(s).kind === "[") {
      hasSpread = true;
      advance(s);
      const keyExpr = parseExpr(s);
      expect(s, "]");
      expect(s, ":");
      const valExpr = parseExpr(s);
      flushFields();
      segments.push({
        kind: "call",
        op: "objectFromEntries",
        args: [{
          key: "entries",
          value: {
            kind: "array",
            elements: [{ kind: "array", elements: [keyExpr, valExpr] }],
          },
        }],
      });
      continue;
    }
    const keyTok = peek(s);
    const key = keyTok.kind === "string"
      ? advance(s).value
      : expectFieldName(s);
    if (key.startsWith("__arg")) {
      throw new Error(
        `Reserved key '${key}' is not permitted in object literals at ${keyTok.line}:${keyTok.col}`,
      );
    }
    if (peek(s).kind === ":") {
      advance(s);
      currentFields.push({ key, value: parseExpr(s) });
    } else {
      validateUserIdentifier(key, "reference", keyTok);
      const constant = !s.locals.has(key) ? s.consts.get(key) : undefined;
      if (constant !== undefined) {
        currentFields.push({ key, value: constant });
      } else {
        recordLambdaCapture(s, key, keyTok.line, keyTok.col);
        currentFields.push({ key, value: { kind: "reference", name: key } });
      }
    }
  }
  expect(s, "}");

  if (!hasSpread) {
    return { kind: "object", fields: currentFields };
  }
  flushFields();
  if (segments.length === 0) return { kind: "object", fields: [] };
  let acc: Value = segments[0].kind === "object" ? segments[0] : {
    kind: "dot_access",
    base: {
      kind: "call",
      op: "merge",
      args: [
        { key: "a", value: { kind: "object", fields: [] } },
        { key: "b", value: segments[0] },
      ],
    },
    field: "result",
  };
  for (let i = 1; i < segments.length; i++) {
    acc = {
      kind: "dot_access",
      base: {
        kind: "call",
        op: "merge",
        args: [
          { key: "a", value: acc },
          { key: "b", value: segments[i] },
        ],
      },
      field: "result",
    };
  }
  return acc;
};

const parseArrayLiteral = (s: ParserState): Value => {
  expect(s, "[");
  const segments: Value[] = [];
  let currentElements: Value[] = [];
  let hasSpread = false;

  const flushElements = () => {
    if (currentElements.length > 0) {
      segments.push({ kind: "array", elements: currentElements });
      currentElements = [];
    }
  };

  let first = true;
  while (peek(s).kind !== "]") {
    if (!first) expect(s, ",");
    first = false;
    if (peek(s).kind === "]") break;
    if (peek(s).kind === "...") {
      hasSpread = true;
      advance(s);
      flushElements();
      segments.push(parseExpr(s));
      continue;
    }
    currentElements.push(parseExpr(s));
  }
  expect(s, "]");

  if (!hasSpread) {
    return { kind: "array", elements: currentElements };
  }
  flushElements();
  return {
    kind: "call",
    op: "arrayConcat",
    args: [{ key: "parts", value: { kind: "array", elements: segments } }],
  };
};

const parseTemplateLiteral = (s: ParserState): Value => {
  const head = advance(s); // tmpl_head
  const parts: Value[] = [];
  if (head.value.length > 0) {
    parts.push({ kind: "string", value: head.value });
  }
  const coercePart = (expr: Value): Value =>
    expr.kind === "string"
      ? expr
      : { kind: "call", op: "toString", args: [{ key: "value", value: expr }] };

  parts.push(coercePart(parseExpr(s)));
  while (peek(s).kind === "tmpl_mid") {
    const mid = advance(s);
    if (mid.value.length > 0) {
      parts.push({ kind: "string", value: mid.value });
    }
    parts.push(coercePart(parseExpr(s)));
  }
  const tail = expect(s, "tmpl_tail");
  if (tail.value.length > 0) {
    parts.push({ kind: "string", value: tail.value });
  }
  if (parts.length === 0) return { kind: "string", value: "" };
  if (parts.length === 1 && parts[0].kind === "string") return parts[0];
  return {
    kind: "dot_access",
    base: {
      kind: "call",
      op: "stringConcat",
      args: [{ key: "parts", value: { kind: "array", elements: parts } }],
    },
    field: "result",
  };
};

const isSingleObjectArgClosedByParen = (s: ParserState): boolean => {
  let depth = 0;
  let idx = s.pos;
  while (idx < s.tokens.length) {
    const k = s.tokens[idx].kind;
    if (k === "{") depth++;
    else if (k === "}") {
      depth--;
      if (depth === 0) {
        return s.tokens[idx + 1]?.kind === ")";
      }
    } else if (k === "eof") {
      return false;
    }
    idx++;
  }
  return false;
};

const parseUserCallArgs = (
  s: ParserState,
  nameTok: Token,
  meta: UserFnMeta,
): Value => {
  const params = meta.names;
  // Zero args.
  if (peek(s).kind === ")") {
    advance(s);
    if (params.length !== 0) {
      throw new Error(
        `Function '${nameTok.value}' expects ${params.length} argument(s), got 0 at ${nameTok.line}:${nameTok.col}`,
      );
    }
    return { kind: "user_call", fn: nameTok.value, args: [] };
  }
  // Named args: fn({ key: value, ... }).
  // Must be the sole `{ ... }` argument before `)`, not contain `...` spread,
  // and when target param names are known, keys must match declared params
  // (so `renderTodo({ id: 1, text: "a" })` passes the object to `todo`!).
  if (peek(s).kind === "{" && isSingleObjectArgClosedByParen(s)) {
    const saved = s.pos;
    advance(s);
    const firstInner = peek(s);
    const secondInner = s.tokens[s.pos + 1];
    const looksLikeNamedArgs = firstInner.kind === "}" ||
      ((firstInner.kind === "ident" || firstInner.kind === "string") &&
        (secondInner?.kind === ":" || secondInner?.kind === "}" ||
          secondInner?.kind === ","));
    s.pos = saved;
    if (looksLikeNamedArgs) {
      const savedBeforeFields = s.pos;
      try {
        const args = parseObjectFields(s);
        const matchesParams = params.length === 0 ||
          (args.length === 0 && meta.hasDefaults) ||
          (args.length > 0 && args.every((a) => params.includes(a.key)));
        if (matchesParams) {
          expect(s, ")");
          return { kind: "user_call", fn: nameTok.value, args };
        }
        s.pos = savedBeforeFields;
      } catch {
        s.pos = savedBeforeFields;
      }
    }
  }
  // Positional args: fn(a, b, c). Bind to params by position.
  if (meta.hasDefaults) {
    throw new Error(
      `Function '${nameTok.value}' has default parameters and must be called with named arguments at ${nameTok.line}:${nameTok.col}`,
    );
  }
  const positional: Value[] = [parseExpr(s)];
  while (peek(s).kind === ",") {
    advance(s);
    if (peek(s).kind === ")") break;
    positional.push(parseExpr(s));
  }
  expect(s, ")");
  if (positional.length !== params.length) {
    throw new Error(
      `Function '${nameTok.value}' expects ${params.length} argument(s), got ${positional.length} at ${nameTok.line}:${nameTok.col}`,
    );
  }
  return {
    kind: "user_call",
    fn: nameTok.value,
    args: positional.map((value, i) => ({ key: params[i], value })),
  };
};

const parseNormalCallArgs = (
  s: ParserState,
): Array<{ key: string; value: Value }> => {
  const args: Array<{ key: string; value: Value }> = [];
  if (peek(s).kind !== ")") {
    const v = parseExpr(s);
    args.push({ key: "__arg0", value: v });
    let i = 1;
    while (peek(s).kind === ",") {
      advance(s);
      if (peek(s).kind === ")") break;
      const nextV = parseExpr(s);
      args.push({ key: `__arg${i}`, value: nextV });
      i++;
    }
  }
  expect(s, ")");
  return args;
};

const isArrowFunctionStart = (s: ParserState): boolean => {
  const tok = peek(s);
  if (isIdentLike(tok.kind) && s.tokens[s.pos + 1]?.kind === "=>") {
    return true;
  }
  if (tok.kind !== "(") return false;
  const savedPos = s.pos;
  try {
    parseParams(s);
    if (peek(s).kind === ":") {
      advance(s);
      parseType(s);
    }
    return peek(s).kind === "=>";
  } catch {
    return false;
  } finally {
    s.pos = savedPos;
  }
};

const parseLambda = (s: ParserState): Value => {
  const lambdaName = `__lambda_${s.lambdaCounter++}`;
  const outerParams = s.params;
  const outerLocals = s.locals;
  const outerLocalLambdaFns = s.localLambdaFns;
  const outerCaptured = s.capturedOuterLocals;
  const prevAllowCapture = s.allowLambdaCapture;
  const prevCurrentCaptures = s.currentCaptures;
  const myCaptures = new Set<string>();

  s.capturedOuterLocals = new Set([...outerCaptured, ...outerLocals]);
  // Only the immediate fn slot of map/filter/reduce sets allowLambdaCapture=true;
  // inside the lambda body, standalone nested lambdas default to false unless
  // themselves inside a nested map/filter/reduce.
  const canCapture = prevAllowCapture;
  s.allowLambdaCapture = canCapture;
  s.currentCaptures = canCapture ? myCaptures : null;

  let params: readonly Param[];
  let prologue: readonly Statement[] = [];
  let boundNames: readonly string[] = [];
  if (isIdentLike(peek(s).kind) && s.tokens[s.pos + 1]?.kind === "=>") {
    const paramTok = advance(s);
    const paramName = paramTok.value;
    validateUserIdentifier(paramName, "parameter", paramTok);
    params = [{
      name: paramName,
      type: { kind: "primitive" as const, name: "inferred" as const },
    }];
  } else {
    const parsed = parseParams(s);
    params = parsed.params;
    prologue = parsed.prologue;
    boundNames = parsed.boundNames;
  }
  const returnType = peek(s).kind === ":" ? (advance(s), parseType(s)) : null;
  expect(s, "=>");

  s.params = new Set(params.map((p) => p.name));
  s.locals = new Set([...params.map((p) => p.name), ...boundNames]);
  s.localLambdaFns = new Map();
  // Reset allowLambdaCapture inside body so standalone lambdas inside the body
  // do not capture unless they are themselves the fn arg of map/filter/reduce.
  s.allowLambdaCapture = false;
  const { body: parsedBody, returnValue } = peek(s).kind === "{"
    ? parseFnBody(s)
    : { body: [] as Statement[], returnValue: parseExpr(s) };
  const body: readonly Statement[] = prologue.length > 0
    ? [...prologue, ...parsedBody]
    : parsedBody;
  s.params = outerParams;
  s.locals = outerLocals;
  s.localLambdaFns = outerLocalLambdaFns;
  s.capturedOuterLocals = outerCaptured;
  s.allowLambdaCapture = prevAllowCapture;
  s.currentCaptures = prevCurrentCaptures;

  const capturedNames = [...myCaptures];
  // Propagate transitive captures to enclosing lambda if nested inside another lambda
  if (prevCurrentCaptures) {
    for (const cap of capturedNames) {
      if (!outerLocals.has(cap) && outerCaptured.has(cap)) {
        prevCurrentCaptures.add(cap);
      }
    }
  }

  const fullParams: readonly Param[] = capturedNames.length > 0
    ? [
      ...params,
      ...capturedNames.map((name) => ({
        name,
        type: { kind: "primitive" as const, name: "inferred" as const },
      })),
    ]
    : params;

  if (capturedNames.length > 0) {
    s.lambdaCaptures.set(lambdaName, capturedNames);
  }

  const fnDef: FnDef = {
    name: lambdaName,
    params: fullParams,
    body,
    returnValue,
    returnType,
  };
  s.lambdas.push(fnDef);
  return { kind: "reference", name: lambdaName };
};

const parseHofFnExpr = (
  s: ParserState,
): {
  fn: Value;
  captures?: ReadonlyArray<{ key: string; value: Value }>;
} => {
  const prevAllow = s.allowLambdaCapture;
  s.allowLambdaCapture = true;
  const fn = parseExpr(s);
  s.allowLambdaCapture = prevAllow;
  if (fn.kind === "reference") {
    const capNames = s.lambdaCaptures.get(fn.name);
    if (capNames && capNames.length > 0) {
      return {
        fn,
        captures: capNames.map((key) => ({
          key,
          value: { kind: "reference", name: key },
        })),
      };
    }
  }
  return { fn };
};

type TagAttrEntry =
  | { readonly kind: "attr"; readonly name: string; readonly value: Value }
  | { readonly kind: "spread"; readonly value: Value };

const combineObjectSegments = (segments: readonly Value[]): Value => {
  if (segments.length === 0) return { kind: "object", fields: [] };
  const initial: Value = segments[0].kind === "object" ? segments[0] : {
    kind: "dot_access",
    base: {
      kind: "call",
      op: "merge",
      args: [
        { key: "a", value: { kind: "object", fields: [] } },
        { key: "b", value: segments[0] },
      ],
    },
    field: "result",
  };
  return segments.slice(1).reduce<Value>(
    (acc, seg) => ({
      kind: "dot_access",
      base: {
        kind: "call",
        op: "merge",
        args: [
          { key: "a", value: acc },
          { key: "b", value: seg },
        ],
      },
      field: "result",
    }),
    initial,
  );
};

const isTagEventAttr = (name: string): boolean =>
  (name.length > 2 &&
    name.startsWith("on") &&
    name[2] >= "A" &&
    name[2] <= "Z") ||
  name.startsWith("on-");

const tagEventName = (name: string): string =>
  name.startsWith("on-")
    ? name.slice(3).toLowerCase()
    : name.slice(2).toLowerCase();

const parseTagAttrExpr = (s: ParserState, attrName: string): Value => {
  if (isTagEventAttr(attrName)) {
    if (isArrowFunctionStart(s)) {
      const tok = peek(s);
      throw new Error(
        `Inline arrow functions are not supported in UI tag event attribute '${attrName}' at ${tok.line}:${tok.col}. Define a named function (e.g. \`handle = (payload) => ...\`) and pass \`${attrName}={handle}\`.`,
      );
    }
    const tok = peek(s);
    if (
      tok.kind === "ident" &&
      s.tokens[s.pos + 1]?.kind === "}" &&
      !s.locals.has(tok.value) &&
      !s.capturedOuterLocals.has(tok.value)
    ) {
      advance(s);
      return { kind: "string", value: tok.value };
    }
  }
  return parseExpr(s);
};

const parseTagChildren = (s: ParserState): readonly Value[] => {
  const children: Value[] = [];
  while (
    peek(s).kind !== "tag_close_open" &&
    peek(s).kind !== "frag_close" &&
    peek(s).kind !== "eof"
  ) {
    const tok = peek(s);
    if (tok.kind === "tag_text") {
      advance(s);
      children.push({ kind: "string", value: tok.value });
    } else if (tok.kind === "tag_open") {
      children.push(parseTagElement(s));
    } else if (tok.kind === "frag_open") {
      children.push(parseTagFragment(s));
    } else if (tok.kind === "{") {
      advance(s);
      if (peek(s).kind === "}") {
        advance(s);
        continue;
      }
      const expr = parseExpr(s);
      expect(s, "}");
      children.push(expr);
    } else {
      throw new Error(
        `Unexpected token '${
          tok.value || tok.kind
        }' inside UI tag children at ${tok.line}:${tok.col}`,
      );
    }
  }
  return children;
};

const buildPropsValueFromEntries = (
  entries: readonly TagAttrEntry[],
  extraFields: ReadonlyArray<{ key: string; value: Value }> = [],
): Value => {
  const segments: Value[] = [];
  const pending: Array<{ key: string; value: Value }> = [];
  const flush = (): void => {
    if (pending.length > 0) {
      segments.push({ kind: "object", fields: [...pending] });
      pending.length = 0;
    }
  };
  entries.forEach((entry) => {
    if (entry.kind === "spread") {
      flush();
      segments.push(entry.value);
    } else {
      pending.push({ key: entry.name, value: entry.value });
    }
  });
  extraFields.forEach((f) => pending.push(f));
  if (segments.length === 0) {
    return { kind: "object", fields: pending };
  }
  flush();
  return combineObjectSegments(segments);
};

const parseTagFragment = (s: ParserState): Value =>
  withDepth(s, () => {
    expect(s, "frag_open");
    const children = parseTagChildren(s);
    expect(s, "frag_close");
    return { kind: "array", elements: children };
  });

const parseTagElement = (s: ParserState): Value =>
  withDepth(s, () => {
    const openTok = expect(s, "tag_open");
    const tagName = expect(s, "tag_ident").value;
    const entries: TagAttrEntry[] = [];

    while (
      peek(s).kind !== "tag_self_close" &&
      peek(s).kind !== "tag_end" &&
      peek(s).kind !== "eof"
    ) {
      if (peek(s).kind === "{") {
        advance(s);
        expect(s, "...");
        const spreadVal = parseExpr(s);
        expect(s, "}");
        entries.push({ kind: "spread", value: spreadVal });
        continue;
      }
      const attrName = expect(s, "tag_ident").value;
      if (peek(s).kind === "=") {
        advance(s);
        if (peek(s).kind === "string") {
          entries.push({
            kind: "attr",
            name: attrName,
            value: { kind: "string", value: advance(s).value },
          });
        } else if (peek(s).kind === "{") {
          advance(s);
          const expr = parseTagAttrExpr(s, attrName);
          expect(s, "}");
          entries.push({ kind: "attr", name: attrName, value: expr });
        } else {
          const bad = peek(s);
          throw new Error(
            `Expected string literal or '{...}' for UI tag attribute '${attrName}' at ${bad.line}:${bad.col}`,
          );
        }
      } else {
        entries.push({
          kind: "attr",
          name: attrName,
          value: { kind: "boolean", value: true },
        });
      }
    }

    const children: readonly Value[] = peek(s).kind === "tag_self_close"
      ? (advance(s), [])
      : (() => {
        expect(s, "tag_end");
        const ch = parseTagChildren(s);
        expect(s, "tag_close_open");
        const closeName = expect(s, "tag_ident").value;
        if (closeName !== tagName) {
          throw new Error(
            `Mismatched UI closing tag </${closeName}> for <${tagName}> opened at ${openTok.line}:${openTok.col}`,
          );
        }
        expect(s, "tag_end");
        return ch;
      })();

    if (tagName === "Fragment" && !s.userFns.has("Fragment")) {
      return { kind: "array", elements: children };
    }

    const isCapitalized = tagName[0] >= "A" && tagName[0] <= "Z";
    if (isCapitalized && s.userFns.has(tagName)) {
      const fnInfo = s.userFns.get(tagName)!;
      const childExtra = children.length > 0
        ? [{
          key: "children",
          value: { kind: "array" as const, elements: children },
        }]
        : [];
      const hasSpread = entries.some((e) => e.kind === "spread");
      const attrNames = new Set(
        entries
          .filter((e): e is Extract<TagAttrEntry, { kind: "attr" }> =>
            e.kind === "attr"
          )
          .map((e) => e.name),
      );
      if (
        hasSpread ||
        (fnInfo.names.length === 1 &&
          !attrNames.has(fnInfo.names[0]) &&
          !(children.length > 0 && fnInfo.names[0] === "children"))
      ) {
        const paramName = fnInfo.names[0] ?? "props";
        return {
          kind: "user_call",
          fn: tagName,
          args: [
            {
              key: paramName,
              value: buildPropsValueFromEntries(entries, childExtra),
            },
          ],
        };
      }
      const directArgs = [
        ...entries
          .filter((e): e is Extract<TagAttrEntry, { kind: "attr" }> =>
            e.kind === "attr"
          )
          .map((e) => ({ key: e.name, value: e.value })),
        ...childExtra,
      ];
      return { kind: "user_call", fn: tagName, args: directArgs };
    }

    const lowerTag = tagName.toLowerCase();
    const topFields: Array<{ key: string; value: Value }> = [
      { key: "tag", value: { kind: "string", value: lowerTag } },
    ];
    const onFields: Array<{ key: string; value: Value }> = [];
    const attrEntries: TagAttrEntry[] = [];

    entries.forEach((entry) => {
      if (entry.kind === "spread") {
        attrEntries.push(entry);
        return;
      }
      const { name, value } = entry;
      if (isTagEventAttr(name)) {
        onFields.push({ key: tagEventName(name), value });
      } else if (
        name === "columns" ||
        name === "rows" ||
        name === "props" ||
        name === "rawHtml"
      ) {
        topFields.push({ key: name, value });
      } else if (
        (name === "title" || name === "subtitle") &&
        (lowerTag === "card" || lowerTag === "page")
      ) {
        topFields.push({ key: name, value });
      } else if (
        (name === "label" || name === "value") &&
        lowerTag === "stat"
      ) {
        topFields.push({ key: name, value });
      } else if (
        (name === "html" || name === "content") &&
        (lowerTag === "raw_html" || lowerTag === "rawhtml" ||
          lowerTag === "html")
      ) {
        topFields.push({ key: name, value });
      } else {
        const normalizedAttr = name === "className"
          ? "class"
          : name === "htmlFor"
          ? "for"
          : name;
        attrEntries.push({ kind: "attr", name: normalizedAttr, value });
      }
    });

    if (attrEntries.length > 0) {
      topFields.push({
        key: "attrs",
        value: buildPropsValueFromEntries(attrEntries),
      });
    }
    if (onFields.length > 0) {
      topFields.push({
        key: "on",
        value: { kind: "object", fields: onFields },
      });
    }
    if (children.length > 0) {
      topFields.push({
        key: "children",
        value: { kind: "array", elements: children },
      });
    }
    return { kind: "object", fields: topFields };
  });

const rejectUnsupportedUnaryCall = (tok: Token): never => {
  if (tok.value === "for" || tok.value === "while") {
    throw new Error(
      `Safescript does not support '${tok.value}' loops at ${tok.line}:${tok.col}. Safescript has no loops — use map(fn, arr), filter(fn, arr), or reduce(fn, initial, arr) for iteration. Check syntax reference: safescript/safescript-language-reference.`,
    );
  }
  if (tok.value === "fetch") {
    throw new Error(
      `Safescript does not support 'fetch' at ${tok.line}:${tok.col}. Use the built-in 'httpRequest' op instead (e.g. httpRequest("https://...") or httpRequest({ url: "...", headers: { ... } })). Check syntax reference: safescript/safescript-language-reference.`,
    );
  }
  if (Object.hasOwn(BUILTIN_SIGNATURES, tok.value)) {
    throw new Error(
      `Op '${tok.value}' does not support unary call syntax at ${tok.line}:${tok.col}`,
    );
  }
  throw new Error(
    `Unknown op or function '${tok.value}' at ${tok.line}:${tok.col}. Check syntax reference: safescript/safescript-language-reference.`,
  );
};

const parsePrimary = (s: ParserState): Value => {
  if (isArrowFunctionStart(s)) {
    return parseLambda(s);
  }
  const tok = peek(s);
  if (tok.kind === "tag_open") {
    return parseTagElement(s);
  }
  if (tok.kind === "frag_open") {
    return parseTagFragment(s);
  }
  if (tok.kind === "string") {
    advance(s);
    return { kind: "string", value: tok.value };
  }
  if (tok.kind === "tmpl_head") {
    return parseTemplateLiteral(s);
  }
  if (tok.kind === "number") {
    advance(s);
    return { kind: "number", value: Number(tok.value) };
  }
  if (tok.kind === "true") {
    advance(s);
    return { kind: "boolean", value: true };
  }
  if (tok.kind === "false") {
    advance(s);
    return { kind: "boolean", value: false };
  }
  if (tok.kind === "null") {
    advance(s);
    return { kind: "null" };
  }
  if (tok.kind === "undefined") {
    advance(s);
    return { kind: "undefined" };
  }
  if (tok.kind === "[") {
    return parseArrayLiteral(s);
  }
  if (tok.kind === "{") {
    return parseObjectLiteral(s);
  }
  if (tok.kind === "(") {
    advance(s);
    const inner = parseExpr(s);
    expect(s, ")");
    return inner;
  }
  if (tok.kind === "map" || tok.kind === "filter") {
    advance(s);
    expect(s, "(");
    const { fn, captures } = parseHofFnExpr(s);
    expect(s, ",");
    const array = parseExpr(s);
    if (peek(s).kind === ",") advance(s);
    expect(s, ")");
    return captures ? { kind: tok.kind, fn, array, captures } : {
      kind: tok.kind,
      fn,
      array,
    };
  }
  if (tok.kind === "reduce") {
    advance(s);
    expect(s, "(");
    const { fn, captures } = parseHofFnExpr(s);
    expect(s, ",");
    const initial = parseExpr(s);
    expect(s, ",");
    const array = parseExpr(s);
    if (peek(s).kind === ",") advance(s);
    expect(s, ")");
    return captures
      ? { kind: "reduce", fn, initial, array, captures }
      : { kind: "reduce", fn, initial, array };
  }
  if (isIdentLike(tok.kind)) {
    advance(s);
    const constant = !s.locals.has(tok.value)
      ? s.consts.get(tok.value)
      : undefined;
    if (constant !== undefined) {
      return constant;
    }
    // Function call: either a user-declared function or a builtin op.
    if (peek(s).kind === "(") {
      // Higher-order array sugar: some/every/find/flatMap/sortBy(fn, array)
      if (
        (tok.value === "some" || tok.value === "every" ||
          tok.value === "find" || tok.value === "flatMap" ||
          tok.value === "sortBy") &&
        !s.userFns.has(tok.value) &&
        !s.locals.has(tok.value)
      ) {
        advance(s); // consume '('
        const { fn, captures } = parseHofFnExpr(s);
        expect(s, ",");
        const array = parseExpr(s);
        if (peek(s).kind === ",") advance(s);
        expect(s, ")");
        if (tok.value === "sortBy") {
          if (array.kind === "reference") {
            const keys: Value = captures
              ? { kind: "map", fn, array, captures }
              : { kind: "map", fn, array };
            return {
              kind: "call",
              op: "arraySortBy",
              args: [
                { key: "items", value: array },
                { key: "keys", value: keys },
              ],
            };
          }
          const sortLambda = `__lambda_${s.lambdaCounter++}`;
          const capList = captures ?? [];
          const capNames = new Set(capList.map((c) => c.key));
          const xsParam = (() => {
            if (!capNames.has("xs")) return "xs";
            let n = 0;
            while (capNames.has(`xs${n}`)) n++;
            return `xs${n}`;
          })();
          const xsRef: Value = { kind: "reference", name: xsParam };
          const forwardedCaptures = capList.length > 0
            ? capList.map((c) => ({
              key: c.key,
              value: { kind: "reference" as const, name: c.key },
            }))
            : undefined;
          const keys: Value = forwardedCaptures
            ? { kind: "map", fn, array: xsRef, captures: forwardedCaptures }
            : { kind: "map", fn, array: xsRef };
          s.lambdas.push({
            name: sortLambda,
            params: [
              { name: xsParam, type: { kind: "primitive", name: "inferred" } },
              ...capList.map((c) => ({
                name: c.key,
                type: { kind: "primitive" as const, name: "inferred" as const },
              })),
            ],
            body: [],
            returnValue: {
              kind: "call",
              op: "arraySortBy",
              args: [
                { key: "items", value: xsRef },
                { key: "keys", value: keys },
              ],
            },
            returnType: { kind: "primitive", name: "inferred" },
          });
          return {
            kind: "user_call",
            fn: sortLambda,
            args: [
              { key: xsParam, value: array },
              ...capList.map((c) => ({ key: c.key, value: c.value })),
            ],
          };
        }
        if (tok.value === "flatMap") {
          const mapped: Value = captures
            ? { kind: "map", fn, array, captures }
            : { kind: "map", fn, array };
          return {
            kind: "call",
            op: "arrayConcat",
            args: [{ key: "parts", value: mapped }],
          };
        }
        if (tok.value === "every") {
          const mapped: Value = captures
            ? { kind: "map", fn, array, captures }
            : { kind: "map", fn, array };
          const andLambda = `__lambda_${s.lambdaCounter++}`;
          s.lambdas.push({
            name: andLambda,
            params: [
              { name: "acc", type: { kind: "primitive", name: "boolean" } },
              { name: "el", type: { kind: "primitive", name: "inferred" } },
            ],
            body: [],
            returnValue: {
              kind: "ternary",
              condition: { kind: "reference", name: "acc" },
              then: {
                kind: "ternary",
                condition: { kind: "reference", name: "el" },
                then: { kind: "boolean", value: true },
                else: { kind: "boolean", value: false },
              },
              else: { kind: "boolean", value: false },
            },
            returnType: { kind: "primitive", name: "boolean" },
          });
          return {
            kind: "reduce",
            fn: { kind: "reference", name: andLambda },
            initial: { kind: "boolean", value: true },
            array: mapped,
          };
        }
        const filtered: Value = captures
          ? { kind: "filter", fn, array, captures }
          : { kind: "filter", fn, array };
        if (tok.value === "find") {
          return {
            kind: "index_access",
            base: filtered,
            index: { kind: "number", value: 0 },
          };
        }
        // some
        return {
          kind: "binary_op",
          op: ">",
          left: { kind: "dot_access", base: filtered, field: "length" },
          right: { kind: "number", value: 0 },
        };
      }
      // override(target, { key: replName, ... }) — special form, parsed
      // before generic call dispatch so the second arg's `{...}` is treated
      // as a replacement map of identifiers (not arbitrary value exprs).
      if (tok.value === "override") {
        advance(s); // consume '('
        const targetTok = expect(s, "ident");
        expect(s, ",");
        expect(s, "{");
        const replacements: Array<{ key: string; value: string }> = [];
        const seenKeys = new Set<string>();
        while (peek(s).kind !== "}") {
          if (replacements.length > 0) expect(s, ",");
          const keyTok = peek(s);
          const key = keyTok.kind === "string"
            ? advance(s).value
            : expectFieldName(s);
          if (seenKeys.has(key)) {
            throw new Error(
              `Duplicate replacement key '${key}' in override at ${keyTok.line}:${keyTok.col}`,
            );
          }
          seenKeys.add(key);
          expect(s, ":");
          const valTok = expect(s, "ident");
          if (!s.userFns.has(valTok.value)) {
            throw new Error(
              `override replacement '${valTok.value}' is not a user function at ${valTok.line}:${valTok.col}`,
            );
          }
          if (valTok.value === targetTok.value) {
            throw new Error(
              `override cannot self-reference target '${targetTok.value}' at ${valTok.line}:${valTok.col}`,
            );
          }
          replacements.push({ key, value: valTok.value });
        }
        expect(s, "}");
        expect(s, ")");
        if (replacements.length === 0) {
          throw new Error(
            `override requires at least one replacement at ${tok.line}:${tok.col}`,
          );
        }
        const overrideValue: Value = {
          kind: "override",
          target: targetTok.value,
          replacements,
        };
        // Direct invocation: override(...)(arg1: ..., arg2: ...). Reuse
        // user-call arg parsing against the target's params; the rewritten
        // Dag has the same param list as the original target.
        if (peek(s).kind === "(") {
          advance(s); // consume '('
          const targetParams = s.userFns.get(targetTok.value);
          if (targetParams) {
            const callValue = parseUserCallArgs(s, targetTok, targetParams);
            if (callValue.kind !== "user_call") {
              throw new Error(
                "internal: parseUserCallArgs returned non user_call",
              );
            }
            return {
              kind: "dag_call",
              fn: overrideValue,
              args: callValue.args,
            };
          }
          const callArgs = parseNormalCallArgs(s);
          return { kind: "dag_call", fn: overrideValue, args: callArgs };
        }
        return overrideValue;
      }
      advance(s);
      // Local-bound Dag or local arrow-function invocation takes lexical
      // precedence over top-level user functions when shadowed.
      if (s.locals.has(tok.value)) {
        const localMeta = s.localLambdaFns.get(tok.value);
        if (localMeta) {
          const callValue = parseUserCallArgs(s, tok, localMeta);
          if (callValue.kind !== "user_call") {
            throw new Error(
              "internal: parseUserCallArgs returned non user_call",
            );
          }
          return {
            kind: "dag_call",
            fn: { kind: "reference", name: tok.value },
            args: callValue.args,
          };
        }
        const args = peek(s).kind === ")"
          ? (advance(s), [])
          : peek(s).kind === "{"
          ? (() => {
            const a = parseObjectFields(s);
            expect(s, ")");
            return a;
          })()
          : (() => {
            throw new Error(
              `Local '${tok.value}' invocation requires named-args form '{k: v}' at ${tok.line}:${tok.col}`,
            );
          })();
        return {
          kind: "dag_call",
          fn: { kind: "reference", name: tok.value },
          args,
        };
      }
      const userMeta = s.userFns.get(tok.value);
      if (userMeta) {
        return parseUserCallArgs(s, tok, userMeta);
      }
      if (peek(s).kind === "{" && isSingleObjectArgClosedByParen(s)) {
        const saved = s.pos;
        advance(s);
        const firstInner = peek(s);
        const secondInner = s.tokens[s.pos + 1];
        const looksLikeNamedArgs = firstInner.kind === "}" ||
          ((firstInner.kind === "ident" || firstInner.kind === "string") &&
            (secondInner?.kind === ":" || secondInner?.kind === "}" ||
              secondInner?.kind === ","));
        s.pos = saved;
        if (looksLikeNamedArgs) {
          const savedBeforeFields = s.pos;
          let parsedFields:
            | ReadonlyArray<{ key: string; value: Value }>
            | null = null;
          try {
            parsedFields = parseObjectFields(s);
          } catch {
            s.pos = savedBeforeFields;
          }
          if (parsedFields !== null) {
            expect(s, ")");
            const args = parsedFields;
            if (
              (tok.value === "jsonStringify" ||
                tok.value === "stringStringify" ||
                tok.value === "typeOf" ||
                tok.value === "typeof" ||
                tok.value === "len") &&
              !(args.length === 1 && args[0].key === "value")
            ) {
              return {
                kind: "call",
                op: tok.value,
                args: [{
                  key: "value",
                  value: { kind: "object", fields: args },
                }],
              };
            }
            if (
              (tok.value === "objectKeys" || tok.value === "keys") &&
              !(args.length === 1 &&
                (args[0].key === "obj" || args[0].key === "value"))
            ) {
              return {
                kind: "call",
                op: tok.value,
                args: [{
                  key: "obj",
                  value: { kind: "object", fields: args },
                }],
              };
            }
            return { kind: "call", op: tok.value, args };
          }
        }
      }
      if (peek(s).kind === ")") {
        advance(s);
        return { kind: "call", op: tok.value, args: [] };
      }
      const posFieldNames = Object.hasOwn(BUILTIN_POSITIONAL_FIELDS, tok.value)
        ? BUILTIN_POSITIONAL_FIELDS[tok.value]
        : undefined;
      if (posFieldNames) {
        const posArgs = parseCallArgsList(s);
        const call: Value = {
          kind: "call",
          op: tok.value,
          args: posArgs.slice(0, posFieldNames.length).map((value, idx) => ({
            key: posFieldNames[idx],
            value,
          })),
        };
        if (tok.value === "split" || tok.value === "stringSplit") {
          return { kind: "dot_access", base: call, field: "parts" };
        }
        return call;
      }
      // unary call sugar: op(expr) → op({ field: expr })
      const fieldName = s.unaryFields.get(tok.value) ??
        rejectUnsupportedUnaryCall(tok);
      const value = parseExpr(s);
      expect(s, ")");
      return { kind: "call", op: tok.value, args: [{ key: fieldName, value }] };
    }
    if (
      !(
        (tok.value === "Object" || tok.value === "JSON" ||
          tok.value === "Math" || tok.value === "Array") &&
        peek(s).kind === "."
      )
    ) {
      validateUserIdentifier(tok.value, "reference", tok);
    }
    recordLambdaCapture(s, tok.value, tok.line, tok.col);
    return { kind: "reference", name: tok.value };
  }
  throw new Error(
    `Unexpected token '${tok.kind}' ("${tok.value}") at ${tok.line}:${tok.col}`,
  );
};

// --- Statements ---

const parseDestructureStatement = (s: ParserState): readonly Statement[] => {
  const tmpName = `__void_${s.lambdaCounter++}`;
  const { stmts, names } = parseDestructureBindings(
    s,
    { kind: "reference", name: tmpName },
    true,
  );
  expect(s, "=");
  const value = parseExpr(s);
  for (const n of names) s.locals.add(n);
  if (value.kind === "reference") {
    return stmts.map((st) =>
      st.kind === "assignment"
        ? {
          ...st,
          value: st.value.kind === "dot_access"
            ? { ...st.value, base: value }
            : st.value.kind === "index_access"
            ? { ...st.value, base: value }
            : st.value,
        }
        : st
    );
  }
  return [{ kind: "assignment", name: tmpName, value }, ...stmts];
};

const parseBlock = (s: ParserState): readonly Statement[] =>
  withDepth(s, () => {
    expect(s, "{");
    const stmts: Statement[] = [];
    while (peek(s).kind !== "}") {
      while (peek(s).kind === ";") advance(s);
      if (peek(s).kind === "}") break;
      if (peek(s).kind === "[" || peek(s).kind === "{") {
        stmts.push(...parseDestructureStatement(s));
        while (peek(s).kind === ";") advance(s);
        continue;
      }
      const stmt = parseStatement(s);
      if (stmt === null) break;
      stmts.push(stmt);
      while (peek(s).kind === ";") advance(s);
    }
    expect(s, "}");
    return stmts;
  });

const parseStatement = (s: ParserState): Statement | null => {
  const tok = peek(s);
  if (tok.kind === "return") {
    advance(s);
    const value = parseExpr(s);
    return { kind: "return", value };
  }
  if (tok.kind === "}" || tok.kind === "eof") {
    return null;
  }
  if (
    tok.kind === "ident" &&
    (tok.value === "let" ||
      tok.value === "var" ||
      tok.value === "const" ||
      tok.value === "function" ||
      tok.value === "async")
  ) {
    throw new Error(
      `Unexpected JavaScript/TypeScript keyword '${tok.value}' at ${tok.line}:${tok.col}. Safescript is NOT JavaScript. Assignments must be written without keywords (\`x = expr\`). Check syntax reference: safescript/safescript-language-reference.`,
    );
  }
  if (tok.kind === "ident" && (tok.value === "for" || tok.value === "while")) {
    throw new Error(
      `Safescript does not support '${tok.value}' loops at ${tok.line}:${tok.col}. Safescript has no loops — use map(fn, arr), filter(fn, arr), or reduce(fn, initial, arr) for iteration. Check syntax reference: safescript/safescript-language-reference.`,
    );
  }
  if (tok.kind === "if") {
    advance(s);
    const condition = parseExpr(s);
    const preLocals = new Set(s.locals);
    const preLocalLambdas = new Map(s.localLambdaFns);
    const then = parseBlock(s);
    const thenLocals = new Set(s.locals);
    const thenLocalLambdas = new Map(s.localLambdaFns);
    s.locals = new Set(preLocals);
    s.localLambdaFns = new Map(preLocalLambdas);
    const elseBody = peek(s).kind === "else"
      ? (
        advance(s), peek(s).kind === "if" ? [parseStatement(s)!] : parseBlock(s)
      )
      : null;
    const elseLocals = new Set(s.locals);
    const elseLocalLambdas = new Map(s.localLambdaFns);
    const blockAlwaysReturns = (stmts: readonly Statement[]): boolean =>
      stmts.some((st) =>
        st.kind === "return" ||
        (st.kind === "if_else" && st.else !== null &&
          blockAlwaysReturns(st.then) && blockAlwaysReturns(st.else))
      );
    const thenReturns = blockAlwaysReturns(then);
    const elseReturns = elseBody !== null && blockAlwaysReturns(elseBody);
    if (thenReturns && !elseReturns) {
      s.locals = elseLocals;
      s.localLambdaFns = elseLocalLambdas;
    } else if (!thenReturns && elseReturns) {
      s.locals = thenLocals;
      s.localLambdaFns = thenLocalLambdas;
    } else if (thenReturns && elseReturns) {
      s.locals = preLocals;
      s.localLambdaFns = preLocalLambdas;
    } else {
      s.locals = new Set([...thenLocals, ...elseLocals]);
      const mergedLambdas = new Map<string, UserFnMeta>();
      for (const [k, tMeta] of thenLocalLambdas) {
        const eMeta = elseLocalLambdas.get(k);
        if (
          eMeta &&
          tMeta.hasDefaults === eMeta.hasDefaults &&
          tMeta.names.length === eMeta.names.length &&
          tMeta.names.every((n, idx) => n === eMeta.names[idx])
        ) {
          mergedLambdas.set(k, tMeta);
        }
      }
      s.localLambdaFns = mergedLambdas;
    }
    return { kind: "if_else", condition, then, else: elseBody };
  }
  if (tok.kind === "map") {
    const value = parsePrimary(s);
    return { kind: "assignment", name: `__void_${s.lambdaCounter++}`, value };
  }
  if (!isIdentLike(tok.kind)) {
    throw new Error(
      `Expected identifier or 'return' at ${tok.line}:${tok.col}, got '${tok.kind}'`,
    );
  }
  const name = advance(s);
  // assignment: name = expr
  if (peek(s).kind === "=") {
    advance(s);
    validateUserIdentifier(name.value, "variable", name);
    if (s.params.has(name.value)) {
      throw new Error(
        `Cannot reassign parameter '${name.value}' at ${name.line}:${name.col}`,
      );
    }
    if (s.capturedOuterLocals.has(name.value)) {
      throw new Error(
        `Cannot reassign outer variable '${name.value}' inside lambda at ${name.line}:${name.col}`,
      );
    }
    const value = parseExpr(s);
    s.locals.add(name.value);
    if (value.kind === "reference" && /^__lambda_\d+$/.test(value.name)) {
      const lambdaDef = s.lambdas.find((fn) => fn.name === value.name);
      if (lambdaDef && !s.lambdaCaptures.has(value.name)) {
        s.localLambdaFns.set(name.value, {
          names: lambdaDef.params.map((p) => p.name),
          hasDefaults: lambdaDef.params.some(
            (p) => p.defaultValue !== undefined,
          ),
        });
      } else {
        s.localLambdaFns.delete(name.value);
      }
    } else if (
      value.kind === "reference" &&
      value.name !== name.value &&
      !s.locals.has(value.name) &&
      s.userFns.has(value.name)
    ) {
      s.localLambdaFns.set(name.value, s.userFns.get(value.name)!);
    } else if (
      value.kind === "reference" &&
      s.localLambdaFns.has(value.name)
    ) {
      s.localLambdaFns.set(name.value, s.localLambdaFns.get(value.name)!);
    } else {
      s.localLambdaFns.delete(name.value);
    }
    return { kind: "assignment", name: name.value, value };
  }
  // Function-call statement (discarded result). Either user-function or op.
  if (peek(s).kind === "(") {
    advance(s);
    if (!s.locals.has(name.value)) {
      const userMeta = s.userFns.get(name.value);
      if (userMeta) {
        const callValue = parseUserCallArgs(s, name, userMeta);
        if (callValue.kind !== "user_call") {
          throw new Error("Internal: expected user_call");
        }
        return {
          kind: "user_void_call",
          fn: callValue.fn,
          args: callValue.args,
        };
      }
    }
    if (peek(s).kind === "{") {
      const args = parseObjectFields(s);
      expect(s, ")");
      return { kind: "void_call", call: { op: name.value, args } };
    }
    if (peek(s).kind === ")") {
      advance(s);
      return { kind: "void_call", call: { op: name.value, args: [] } };
    }
    // unary call sugar: op(expr) → op({ field: expr })
    const fieldName = s.unaryFields.get(name.value) ??
      rejectUnsupportedUnaryCall(name);
    const value = parseExpr(s);
    expect(s, ")");
    return {
      kind: "void_call",
      call: { op: name.value, args: [{ key: fieldName, value }] },
    };
  }
  throw new Error(
    `Expected '=' or '(' after '${name.value}' at ${name.line}:${name.col}`,
  );
};

// --- Imports ---

const parseImportDecl = (s: ParserState): ImportDecl => {
  expect(s, "import");
  const names: string[] = [];
  if (peek(s).kind === "{") {
    advance(s);
    const firstTok = expect(s, "ident");
    validateUserIdentifier(firstTok.value, "import", firstTok);
    names.push(firstTok.value);
    while (peek(s).kind === ",") {
      advance(s);
      if (peek(s).kind === "}") break;
      const nextTok = expect(s, "ident");
      validateUserIdentifier(nextTok.value, "import", nextTok);
      names.push(nextTok.value);
    }
    expect(s, "}");
  } else {
    const nameTok = expect(s, "ident");
    if (peek(s).kind === "as") {
      advance(s);
      const aliasTok = expect(s, "ident");
      validateUserIdentifier(aliasTok.value, "import", aliasTok);
      names.push(aliasTok.value);
    } else {
      validateUserIdentifier(nameTok.value, "import", nameTok);
      names.push(nameTok.value);
    }
  }
  expect(s, "from");
  const source = expect(s, "string").value;
  const perms = peek(s).kind === "perms"
    ? (advance(s), parseExpr(s))
    : undefined;
  const hash = peek(s).kind === "hash"
    ? (advance(s), expect(s, "string").value)
    : undefined;
  return { names, source, perms, hash };
};

// --- Functions & Program ---

const hasReturnInBlock = (stmts: readonly Statement[]): boolean => {
  for (const stmt of stmts) {
    if (stmt.kind === "return") return true;
    if (stmt.kind === "if_else") {
      if (hasReturnInBlock(stmt.then)) return true;
      if (stmt.else && hasReturnInBlock(stmt.else)) return true;
    }
  }
  return false;
};

const alwaysReturns = (stmts: readonly Statement[]): boolean => {
  for (const stmt of stmts) {
    if (stmt.kind === "return") return true;
    if (
      stmt.kind === "if_else" &&
      alwaysReturns(stmt.then) &&
      stmt.else !== null &&
      alwaysReturns(stmt.else)
    ) {
      return true;
    }
  }
  return false;
};

const transformStatements = (
  stmts: readonly Statement[],
  returnVar: string,
): Statement[] => {
  const result: Statement[] = [];
  for (let i = 0; i < stmts.length; i++) {
    const stmt = stmts[i];
    if (stmt.kind === "return") {
      result.push({ kind: "assignment", name: returnVar, value: stmt.value });
      break;
    }
    if (stmt.kind === "if_else") {
      const remaining = stmts.slice(i + 1);
      const branchHasReturn = hasReturnInBlock(stmt.then) ||
        (stmt.else !== null && hasReturnInBlock(stmt.else));
      if (branchHasReturn && remaining.length > 0) {
        const combinedThen = alwaysReturns(stmt.then)
          ? stmt.then
          : [...stmt.then, ...remaining];
        const origElse = stmt.else ?? [];
        const combinedElse = alwaysReturns(origElse)
          ? origElse
          : [...origElse, ...remaining];
        const transformedThen = transformStatements(combinedThen, returnVar);
        const transformedElse = transformStatements(combinedElse, returnVar);
        result.push({
          kind: "if_else",
          condition: stmt.condition,
          then: transformedThen,
          else: transformedElse.length > 0 ? transformedElse : null,
        });
        break;
      }
      const transformedThen = transformStatements(stmt.then, returnVar);
      const transformedElse = stmt.else
        ? transformStatements(stmt.else, returnVar)
        : null;
      result.push({
        kind: "if_else",
        condition: stmt.condition,
        then: transformedThen,
        else: transformedElse,
      });
    } else {
      result.push(stmt);
    }
  }
  return result;
};

const normalizeReturns = (
  rawStmts: readonly Statement[],
): { body: readonly Statement[]; returnValue: Value } => {
  if (!hasReturnInBlock(rawStmts)) {
    throw new Error("Function body must include a return statement");
  }

  const isSimpleLastReturn = rawStmts.length > 0 &&
    rawStmts[rawStmts.length - 1].kind === "return" &&
    !hasReturnInBlock(rawStmts.slice(0, -1));

  if (isSimpleLastReturn) {
    const lastStmt = rawStmts[rawStmts.length - 1] as Extract<
      Statement,
      { kind: "return" }
    >;
    return {
      body: rawStmts,
      returnValue: lastStmt.value,
    };
  }

  const returnVar = "__ret";
  const transformed = transformStatements(rawStmts, returnVar);
  const retVal: Value = { kind: "reference", name: returnVar };
  const returnStmt: Statement = { kind: "return", value: retVal };
  const body: readonly Statement[] = [...transformed, returnStmt];
  return {
    body,
    returnValue: retVal,
  };
};

const parseFnBody = (
  s: ParserState,
): { body: readonly Statement[]; returnValue: Value } => {
  expect(s, "{");
  const stmts: Statement[] = [];
  while (peek(s).kind !== "}" && peek(s).kind !== "eof") {
    while (peek(s).kind === ";") advance(s);
    if (peek(s).kind === "}") break;
    if (peek(s).kind === "[" || peek(s).kind === "{") {
      stmts.push(...parseDestructureStatement(s));
      while (peek(s).kind === ";") advance(s);
      continue;
    }
    const stmt = parseStatement(s);
    if (stmt === null) break;
    stmts.push(stmt);
    while (peek(s).kind === ";") advance(s);
  }
  expect(s, "}");
  return normalizeReturns(stmts);
};

const parseFnDef = (s: ParserState): FnDef => {
  const tok = peek(s);
  if (
    tok.kind === "ident" &&
    (tok.value === "async" ||
      tok.value === "export" ||
      tok.value === "let" ||
      tok.value === "var" ||
      tok.value === "const")
  ) {
    throw new Error(
      `Unexpected JavaScript/TypeScript keyword '${tok.value}' at ${tok.line}:${tok.col}. Safescript is NOT JavaScript. Functions must be declared as \`name = (params) => { ... }\`. Check syntax reference: safescript/safescript-language-reference.`,
    );
  }
  let nameTok: Token;
  let usedFunctionKeyword = false;
  if (peek(s).kind === "function") {
    advance(s);
    nameTok = expectIdent(s);
    usedFunctionKeyword = true;
  } else {
    nameTok = expectIdent(s);
    expect(s, "=");
    if (peek(s).kind === "function") {
      advance(s);
      usedFunctionKeyword = true;
    }
  }
  const name = nameTok.value;
  validateUserIdentifier(name, "function", nameTok);
  if (s.consts.has(name)) {
    throw new Error(
      `Function '${name}' collides with a module constant at ${nameTok.line}:${nameTok.col}`,
    );
  }
  const { params, prologue, boundNames } = parseParams(s);
  const returnType = peek(s).kind === ":" ? (advance(s), parseType(s)) : null;
  if (peek(s).kind === "=>") {
    advance(s);
  } else if (!usedFunctionKeyword) {
    expect(s, "=>");
  }
  // Reset locals for this fn; seed with params so they're not mistaken for
  // builtin ops on `paramName(args)` invocation.
  s.params = new Set(params.map((p) => p.name));
  s.locals = new Set([...params.map((p) => p.name), ...boundNames]);
  s.localLambdaFns = new Map();
  const { body: parsedBody, returnValue } = peek(s).kind === "{"
    ? parseFnBody(s)
    : { body: [] as Statement[], returnValue: parseExpr(s) };
  const body: readonly Statement[] = prologue.length > 0
    ? [...prologue, ...parsedBody]
    : parsedBody;
  return { name, params, body, returnValue, returnType };
};

// --- Cycle detection ---

const collectFnRefs = (value: Value): ReadonlySet<string> => {
  const refs = new Set<string>();
  const walk = (v: Value): void => {
    switch (v.kind) {
      case "map":
      case "filter":
        walk(v.fn);
        walk(v.array);
        v.captures?.forEach((c) => walk(c.value));
        break;
      case "reduce":
        walk(v.fn);
        walk(v.initial);
        walk(v.array);
        v.captures?.forEach((c) => walk(c.value));
        break;
      case "array":
        v.elements.forEach(walk);
        break;
      case "object":
        v.fields.forEach((f) => walk(f.value));
        break;
      case "binary_op":
        walk(v.left);
        walk(v.right);
        break;
      case "unary_op":
        walk(v.operand);
        break;
      case "ternary":
        walk(v.condition);
        walk(v.then);
        walk(v.else);
        break;
      case "dot_access":
        walk(v.base);
        break;
      case "index_access":
        walk(v.base);
        walk(v.index);
        break;
      case "call":
        if (v.op === "doc") break;
        v.args.forEach((a) => walk(a.value));
        break;
      case "user_call":
        refs.add(v.fn);
        v.args.forEach((a) => walk(a.value));
        break;
      case "reference":
        // A bare reference may name a user fn (e.g. `map(myFn, xs)`). The
        // cycle checker treats it as a potential fn-ref; harmless if it's
        // actually a local var.
        refs.add(v.name);
        break;
      case "override":
        refs.add(v.target);
        for (const r of v.replacements) refs.add(r.value);
        break;
      case "dag_call":
        walk(v.fn);
        v.args.forEach((a) => walk(a.value));
        break;
    }
  };
  walk(value);
  return refs;
};

const collectFnRefsFromStmts = (
  stmts: readonly Statement[],
): ReadonlySet<string> => {
  const refs = new Set<string>();
  const addAll = (s: ReadonlySet<string>) => {
    for (const r of s) refs.add(r);
  };
  for (const stmt of stmts) {
    switch (stmt.kind) {
      case "assignment":
        addAll(collectFnRefs(stmt.value));
        break;
      case "void_call":
        if (stmt.call.op === "doc") break;
        stmt.call.args.forEach((a) => addAll(collectFnRefs(a.value)));
        break;
      case "user_void_call":
        refs.add(stmt.fn);
        stmt.args.forEach((a) => addAll(collectFnRefs(a.value)));
        break;
      case "return":
        addAll(collectFnRefs(stmt.value));
        break;
      case "if_else":
        addAll(collectFnRefs(stmt.condition));
        addAll(collectFnRefsFromStmts(stmt.then));
        if (stmt.else) addAll(collectFnRefsFromStmts(stmt.else));
        break;
    }
  }
  return refs;
};

const checkFnCallCycles = (functions: readonly FnDef[]): void => {
  const fnNames = new Set(functions.map((f) => f.name));
  const graph = new Map<string, ReadonlySet<string>>();
  for (const fn of functions) {
    const bodyRefs = collectFnRefsFromStmts(fn.body);
    const returnRefs = collectFnRefs(fn.returnValue);
    const allRefs = new Set<string>();
    for (const r of bodyRefs) if (fnNames.has(r)) allRefs.add(r);
    for (const r of returnRefs) if (fnNames.has(r)) allRefs.add(r);
    graph.set(fn.name, allRefs);
  }
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const dfs = (name: string, path: string[]): void => {
    if (visiting.has(name)) {
      const cycle = [...path.slice(path.indexOf(name)), name];
      throw new Error(
        `Recursive function call cycle detected: ${cycle.join(" -> ")}`,
      );
    }
    if (visited.has(name)) return;
    visiting.add(name);
    path.push(name);
    for (const dep of graph.get(name) ?? []) {
      dfs(dep, path);
    }
    path.pop();
    visiting.delete(name);
    visited.add(name);
  };
  for (const fn of functions) {
    dfs(fn.name, []);
  }
};

const collectImportedFunctions = (
  imports: readonly ImportDecl[],
  externalFns?: ReadonlyMap<string, UserFnMeta>,
): ReadonlyMap<string, UserFnMeta> =>
  new Map(
    imports.flatMap(({ names }) =>
      names.map((name) =>
        [
          name,
          externalFns?.get(name) ?? { names: [], hasDefaults: false },
        ] as const
      )
    ),
  );

// Scan tokens for function declarations (ident = (param: type, ...) => ...)
// without advancing the real parser. Returns map of fn name → param metadata.
const collectUserFunctions = (
  tokens: readonly Token[],
  imports: readonly ImportDecl[],
  externalFns?: ReadonlyMap<string, UserFnMeta>,
): ReadonlyMap<string, UserFnMeta> => {
  const fns = new Map<string, UserFnMeta>(
    collectImportedFunctions(imports, externalFns),
  );
  let i = 0;
  // Skip imports
  while (i < tokens.length && tokens[i].kind === "import") {
    i++;
    while (i < tokens.length && tokens[i].kind !== "string") i++;
    if (i < tokens.length) i++; // source string
    // optional perms
    if (i < tokens.length && tokens[i].kind === "perms") {
      i++;
      while (
        i < tokens.length && tokens[i].kind !== "hash" &&
        tokens[i].kind !== "ident" && tokens[i].kind !== "="
      ) i++;
    }
    // optional hash
    if (i < tokens.length && tokens[i].kind === "hash") {
      i++;
      if (i < tokens.length && tokens[i].kind === "string") i++;
    }
  }
  let braceDepth = 0;
  let parenDepth = 0;
  while (i < tokens.length && tokens[i].kind !== "eof") {
    const tk = tokens[i].kind;
    if (tk === "{") {
      braceDepth++;
      i++;
      continue;
    }
    if (tk === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
      i++;
      continue;
    }
    if (tk === "(") {
      parenDepth++;
      i++;
      continue;
    }
    if (tk === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      i++;
      continue;
    }
    if (braceDepth !== 0 || parenDepth !== 0) {
      i++;
      continue;
    }

    let name = "";
    let paramStartIndex = -1;

    if (
      tokens[i].kind === "function" && isIdentLike(tokens[i + 1]?.kind) &&
      tokens[i + 2]?.kind === "("
    ) {
      name = tokens[i + 1].value;
      paramStartIndex = i + 3;
    } else if (
      isIdentLike(tokens[i].kind) &&
      tokens[i + 1]?.kind === "=" &&
      tokens[i + 2]?.kind === "(" &&
      isTopLevelArrowFn(tokens, i + 3)
    ) {
      name = tokens[i].value;
      paramStartIndex = i + 3;
    } else if (
      isIdentLike(tokens[i].kind) &&
      tokens[i + 1]?.kind === "=" &&
      tokens[i + 2]?.kind === "function" &&
      tokens[i + 3]?.kind === "("
    ) {
      name = tokens[i].value;
      paramStartIndex = i + 4;
    } else {
      i++;
      continue;
    }

    // Collect param names and detect defaults at depth 1 of the param parens
    let j = paramStartIndex;
    const params: string[] = [];
    let depth = 1;
    let expectName = true;
    let hasDefaults = false;
    while (j < tokens.length && depth > 0) {
      const tok = tokens[j];
      if (depth === 1 && expectName && (tok.kind === "[" || tok.kind === "{")) {
        params.push(`dparam${params.length}`);
        expectName = false;
        depth++;
      } else if (tok.kind === "(" || tok.kind === "{" || tok.kind === "[") {
        depth++;
      } else if (tok.kind === ")" || tok.kind === "}" || tok.kind === "]") {
        depth--;
      } else if (depth === 1 && tok.kind === "," && !expectName) {
        expectName = true;
      } else if (depth === 1 && expectName && isIdentLike(tok.kind)) {
        params.push(tok.value);
        expectName = false;
      } else if (depth === 1 && tok.kind === "=" && !expectName) {
        hasDefaults = true;
      }
      j++;
    }
    fns.set(name, { names: params, hasDefaults });
    i = j;
  }
  return fns;
};

const isTopLevelArrowFn = (
  tokens: readonly Token[],
  paramStartIndex: number,
): boolean => {
  let j = paramStartIndex;
  let depth = 1;
  while (j < tokens.length && depth > 0) {
    const k = tokens[j].kind;
    if (k === "(" || k === "{" || k === "[") depth++;
    else if (k === ")" || k === "}" || k === "]") depth--;
    j++;
  }
  if (depth !== 0) return false;
  if (tokens[j]?.kind === "=>" || tokens[j]?.kind === "{") return true;
  if (tokens[j]?.kind === ":") {
    j++;
    let typeDepth = 0;
    while (j < tokens.length && tokens[j].kind !== "eof") {
      const k = tokens[j].kind;
      if (k === "{" || k === "(" || k === "[") {
        typeDepth++;
      } else if (k === "}" || k === ")" || k === "]") {
        if (typeDepth === 0) return false;
        typeDepth--;
      } else if (typeDepth === 0 && k === "=>") {
        return true;
      } else if (typeDepth === 0 && (k === ";" || k === "=")) {
        return false;
      }
      j++;
    }
  }
  return false;
};

const valueToTargetString = (v: Value): string | undefined => {
  if (v.kind === "reference") return v.name;
  if (v.kind === "dot_access") {
    const baseStr = valueToTargetString(v.base);
    return baseStr ? `${baseStr}.${v.field}` : undefined;
  }
  return undefined;
};

const collectTopLevelConsts = (
  tokens: readonly Token[],
  userFns: ReadonlyMap<string, UserFnMeta>,
  typeAliases: Map<string, TypeExpr>,
  unaryFields: ReadonlyMap<string, string>,
  externalConsts?: ReadonlyMap<string, Value>,
): {
  readonly consts: Map<string, Value>;
  readonly spans: ReadonlyMap<number, number>;
} => {
  const rawConsts = new Map<string, Value>();
  const spans = new Map<number, number>();
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < tokens.length && tokens[i].kind !== "eof"; i++) {
    const k = tokens[i].kind;
    if (k === "{") {
      braceDepth++;
      continue;
    }
    if (k === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    if (k === "(") {
      parenDepth++;
      continue;
    }
    if (k === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (k === "[") {
      bracketDepth++;
      continue;
    }
    if (k === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      continue;
    }
    if (braceDepth !== 0 || parenDepth !== 0 || bracketDepth !== 0) continue;
    if (
      k === "ident" &&
      tokens[i].value === "type" &&
      tokens[i + 1]?.kind === "ident" &&
      tokens[i + 2]?.kind === "="
    ) {
      const tempState: ParserState = {
        tokens,
        pos: i + 3,
        depth: 0,
        unaryFields,
        userFns: new Map(),
        typeAliases,
        consts: new Map(),
        params: new Set(),
        locals: new Set(),
        localLambdaFns: new Map(),
        capturedOuterLocals: new Set(),
        allowLambdaCapture: false,
        currentCaptures: null,
        lambdaCaptures: new Map(),
        lambdas: [],
        lambdaCounter: 0,
      };
      parseType(tempState);
      i = tempState.pos - 1;
      continue;
    }
    if (isIdentLike(k) && tokens[i + 1]?.kind === "=") {
      const nameTok = tokens[i];
      const name = nameTok.value;
      if (
        tokens[i + 2]?.kind === "function" ||
        (tokens[i + 2]?.kind === "(" && isTopLevelArrowFn(tokens, i + 3))
      ) {
        continue;
      }
      validateUserIdentifier(name, "constant", nameTok);
      if (rawConsts.has(name)) {
        throw new Error(`Duplicate top-level binding '${name}'`);
      }
      if (userFns.has(name)) {
        throw new Error(
          `Top-level binding '${name}' collides with a function or import at ${nameTok.line}:${nameTok.col}`,
        );
      }
      const tempState: ParserState = {
        tokens,
        pos: i + 2,
        depth: 0,
        unaryFields,
        userFns,
        typeAliases,
        consts: new Map(),
        params: new Set(),
        locals: new Set(),
        localLambdaFns: new Map(),
        capturedOuterLocals: new Set(),
        allowLambdaCapture: false,
        currentCaptures: null,
        lambdaCaptures: new Map(),
        lambdas: [],
        lambdaCounter: 0,
      };
      const value = parseExpr(tempState);
      while (peek(tempState).kind === ";") advance(tempState);
      rawConsts.set(name, value);
      spans.set(i, tempState.pos);
      i = tempState.pos - 1;
    }
  }
  const consts = new Map<string, Value>();
  for (const name of rawConsts.keys()) {
    resolveConstExpr(name, rawConsts, consts, new Set(), externalConsts);
  }
  return { consts, spans };
};

const collectTypeAliases = (
  tokens: readonly Token[],
): Map<string, TypeExpr> => {
  const aliases = new Map<string, TypeExpr>();
  let braceDepth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const k = tokens[i].kind;
    if (k === "{") {
      braceDepth++;
      continue;
    }
    if (k === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    if (
      braceDepth === 0 &&
      k === "ident" &&
      tokens[i].value === "type" &&
      tokens[i + 1]?.kind === "ident" &&
      tokens[i + 2]?.kind === "="
    ) {
      const aliasName = tokens[i + 1].value;
      const tempState: ParserState = {
        tokens,
        pos: i + 3,
        depth: 0,
        unaryFields: new Map(),
        userFns: new Map(),
        typeAliases: aliases,
        consts: new Map(),
        params: new Set(),
        locals: new Set(),
        localLambdaFns: new Map(),
        capturedOuterLocals: new Set(),
        allowLambdaCapture: false,
        currentCaptures: null,
        lambdaCaptures: new Map(),
        lambdas: [],
        lambdaCounter: 0,
      };
      const parsedType = parseType(tempState);
      aliases.set(aliasName, parsedType);
      i = tempState.pos - 1;
    }
  }
  return aliases;
};

export const parse = (
  tokens: readonly Token[],
  unaryFields: ReadonlyMap<string, string> = new Map(),
  externalFns?: ReadonlyMap<string, UserFnMeta>,
  externalConsts?: ReadonlyMap<string, Value>,
): Program => {
  if (tokens.length > MAX_TOKENS) {
    throw new Error(
      `Token count ${tokens.length} exceeds maximum allowed (${MAX_TOKENS})`,
    );
  }
  const typeAliases = collectTypeAliases(tokens);
  const importParserState: ParserState = {
    tokens,
    pos: 0,
    depth: 0,
    unaryFields,
    userFns: new Map(),
    typeAliases,
    consts: new Map(),
    params: new Set(),
    locals: new Set(),
    localLambdaFns: new Map(),
    capturedOuterLocals: new Set(),
    allowLambdaCapture: false,
    currentCaptures: null,
    lambdaCaptures: new Map(),
    lambdas: [],
    lambdaCounter: 0,
  };
  const importDecls: ImportDecl[] = [];
  while (peek(importParserState).kind === "import") {
    importDecls.push(parseImportDecl(importParserState));
    while (peek(importParserState).kind === ";") advance(importParserState);
  }
  const userFns = collectUserFunctions(tokens, importDecls, externalFns);
  const { consts: topConsts, spans: constSpans } = collectTopLevelConsts(
    tokens,
    userFns,
    typeAliases,
    unaryFields,
    externalConsts,
  );
  const s: ParserState = {
    tokens,
    pos: 0,
    depth: 0,
    unaryFields,
    userFns,
    typeAliases,
    consts: topConsts,
    params: new Set(),
    locals: new Set(),
    localLambdaFns: new Map(),
    capturedOuterLocals: new Set(),
    allowLambdaCapture: false,
    currentCaptures: null,
    lambdaCaptures: new Map(),
    lambdas: [],
    lambdaCounter: 0,
  };
  const imports: ImportDecl[] = [];
  while (peek(s).kind === "import") {
    imports.push(parseImportDecl(s));
    while (peek(s).kind === ";") advance(s);
  }
  const docs: { target?: string; text: string }[] = [];
  const functions: FnDef[] = [];
  while (peek(s).kind !== "eof") {
    while (peek(s).kind === ";") advance(s);
    if (peek(s).kind === "eof") break;
    if (peek(s).kind === "import") {
      imports.push(parseImportDecl(s));
      continue;
    }
    const constEnd = constSpans.get(s.pos);
    if (constEnd !== undefined) {
      s.pos = constEnd;
      continue;
    }
    if (
      peek(s).kind === "ident" &&
      peek(s).value === "type" &&
      s.tokens[s.pos + 1]?.kind === "ident" &&
      s.tokens[s.pos + 2]?.kind === "="
    ) {
      advance(s); // 'type'
      const aliasName = expect(s, "ident").value;
      expect(s, "=");
      const aliasType = parseType(s);
      s.typeAliases.set(aliasName, aliasType);
      continue;
    }
    if (peek(s).kind === "ident") {
      const start = s.pos;
      const name = advance(s);
      if (name.value === "doc" && peek(s).kind === "(") {
        advance(s);
        const args = parseObjectFields(s);
        expect(s, ")");
        const targetArg = args.find((a) => a.key === "target");
        const textArg = args.find((a) => a.key === "text");
        const target = targetArg
          ? valueToTargetString(targetArg.value)
          : undefined;
        if (textArg && textArg.value.kind === "string") {
          docs.push({ target, text: textArg.value.value });
        }
        continue;
      }
      s.pos = start;
    }
    functions.push(parseFnDef(s));
  }
  const seenFns = new Set<string>(imports.flatMap((imp) => imp.names));
  for (const fn of functions) {
    if (seenFns.has(fn.name)) {
      throw new Error(`Duplicate function declaration '${fn.name}'`);
    }
    seenFns.add(fn.name);
  }
  functions.push(...s.lambdas);
  checkFnCallCycles(functions);
  const constList = [...topConsts.entries()].map(([name, value]) => ({
    name,
    value,
  }));
  const program: Program = constList.length > 0
    ? { imports, functions, docs, consts: constList }
    : { imports, functions, docs };
  inferTypes(program);
  return program;
};

const tStr: TypeExpr = { kind: "primitive", name: "string" };
const tNum: TypeExpr = { kind: "primitive", name: "number" };
const tBool: TypeExpr = { kind: "primitive", name: "boolean" };
const tInf = (): TypeExpr => ({ kind: "primitive", name: "inferred" });
const tArr = (el: TypeExpr): TypeExpr => ({ kind: "array", element: el });
const tObj = (fields: Array<{ name: string; type: TypeExpr }>): TypeExpr => ({
  kind: "object",
  fields,
});

const BUILTIN_POSITIONAL_FIELDS: Record<string, readonly string[]> = {
  slice: ["text", "start", "end"],
  stringSlice: ["text", "start", "end"],
  split: ["text", "delimiter"],
  stringSplit: ["text", "delimiter"],
  stringIncludes: ["haystack", "needle"],
  stringStartsWith: ["text", "prefix"],
  stringEndsWith: ["text", "suffix"],
  stringReplace: ["haystack", "needle", "replacement", "all"],
  stringRegex: ["text", "pattern", "flags"],
  stringRegexReplace: ["text", "pattern", "replacement", "flags"],
  parseNumber: ["text", "radix"],
  timingSafeEqual: ["a", "b"],
  mathMin: ["a", "b"],
  mathMax: ["a", "b"],
  mathPow: ["a", "b"],
  range: ["start", "end"],
  pick: ["obj", "keys"],
  arrayAppend: ["array", "element"],
  arrayIncludes: ["array", "item"],
  arraySortBy: ["items", "keys"],
  indexBy: ["array", "key"],
  arrayJoin: ["array", "delimiter"],
  join: ["array", "delimiter"],
};

const BUILTIN_SIGNATURES: Record<
  string,
  { params: Record<string, TypeExpr>; returnType: TypeExpr }
> = {
  jsonParse: { params: { text: tStr }, returnType: tInf() },
  parseJson: { params: { text: tStr }, returnType: tInf() },
  tryJsonParse: {
    params: { text: tStr },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "value", type: tInf() },
      { name: "error", type: tStr },
    ]),
  },
  jsonStringify: { params: { value: tInf() }, returnType: tStr },
  stringStringify: {
    params: { value: tInf() },
    returnType: tObj([{ name: "text", type: tStr }]),
  },
  len: { params: { value: tInf() }, returnType: tNum },
  length: { params: { value: tInf() }, returnType: tNum },
  objectKeys: {
    params: { obj: tInf(), value: tInf() },
    returnType: tArr(tStr),
  },
  keys: { params: { obj: tInf(), value: tInf() }, returnType: tArr(tStr) },
  objectValues: { params: { obj: tInf() }, returnType: tArr(tInf()) },
  values: { params: { obj: tInf() }, returnType: tArr(tInf()) },
  objectEntries: {
    params: { obj: tInf() },
    returnType: tArr(tArr(tInf())),
  },
  entries: {
    params: { obj: tInf() },
    returnType: tArr(tArr(tInf())),
  },
  objectFromEntries: {
    params: { entries: tArr(tInf()) },
    returnType: tInf(),
  },
  fromEntries: {
    params: { entries: tArr(tInf()) },
    returnType: tInf(),
  },
  typeOf: { params: { value: tInf() }, returnType: tStr },
  typeof: { params: { value: tInf() }, returnType: tStr },
  buildMultipartBody: {
    params: { fields: tInf(), files: tInf() },
    returnType: tInf(),
  },
  stringConcat: { params: { parts: tArr(tStr) }, returnType: tStr },
  stringIncludes: {
    params: {
      haystack: tInf(),
      array: tArr(tInf()),
      text: tStr,
      value: tInf(),
      s: tStr,
      needle: tInf(),
      item: tInf(),
      search: tInf(),
      substring: tStr,
    },
    returnType: tBool,
  },
  stringReplace: {
    params: { haystack: tStr, needle: tStr, replacement: tStr, all: tBool },
    returnType: tObj([{ name: "result", type: tStr }, {
      name: "count",
      type: tNum,
    }]),
  },
  stringRegex: {
    params: { text: tStr, pattern: tStr, flags: tStr },
    returnType: tObj([{ name: "match", type: tBool }, {
      name: "groups",
      type: tArr(tStr),
    }]),
  },
  stringRegexReplace: {
    params: { text: tStr, pattern: tStr, replacement: tStr, flags: tStr },
    returnType: tObj([{ name: "result", type: tStr }]),
  },
  stringSplit: {
    params: { haystack: tStr, delimiter: tStr, text: tStr },
    returnType: tArr(tStr),
  },
  split: {
    params: { haystack: tStr, delimiter: tStr, text: tStr },
    returnType: tArr(tStr),
  },
  stringSlice: {
    params: {
      text: tInf(),
      haystack: tStr,
      array: tInf(),
      value: tInf(),
      start: tNum,
      end: tNum,
    },
    returnType: tInf(),
  },
  slice: {
    params: {
      text: tInf(),
      haystack: tStr,
      array: tInf(),
      value: tInf(),
      start: tNum,
      end: tNum,
    },
    returnType: tInf(),
  },
  stringLower: { params: { text: tStr }, returnType: tStr },
  stringUpper: { params: { text: tStr }, returnType: tStr },
  stringTrim: { params: { text: tStr }, returnType: tStr },
  trim: { params: { text: tStr }, returnType: tStr },
  stringStartsWith: { params: { text: tStr, prefix: tStr }, returnType: tBool },
  stringEndsWith: { params: { text: tStr, suffix: tStr }, returnType: tBool },
  toString: { params: { value: tInf() }, returnType: tStr },
  urlEncode: { params: { text: tStr }, returnType: tStr },
  base64urlEncode: { params: { text: tStr }, returnType: tStr },
  base64urlDecode: { params: { encoded: tStr }, returnType: tStr },
  pick: { params: { obj: tInf(), keys: tArr(tStr) }, returnType: tInf() },
  arrayAppend: {
    params: { array: tArr(tInf()), element: tInf() },
    returnType: tArr(tInf()),
  },
  arrayIncludes: {
    params: { array: tArr(tInf()), item: tInf() },
    returnType: tBool,
  },
  indexBy: {
    params: { array: tArr(tInf()), key: tStr },
    returnType: tInf(),
  },
  arrayConcat: {
    params: { parts: tArr(tArr(tInf())) },
    returnType: tArr(tInf()),
  },
  arrayJoin: {
    params: { array: tArr(tInf()), delimiter: tStr },
    returnType: tStr,
  },
  join: {
    params: { array: tArr(tInf()), delimiter: tStr },
    returnType: tStr,
  },
  assert: { params: { condition: tBool, message: tStr }, returnType: tBool },
  doc: { params: { value: tInf() }, returnType: tInf() },
  merge: { params: { a: tObj([]), b: tObj([]) }, returnType: tInf() },
  sha256: {
    params: { data: tStr, encoding: tStr },
    returnType: tObj([{ name: "hash", type: tStr }]),
  },
  base64Encode: {
    params: { text: tStr },
    returnType: tObj([{ name: "encoded", type: tStr }]),
  },
  base64Decode: {
    params: { encoded: tStr },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "text", type: tStr },
      { name: "error", type: tStr },
    ]),
  },
  base64DecodedSize: {
    params: { encoded: tStr },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "bytes", type: tNum },
      { name: "error", type: tStr },
    ]),
  },
  dateIso: {
    params: { ms: tNum },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "iso", type: tStr },
      { name: "error", type: tStr },
    ]),
  },
  parseUrl: {
    params: { url: tStr },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "protocol", type: tStr },
      { name: "hostname", type: tStr },
      { name: "port", type: tStr },
      { name: "username", type: tStr },
      { name: "password", type: tStr },
      { name: "pathname", type: tStr },
      { name: "search", type: tStr },
      { name: "href", type: tStr },
      { name: "error", type: tStr },
    ]),
  },
  parseNumber: {
    params: { text: tStr, radix: tNum },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "value", type: tNum },
    ]),
  },
  mathFloor: { params: { value: tNum }, returnType: tNum },
  mathCeil: { params: { value: tNum }, returnType: tNum },
  mathRound: { params: { value: tNum }, returnType: tNum },
  mathAbs: { params: { value: tNum }, returnType: tNum },
  mathMin: { params: { a: tNum, b: tNum }, returnType: tNum },
  mathMax: { params: { a: tNum, b: tNum }, returnType: tNum },
  mathPow: { params: { a: tNum, b: tNum }, returnType: tNum },
  range: { params: { start: tNum, end: tNum }, returnType: tArr(tNum) },
  arrayReverse: { params: { array: tArr(tInf()) }, returnType: tArr(tInf()) },
  reverse: { params: { array: tArr(tInf()) }, returnType: tArr(tInf()) },
  arraySortBy: {
    params: { items: tArr(tInf()), keys: tArr(tInf()) },
    returnType: tArr(tInf()),
  },
  hmacSha256: {
    params: { key: tStr, data: tStr, encoding: tStr, keyEncoding: tStr },
    returnType: tObj([{ name: "signature", type: tStr }]),
  },
  timingSafeEqual: {
    params: { a: tStr, b: tStr },
    returnType: tObj([{ name: "equal", type: tBool }]),
  },
  generateEd25519KeyPair: {
    params: {},
    returnType: tObj([{ name: "publicKey", type: tStr }, {
      name: "privateKey",
      type: tStr,
    }]),
  },
  generateX25519KeyPair: {
    params: {},
    returnType: tObj([{ name: "publicKey", type: tStr }, {
      name: "privateKey",
      type: tStr,
    }]),
  },
  ed25519PublicFromPrivate: { params: { privateKey: tStr }, returnType: tStr },
  x25519PublicFromPrivate: { params: { privateKey: tStr }, returnType: tStr },
  ed25519Sign: { params: { data: tStr, privateKey: tStr }, returnType: tStr },
  aesGenerateKey: { params: {}, returnType: tStr },
  aesEncrypt: {
    params: { plaintext: tStr, key: tStr },
    returnType: tObj([{ name: "ciphertext", type: tStr }, {
      name: "iv",
      type: tStr,
    }]),
  },
  aesDecrypt: {
    params: { ciphertext: tStr, iv: tStr, key: tStr },
    returnType: tStr,
  },
  tryAesDecrypt: {
    params: { ciphertext: tStr, iv: tStr, key: tStr },
    returnType: tObj([
      { name: "ok", type: tBool },
      { name: "plaintext", type: tStr },
      { name: "error", type: tStr },
    ]),
  },
  x25519DeriveKey: {
    params: {
      myPrivateKey: tStr,
      theirPublicKey: tStr,
      salt: tStr,
      info: tStr,
    },
    returnType: tStr,
  },
  generateHybridKemKeyPair: {
    params: {},
    returnType: tObj([
      { name: "publicKey", type: tStr },
      { name: "privateKey", type: tStr },
    ]),
  },
  hybridKemPublicFromPrivate: {
    params: { privateKey: tStr },
    returnType: tObj([{ name: "publicKey", type: tStr }]),
  },
  hybridKemEncapsulate: {
    params: { publicKey: tStr, salt: tStr, info: tStr },
    returnType: tObj([
      { name: "ciphertext", type: tStr },
      { name: "sharedKey", type: tStr },
    ]),
  },
  hybridKemDecapsulate: {
    params: {
      ciphertext: tStr,
      privateKey: tStr,
      salt: tStr,
      info: tStr,
    },
    returnType: tObj([{ name: "sharedKey", type: tStr }]),
  },
  generateHybridSignKeyPair: {
    params: {},
    returnType: tObj([
      { name: "publicKey", type: tStr },
      { name: "privateKey", type: tStr },
    ]),
  },
  hybridSignPublicFromPrivate: {
    params: { privateKey: tStr },
    returnType: tObj([{ name: "publicKey", type: tStr }]),
  },
  hybridSign: {
    params: { data: tStr, privateKey: tStr },
    returnType: tObj([{ name: "signature", type: tStr }]),
  },
  hybridVerify: {
    params: { data: tStr, signature: tStr, publicKey: tStr },
    returnType: tObj([{ name: "valid", type: tBool }]),
  },
  httpRequest: {
    params: {
      host: tStr,
      method: tStr,
      path: tStr,
      url: tStr,
      headers: tObj([]),
      body: tStr,
      timeout: tNum,
      subdomain: tStr,
    },
    returnType: tObj([
      { name: "status", type: tNum },
      { name: "body", type: tStr },
      { name: "ok", type: tBool },
      { name: "error", type: tStr },
    ]),
  },
  timestamp: { params: {}, returnType: tNum },
  randomBytes: { params: { length: tNum, encoding: tStr }, returnType: tStr },
};

const inferTypes = (program: Program): void => {
  const resolvedTypes = new Map<TypeExpr, TypeExpr>();
  const nodeDescriptions = new Map<TypeExpr, string>();

  const resolve = (t: TypeExpr, visiting = new Set<TypeExpr>()): TypeExpr => {
    if (visiting.has(t)) {
      return { kind: "primitive", name: "string" };
    }
    const next = resolvedTypes.get(t);
    if (next) {
      visiting.add(t);
      const res = resolve(next, visiting);
      visiting.delete(t);
      if (res !== next) resolvedTypes.set(t, res);
      return res;
    }
    return t;
  };

  const occursIn = (
    needle: TypeExpr,
    haystack: TypeExpr,
    seen = new Set<TypeExpr>(),
  ): boolean => {
    const r = resolve(haystack);
    if (r === needle) return true;
    if (seen.has(r)) return false;
    seen.add(r);
    if (r.kind === "array") {
      return occursIn(needle, r.element, seen);
    }
    if (r.kind === "object") {
      return r.fields.some((f) => occursIn(needle, f.type, seen));
    }
    return false;
  };

  const unify = (t1: TypeExpr, t2: TypeExpr): void => {
    const r1 = resolve(t1);
    const r2 = resolve(t2);
    if (r1 === r2) return;

    if (r1.kind === "primitive" && r1.name === "inferred") {
      if (!occursIn(r1, r2)) resolvedTypes.set(r1, r2);
      return;
    }
    if (r2.kind === "primitive" && r2.name === "inferred") {
      if (!occursIn(r2, r1)) resolvedTypes.set(r2, r1);
      return;
    }

    if (r1.kind === "primitive" && r2.kind === "primitive") {
      return;
    }

    if (r1.kind === "array" && r2.kind === "array") {
      unify(r1.element, r2.element);
      return;
    }

    if (r1.kind === "object" && r2.kind === "object") {
      const fields2 = new Map(r2.fields.map((f) => [f.name, f.type]));
      for (const f1 of r1.fields) {
        const f2Type = fields2.get(f1.name);
        if (f2Type) {
          unify(f1.type, f2Type);
        }
      }
      return;
    }
  };

  const resolveDeep = (
    t: TypeExpr,
    visiting = new Set<TypeExpr>(),
  ): TypeExpr => {
    const r = resolve(t);
    if (visiting.has(r)) {
      return { kind: "primitive", name: "string" };
    }
    if (r.kind === "primitive") {
      if (r.name === "inferred") {
        return { kind: "primitive", name: "string" };
      }
      return r;
    }
    visiting.add(r);
    if (r.kind === "array") {
      const element = resolveDeep(r.element, visiting);
      visiting.delete(r);
      return { kind: "array", element };
    }
    if (r.kind === "object") {
      const fields = r.fields.map((f) => ({
        name: f.name,
        type: resolveDeep(f.type, visiting),
      }));
      visiting.delete(r);
      return { kind: "object", fields };
    }
    visiting.delete(r);
    return r;
  };

  const fnsMap = new Map(program.functions.map((f) => [f.name, f]));

  const findFn = (v: Value): FnDef | undefined => {
    if (v.kind === "reference") return fnsMap.get(v.name);
    if (v.kind === "override") return fnsMap.get(v.target);
    return undefined;
  };

  const constrain = (
    expr: Value,
    expectedType: TypeExpr,
    locals: Map<string, TypeExpr>,
  ): void => {
    switch (expr.kind) {
      case "string":
        unify(expectedType, { kind: "primitive", name: "string" });
        break;
      case "number":
        unify(expectedType, { kind: "primitive", name: "number" });
        break;
      case "boolean":
        unify(expectedType, { kind: "primitive", name: "boolean" });
        break;
      case "null":
      case "undefined":
        break;
      case "reference": {
        const localType = locals.get(expr.name);
        if (localType) {
          unify(expectedType, localType);
        }
        break;
      }
      case "dot_access": {
        const fieldType = {
          kind: "primitive" as const,
          name: "inferred" as const,
        };
        unify(expectedType, fieldType);
        const objType = {
          kind: "object" as const,
          fields: [{ name: expr.field, type: fieldType }],
        };
        constrain(expr.base, objType, locals);
        break;
      }
      case "index_access":
        constrain(expr.index, { kind: "primitive", name: "number" }, locals);
        constrain(expr.base, { kind: "array", element: expectedType }, locals);
        break;
      case "unary_op":
        if (expr.op === "-") {
          unify(expectedType, { kind: "primitive", name: "number" });
          constrain(
            expr.operand,
            { kind: "primitive", name: "number" },
            locals,
          );
        } else if (expr.op === "!") {
          unify(expectedType, { kind: "primitive", name: "boolean" });
          constrain(
            expr.operand,
            { kind: "primitive", name: "boolean" },
            locals,
          );
        }
        break;
      case "binary_op":
        if (expr.op === "+") {
          constrain(expr.left, expectedType, locals);
          constrain(expr.right, expectedType, locals);
        } else if (["-", "*", "/", "%"].includes(expr.op)) {
          unify(expectedType, { kind: "primitive", name: "number" });
          constrain(expr.left, { kind: "primitive", name: "number" }, locals);
          constrain(expr.right, { kind: "primitive", name: "number" }, locals);
        } else if (["<", ">", "<=", ">="].includes(expr.op)) {
          unify(expectedType, { kind: "primitive", name: "boolean" });
          const opType = {
            kind: "primitive" as const,
            name: "inferred" as const,
          };
          constrain(expr.left, opType, locals);
          constrain(expr.right, opType, locals);
        } else if (["==", "!="].includes(expr.op)) {
          unify(expectedType, { kind: "primitive", name: "boolean" });
          const opType = {
            kind: "primitive" as const,
            name: "inferred" as const,
          };
          constrain(expr.left, opType, locals);
          constrain(expr.right, opType, locals);
        } else if (["&&", "||"].includes(expr.op)) {
          unify(expectedType, { kind: "primitive", name: "boolean" });
          constrain(expr.left, { kind: "primitive", name: "boolean" }, locals);
          constrain(expr.right, { kind: "primitive", name: "boolean" }, locals);
        } else if (expr.op === "??") {
          constrain(expr.left, expectedType, locals);
          constrain(expr.right, expectedType, locals);
        }
        break;
      case "ternary":
        constrain(
          expr.condition,
          { kind: "primitive", name: "boolean" },
          locals,
        );
        constrain(expr.then, expectedType, locals);
        constrain(expr.else, expectedType, locals);
        break;
      case "array": {
        const elementType = {
          kind: "primitive" as const,
          name: "inferred" as const,
        };
        unify(expectedType, { kind: "array", element: elementType });
        for (const e of expr.elements) {
          constrain(e, elementType, locals);
        }
        break;
      }
      case "object": {
        const fields: Array<{ name: string; type: TypeExpr }> = [];
        for (const f of expr.fields) {
          const fType = {
            kind: "primitive" as const,
            name: "inferred" as const,
          };
          constrain(f.value, fType, locals);
          fields.push({ name: f.key, type: fType });
        }
        unify(expectedType, { kind: "object", fields });
        break;
      }
      case "call": {
        const sig = Object.hasOwn(BUILTIN_SIGNATURES, expr.op)
          ? BUILTIN_SIGNATURES[expr.op]
          : undefined;
        if (sig) {
          unify(expectedType, sig.returnType);
          for (const arg of expr.args) {
            const expectedArgType = sig.params[arg.key];
            if (expectedArgType) {
              constrain(arg.value, expectedArgType, locals);
            }
          }
        }
        break;
      }
      case "user_call": {
        const fn = fnsMap.get(expr.fn);
        if (fn) {
          unify(
            expectedType,
            fn.returnType ?? { kind: "primitive", name: "inferred" },
          );
          for (const arg of expr.args) {
            const param = fn.params.find((p) => p.name === arg.key);
            if (param) {
              constrain(arg.value, param.type, locals);
            }
          }
        }
        break;
      }
      case "dag_call": {
        const fn = findFn(expr.fn);
        if (fn) {
          unify(
            expectedType,
            fn.returnType ?? { kind: "primitive", name: "inferred" },
          );
          for (const arg of expr.args) {
            const param = fn.params.find((p) => p.name === arg.key);
            if (param) {
              constrain(arg.value, param.type, locals);
            }
          }
        }
        break;
      }
      case "override": {
        const targetFn = fnsMap.get(expr.target);
        if (targetFn) {
          for (const r of expr.replacements) {
            const replFn = fnsMap.get(r.value);
            if (replFn) {
              for (const rp of replFn.params) {
                const tp = targetFn.params.find((p) => p.name === rp.name);
                if (tp) {
                  unify(rp.type, tp.type);
                }
              }
              if (replFn.returnType && targetFn.returnType) {
                unify(replFn.returnType, targetFn.returnType);
              }
            }
          }
        } else {
          const sig = Object.hasOwn(BUILTIN_SIGNATURES, expr.target)
            ? BUILTIN_SIGNATURES[expr.target]
            : undefined;
          if (sig) {
            for (const r of expr.replacements) {
              const replFn = fnsMap.get(r.value);
              if (replFn) {
                for (const rp of replFn.params) {
                  const tpType = sig.params[rp.name];
                  if (tpType) {
                    unify(rp.type, tpType);
                  }
                }
                if (replFn.returnType) {
                  unify(replFn.returnType, sig.returnType);
                }
              }
            }
          }
        }
        break;
      }
      case "map": {
        const elementType = {
          kind: "primitive" as const,
          name: "inferred" as const,
        };
        constrain(expr.array, { kind: "array", element: elementType }, locals);
        const fnDef = findFn(expr.fn);
        if (fnDef && fnDef.params.length > 0) {
          unify(fnDef.params[0].type, elementType);
          const capCount = expr.captures?.length ?? 0;
          if (fnDef.params.length - capCount === 2) {
            unify(fnDef.params[1].type, { kind: "primitive", name: "number" });
          }
          if (expr.captures) {
            for (const cap of expr.captures) {
              const p = fnDef.params.find((param) => param.name === cap.key);
              if (p) constrain(cap.value, p.type, locals);
            }
          }
          const retType = {
            kind: "primitive" as const,
            name: "inferred" as const,
          };
          unify(
            fnDef.returnType ?? { kind: "primitive", name: "inferred" },
            retType,
          );
          unify(expectedType, { kind: "array", element: retType });
        }
        break;
      }
      case "filter": {
        const elementType = {
          kind: "primitive" as const,
          name: "inferred" as const,
        };
        constrain(expr.array, { kind: "array", element: elementType }, locals);
        const fnDef = findFn(expr.fn);
        if (fnDef && fnDef.params.length > 0) {
          unify(fnDef.params[0].type, elementType);
          const capCount = expr.captures?.length ?? 0;
          if (fnDef.params.length - capCount === 2) {
            unify(fnDef.params[1].type, { kind: "primitive", name: "number" });
          }
          if (expr.captures) {
            for (const cap of expr.captures) {
              const p = fnDef.params.find((param) => param.name === cap.key);
              if (p) constrain(cap.value, p.type, locals);
            }
          }
          unify(fnDef.returnType ?? { kind: "primitive", name: "inferred" }, {
            kind: "primitive",
            name: "boolean",
          });
        }
        unify(expectedType, { kind: "array", element: elementType });
        break;
      }
      case "reduce": {
        const elementType = {
          kind: "primitive" as const,
          name: "inferred" as const,
        };
        constrain(expr.array, { kind: "array", element: elementType }, locals);
        constrain(expr.initial, expectedType, locals);
        const fnDef = findFn(expr.fn);
        if (fnDef && fnDef.params.length >= 2) {
          unify(fnDef.params[0].type, expectedType);
          unify(fnDef.params[1].type, elementType);
          if (expr.captures) {
            for (const cap of expr.captures) {
              const p = fnDef.params.find((param) => param.name === cap.key);
              if (p) constrain(cap.value, p.type, locals);
            }
          }
          unify(
            fnDef.returnType ?? { kind: "primitive", name: "inferred" },
            expectedType,
          );
        }
        break;
      }
    }
  };

  const constrainStatement = (
    stmt: Statement,
    locals: Map<string, TypeExpr>,
  ): void => {
    switch (stmt.kind) {
      case "assignment": {
        let t = locals.get(stmt.name);
        if (!t) {
          t = { kind: "primitive", name: "inferred" };
          nodeDescriptions.set(t, `variable '${stmt.name}'`);
          locals.set(stmt.name, t);
        }
        constrain(stmt.value, t, locals);
        break;
      }
      case "void_call": {
        const fakeExpr: Value = {
          kind: "call",
          op: stmt.call.op,
          args: stmt.call.args,
        };
        constrain(fakeExpr, { kind: "primitive", name: "inferred" }, locals);
        break;
      }
      case "user_void_call": {
        const fakeExpr: Value = {
          kind: "user_call",
          fn: stmt.fn,
          args: stmt.args,
        };
        constrain(fakeExpr, { kind: "primitive", name: "inferred" }, locals);
        break;
      }
      case "if_else":
        constrain(
          stmt.condition,
          { kind: "primitive", name: "boolean" },
          locals,
        );
        for (const s of stmt.then) constrainStatement(s, locals);
        if (stmt.else) {
          for (const s of stmt.else) constrainStatement(s, locals);
        }
        break;
      case "return":
        constrain(stmt.value, { kind: "primitive", name: "inferred" }, locals);
        break;
    }
  };

  for (const fn of program.functions) {
    for (const p of fn.params) {
      if (p.type.kind === "primitive" && p.type.name === "inferred") {
        nodeDescriptions.set(
          p.type,
          `parameter '${p.name}' in function '${fn.name}'`,
        );
      }
    }
  }

  for (const fn of program.functions) {
    const locals = new Map<string, TypeExpr>();
    for (const p of fn.params) {
      locals.set(p.name, p.type);
    }
    for (const s of fn.body) {
      constrainStatement(s, locals);
    }
    const retType = fn.returnType ?? { kind: "primitive", name: "inferred" };
    constrain(fn.returnValue, retType, locals);
    if (!fn.returnType) {
      (fn as any).returnType = retType;
    }
  }

  for (const fn of program.functions) {
    for (const p of fn.params) {
      (p as any).type = resolveDeep(p.type);
    }
    if (fn.returnType) {
      (fn as any).returnType = resolveDeep(fn.returnType);
    }
  }
};

export const validateFnSemantics = (
  fn: FnDef,
  knownFns: ReadonlySet<string>,
): void => {
  validateUserIdentifier(fn.name, "function", undefined, true);
  const paramNames = new Set<string>();
  for (const p of fn.params) {
    validateUserIdentifier(p.name, "parameter", undefined, true);
    if (paramNames.has(p.name)) {
      throw new Error(`Duplicate parameter '${p.name}' in '${fn.name}'`);
    }
    paramNames.add(p.name);
  }

  const checkValue = (v: Value, inScope: ReadonlySet<string>): void => {
    switch (v.kind) {
      case "string":
      case "number":
      case "boolean":
      case "null":
      case "undefined":
        return;
      case "reference":
        validateUserIdentifier(v.name, "reference", undefined, true);
        if (!inScope.has(v.name) && !knownFns.has(v.name)) {
          throw new Error(`Undefined reference: '${v.name}'`);
        }
        return;
      case "dot_access":
        checkValue(v.base, inScope);
        return;
      case "index_access":
        checkValue(v.base, inScope);
        checkValue(v.index, inScope);
        return;
      case "array":
        v.elements.forEach((e) => checkValue(e, inScope));
        return;
      case "object":
        for (const f of v.fields) {
          if (f.key.startsWith("__arg")) {
            throw new Error(
              `Reserved key '${f.key}' is not permitted in object literals`,
            );
          }
          checkValue(f.value, inScope);
        }
        return;
      case "binary_op":
        checkValue(v.left, inScope);
        checkValue(v.right, inScope);
        return;
      case "unary_op":
        checkValue(v.operand, inScope);
        return;
      case "ternary":
        checkValue(v.condition, inScope);
        checkValue(v.then, inScope);
        checkValue(v.else, inScope);
        return;
      case "call":
        if (v.op === "doc") return;
        for (const a of v.args) {
          if (a.key.startsWith("__arg")) {
            throw new Error(
              `Reserved key '${a.key}' is not permitted in call arguments`,
            );
          }
          checkValue(a.value, inScope);
        }
        return;
      case "user_call":
        for (const a of v.args) {
          if (a.key.startsWith("__arg")) {
            throw new Error(
              `Reserved key '${a.key}' is not permitted in call arguments`,
            );
          }
          checkValue(a.value, inScope);
        }
        return;
      case "map":
      case "filter":
        checkValue(v.fn, inScope);
        checkValue(v.array, inScope);
        v.captures?.forEach((c) => checkValue(c.value, inScope));
        return;
      case "reduce":
        checkValue(v.fn, inScope);
        checkValue(v.initial, inScope);
        checkValue(v.array, inScope);
        v.captures?.forEach((c) => checkValue(c.value, inScope));
        return;
      case "override":
        return;
      case "dag_call":
        checkValue(v.fn, inScope);
        for (const a of v.args) {
          // Allow compiler-generated __argN only when fn is an override expression
          if (a.key.startsWith("__arg") && v.fn.kind !== "override") {
            throw new Error(
              `Reserved key '${a.key}' is not permitted in call arguments`,
            );
          }
          checkValue(a.value, inScope);
        }
        return;
    }
  };

  const checkStatements = (
    stmts: readonly Statement[],
    inScope: Set<string>,
  ): void => {
    for (const stmt of stmts) {
      switch (stmt.kind) {
        case "assignment":
          validateUserIdentifier(stmt.name, "variable", undefined, true);
          if (paramNames.has(stmt.name)) {
            throw new Error(`Cannot reassign parameter '${stmt.name}'`);
          }
          checkValue(stmt.value, inScope);
          inScope.add(stmt.name);
          break;
        case "return":
          checkValue(stmt.value, inScope);
          break;
        case "void_call":
          if (stmt.call.op === "doc") break;
          stmt.call.args.forEach((a) => checkValue(a.value, inScope));
          break;
        case "user_void_call":
          stmt.args.forEach((a) => checkValue(a.value, inScope));
          break;
        case "if_else": {
          checkValue(stmt.condition, inScope);
          const preScope = new Set(inScope);
          const thenScope = new Set(preScope);
          checkStatements(stmt.then, thenScope);
          const elseScope = new Set(preScope);
          if (stmt.else) {
            checkStatements(stmt.else, elseScope);
          }
          for (const k of thenScope) inScope.add(k);
          for (const k of elseScope) inScope.add(k);
          break;
        }
      }
    }
  };

  const scope = new Set<string>(paramNames);
  checkStatements(fn.body, scope);
  checkValue(fn.returnValue, scope);
};

export const validateProgramSemantics = (
  program: Program,
  roots?: readonly FnDef[],
): void => {
  const knownFns = new Set<string>([
    ...program.functions.map((f) => f.name),
    ...program.imports.flatMap((imp) => imp.names),
  ]);
  checkFnCallCycles(program.functions);
  const fnsByName = new Map(program.functions.map((f) => [f.name, f]));
  const targets: FnDef[] = [];
  if (!roots) {
    targets.push(...program.functions);
  } else {
    const visited = new Set<string>();
    const visit = (fn: FnDef): void => {
      if (visited.has(fn.name)) return;
      visited.add(fn.name);
      targets.push(fn);
      const refs = new Set<string>([
        ...collectFnRefsFromStmts(fn.body),
        ...collectFnRefs(fn.returnValue),
      ]);
      for (const r of refs) {
        const dep = fnsByName.get(r);
        if (dep) visit(dep);
      }
    };
    roots.forEach(visit);
  }
  for (const fn of targets) {
    validateFnSemantics(fn, knownFns);
  }
};
