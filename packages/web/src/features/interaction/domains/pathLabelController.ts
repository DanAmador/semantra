import type { SimulationWarmRequest } from "@/shared/types/simulation";

interface PathLabelControllerDependencies {
  getPathNodeIds: () => Set<string>;
  setLegibilityEnabled: (enabled: boolean) => void;
  isSimulationActive: () => boolean;
  setForceOverlayEnabled: (id: string, enabled: boolean) => void;
  warmSimulation: (
    reason: string,
    options?: Partial<SimulationWarmRequest>
  ) => void;
  coolSimulation: (reason: string) => void;
}

export interface PathLabelController {
  activatePathLabels: () => void;
  deactivatePathLabels: () => void;
}

const PATH_LABEL_OVERLAY_ID = "path-label-legibility";
const PATH_LABEL_WARM_REASON = "path-label-layout";

export const createPathLabelController = (
  deps: PathLabelControllerDependencies
): PathLabelController => {
  const activatePathLabels = () => {
    const pathNodeIds = deps.getPathNodeIds();
    if (pathNodeIds.size === 0) return;

    deps.setLegibilityEnabled(true);

    if (!deps.isSimulationActive()) {
      return;
    }

    deps.setForceOverlayEnabled(PATH_LABEL_OVERLAY_ID, true);
    deps.warmSimulation(PATH_LABEL_WARM_REASON, {
      alphaTarget: 0.4,
      alpha: 1.0,
    });
  };

  const deactivatePathLabels = () => {
    deps.setLegibilityEnabled(false);

    if (!deps.isSimulationActive()) {
      return;
    }

    deps.setForceOverlayEnabled(PATH_LABEL_OVERLAY_ID, false);
    deps.coolSimulation(PATH_LABEL_WARM_REASON);
  };

  return {
    activatePathLabels,
    deactivatePathLabels,
  };
};
