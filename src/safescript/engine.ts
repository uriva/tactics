import { tokenize } from "./vendor/lang/lexer.ts";
import { parse, validateProgramSemantics } from "./vendor/lang/parser.ts";
import { buildDag, type Dag, type FnMap } from "./vendor/lang/graph.ts";
import { executeDag } from "./vendor/lang/graphExec.ts";
import { builtinRegistry, builtinUnaryFields } from "./vendor/lang/registry.ts";
import { computeSignature } from "./vendor/lang/signature.ts";
import { complexityToString } from "./vendor/lang/complexity.ts";
import { runWithContext } from "./vendor/context.ts";
import type { ExecutionContext } from "./vendor/types.ts";

export interface CompiledShipScript {
  readonly source: string;
  readonly entryDag: Dag;
  readonly lookup: (name: string) => Dag | undefined;
  readonly complexity: string;
  readonly hosts: readonly string[];
  readonly paramName: string;
  readonly functionNames: readonly string[];
}

export interface CompileResult {
  readonly ok: boolean;
  readonly compiled?: CompiledShipScript;
  readonly error?: string;
}

const PURE_CTX: ExecutionContext = {
  fetch: () => Promise.reject(new Error("Network disabled in ship SafeScript")),
};

/**
 * Parse, statically verify (Turing-incomplete DAG + complexity signature),
 * and pre-compile a ship SafeScript program with entry function `step(state)`.
 */
export function compileShipScript(source: string): CompileResult {
  try {
    const tokens = tokenize(source);
    const program = parse(tokens, builtinUnaryFields);
    const entry = program.functions.find((f) => f.name === "step");
    if (!entry) {
      return {
        ok: false,
        error: "Script must define a `step = (state) => { ... }` function.",
      };
    }

    if (program.imports.length > 0) {
      return {
        ok: false,
        error: "External imports are not allowed in ship SafeScript.",
      };
    }

    validateProgramSemantics(program, [entry]);
    const sig = computeSignature(program, "step", builtinRegistry);

    if (sig.hosts.size > 0) {
      return {
        ok: false,
        error: "Network access is forbidden in ship SafeScript.",
      };
    }

    const fns: FnMap = new Map(program.functions.map((f) => [f.name, f]));
    const buildCache = new Map<string, Dag>();
    const noReps = new Map<string, string>();
    const entryDag = buildDag(entry, fns, noReps, buildCache);

    const lookup = (name: string): Dag | undefined => {
      const fn = fns.get(name);
      if (!fn) return undefined;
      return buildDag(fn, fns, noReps, buildCache);
    };

    const paramName = entry.params[0]?.name ?? "state";

    return {
      ok: true,
      compiled: {
        source,
        entryDag,
        lookup,
        complexity: complexityToString(sig.complexity),
        hosts: [...sig.hosts],
        paramName,
        functionNames: program.functions.map((f) => f.name),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Execute a pre-compiled ship SafeScript `step(state)` with a tight step budget.
 */
export async function runShipStep(
  compiled: CompiledShipScript,
  state: Record<string, unknown>,
  maxSteps = 4000,
): Promise<{ output: unknown; error?: string }> {
  try {
    const output = await runWithContext(PURE_CTX, () =>
      executeDag(
        compiled.entryDag,
        { [compiled.paramName]: state },
        builtinRegistry,
        {
          ctx: PURE_CTX,
          composeLookup: compiled.lookup,
          maxSteps,
        },
      ),
    );
    return { output };
  } catch (err) {
    return {
      output: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
