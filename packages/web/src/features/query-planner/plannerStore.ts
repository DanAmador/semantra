import type { Plan } from "@semantra/core/api";
import { create } from "zustand";

import { applyPlan, type AppliedPlan } from "./applyPlan";
import type { CompiledPlan } from "./compilePlan";
import { PlannerError, requestPlanTurn } from "./planClient";
import { readPlannerScene } from "./readPlannerScene";
import { runPlanner } from "./runPlanner";

import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";

/**
 * The palette's planning state (spec "Palette and card"): idle, planning (with what it is doing),
 * a plan ready to run, or an error in plain words. A store, not component state, because the
 * dialog's Escape handler must know a plan is open (Radix catches Escape before the input does).
 */

/** Which palette asked: the ⌘K dialog or the empty Scene's box (inline). Only that one shows the card. */
export type PlannerOwner = "dialog" | "inline";

export type PlannerState =
  | { phase: "idle" }
  | { phase: "planning"; owner: PlannerOwner; prompt: string; status: string }
  | { phase: "ready"; owner: PlannerOwner; prompt: string; plan: Plan; compiled: CompiledPlan }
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
      const outcome = await runPlanner(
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
      if (current()) set({ state: { phase: "ready", owner, prompt: trimmed, ...outcome } });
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
    set({ state: { phase: "idle" } });
    return applyPlan(state.plan.label, state.compiled, sourceId ? { sourceId } : {});
  },

  cancel: () => {
    inFlight?.abort();
    inFlight = null;
    if (get().state.phase !== "idle") set({ state: { phase: "idle" } });
  },
}));
