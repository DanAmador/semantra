import { create } from "zustand";

import { EMPTY_FOLD_PLAN, type FoldPlan } from "./foldPlan";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";

/**
 * The fold plan the derivation worked out for the brain now (ticket semantra/supernodes/044):
 * `useDerivationSync` is the only writer. The registry's `system:fold-hide` entry and the
 * projection's fold overlay (`projection/foldOverlay.ts`) read it, so the plan is worked out
 * once. The plan belongs to one brain: a brain it was not made for reads as no plan.
 */
export const useFoldPlanStore = create<{ brain: GraphologyBrain | null; plan: FoldPlan }>(() => ({
  brain: null,
  plan: EMPTY_FOLD_PLAN,
}));

export const publishFoldPlan = (brain: GraphologyBrain, plan: FoldPlan): void => {
  const state = useFoldPlanStore.getState();
  if (state.brain === brain && state.plan === plan) return;
  useFoldPlanStore.setState({ brain, plan });
};

/** The plan for this brain; no plan (nothing folded) for a brain it was not published for. */
export const foldPlanOf = (brain: GraphologyBrain): FoldPlan => {
  const state = useFoldPlanStore.getState();
  return state.brain === brain ? state.plan : EMPTY_FOLD_PLAN;
};
