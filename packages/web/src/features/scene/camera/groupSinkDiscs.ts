import { Vector3 } from "three";

import { readDatasetAnchorSinkId } from "@/entities/query/model/semanticQuery";
import type { SemanticShellFieldParams } from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import { planeNormalFromQuaternion, projectPointOntoPlane } from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import {
  resolveSemanticShellRadiusMapping,
  resolveSemanticShellSinkRadius,
} from "@/features/scene/graph/simulation/forces/semanticShellFieldForce";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";

/**
 * Where the sinks of "Group by meaning" are drawn, for a frame of the graph. A sink placed by hand
 * is left out: it may stand anywhere, and Fit is about the graph.
 */
export const groupSinkDiscs = (): { center: Vector3; radius: number }[] => {
  const { forceSpecs, projectionFrame } = useSimulationConfigStore.getState();
  const spec = forceSpecs.find(({ id }) => id === "semanticSinks");
  if (!spec?.enabled) return [];
  const params = spec.params as SemanticShellFieldParams | undefined;
  const mapping = resolveSemanticShellRadiusMapping(params?.mapping);
  const normal = projectionFrame && planeNormalFromQuaternion(projectionFrame.quaternion);
  return (params?.sinks ?? []).flatMap((sink) => {
    if (!sink.position || readDatasetAnchorSinkId(sink.id)?.groupCount === undefined) return [];
    const at = projectionFrame && normal ? projectPointOntoPlane(sink.position, normal, projectionFrame.origin) : sink.position;
    return [{ center: new Vector3(at.x, at.y, at.z), radius: resolveSemanticShellSinkRadius(sink, mapping).radius }];
  });
};
