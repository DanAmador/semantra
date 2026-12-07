import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, type ComponentType } from "react";
import type { Group } from "three";

import { useInteractionBinderFactory } from "@/features/interaction/hooks";
import type { InteractionTarget } from "@/features/interaction/intents";
import { useSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import type { GravitySinksParams } from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import type { ForceGizmoProps } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { useSimulationConfigStore } from "@/shared/store";

const coreRadiusFrom01 = (coreRadius01: number): number => {
  const clamped = Math.max(0, Math.min(1, coreRadius01));
  return 30 + (650 - 30) * clamped;
};

const getSinkTargetFromArgs = (args: unknown[] | undefined) =>
  (args?.[0] as InteractionTarget | null) ?? null;

const SINK_INTERACTION_CAPABILITIES = { dragPointerButtons: 1 };

const GravitySinkGizmo = ({
  sinkId,
  coreRadius01,
}: {
  sinkId: string;
  coreRadius01: number;
}) => {
  const target = useMemo<InteractionTarget>(
    () => ({
      type: "gravitySink",
      id: sinkId,
      get worldPosition() {
        const spec =
          useSimulationConfigStore.getState().getForceSpecById("gravitySinks");
        const params = (spec?.params as GravitySinksParams) ?? null;
        const sinkData = params?.sinks?.find(
          (s) => String(s?.id ?? "") === sinkId
        );
        return {
          x: sinkData?.position?.x ?? 0,
          y: sinkData?.position?.y ?? 0,
          z: sinkData?.position?.z ?? 0,
        };
      },
    }),
    [sinkId]
  );

  const handlers = useInteractionBinderFactory({
    target,
    bindArg: target,
    getTargetFromArgs: getSinkTargetFromArgs,
    capabilities: SINK_INTERACTION_CAPABILITIES,
    lockReasonPrefix: "sink-interaction",
  });

  const groupRef = useRef<Group | null>(null);

  const initialPos = useMemo(() => {
    const spec =
      useSimulationConfigStore.getState().getForceSpecById("gravitySinks");
    const params = (spec?.params as GravitySinksParams) ?? null;
    const sinkData = params?.sinks?.find(
      (s) => String(s?.id ?? "") === sinkId
    );
    return {
      x: sinkData?.position?.x ?? 0,
      y: sinkData?.position?.y ?? 0,
      z: sinkData?.position?.z ?? 0,
    };
  }, [sinkId]);

  useFrame(() => {
    if (!groupRef.current) return;
    const spec =
      useSimulationConfigStore.getState().getForceSpecById("gravitySinks");
    const params = (spec?.params as GravitySinksParams) ?? null;
    const sinkData = params?.sinks?.find(
      (s) => String(s?.id ?? "") === sinkId
    );
    if (sinkData?.position) {
      groupRef.current.position.set(
        sinkData.position.x,
        sinkData.position.y,
        sinkData.position.z
      );
    }
  });

  const coreRadius = coreRadiusFrom01(coreRadius01);
  // Chrome, not data: the theme's gizmo ink, following a light/dark switch (audit D14).
  const { gizmo } = useSceneTheme();

  return (
    <group ref={groupRef} position={[initialPos.x, initialPos.y, initialPos.z]}>
      {coreRadius > 0 && (
        <mesh raycast={() => null}>
          <sphereGeometry args={[coreRadius, 24, 12]} />
          <meshBasicMaterial
            wireframe
            color={gizmo.wire}
            transparent
            opacity={0.14}
          />
        </mesh>
      )}

      <mesh {...handlers}>
        <sphereGeometry args={[28, 20, 12]} />
        <meshBasicMaterial color={gizmo.handle} transparent opacity={0.9} />
      </mesh>
    </group>
  );
};

export const GravitySinksGizmo: ComponentType<
  ForceGizmoProps<GravitySinksParams>
> = ({ params }) => {
  const sinks = (params?.sinks ?? []).map((sink) => ({
    id: String(sink?.id ?? ""),
    strength01: sink.strength01 ?? 1,
  }));
  if (sinks.length === 0) return null;

  const coreRadius01 = Number.isFinite(params?.coreRadius01)
    ? params.coreRadius01
    : 0.25;

  return (
    <>
      {sinks.map((sink) => (
        <GravitySinkGizmo
          key={sink.id}
          sinkId={sink.id}
          coreRadius01={coreRadius01}
        />
      ))}
    </>
  );
};
