import { useThree, useFrame, type ThreeEvent } from "@react-three/fiber";
import { useMemo, useEffect, useRef, useState } from "react";
import { AdditiveBlending, BackSide, SphereGeometry, Group, type Mesh, type Vector3Like } from "three";
import { useShallow } from "zustand/react/shallow";

import { useInteractionBinderFactory } from "@/features/interaction/hooks";
import type { InteractionTarget } from "@/features/interaction/intents";
import type { SemanticShellFieldParams } from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import {
  resolveSemanticSinkColor,
  resolveSinkLabel,
  resolveSinkSummary,
  SEMANTIC_SINK_VENN_LAYER,
} from "@/features/scene/graph/simulation/domain/semanticSinks";
import {
  planeNormalFromQuaternion,
  projectPointOntoPlane,
  signedPlaneDistance,
} from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import {
  resolveSemanticShellRadiusMapping,
  resolveSemanticShellSinkRadius,
  type SemanticShellSinkDescriptor,
} from "@/features/scene/graph/simulation/forces/semanticShellFieldForce";
import { SemanticSinkLabel } from "@/features/scene/graph/view/Graph/Sinks/SemanticSinkLabel";
import {
  clearSemanticSinkPreview,
  previewSemanticSink,
} from "@/features/scene/graph/view/Graph/Sinks/sinkHoverPreview";
import { useSimulationConfigStore } from "@/shared/store";

const hitTargetGeometry = new SphereGeometry(80, 12, 8);
const handleGeometry = new SphereGeometry(48, 20, 12);
const shellGeometry = new SphereGeometry(1, 28, 14);

const EMPTY_SINKS: SemanticShellSinkDescriptor<unknown>[] = [];
const EMPTY_MAPPING: Record<string, unknown> = {};

type SemanticSinkMapping = ReturnType<typeof resolveSemanticShellRadiusMapping>;

/** The plane sinks render onto; `null` = 3D (raw stored position). Precomputed once per
 * `projectionFrame` change so no component below re-derives the normal per render/tick. */
export interface SinkPlaneFrame {
  normal: Vector3Like;
  origin: Vector3Like;
}

const useSemanticSinkTarget = (sinkId: string, planeFrame: SinkPlaneFrame | null) =>
  useMemo<InteractionTarget>(
    () => ({
      type: "semanticSink",
      id: sinkId,
      get worldPosition() {
        const spec = useSimulationConfigStore.getState().getForceSpecById("semanticSinks");
        const params = (spec?.params as SemanticShellFieldParams) ?? null;
        const sinkData = params?.sinks?.find((s) => String(s?.id ?? "") === sinkId);
        const raw = {
          x: Number(sinkData?.position?.x ?? 0),
          y: Number(sinkData?.position?.y ?? 0),
          z: Number(sinkData?.position?.z ?? 0),
        };
        return planeFrame ? projectPointOntoPlane(raw, planeFrame.normal, planeFrame.origin) : raw;
      },
    }),
    [sinkId, planeFrame],
  );


const SemanticSinkShell = ({
  radius,
  color,
  userData,
}: {
  radius: number;
  color: number;
  userData: Record<string, unknown>;
}) => {
  const vennMeshRef = useRef<Mesh | null>(null);

  useEffect(() => {
    if (!vennMeshRef.current) return;
    vennMeshRef.current.layers.set(SEMANTIC_SINK_VENN_LAYER);
  }, []);

  if (radius <= 0) return null;

  return (
    <mesh raycast={() => null} ref={vennMeshRef} userData={userData} geometry={shellGeometry} scale={[radius, radius, radius]}>
      <meshBasicMaterial side={BackSide} color={color} transparent opacity={0.1} blending={AdditiveBlending} depthWrite={false} />
    </mesh>
  );
};

