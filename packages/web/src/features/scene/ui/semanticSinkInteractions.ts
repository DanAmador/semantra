import type { Vector3Like } from "three";

import { upsertQueryAction, removeQueryAction } from "@/entities/query/command/actionBindingCommands";
import { queryMapById } from "@/entities/query/lib/queryHelpers";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import { uniqueHandle, slugifyHandle } from "@/entities/query/model/namedQuery";
import { isNoteGroupsQuery } from "@/entities/query/model/noteGroups";
import { isSinkProducer } from "@/entities/query/model/queryProducerGuards";
import { DEFAULT_SINK_LIMIT } from "@/entities/query/model/semanticQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useRadialMenuStore } from "@/features/interaction/state/radialMenuStore";
import { useSinkSelectionStore } from "@/features/interaction/state/sinkSelectionStore";
import type { ScreenPosition } from "@/features/interaction/types";
import { semanticSinkQueryResultId } from "@/features/scene/derivation/useQuerySinkForces";
import {
  planeNormalFromQuaternion,
  projectPointOntoPlane,
} from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import {
  createSemanticSinkAtPosition,
  normalizeSemanticSinkPosition,
  SEMANTIC_SINK_SPEC_ID,
  type SemanticSinkPatch,
  type SemanticSinkShellPatch,
} from "@/features/scene/ui/semanticSinkModel";
import { sinkNames } from "@/shared/lib/sinkNames";
import {
  resolveSemanticSinkColor,
  toSemanticSinkColorHex,
  resolveRadius01,
} from "@/shared/lib/sinks";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";
import { useSimulationConfigStore } from "@/shared/store";
import type { ProjectionFrame } from "@/shared/types/simulation";

export { SEMANTIC_SINK_SPEC_ID } from "@/features/scene/ui/semanticSinkModel";

// Shell-radius edits don't change sink membership, so nothing else reheats the sim
// when they change; nudge it ourselves so Force-tab edits are visible immediately.
const SINK_PARAM_WARM_REASON = "semantic-sink-param-edit";
const SINK_PARAM_WARM_MS = 1500;
let sinkParamWarmTimer: ReturnType<typeof setTimeout> | null = null;

const nudgeSimulationForSinkEdit = () => {
  const sim = useSimulationConfigStore.getState();
  // Keep-alive only: the sink force self-powers (ALPHA_FLOOR=0.3). A global alpha
  // here would reheat the whole scene and jerk captured nodes out of the sink.
  sim.warmSimulation(SINK_PARAM_WARM_REASON, { alpha: 0, alphaTarget: 0 });
  if (sinkParamWarmTimer) clearTimeout(sinkParamWarmTimer);
  sinkParamWarmTimer = setTimeout(() => {
    useSimulationConfigStore.getState().coolSimulation(SINK_PARAM_WARM_REASON);
    sinkParamWarmTimer = null;
  }, SINK_PARAM_WARM_MS);
};

type AddSemanticSinkOptions = Readonly<{
  openEditor?: boolean;
  screenPosition?: ScreenPosition | null;
}>;

// Projects onto the active frame's plane, or returns unchanged in 3D (no frame).
// Single choke point shared by sink spawn and the frame-activation patch.
const projectOntoActiveFrame = (position: Vector3Like): Vector3Like => {
  const frame = useSimulationConfigStore.getState().projectionFrame;
  if (!frame) return position;
  return projectPointOntoPlane(position, planeNormalFromQuaternion(frame.quaternion), frame.origin);
};

// Captures each sink's stored position before a 2D-entry flatten runs, so the
// one-time projection always starts from the original 3D position even though
// the frame commits in two steps (provisional WORLD_XY, then the settled frame).
export const snapshotSemanticSinkPositions = (): Map<string, Vector3Like> => {
  const map = new Map<string, Vector3Like>();
  for (const sink of getSemanticSinks()) {
    map.set(sink.id, { x: sink.position.x, y: sink.position.y, z: sink.position.z });
  }
  return map;
};

