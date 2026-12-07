import { create } from "zustand";

import {
  createInteractionPolicy,
  defaultInteractionPolicy,
  type InteractionPolicy,
} from "@/features/interaction/policy/InteractionPolicy";
import {
  getPointerCapability,
  pointerCapabilityDetector,
  type PointerCapability,
} from "@/shared/hooks/usePointerCapability";

interface InteractionPolicyState {
  policy: InteractionPolicy;
  /**
   * Kept in sync with the shared pointer-capability oracle (see
   * shared/hooks/usePointerCapability.ts). Handlers/adapters should read
   * capability here rather than sniffing matchMedia themselves.
   */
  pointerCapability: PointerCapability;
  setPolicy: (policy: InteractionPolicy) => void;
  updatePolicy: (partial: Partial<InteractionPolicy>) => void;
  resetPolicy: () => void;
}

export const useInteractionPolicyStore = create<InteractionPolicyState>((set) => {
  pointerCapabilityDetector.subscribe(() => {
    set({ pointerCapability: getPointerCapability() });
  });

  return {
    policy: defaultInteractionPolicy,
    pointerCapability: getPointerCapability(),
    setPolicy: (policy) => set({ policy }),
    updatePolicy: (partial) =>
      set((state) => ({ policy: createInteractionPolicy({ ...state.policy, ...partial }) })),
    resetPolicy: () => set({ policy: defaultInteractionPolicy }),
  };
});
