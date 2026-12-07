import type { Plan, PlanRequest, PlanTurn } from "@semantra/core/api";

import { compilePlan, type CompiledPlan, type PlanCompileContext } from "./compilePlan";
import { PlannerError } from "./planClient";
import { answerLookup, buildSceneDigest, nameCandidates, type PlannerScene } from "./sceneDigest";

/**
 * The browser's side of a planning conversation (spec "Architecture"): send the request with the
 * Scene's digest and the nodes its words name; answer lookups from the graph; compile the plan;
 * on diagnostics, ask once for a repair. The outcome may still carry diagnostics: the card shows
 * them and runs the steps that compiled.
 */

export interface PlannerDeps {
  requestTurn: (request: PlanRequest, signal?: AbortSignal) => Promise<PlanTurn>;
  scene: PlannerScene;
  compileContext: PlanCompileContext;
  onStatus?: (status: string) => void;
}

export interface PlannerOutcome {
  plan: Plan;
  compiled: CompiledPlan;
}

/** Lookup rounds and the repair, with room to spare; the server caps them too. */
const MAX_TURNS = 8;

export const runPlanner = async (prompt: string, deps: PlannerDeps, signal?: AbortSignal): Promise<PlannerOutcome> => {
  const digest = buildSceneDigest(deps.scene);
  const candidates = nameCandidates(prompt, deps.scene.nodes, {
    kinds: digest.kinds.map((kind) => kind.name),
    fields: digest.fields.map((field) => field.name),
  });

  let turns = 0;
  const ask = async (request: PlanRequest): Promise<Extract<PlanTurn, { kind: "plan" }>> => {
    let turn = await deps.requestTurn(request, signal);
    while (turn.kind === "lookup") {
      if (++turns > MAX_TURNS) throw new PlannerError("Planning took too many steps. Try a simpler request.");
      deps.onStatus?.(turn.status || "Looking things up");
      const lookups = turn.requests.map((lookup) => answerLookup(lookup, deps.scene.nodes));
      turn = await deps.requestTurn({ continuation: turn.continuation, digest, lookups }, signal);
    }
    return turn;
  };

  deps.onStatus?.("Planning");
  const first = await ask({ prompt, digest, ...(candidates.length > 0 ? { candidates } : {}) });
  const compiled = compilePlan(first.plan, deps.compileContext);
  if (compiled.diagnostics.length === 0) return { plan: first.plan, compiled };

  deps.onStatus?.("Fixing the plan");
  try {
    const repaired = await ask({ continuation: first.continuation, digest, diagnostics: compiled.diagnostics });
    const recompiled = compilePlan(repaired.plan, deps.compileContext);
    // Keep whichever plan has fewer steps that fail.
    return recompiled.diagnostics.length <= compiled.diagnostics.length
      ? { plan: repaired.plan, compiled: recompiled }
      : { plan: first.plan, compiled };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { plan: first.plan, compiled };
  }
};
