import { ANSWER_LIMITS, type AnswerLink, type AnswerNode, type Plan } from "@semantra/core/api";
import { create } from "zustand";

import { AnswerError, requestAnswer } from "./answerClient";
import { applyPlan, type AppliedPlan } from "./applyPlan";
import { askGateOf, type AskGate } from "./askGate";
import type { CompiledPlan } from "./compilePlan";
import { planLocally } from "./localAsk";
import { withPassages } from "./notePassages";
import { PlannerError, requestPlanTurn } from "./planClient";
import { readPlannerScene } from "./readPlannerScene";
import { runPlanner, type PlannerOutcome } from "./runPlanner";

import { useGraphStore } from "@/entities/brain/store";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import { readNoteAt, type FileNodeAt } from "@/entities/query/lib/importedConnector/fileNodes";
import { IMPORTED_DATASET_PROPERTY } from "@/entities/query/lib/importedConnector/datasetGraph";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { resolveProducerTargets } from "@/features/scene/derivation/resolveProducerTargets";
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
  | { status: "done"; text: string; labels: Record<string, string>; /** Notes whose words it was written from. */ passages: number }
  | { status: "failed"; message: string; gate?: AskGate };

export type PlannerState =
  | { phase: "idle" }
  | { phase: "planning"; owner: PlannerOwner; prompt: string; status: string }
  | { phase: "ready"; owner: PlannerOwner; prompt: string; plan: Plan; compiled: CompiledPlan; /** Planned on this device: why the model did not. */ local?: string; gate?: AskGate }
  | { phase: "applied"; owner: PlannerOwner; prompt: string; plan: Plan; answer: PlanAnswer }
  | { phase: "error"; owner: PlannerOwner; prompt: string; message: string; gate?: AskGate };

interface PlannerStore {
  state: PlannerState;
  ask: (prompt: string, context: QueryTextContext, owner: PlannerOwner) => Promise<void>;
  /** Run the ready plan; null when there is none. */
  run: (sourceId?: string) => Promise<AppliedPlan | null>;
  /** Drop whatever is open, aborting a plan in flight. */
  cancel: () => void;
}

let inFlight: AbortController | null = null;

/**
 * The nodes the plan's queries drew (at most the answer's node cap) and the links among them, read
 * as the Scene reads them: a pipeline query is walked live, so it has no registry record to wait
 * for, and a remote one registered its result before `applyPlan` returned.
 */
const drawnNodesAndLinks = (queryIds: readonly string[]): { nodes: AnswerNode[]; links: AnswerLink[] } => {
  const brain = useGraphStore.getState().brain;
  const graph = brain.graph;
  const queries = useNamedQueryStore.getState().queries;
  const ids = new Set<string>();
  for (const queryId of queryIds) {
    const query = queries.find((candidate) => candidate.id === queryId);
    for (const id of (query && resolveProducerTargets(brain, query)?.nodes) || []) {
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

/** The vault note a node was read from, or null for a node that is no vault note. */
const noteAt = (id: string): FileNodeAt | null => {
  const attrs = useGraphStore.getState().brain.graph.getNodeAttributes(id);
  const properties = (attrs?.properties ?? {}) as Record<string, unknown>;
  const datasetId = properties[IMPORTED_DATASET_PROPERTY];
  const path = properties.path;
  if (typeof datasetId !== "string" || typeof path !== "string" || !/\.md$/i.test(path)) return null;
  return { datasetId, path };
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
      let local: string | undefined;
      let gate: AskGate | undefined;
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
        gate = askGateOf(error);
        if (current()) set({ state: { phase: "planning", owner, prompt: trimmed, status: "Planning on this device" } });
        const asked = await planLocally(trimmed, compileContext, {
          sceneRoute: context.sceneRoute,
          // At a gate the person is waiting to hear about it: word rules alone, no model to load first.
          ...(gate ? { embed: null } : {}),
        });
        if (!current()) return;
        if (!asked) {
          throw new PlannerError(
            `${error.message} On this device you can ask "how is A connected to B" or "what is around A".`,
            { cause: error.cause }
          );
        }
        if ("message" in asked) throw new PlannerError(asked.message, { cause: error.cause });
        outcome = asked.outcome;
        local = error.message;
      }
      if (current()) set({ state: { phase: "ready", owner, prompt: trimmed, ...outcome, ...(local ? { local, gate } : {}) } });
    } catch (error) {
      if (!current() || controller.signal.aborted) return;
      const message = error instanceof PlannerError ? error.message : "Could not make a plan right now.";
      if (!(error instanceof PlannerError)) console.error("Query planner failed", error);
      set({ state: { phase: "error", owner, prompt: trimmed, message, gate: askGateOf(error) } });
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
    try {
      const { nodes, links } = drawnNodesAndLinks(local ? [] : applied.queryIds);
      if (nodes.length === 0) {
        set({ state: { phase: "applied", owner, prompt, plan, answer: { status: "none" } } });
        return applied;
      }
      const told = await withPassages(prompt, nodes, noteAt, readNoteAt);
      if (!current()) return applied;
      const { text } = await requestAnswer({ question: prompt, nodes: told, links }, controller.signal);
      const passages = told.filter((node) => node.text !== undefined).length;
      const labels = Object.fromEntries(nodes.map((node) => [node.id, node.label]));
      if (current()) set({ state: { phase: "applied", owner, prompt, plan, answer: { status: "done", text, labels, passages } } });
    } catch (error) {
      if (!current() || controller.signal.aborted) return applied;
      const message = error instanceof AnswerError ? error.message : "Could not write an answer right now.";
      set({ state: { phase: "applied", owner, prompt, plan, answer: { status: "failed", message, gate: askGateOf(error) } } });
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
