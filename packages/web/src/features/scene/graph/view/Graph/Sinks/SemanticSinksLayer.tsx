import { useFrame } from "@react-three/fiber";
import { useMemo, useEffect, useRef, useState, type RefObject } from "react";
import type { Group, Vector3Like } from "three";
import { useShallow } from "zustand/react/shallow";

import { deriveSinkResultDisplay, sinkResultEntry, useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { useInteractionBinderFactory } from "@/features/interaction/hooks";
import type { InteractionTarget } from "@/features/interaction/intents";
import { useSinkSelectionStore } from "@/features/interaction/state/sinkSelectionStore";
import type { SemanticShellFieldParams } from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import { resolveSemanticSinkColor } from "@/features/scene/graph/simulation/domain/semanticSinks";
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
import { SemanticSinkDisc } from "@/features/scene/graph/view/Graph/Sinks/SemanticSinkDisc";
import { SemanticSinkLabel } from "@/features/scene/graph/view/Graph/Sinks/SemanticSinkLabel";
import {
  clearSemanticSinkPreview,
  previewSemanticSink,
} from "@/features/scene/graph/view/Graph/Sinks/sinkHoverPreview";
import { sinkNames } from "@/shared/lib/sinkNames";
import { useSimulationConfigStore } from "@/shared/store";

const EMPTY_SINKS: SemanticShellSinkDescriptor<unknown>[] = [];
const EMPTY_MAPPING: Record<string, unknown> = {};

type SemanticSinkMapping = ReturnType<typeof resolveSemanticShellRadiusMapping>;

/** The plane sinks render onto; `null` = 3D (raw stored position). Precomputed once per
 * `projectionFrame` change so no component below re-derives the normal per render/tick. */
export interface SinkPlaneFrame {
  normal: Vector3Like;
  origin: Vector3Like;
}

const useSemanticSinkTarget = (sinkId: string, planeFrame: SinkPlaneFrame | null, boundsRef: RefObject<InteractionTarget["getScreenBounds"]>) =>
  useMemo<InteractionTarget>(
    () => ({
      type: "semanticSink",
      id: sinkId,
      getScreenBounds: () => boundsRef.current?.() ?? null,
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
    [sinkId, planeFrame, boundsRef],
  );

/** What the sink holds, in the few letters its name has room for, and whether that is nothing. */
const useSinkHolding = (sinkId: string): { count: string; empty: boolean } => {
  const holding = useSemanticQueryResultStore((state) => {
    const display = deriveSinkResultDisplay(sinkResultEntry(state.entries, sinkId), null);
    if (display?.kind === "scored" || display?.kind === "stale") return display.count;
    return display?.kind === "waiting" ? "waiting" : null;
  });
  return { count: holding === null ? "" : String(holding), empty: typeof holding !== "number" || holding === 0 };
};

const getSinkTargetFromArgs = (args: unknown[] | undefined) =>
  (args?.[0] as InteractionTarget | null) ?? null;

const SINK_INTERACTION_CAPABILITIES = { dragPointerButtons: 1 };

const SemanticSink = ({
  sink,
  mapping,
  planeFrame,
}: {
  sink: SemanticShellSinkDescriptor<unknown>;
  mapping: SemanticSinkMapping;
  planeFrame: SinkPlaneFrame | null;
}) => {
  const boundsRef = useRef<InteractionTarget["getScreenBounds"]>(undefined);
  const target = useSemanticSinkTarget(sink.id, planeFrame, boundsRef);
  const handlers = useInteractionBinderFactory({
    target,
    bindArg: target,
    getTargetFromArgs: getSinkTargetFromArgs,
    capabilities: SINK_INTERACTION_CAPABILITIES,
    lockReasonPrefix: "sink-interaction",
  });

  const groupRef = useRef<Group | null>(null);
  const [hot, setHot] = useState(false);
  const selected = useSinkSelectionStore(({ selectedSink }) => selectedSink?.type === "semanticSink" && selectedSink.id === sink.id);
  const { count, empty } = useSinkHolding(sink.id);

  // Hovering the sink's name previews its query's result set (1:1 with its NamedQuery).
  const labelHandlers = useMemo(
    () => ({
      ...handlers,
      onPointerOver: () => {
        setHot(true);
        previewSemanticSink(sink.id);
      },
      onPointerOut: () => {
        setHot(false);
        clearSemanticSinkPreview(sink.id);
      },
    }),
    [handlers, sink.id],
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
  const name = String(sink?.queryText ?? "").trim() || sinkNames().unnamed;

  if (!target.id) return null;

  return (
    <group ref={groupRef} position={[initialPos.x, initialPos.y, initialPos.z]}>
      <SemanticSinkDisc radius={radius} color={sinkColor} hot={hot} selected={selected} empty={empty} />
      <SemanticSinkLabel name={name} count={count} color={sinkColor} radius={radius} hot={hot} selected={selected} handlers={labelHandlers} boundsRef={boundsRef} />
    </group>
  );
};

export const SemanticSinksLayer = () => {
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
        mapping,
      ),
    [mapping],
  );

  if (!enabled) return null;
  if (sinks.length === 0) return null;

  return (
    <>
      {sinks.map((sink) => (
        <SemanticSink
          key={sink.id}
          sink={sink}
          mapping={resolvedMapping}
          planeFrame={planeFrame}
        />
      ))}
    </>
  );
};
