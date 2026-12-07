import { useShallow } from "zustand/react/shallow";

import { useGraphStore } from "@/entities/brain/store";
import { FORCE_GIZMOS } from "@/features/scene/graph/simulation/domain/forceEngine/forceGizmos";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useSimulationConfigStore } from "@/shared/store";

export const ForceDebugLayer = () => {
  const isEmpty = useGraphStore((s) => {
    let empty = true;
    s.brain.graph.forEachNode(() => {
      empty = false;
    });
    return empty;
  });
  const { specs } = useSimulationStore(
    useShallow((state) => ({
      specs: state.lastAppliedForceSpecs,
    }))
  );
  const { enabled, gizmosById } = useSimulationConfigStore(
    useShallow((state) => ({
      enabled: state.debugForceGizmosEnabled,
      gizmosById: state.forceGizmoEnabledById,
    }))
  );

  if (isEmpty || !enabled) return null;

  return (
    <>
      {(specs as ForceSpec[]).map((spec) => {
        if (!spec.enabled) return null;
        if (gizmosById[spec.id] === false) return null;
        const Gizmo = FORCE_GIZMOS[spec.type];
        if (!Gizmo) return null;
        return <Gizmo key={spec.id} id={spec.id} type={spec.type} params={spec.params} />;
      })}
    </>
  );
};
