import type { ComponentType } from "react";

import { useSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import type { RadialForceParams } from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import {
  D3_FORCE_TYPES,
  FORCE_TYPES,
} from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";
import { GravitySinksGizmo } from "@/features/scene/graph/simulation/domain/forceEngine/GravitySinksGizmo";
import type {
  ForceGizmoProps,
  ForceType,
} from "@/features/scene/graph/simulation/domain/forceEngine/types";

// Production simulation runs in the worker; this flat type→gizmo map is the only
// thing `ForceDebugLayer` reads to render main-thread debug gizmos.

const CenterGizmo: ComponentType<ForceGizmoProps<{ strength: number }>> = ({
  params,
}) => {
  const strength = params?.strength ?? 0;
  if (!Number.isFinite(strength) || strength === 0) return null;
  return <axesHelper args={[600]} />;
};

const RadialGizmo: ComponentType<ForceGizmoProps<RadialForceParams>> = ({
  params,
}) => {
  const radius = params?.radius ?? 0;
  const strength = params?.strength ?? 0;
  // Chrome, not data: the theme's gizmo ink, following a light/dark switch (audit D14).
  const { gizmo } = useSceneTheme();
  if (!Number.isFinite(radius) || radius <= 0) return null;
  if (!Number.isFinite(strength) || strength === 0) return null;

  return (
    <mesh>
      <sphereGeometry args={[radius, 32, 16]} />
      <meshBasicMaterial wireframe color={gizmo.wire} transparent opacity={0.2} />
    </mesh>
  );
};

/** Debug gizmos keyed by force type. Only these three force types render a
 *  gizmo in `ForceDebugLayer`; every other type resolves to `undefined`. */
export const FORCE_GIZMOS: Partial<
  Record<ForceType, ComponentType<ForceGizmoProps>>
> = {
  [D3_FORCE_TYPES.CENTER]: CenterGizmo as ComponentType<ForceGizmoProps>,
  [D3_FORCE_TYPES.RADIAL]: RadialGizmo as ComponentType<ForceGizmoProps>,
  [FORCE_TYPES.GRAVITY_SINKS]: GravitySinksGizmo as ComponentType<ForceGizmoProps>,
};