// Snaps every sink onto `frame`'s plane, once per null-to-frame activation (never
// per-tick). `originals`, when given, is the pre-flatten snapshot so sinks project
// from their original position. Sinks stay in-plane on 3D re-entry (no depth-memory restore).
export const projectSemanticSinksOntoFrame = (
  frame: ProjectionFrame,
  originals?: ReadonlyMap<string, Vector3Like>,
): void => {
  const normal = planeNormalFromQuaternion(frame.quaternion);
  for (const sink of getSemanticSinks()) {
    const source = originals?.get(sink.id) ?? sink.position;
    const projected = projectPointOntoPlane(source, normal, frame.origin);
    const unchanged =
      projected.x === sink.position.x &&
      projected.y === sink.position.y &&
      projected.z === sink.position.z;
    if (unchanged) continue;
    patchSemanticSink(sink.id, { position: projected });
  }
};

const getSemanticSinks = () => {
  const queries = useNamedQueryStore.getState().queries;
  const bindings = selectActionBindings(queries).filter(
    (b) => b.action === "attract"
  );
  const queryMap = queryMapById(queries);

  return bindings.map((b) => {
    const q = queryMap.get(b.queryId);
    const sink = q && isSinkProducer(q.producer) ? q.producer : undefined;
    return {
      id: b.queryId,
      position: b.params?.position ?? { x: 0, y: 0, z: 0 },
      handle: q?.handle,
      queryText: sink?.text,
      threshold01: sink?.threshold01,
      radius01: b.params?.shell?.radius01 ?? b.params?.radius ?? 0.08,
      color: resolveSemanticSinkColor(b.params?.color),
      shell: b.params?.shell,
    };
  });
};

export const patchSemanticSink = (
  targetId: string,
  patch: SemanticSinkPatch,
) => {
  if (!targetId) {
    if (import.meta.env.DEV) console.warn("[semanticSinkInteractions] patchSemanticSink called with empty targetId");
    return;
  }

  // 1. Update Query (handle, text, threshold01)
  const namedStore = useNamedQueryStore.getState();
  const query = namedStore.queries.find((q) => q.id === targetId);
  if (query && isSinkProducer(query.producer)) {
    const nextQuery = { ...query };
    const nextProducer = { ...query.producer };
    let queryChanged = false;

    if (patch.handle !== undefined) {
      nextQuery.handle = patch.handle;
      queryChanged = true;
    }
    if (patch.queryText !== undefined) {
      nextProducer.text = patch.queryText;
      nextQuery.label = patch.queryText;
      queryChanged = true;
    }
    if (patch.threshold01 !== undefined) {
      nextProducer.threshold01 = patch.threshold01;
      queryChanged = true;
    }

    if (queryChanged) {
      nextQuery.producer = nextProducer;
      namedStore.upsert(nextQuery);
    }
  }

  // 2. Update ActionBinding (radius01, color, position)
  const binding = selectActionBindings(namedStore.queries).find((b) => b.queryId === targetId && b.action === "attract");
  if (binding) {
    const nextParams = { ...(binding.params ?? {}) };
    let bindingChanged = false;

    if (patch.color !== undefined) {
      nextParams.color = typeof patch.color === "number" ? toSemanticSinkColorHex(patch.color) : patch.color;
      bindingChanged = true;
    }
    if (patch.radius01 !== undefined) {
      nextParams.radius = patch.radius01;
      bindingChanged = true;
    }
    if (patch.position !== undefined) {
      nextParams.position = normalizeSemanticSinkPosition(patch.position);
      bindingChanged = true;
    }

    if (bindingChanged) {
      upsertQueryAction({
        ...binding,
        params: nextParams,
      });
      nudgeSimulationForSinkEdit();
    }
  }
};

export const patchSemanticSinkShell = (
  targetId: string,
  patch: SemanticSinkShellPatch,
) => {
  if (!targetId) {
    if (import.meta.env.DEV) console.warn("[semanticSinkInteractions] patchSemanticSinkShell called with empty targetId");
    return;
  }

  const queries = useNamedQueryStore.getState().queries;
  const binding = selectActionBindings(queries).find((b) => b.queryId === targetId && b.action === "attract");
  if (binding) {
    const prevShell = binding.params?.shell ?? {};
    upsertQueryAction({
      ...binding,
      params: {
        ...binding.params,
        shell: { ...prevShell, ...patch },
      },
    });
    nudgeSimulationForSinkEdit();
  }
};