const SemanticSinkHitTarget = ({
  handlers,
}: {
  handlers: Record<string, (e: ThreeEvent<PointerEvent>) => void>;
}) => (
  <mesh
    {...(handlers as unknown as Record<string, (e: ThreeEvent<PointerEvent>) => void>)}
    geometry={hitTargetGeometry}
  >
    <meshBasicMaterial transparent opacity={0.05} depthWrite={false} />
  </mesh>
);

const SemanticSinkHandle = ({ color }: { color: number }) => (
  <mesh raycast={() => null} geometry={handleGeometry}>
    <meshStandardMaterial
      color={color}
      emissive={2}
      transparent
      opacity={0.92}
    />
  </mesh>
);
const getSinkTargetFromArgs = (args: unknown[] | undefined) =>
  (args?.[0] as InteractionTarget | null) ?? null;

const SINK_INTERACTION_CAPABILITIES = { dragPointerButtons: 1 };

const SemanticSink = ({
  sink,
  index,
  mapping,
  planeFrame,
}: {
  sink: SemanticShellSinkDescriptor<unknown>;
  index: number;
  mapping: SemanticSinkMapping;
  planeFrame: SinkPlaneFrame | null;
}) => {
  const target = useSemanticSinkTarget(sink.id, planeFrame);
  const handlers = useInteractionBinderFactory({
    target,
    bindArg: target,
    getTargetFromArgs: getSinkTargetFromArgs,
    capabilities: SINK_INTERACTION_CAPABILITIES,
    lockReasonPrefix: "sink-interaction",
  });

  const groupRef = useRef<Group | null>(null);

  // Hovering the sink previews its query's result set (1:1 with its NamedQuery).
  const hoverHandlers = useMemo(
    () => ({
      onPointerOver: () => previewSemanticSink(sink.id),
      onPointerOut: () => clearSemanticSinkPreview(sink.id),
    }),
    [sink.id],
  );

  // Release the preview on unmount (deleted, force toggled off); ownership-checked.
  useEffect(() => () => clearSemanticSinkPreview(sink.id), [sink.id]);

  // Projected onto the plane (when active) so the first render never flashes off-plane.
  const initialPos = useMemo(() => {
    const spec = useSimulationConfigStore.getState().getForceSpecById("semanticSinks");
    const params = (spec?.params as SemanticShellFieldParams) ?? null;
    const sinkData = params?.sinks?.find((s) => String(s?.id ?? "") === sink.id);
    const raw = {
      x: Number(sinkData?.position?.x ?? 0),
      y: Number(sinkData?.position?.y ?? 0),
      z: Number(sinkData?.position?.z ?? 0),
    };
    return planeFrame ? projectPointOntoPlane(raw, planeFrame.normal, planeFrame.origin) : raw;
  }, [sink.id, planeFrame]);

  // Project onto the active plane so a stale off-plane stored z never renders off it;
  // `signedPlaneDistance` is allocation-free since this hot loop must not allocate per tick.
  useFrame(() => {
    if (!groupRef.current) return;
    const spec = useSimulationConfigStore.getState().getForceSpecById("semanticSinks");
    const params = (spec?.params as SemanticShellFieldParams) ?? null;
    const sinkData = params?.sinks?.find((s) => String(s?.id ?? "") === sink.id);
    if (!sinkData?.position) return;
    const { x: px, y: py, z: pz } = sinkData.position;
    if (planeFrame) {
      const pull = signedPlaneDistance(px, py, pz, planeFrame.normal, planeFrame.origin);
      groupRef.current.position.set(
        px - pull * planeFrame.normal.x,
        py - pull * planeFrame.normal.y,
        pz - pull * planeFrame.normal.z,
      );
      return;
    }
    groupRef.current.position.set(px, py, pz);
  });

  const { radius } = resolveSemanticShellSinkRadius(sink, mapping);
  const sinkColor = resolveSemanticSinkColor(sink?.color);
  const queryText = String(sink?.queryText ?? "").trim();
  const labelText =
    queryText.length > 0
      ? resolveSinkSummary(sink, index)
      : resolveSinkLabel(sink, index);

  const vennUserData = useMemo(
    () => ({
      semanticSinkVenn: true,
      semanticSinkId: target.id,
      semanticSinkColor: sinkColor,
    }),
    [sinkColor, target.id],
  );

  if (!target.id) return null;

  return (
    <group ref={groupRef} position={[initialPos.x, initialPos.y, initialPos.z]}>
      <SemanticSinkShell
        radius={radius}
        color={sinkColor}
        userData={vennUserData}
      />
      <SemanticSinkHitTarget
        handlers={
          {
            ...(handlers as unknown as Record<
              string,
              (e: ThreeEvent<PointerEvent>) => void
            >),
            ...hoverHandlers,
          } as Record<string, (e: ThreeEvent<PointerEvent>) => void>
        }
      />
      <SemanticSinkHandle color={sinkColor} />
      <SemanticSinkLabel label={labelText} color={sinkColor} />
    </group>
  );
};

