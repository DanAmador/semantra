import { afterEach, describe, expect, it, vi } from "vitest";

import { upsertQueryAction } from "@/entities/query/command/actionBindingCommands";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import { DEFAULT_SINK_LIMIT } from "@/entities/query/model/semanticQuery";
import type { ActionBinding } from "@/entities/query/model/unifiedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSinkSelectionStore } from "@/features/interaction/state/sinkSelectionStore";
import {
  resolveSinkShellFromBindingParams,
  semanticSinkQueryResultId,
} from "@/features/scene/derivation/useQuerySinkForces";
import { getForceLabel } from "@/features/scene/panels/modules/Physics/ForceControlSurface";
import {
  DEFAULT_SEMANTIC_SHELL_FIELD_MAPPING,
  resolveSemanticShellSinkRadius,
} from "@/features/scene/graph/simulation/forces/semanticShellFieldForce";
import {
  addSemanticSinkAt,
  createSinkFromQuery,
  patchSemanticSink,
  patchSemanticSinkShell,
  SEMANTIC_SINK_SPEC_ID,
} from "@/features/scene/ui/semanticSinkInteractions";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import { resolveSinkLabel, resolveSinkSummary } from "@/shared/lib/sinks";
import { useSimulationConfigStore } from "@/shared/store";

const initialConfigState = useSimulationConfigStore.getState();
const initialSelectionState = useSinkSelectionStore.getState();

const resetStores = () => {
  useSimulationConfigStore.setState({
    forceSpecs: initialConfigState.forceSpecs,
    forceSpecsEpoch: initialConfigState.forceSpecsEpoch,
    debugForceGizmosEnabled: initialConfigState.debugForceGizmosEnabled,
    forceGizmoEnabledById: initialConfigState.forceGizmoEnabledById,
  });
  useSinkSelectionStore.setState({
    selectedSink: initialSelectionState.selectedSink,
    isEditing: initialSelectionState.isEditing,
  });
  useNamedQueryStore.setState({ queries: [], status: {} });
};

// Shared seed for the radius-propagation contract tests below: seeds a
// NamedQuery + attract binding via the same helpers a real caller would use,
// so the tests exercise the same store wiring as production.
const seedAttractSink = (
  sinkId: string,
  params: NonNullable<ActionBinding["params"]> = {},
) => {
  useNamedQueryStore.getState().upsert({
    id: sinkId,
    // Handle must be unique per sink id: the store drops any other entry
    // already holding a given handle, so a shared literal handle across two
    // seeded sinks would silently evict the first.
    handle: `stablehandle-${sinkId}`,
    label: "alpha",
    producer: {
      kind: "sink",
      text: "alpha",
      threshold01: 0.35,
      limit: DEFAULT_SINK_LIMIT,
      scope: "attached-scene",
    },
  });
  upsertQueryAction({
    queryId: sinkId,
    action: "attract",
    enabled: true,
    origin: "user",
    params: {
      color: "#ff0000",
      position: { x: 1, y: 2, z: 3 },
      ...params,
    },
  });
};

const getSinkBinding = (sinkId: string) =>
  selectActionBindings(useNamedQueryStore.getState().queries).find(
    (b) => b.queryId === sinkId && b.action === "attract"
  );