const openSemanticSinkEditor = (
  targetId: string,
  position: Vector3Like,
  screenPosition?: ScreenPosition | null,
) => {
  if (!targetId || !screenPosition) {
    if (import.meta.env.DEV) console.warn("[semanticSinkInteractions] openSemanticSinkEditor called without targetId or screenPosition");
    return;
  }

  const worldPosition = normalizeSemanticSinkPosition(position);
  useRadialMenuStore
    .getState()
    .openMenu(worldPosition, screenPosition, "semanticSink", targetId, {
      position: worldPosition,
    });
};

export const addSemanticSinkAt = (
  position: Vector3Like,
  options: AddSemanticSinkOptions = {},
) => {
  const sinks = getSemanticSinks();
  // A frame active at spawn time means the sink is born in-plane, not floating
  // until the next frame-activation patch.
  const nextSink = createSemanticSinkAtPosition(sinks, projectOntoActiveFrame(position));

  const handle = uniqueHandle(
    slugifyHandle(nextSink.queryText || sinkNames().one),
    new Set(useNamedQueryStore.getState().queries.map((q) => q.handle))
  );

  const fullSink = {
    ...nextSink,
    handle,
  };

  // 1. Add NamedQuery (sink producer)
  useNamedQueryStore.getState().upsert({
    id: fullSink.id,
    handle: fullSink.handle,
    label: fullSink.queryText || sinkNames().unnamed,
    resultId: semanticSinkQueryResultId(fullSink.id),
    producer: {
      kind: "sink",
      text: fullSink.queryText,
      threshold01: fullSink.threshold01,
      limit: DEFAULT_SINK_LIMIT,
      scope: "attached-scene",
    },
  });

  // 2. Add ActionBinding (action: attract)
  upsertQueryAction({
    queryId: fullSink.id,
    action: "attract",
    enabled: true,
    origin: "user",
    params: {
      color: toSemanticSinkColorHex(fullSink.color),
      radius: resolveRadius01(fullSink),
      position: fullSink.position,
      shell: fullSink.shell,
    },
  });

  const sim = useSimulationConfigStore.getState();
  sim.setForceGizmoEnabled(SEMANTIC_SINK_SPEC_ID, true);
  sim.setDebugForceGizmosEnabled(true);

  useSinkSelectionStore.getState().selectSink({
    type: "semanticSink",
    id: fullSink.id,
  });

  if (options.openEditor !== false) {
    openSemanticSinkEditor(fullSink.id, fullSink.position, options.screenPosition);
  }

  return fullSink;
};

export const removeSemanticSink = (id: string) => {
  const named = useNamedQueryStore.getState();
  const q = named.queries.find((query) => query.id === id);
  if (q) {
    named.removeByHandle(q.handle);
  } else {
    removeQueryAction(id);
  }
};

export const clearSemanticSinks = () => {
  const named = useNamedQueryStore.getState();
  // Their sinks go with them; without them, a "Group by meaning" would stand there with nothing.
  for (const query of named.queries.filter(isNoteGroupsQuery)) named.removeByHandle(query.handle);
  const bindings = selectActionBindings(named.queries).filter((b) => b.action === "attract");
  for (const b of bindings) {
    removeQueryAction(b.queryId);
    const q = named.queries.find((query) => query.id === b.queryId);
    if (q) {
      named.removeByHandle(q.handle);
    }
  }
};

export const createSinkFromQuery = (
  queryText: string,
  patch: Omit<SemanticSinkPatch, "queryText"> = {},
) => {
  const sink = addSemanticSinkAt({ x: 0, y: 0, z: 0 }, { openEditor: false });
  patchSemanticSink(sink.id, { queryText, ...patch });
  return sink;
};
