import { ANSWER_LIMITS, type AnswerLink, type AnswerNode, type Plan } from "@semantra/core/api";
import { create } from "zustand";

import { AnswerError, requestAnswer } from "./answerClient";
import { applyPlan, type AppliedPlan } from "./applyPlan";
import type { CompiledPlan } from "./compilePlan";
import { planLocally } from "./localAsk";
import { PlannerError, requestPlanTurn } from "./planClient";
import { readPlannerScene } from "./readPlannerScene";
import { runPlanner, type PlannerOutcome } from "./runPlanner";

import { useGraphStore } from "@/entities/brain/store";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import { queryResultNodeIds } from "@/entities/query/lib/queryResultRegistry";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { resultIdForNamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { errorMessage } from "@/shared/lib/errors";

/**
 * The palette's planning state (spec "Palette and card"): idle, planning (with what it is doing),
 * a plan ready to run, or an error in plain words. A store, not component state, because the
 * dialog's Escape handler must know a plan is open (Radix catches Escape before the input does).
 */

/** Which palette asked: the ⌘K dialog or the empty Scene's box (inline). Only that one shows the card. */
export type PlannerOwner = "dialog" | "inline";

/** The short written answer under an applied plan. `labels` names every node it may cite. */
export type PlanAnswer =
  | { status: "loading" }
  | { status: "none" }
  | { status: "done"; text: string; labels: Record<string, string> }
  | { status: "failed"; message: string };

export type PlannerState =
  | { phase: "idle" }
  | { phase: "planning"; owner: PlannerOwner; prompt: string; status: string }
  | { phase: "ready"; owner: PlannerOwner; prompt: string; plan: Plan; compiled: CompiledPlan; local?: true }
  | { phase: "applied"; owner: PlannerOwner; prompt: string; plan: Plan; answer: PlanAnswer }
  | { phase: "error"; owner: PlannerOwner; prompt: string; message: string };

interface PlannerStore {
  state: PlannerState;
  ask: (prompt: string, context: QueryTextContext, owner: PlannerOwner) => Promise<void>;
  /** Run the ready plan; null when there is none. */
  run: (sourceId?: string) => Promise<AppliedPlan | null>;
  /** Drop whatever is open, aborting a plan in flight. */
  cancel: () => void;
}

let inFlight: AbortController | null = null;

/** How long to wait for the Scene to register what the plan's queries drew. */
const RESULT_WAIT_MS = 3000;

/**
 * The registry ids of the plan's queries' results. A named query's result is stored under
 * `resultIdForNamedQuery` (`named:<id>`), never under its raw id.
 */
const resultIdsOf = (queryIds: readonly string[]): string[] => {
  const queries = useNamedQueryStore.getState().queries;
  return queryIds.flatMap((queryId) => {
    const query = queries.find((candidate) => candidate.id === queryId);
    return query ? [resultIdForNamedQuery(query)] : [];
  });
};

/**
 * The Scene's derivation sync runs a new query after the store changes, so its result lands in
 * the registry a moment after `applyPlan` returns. Resolve once every result is there, on abort,
 * or after `RESULT_WAIT_MS` with whatever has arrived.
 */
const waitForResults = (resultIds: readonly string[], signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const allThere = () => resultIds.every((id) => queryResultRegistry.get(id) !== undefined);
    if (allThere() || signal.aborted) return resolve();
    const finish = () => {
      unsubscribe();
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const unsubscribe = queryResultRegistry.subscribe(() => {
      if (allThere()) finish();
    });
    const timer = setTimeout(finish, RESULT_WAIT_MS);
    signal.addEventListener("abort", finish);
  });

/** The nodes the plan's results hold (at most the answer's node cap) and the links among them. */
const drawnNodesAndLinks = (resultIds: readonly string[]): { nodes: AnswerNode[]; links: AnswerLink[] } => {
  const graph = useGraphStore.getState().brain.graph;
  const ids = new Set<string>();
  for (const resultId of resultIds) {
    for (const id of queryResultNodeIds(resultId)) {
      if (ids.size >= ANSWER_LIMITS.nodes) break;
      if (graph.hasNode(id)) ids.add(id);
    }
  }
  const nodes = [...ids].map((id) => {
    const attrs = graph.getNodeAttributes(id);
    return { id, label: String(attrs?.label ?? id).slice(0, 300), kind: String(attrs?.type ?? "").slice(0, 100) };
  });
  const links: AnswerLink[] = [];
  graph.forEachEdge((_key, attrs, source, target) => {
    if (ids.has(source) && ids.has(target) && links.length < ANSWER_LIMITS.links) {
      links.push({ source, target, relation: String(attrs?.type ?? "").slice(0, 100) });
    }
  });
  return { nodes, links };
};

export const usePlannerStore = create<PlannerStore>((set, get) => ({
  state: { phase: "idle" },

  ask: async (prompt, context, owner) => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    inFlight?.abort();
    const controller = new AbortController();
    inFlight = controller;
    const current = () => inFlight === controller;
    set({ state: { phase: "planning", owner, prompt: trimmed, status: "Reading the Scene" } });
    try {
      const { scene, compileContext } = readPlannerScene(context);
      let outcome: PlannerOutcome;
      let local = false;
      try {
        outcome = await runPlanner(
          trimmed,
          {
            requestTurn: requestPlanTurn,
            scene,
            compileContext,
            onStatus: (status) => {
              if (current()) set({ state: { phase: "planning", owner, prompt: trimmed, status } });
            },
          },
          controller.signal
        );
      } catch (error) {
        // Only when the server cannot plan (no model key, not signed in, offline: the request itself
        // failed, which is what carries a cause), so Pro always gets the model.
        if (!(error instanceof PlannerError) || error.cause === undefined || controller.signal.aborted) throw error;
        if (current()) set({ state: { phase: "planning", owner, prompt: trimmed, status: "Planning on this device" } });
        const asked = await planLocally(trimmed, compileContext, { sceneRoute: context.sceneRoute });
        if (!current()) return;
        if (!asked) {
          throw new PlannerError(
            `${error.message} Asking in plain words is Pro. On this device you can ask "how is A connected to B" or "what is around A".`,
            { cause: error }
          );
        }
        if ("message" in asked) throw new PlannerError(asked.message, { cause: error });
        outcome = asked.outcome;
        local = true;
      }
      if (current()) set({ state: { phase: "ready", owner, prompt: trimmed, ...outcome, ...(local ? { local: true as const } : {}) } });
    } catch (error) {
      if (!current() || controller.signal.aborted) return;
      const message = error instanceof PlannerError ? error.message : "Could not make a plan right now.";
      if (!(error instanceof PlannerError)) console.error("Query planner failed", error);
      set({ state: { phase: "error", owner, prompt: trimmed, message } });
    } finally {
      if (current()) inFlight = null;
    }
  },

  run: async (sourceId) => {
    const { state } = get();
    if (state.phase !== "ready" || state.compiled.steps.length === 0) return null;
    const { owner, prompt, plan, local } = state;
    inFlight?.abort();
    const controller = new AbortController();
    inFlight = controller;
    const current = () => inFlight === controller;
    set({ state: { phase: "applied", owner, prompt, plan, answer: { status: "loading" } } });
    let applied: AppliedPlan;
    try {
      applied = await applyPlan(plan.label, state.compiled, sourceId ? { sourceId } : {});
    } catch (error) {
      if (current()) {
        set({ state: { phase: "error", owner, prompt, message: errorMessage(error, "Could not run the plan.") } });
        inFlight = null;
      }
      return null;
    }
    if (!current()) return applied;
    // A plan made on the device has no written answer: that is Pro.
    const resultIds = local ? [] : resultIdsOf(applied.queryIds);
    if (resultIds.length > 0) await waitForResults(resultIds, controller.signal);
    if (!current()) return applied;
    const { nodes, links } = drawnNodesAndLinks(resultIds);
    if (nodes.length === 0) {
      set({ state: { phase: "applied", owner, prompt, plan, answer: { status: "none" } } });
      inFlight = null;
      return applied;
    }
    try {
      const { text } = await requestAnswer({ question: prompt, nodes, links }, controller.signal);
      const labels = Object.fromEntries(nodes.map((node) => [node.id, node.label]));
      if (current()) set({ state: { phase: "applied", owner, prompt, plan, answer: { status: "done", text, labels } } });
    } catch (error) {
      if (!current() || controller.signal.aborted) return applied;
      const message = error instanceof AnswerError ? error.message : "Could not write an answer right now.";
      set({ state: { phase: "applied", owner, prompt, plan, answer: { status: "failed", message } } });
    } finally {
      if (current()) inFlight = null;
    }
    return applied;
  },

  cancel: () => {
    inFlight?.abort();
    inFlight = null;
    if (get().state.phase !== "idle") set({ state: { phase: "idle" } });
  },
}));
