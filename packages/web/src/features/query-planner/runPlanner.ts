import { MAX_TEXT_MATCHES, type Exchange, type NameCandidate, type Plan, type PlanRequest, type PlanTurn } from "@semantra/core/api";

import { compilePlan, withSourceEnds, type CompiledPlan, type PlanCompileContext } from "./compilePlan";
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
  /** What was asked and answered before, oldest first. */
  history?: readonly Exchange[];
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

  // What the notes say, not only what they are called: the model picks its names and words from these.
  const source = deps.compileContext.rankSources?.find((entry) => entry.search);
  const matches: NameCandidate[] = (source?.search?.(prompt, MAX_TEXT_MATCHES) ?? []).map((node) => {
    const kind = source!.graph.kind(node);
    return { id: source!.graph.id(node), label: source!.graph.label(node), ...(kind ? { kind } : {}) };
  });
  const history = deps.history ?? [];
  const compileContext: PlanCompileContext = { ...deps.compileContext, prompt, earlierNodeIds: history.at(-1)?.nodes.map((node) => node.id) ?? [] };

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

  const compile = async (plan: Plan) => compilePlan(plan, await withSourceEnds(plan, compileContext, signal));

  deps.onStatus?.("Planning");
  const first = await ask({
    prompt,
    digest,
    ...(candidates.length > 0 ? { candidates } : {}),
    ...(matches.length > 0 ? { matches } : {}),
    ...(history.length > 0 ? { history: [...history] } : {}),
  });
  const compiled = await compile(first.plan);
  if (compiled.diagnostics.length === 0) return { plan: first.plan, compiled };

  deps.onStatus?.("Fixing the plan");
  try {
    const repaired = await ask({ continuation: first.continuation, digest, diagnostics: compiled.diagnostics });
    const recompiled = await compile(repaired.plan);
    // Keep whichever plan has fewer steps that fail.
    return recompiled.diagnostics.length <= compiled.diagnostics.length
      ? { plan: repaired.plan, compiled: recompiled }
      : { plan: first.plan, compiled };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { plan: first.plan, compiled };
  }
};
