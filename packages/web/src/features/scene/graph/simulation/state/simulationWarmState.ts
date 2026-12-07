import type { SimulationWarmRequest } from "@/shared/types/simulation";

export type { SimulationWarmRequest } from "@/shared/types/simulation";

const SIMULATION_BASELINE_ALPHA_TARGET = 0;
export const getSimulationBaselineAlphaTarget = (): number =>
  SIMULATION_BASELINE_ALPHA_TARGET;

export const DEFAULT_WARM_REQUEST: SimulationWarmRequest = {
  alphaTarget: 0.3,
  alpha: 1,
};

export const resolveWarmPulse = (
  requests: ReadonlyMap<string, SimulationWarmRequest>,
): { alpha: number; alphaTarget: number } => {
  let alphaTarget = getSimulationBaselineAlphaTarget();
  let alpha = 0;
  requests.forEach((config) => {
    alphaTarget = Math.max(alphaTarget, config.alphaTarget);
    alpha = Math.max(alpha, config.alpha);
  });
  return { alpha, alphaTarget };
};