export const SemanticSinksLayer = () => {
  const camera = useThree((state) => state.camera);

  const enabled = useSimulationConfigStore(
    (state) => state.forceSpecs.find((s) => s.id === "semanticSinks")?.enabled === true,
  );

  // Precompute the plane normal once per frame change (never per sink, never per tick).
  const projectionFrame = useSimulationConfigStore((state) => state.projectionFrame);
  const planeFrame = useMemo<SinkPlaneFrame | null>(
    () =>
      projectionFrame
        ? { normal: planeNormalFromQuaternion(projectionFrame.quaternion), origin: projectionFrame.origin }
        : null,
    [projectionFrame],
  );

  const mapping = useSimulationConfigStore(
    useShallow((state) => {
      const spec = state.forceSpecs.find((s) => s.id === "semanticSinks");
      const params = (spec?.params as SemanticShellFieldParams) ?? null;
      return params?.mapping ?? EMPTY_MAPPING;
    }),
  );

  const [sinks, setSinks] = useState(() => {
    const spec = useSimulationConfigStore.getState().forceSpecs.find((s) => s.id === "semanticSinks");
    const params = (spec?.params as SemanticShellFieldParams) ?? null;
    return params?.sinks ?? EMPTY_SINKS;
  });

  useEffect(() => {
    const spec = useSimulationConfigStore.getState().forceSpecs.find((s) => s.id === "semanticSinks");
    const params = (spec?.params as SemanticShellFieldParams) ?? null;
    const initialSinks = params?.sinks ?? EMPTY_SINKS;
    let lastMetadataKey = initialSinks
      .map((s) => `${s.id}:${s.color}:${s.queryText}:${JSON.stringify(s.shell)}`)
      .join("|");

    return useSimulationConfigStore.subscribe((state) => {
      const currentSpec = state.forceSpecs.find((s) => s.id === "semanticSinks");
      const currentParams = (currentSpec?.params as SemanticShellFieldParams) ?? null;
      const nextSinks = currentParams?.sinks ?? EMPTY_SINKS;

      const key = nextSinks
        .map((s) => `${s.id}:${s.color}:${s.queryText}:${JSON.stringify(s.shell)}`)
        .join("|");

      if (key !== lastMetadataKey) {
        lastMetadataKey = key;
        setSinks(nextSinks);
      }
    });
  }, []);

  const resolvedMapping = useMemo(
    () =>
      resolveSemanticShellRadiusMapping(
        mapping as SemanticShellFieldParams["mapping"],
      ),
    [mapping],
  );

  useEffect(() => {
    camera.layers.enable(SEMANTIC_SINK_VENN_LAYER);
  }, [camera]);

  if (!enabled) return null;
  if (sinks.length === 0) return null;

  return (
    <>
      {sinks.map((sink, index) => (
        <SemanticSink
          key={sink.id}
          sink={sink}
          index={index}
          mapping={resolvedMapping}
          planeFrame={planeFrame}
        />
      ))}
    </>
  );
};