describe("semantic sink interactions", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetStores();
  });

  it("adds a sink at an explicit position without re-enabling the force", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    useSimulationConfigStore.setState({
      forceSpecs: [{ id: SEMANTIC_SINK_SPEC_ID, type: "custom/semanticSinks", enabled: false, params: { sinks: [] } }],
      forceSpecsEpoch: 0,
      debugForceGizmosEnabled: false,
      forceGizmoEnabledById: {},
    });

    const added = addSemanticSinkAt(
      { x: 11, y: 22, z: 33 },
      { openEditor: false },
    );

    const queries = useNamedQueryStore.getState().queries;
    const bindings = selectActionBindings(queries);

    expect(queries).toHaveLength(1);
    expect(bindings).toHaveLength(1);
    expect(queries[0]?.id).toBe(added.id);
    expect(bindings[0]?.queryId).toBe(added.id);
    expect(bindings[0]?.action).toBe("attract");
    expect(bindings[0]?.params?.position).toEqual({ x: 11, y: 22, z: 33 });
    expect(useSimulationConfigStore.getState().forceGizmoEnabledById).toEqual({
      [SEMANTIC_SINK_SPEC_ID]: true,
    });
    expect(useSinkSelectionStore.getState().selectedSink).toEqual({
      type: "semanticSink",
      id: added.id,
    });
  });

  it.each([
    { where: "the web app", layout: browserHost.preferredLayout, label: "Semantic Sink", handle: "sink", tag: "S1", force: "Semantic Sinks" },
    { where: "Obsidian's pane", layout: "thin" as const, label: "Topic magnet", handle: "magnet", tag: "M1", force: "Topic magnets" },
  ])("names a new sink in $where's words", ({ layout, label, handle, tag, force }) => {
    const undo = setHost({ ...browserHost, preferredLayout: layout });
    try {
      addSemanticSinkAt({ x: 0, y: 0, z: 0 }, { openEditor: false });
      const [query] = useNamedQueryStore.getState().queries;
      expect(query).toMatchObject({ label, handle });
      expect(resolveSinkLabel({ queryText: "" }, 0)).toBe(tag);
      expect(getForceLabel("semanticSinks")).toBe(force);
    } finally {
      undo();
    }
  });

  it("patches shell fields without replacing existing shell tuning", () => {
    const sinkId = "semantic-existing";
    useNamedQueryStore.getState().upsert({
      id: sinkId,
      handle: "stablehandle",
      label: "alpha",
      producer: {
        kind: "sink",
        text: "alpha",
        threshold01: 0.35,
        limit: DEFAULT_SINK_LIMIT,
        scope: "attached-scene",
      },
    });
    upsertQueryAction({
      queryId: sinkId,
      action: "attract",
      enabled: true,
      origin: "user",
      params: {
        color: "#ff0000",
        radius: 0.2,
        position: { x: 1, y: 2, z: 3 },
        shell: { radius01: 0.2 },
      },
    });

    patchSemanticSinkShell("semantic-existing", { radius01: 0.65 });

    const binding = selectActionBindings(useNamedQueryStore.getState().queries)[0];
    expect(binding?.params?.shell).toEqual({
      radius01: 0.65,
    });
  });

  it("creates a sink at the origin seeded with a query's text + threshold", () => {
    useSimulationConfigStore.setState({
      forceSpecs: [{ id: SEMANTIC_SINK_SPEC_ID, type: "custom/semanticSinks", enabled: false, params: { sinks: [] } }],
      forceSpecsEpoch: 0,
      debugForceGizmosEnabled: false,
      forceGizmoEnabledById: {},
    });

    const sink = createSinkFromQuery("who founded the company", {
      threshold01: 0.6,
    });

    const queries = useNamedQueryStore.getState().queries;
    const bindings = selectActionBindings(queries);
    const createdQuery = queries.find((q) => q.id === sink.id);
    const createdBinding = bindings.find((b) => b.queryId === sink.id);

    expect(createdQuery?.producer.kind).toBe("sink");
    if (createdQuery?.producer.kind === "sink") {
      expect(createdQuery.producer.text).toBe("who founded the company");
      expect(createdQuery.producer.threshold01).toBe(0.6);
      expect(createdQuery.producer.scope).toBe("attached-scene");
    }
    expect(createdBinding?.params?.position).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("keeps a persisted handle when editing a sink's query text", () => {
    const sinkId = "semantic-existing";
    useNamedQueryStore.getState().upsert({
      id: sinkId,
      handle: "stablehandle",
      label: "old text",
      producer: {
        kind: "sink",
        text: "old text",
        threshold01: 0.35,
        limit: DEFAULT_SINK_LIMIT,
        scope: "attached-scene",
      },
    });
    upsertQueryAction({
      queryId: sinkId,
      action: "attract",
      enabled: true,
      origin: "user",
      params: {
        position: { x: 1, y: 2, z: 3 },
      },
    });

    patchSemanticSink("semantic-existing", { queryText: "new text" });

    const query = useNamedQueryStore.getState().queries[0];
    expect(query?.producer.kind).toBe("sink");
    if (query?.producer.kind === "sink") {
      expect(query.producer.text).toBe("new text");
    }
    expect(query?.handle).toBe("stablehandle");
  });

  it("keys sink-backed named query results by sink id, not query text", () => {
    expect(semanticSinkQueryResultId("sink-a")).toBe("named:sink:sink-a");
    expect(semanticSinkQueryResultId("sink-a")).not.toBe(
      semanticSinkQueryResultId("sink-b")
    );
  });

  it("resolves full summaries and compact fallback labels", () => {
    expect(
      resolveSinkSummary({ id: "semantic-1", queryText: "dragon lore" }, 0),
    ).toBe("dragon lore");
    expect(resolveSinkLabel({ id: "semantic-1", queryText: "" }, 0)).toBe("S1");
  });

  // Radius-slider propagation contract: the radial menu writes a sink's radius
  // FLAT (params.radius), the editor pane writes it NESTED (params.shell.radius01).
  // Both must resolve to the same force-spec shell.radius01 the simulation reads
  // (useQuerySinkForces.ts:122's resolveSinkShellFromBindingParams). These tests
  // pin each leg against the real store wiring, not a copy of the mapping expression.
  describe("radius propagation (radial-menu vs editor)", () => {
    type LegacyRadiusPatch = Parameters<typeof patchSemanticSink>[1] & { radius01?: number };

    it("radial-menu path: patchSemanticSink({ radius01 }) writes the FLAT params.radius key", () => {
      const sinkId = "semantic-radius-flat";
      seedAttractSink(sinkId, { shell: { radius01: 0.2 } });

      // The radial-menu surface (ForceParamsEditor.tsx) calls patchSemanticSink
      // with a radius01 patch even though SemanticSinkPatch doesn't formally
      // declare the field, matches the production call site's own cast.
      patchSemanticSink(sinkId, { radius01: 0.6 } as LegacyRadiusPatch);

      const binding = getSinkBinding(sinkId);
      expect(binding?.params?.radius).toBe(0.6);
      // The radial-menu path does not touch the nested editor key.
      expect(binding?.params?.shell).toEqual({ radius01: 0.2 });
    });

    it("editor path: patchSemanticSinkShell({ radius01 }) writes the NESTED params.shell.radius01 key", () => {
      const sinkId = "semantic-radius-nested";
      seedAttractSink(sinkId, { radius: 0.2 });

      patchSemanticSinkShell(sinkId, { radius01: 0.6 });

      const binding = getSinkBinding(sinkId);
      expect(binding?.params?.shell?.radius01).toBe(0.6);
      // The editor path does not touch the flat radial-menu key.
      expect(binding?.params?.radius).toBe(0.2);
    });

    it("both param shapes resolve to the SAME force-spec shell.radius01 through the real store", () => {
      const flatId = "semantic-radius-flat-2";
      const nestedId = "semantic-radius-nested-2";
      seedAttractSink(flatId, {});
      seedAttractSink(nestedId, {});

      patchSemanticSink(flatId, { radius01: 0.73 } as LegacyRadiusPatch);
      patchSemanticSinkShell(nestedId, { radius01: 0.73 });

      const flatBinding = getSinkBinding(flatId);
      const nestedBinding = getSinkBinding(nestedId);

      // Runs the real bindings through the exact function useQuerySinkForces
      // uses to derive the force spec's shell.radius01. A revert of
      // useQuerySinkForces.ts:122 to flat-only (dropping
      // params?.shell?.radius01) makes the nested-editor assertion below fail:
      // resolveSinkShellFromBindingParams would read nestedBinding.params.radius
      // (undefined, since the editor path never sets it) and fall through to
      // the 0.08 default instead of 0.73.
      expect(resolveSinkShellFromBindingParams(flatBinding?.params)).toEqual({
        radius01: 0.73,
      });
      expect(resolveSinkShellFromBindingParams(nestedBinding?.params)).toEqual({
        radius01: 0.73,
      });
    });
  });

  // Full-range check: no clamp-to-default on the menu path.
  describe("radius full range (no clamp-to-default)", () => {
    type LegacyRadiusPatch = Parameters<typeof patchSemanticSink>[1] & { radius01?: number };

    it("radius01 = 0.0 maps to radiusMin (80), not the 0.08 default", () => {
      const sinkId = "semantic-radius-zero";
      seedAttractSink(sinkId, {});
      patchSemanticSink(sinkId, { radius01: 0.0 } as LegacyRadiusPatch);

      const binding = getSinkBinding(sinkId);
      // Explicit falsy 0 must survive the flat write untouched.
      expect(binding?.params?.radius).toBe(0);

      const shell = resolveSinkShellFromBindingParams(binding?.params);
      // The sharp edge: `0 ?? 0.08` is 0. A regression to `||` would swallow
      // this back to 0.08 and this assertion would fail.
      expect(shell.radius01).toBe(0);

      const { radius } = resolveSemanticShellSinkRadius(
        { shell },
        DEFAULT_SEMANTIC_SHELL_FIELD_MAPPING,
      );
      expect(radius).toBe(80);
    });

    it("radius01 = 1.0 maps to radiusMax (2200)", () => {
      const sinkId = "semantic-radius-one";
      seedAttractSink(sinkId, {});
      patchSemanticSink(sinkId, { radius01: 1.0 } as LegacyRadiusPatch);

      const binding = getSinkBinding(sinkId);
      expect(binding?.params?.radius).toBe(1);

      const shell = resolveSinkShellFromBindingParams(binding?.params);
      expect(shell.radius01).toBe(1);

      const { radius } = resolveSemanticShellSinkRadius(
        { shell },
        DEFAULT_SEMANTIC_SHELL_FIELD_MAPPING,
      );
      expect(radius).toBe(2200);
    });

    it("editor-path radius01 = 0.0 also survives without defaulting (nested key)", () => {
      const sinkId = "semantic-radius-zero-nested";
      seedAttractSink(sinkId, {});
      patchSemanticSinkShell(sinkId, { radius01: 0.0 });

      const binding = getSinkBinding(sinkId);
      const shell = resolveSinkShellFromBindingParams(binding?.params);
      expect(shell.radius01).toBe(0);

      const { radius } = resolveSemanticShellSinkRadius(
        { shell },
        DEFAULT_SEMANTIC_SHELL_FIELD_MAPPING,
      );
      expect(radius).toBe(80);
    });
  });
});
