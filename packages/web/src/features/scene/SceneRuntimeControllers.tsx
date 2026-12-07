import { useDerivationSync } from "@/features/scene/derivation/useDerivationSync";
import { useQuerySinkForces } from "@/features/scene/derivation/useQuerySinkForces";
import { useSinkFrameProjection } from "@/features/scene/graph/simulation/hooks/useSinkFrameProjection";
import { useSemanticQueryDescriptors } from "@/features/scene/hooks/useSemanticQueryDescriptors";
import { useAutoFrameOnResult } from "@/features/scene/query-explorer/useAutoFrameOnResult";
import { useProjectionQuerySync } from "@/features/scene/query-explorer/useProjectionQuerySync";
import { useRecentResultGlow } from "@/features/scene/query-explorer/useRecentResultGlow";
import { useSemanticQueryRuntime } from "@/features/scene/query-explorer/useSemanticQueryRuntime";

const AutoFrameController = () => {
  useAutoFrameOnResult();
  return null;
};

const RecentResultGlowController = () => {
  useRecentResultGlow();
  return null;
};

const QuerySinkForces = () => {
  useQuerySinkForces();
  return null;
};

const SinkFrameProjection = () => {
  useSinkFrameProjection();
  return null;
};

const ProjectionQuerySync = () => {
  useProjectionQuerySync();
  return null;
};

const SemanticQueryRuntime = () => {
  const semanticDescriptors = useSemanticQueryDescriptors();
  useSemanticQueryRuntime({ descriptors: semanticDescriptors, enabled: true });
  return null;
};

/**
 * Orchestrator component that mounts and executes all non-visual hooks
 * and query runtimes driving the 3D scene.
 */
export const SceneRuntimeControllers = () => {
  useDerivationSync();

  return (
    <>
      <QuerySinkForces />
      <SinkFrameProjection />
      <ProjectionQuerySync />
      <SemanticQueryRuntime />
      <AutoFrameController />
      <RecentResultGlowController />
    </>
  );
};
