
import { connectorRegistry, type ConnectorId } from "@/entities/query/model/connector";
import {
  type NamedQuery,
  type Producer,
  isSerializableQuery,
} from "@/entities/query/model/namedQuery";
import type { QueryBlock, QuerySequence } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { migrateGroupingLines } from "@/entities/workspace/legacyGroupings";
import { migrateLegacyPathQueries } from "@/entities/workspace/legacyPathStops";
import { migrateLegacyTerritoryQueries } from "@/entities/workspace/legacyTerritories";
import { resetTransientSceneState } from "@/entities/workspace/resetSceneState";
import {
  useGraphVisualStyleStore,
  type WorkspaceStyleSettings,
} from "@/features/scene/graph/style/graphVisualStyleStore";
import { SEQUENCE_TIMELINE_GROUP_ID } from "@/features/scene/sequence/sequenceTimelineGroup";
import {
  DEFAULT_GROUP_COHESION,
  parseHeightBy,
  useSimulationConfigStore,
  type HeightBy,
} from "@/shared/store/simulationConfigStore";
import {
  useViewportControlsStore,
  type ViewportControlsSettings,
} from "@/shared/store/viewportControlsStore";
import type { PanelId, UIModeId } from "@/shared/types/scene";

// The durable doc carries a connector-shaped binding; the runtime binding store stays
// sourceId-centric, and connector details are mapped at this boundary.
const WIKIDATA_CONNECTOR_ID = "wikidata" as const;

/** The Wikidata source's name (#88, one Wikidata). Its ids and slugs never change with it. */
export const WIKIDATA_SOURCE_NAME = "Wikidata";

/** The default name older builds gave it; saved workspaces and backend rows may still carry it. */
const LEGACY_WIKIDATA_SOURCE_NAME = "Wikidata Explorer";

/**
 * A Wikidata source's name as the Scene shows it: none, or the old default, reads as "Wikidata";
 * a name someone chose is kept.
 */
const wikidataSourceName = (name: string | null | undefined): string =>
  !name || name === LEGACY_WIKIDATA_SOURCE_NAME ? WIKIDATA_SOURCE_NAME : name;

/** Connector-shaped, durable source binding. Serialized form only. */
export interface WorkspaceSourceBinding {
  sourceId: string;
  // The connector the saving build had. Hydrate drops a binding whose connector this build
  // does not register, and the restore names it once (#171).
  connectorId: ConnectorId;
  displayName: string;
  /** Connector-specific lookup ref: the source's id. */
  ref: { sourceId?: string; entityId?: string };
}

/** One open Panel of the legacy floating layout (`WorkspacePanelLayout.panels`). */
export interface PanelInstance {
  id: PanelId;
  type: PanelId;
}

/** The floating layout's panels as a doc saved them before the docked layout (frozen V1 shape). */
export interface WorkspacePanelLayout {
  mode: UIModeId;
  panels: PanelInstance[];
  activeTabsByGroup: Record<string, string>;
  collapsedGroups: string[];
}

// The single canonical workspace document shape. `hydrateWorkspace` rejects a malformed or
// other-version doc BEFORE any destructive clear. Persists durable inputs only (source
// bindings, query definitions, view/style settings); omits all runtime state.
export interface WorkspaceDocV1 {
  version: 1;
  sources: WorkspaceSourceBinding[];
  namedQueries: NamedQuery[];
  /** Kind colours and the Scene's look (`sceneLook.ts`); a doc saved before the look has none. */
  styles?: WorkspaceStyleSettings;
  dimensionality?: 2 | 3;
  semanticExpansionEnabled?: boolean;
  semanticExpansionStrength01?: number;
  /** How tightly each Group holds together in a layout by Groups (#116), 0 to 1. */
  groupCohesion01?: number;
  /** What a layout's height shows (semantra/obsidian-demo/145); absent is off. */
  heightBy?: HeightBy;
  /**
   * The physics mode (a built-in simulation preset id: `placed` for Real places, `tree`, `force`,
   * ...), owner ruling 2026-10-06. Written and applied by the Scene's save, share and open paths
   * (`features/scene/saved/scenePhysics.ts`), since the simulation store is a feature's; this
   * module neither writes nor reads it.
   */
  simulationPresetId?: string;
  viewportControls?: ViewportControlsSettings;
  /** @deprecated No longer written (docked layout spec R7); read only for the timeline's legacy collapse. */
  panels?: WorkspacePanelLayout;
  /**
   * Additive-optional, no V2, no migration. These have a READER: the filmstrip.
   * The previous design added a `tours?` key that nothing ever read back, making
   * the whole persistence layer serialize-and-forget.
   *
   * Block stats are deliberately NOT here: they are observations about data, and
   * this doc stores decisions only (rule 6).
   */
  sequences?: QuerySequence[];
  activeSequenceId?: string;
  /**
   * Kept so a saved Workspace round-trips unchanged (scene-ux R13). Nothing on screen reads it
   * since the timeline became a Panel; hydrate still sets it. Absent means expanded; only `true`
   * is written. A doc from before this key kept it as `panels.collapsedGroups: ["sequence-timeline"]`, which
   * hydrate still reads.
   */
  timelineCollapsed?: true;
}

export const serializeWorkspace = (): WorkspaceDocV1 => {
  const sources: WorkspaceSourceBinding[] = Array.from(
    useSceneDataSourceStore.getState().attachedSources.values(),
  ).map((s) => {
    // Classify by the binding's connectorId, never by a magic sourceId === "wikidata" literal
    // (a real Wikidata source has a persisted UUID sourceId), or hydrate misattaches it.
    if (s.connectorId === WIKIDATA_CONNECTOR_ID) {
      return {
        sourceId: s.sourceId,
        connectorId: WIKIDATA_CONNECTOR_ID,
        displayName: s.sourceName || WIKIDATA_SOURCE_NAME,
        ref: { sourceId: s.sourceId },
      };
    }

    // Every other binding keeps its own connector, so a reload reads it with the same one.
    return {
      sourceId: s.sourceId,
      connectorId: s.connectorId,
      displayName: s.sourceName,
      ref: { sourceId: s.sourceId },
    };
  });

  // `isSerializableQuery` keeps user queries plus durable system queries that define the
  // scene, dropping transient machinery. Status is intentionally not serialized.
  const namedQueries = useNamedQueryStore
    .getState()
    .queries.filter(isSerializableQuery);

  const styles = useGraphVisualStyleStore.getState().serialize();
  const dimensionality = useSimulationConfigStore.getState().dimensionality;
  const semanticExpansionEnabled = useSimulationConfigStore.getState().semanticExpansionEnabled;
  const semanticExpansionStrength01 = useSimulationConfigStore.getState().semanticExpansionStrength01;
  const groupCohesion01 = useSimulationConfigStore.getState().groupCohesion01;
  const heightBy = useSimulationConfigStore.getState().heightBy;
  const viewportControls = useViewportControlsStore.getState().serialize();

  // Read from the live store, exactly like every other field in this function. A
  // module-level remnant of the last hydrate would leak into every 5-second
  // autosave and every shared link.
  const sequenceState = useSequenceStore.getState();
  const sequences = sequenceState.sequences;

  return {
    version: 1,
    sources,
    namedQueries,
    styles,
    dimensionality,
    semanticExpansionEnabled,
    semanticExpansionStrength01,
    groupCohesion01,
    ...(heightBy ? { heightBy } : {}),
    viewportControls,
    // No `panels`: the docked layout keeps Layouts per browser, never in the doc (spec R7).
    ...(sequences.length > 0
      ? { sequences, activeSequenceId: sequenceState.activeSequenceId }
      : {}),
    ...(sequenceState.timelineCollapsed ? { timelineCollapsed: true as const } : {}),
  };
};

// The producer kinds this build can execute. `version` alone can't distinguish a pre-break
// doc (stale `generator`/`connectorQuery` producers) from a current one, so producer shape
// is the real compatibility check. Must stay in sync with `Producer["kind"]`.
const RUNNABLE_PRODUCER_KINDS = new Set([
  "pipeline",
  "remote",
  "sink",
  "compound",
  "grouping",
  "noteGroups",
] as const satisfies readonly Producer["kind"][]);

/**
 * Validates the sequences key. Called from `parseWorkspaceDocV1`, which runs
 * BEFORE `hydrateWorkspace`'s destructive `clearAll()`/`clear()`, so a malformed
 * sequence can never wipe a returning visitor's workspace.
 */
const parseSequences = (raw: unknown): QuerySequence[] | undefined => {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw new Error("Workspace document is malformed.");
  for (const sequence of raw as Array<Partial<QuerySequence>>) {
    if (
      typeof sequence?.id !== "string" ||
      typeof sequence?.title !== "string" ||
      !Array.isArray(sequence?.blocks)
    ) {
      throw new Error("Workspace document is malformed.");
    }
    // An ordered Timeline's order; a Workspace from before it has none and loads as it was.
    const order = sequence.order;
    if (
      order !== undefined &&
      (typeof order !== "object" ||
        order === null ||
        typeof order.orderBy !== "string" ||
        (order.mode !== undefined && order.mode !== "grow" && order.mode !== "slice"))
    ) {
      throw new Error("Workspace document is malformed.");
    }
    for (const block of sequence.blocks) {
      if (typeof block?.id !== "string" || !Array.isArray(block?.enables)) {
        throw new Error("Workspace document is malformed.");
      }
      if (block.enables.some((handle) => typeof handle !== "string")) {
        throw new Error("Workspace document is malformed.");
      }
      const narration = (block as QueryBlock).narration;
      if (narration !== undefined) {
        if (
          typeof narration !== "object" ||
          narration === null ||
          typeof narration.title !== "string" ||
          typeof narration.body !== "string"
        ) {
          throw new Error("Workspace document is malformed.");
        }
      }
      // `anchor`/`gate` are intentionally validated as `string`, not against the closed
      // `TourAnchorKey`/`TourGateKey` unions. These docs are shareable and forward-compatible:
      // a tour authored by a newer build (a new anchor/gate key) must still open in an older
      // build, with the unknown value ignored, rather than failing the whole document. Both are
      // presentation hints that degrade gracefully at use time (unknown anchor -> centers the
      // step, unknown gate -> free advance), so a closed-union check here would trade a real
      // compatibility guarantee for a typo check. Do not tighten this without an explicit ruling.
      const anchor = (block as QueryBlock).anchor;
      if (anchor !== undefined && typeof anchor !== "string") {
        throw new Error("Workspace document is malformed.");
      }
      const gate = (block as QueryBlock).gate;
      if (gate !== undefined && typeof gate !== "string") {
        throw new Error("Workspace document is malformed.");
      }
    }
  }
  return raw as QuerySequence[];
};

export const parseWorkspaceDocV1 = (raw: unknown): WorkspaceDocV1 => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Not a workspace document.");
  }
  const doc = raw as Partial<WorkspaceDocV1>;
  if (doc.version !== 1) {
    throw new Error(`Unsupported workspace document version: ${String(doc.version)}`);
  }
  if (!Array.isArray(doc.sources) || !Array.isArray(doc.namedQueries)) {
    throw new Error("Workspace document is malformed.");
  }
  if (doc.namedQueries.some((query) => !query?.id || !query.handle || !query.producer?.kind)) {
    throw new Error("Workspace document is malformed.");
  }
  // Rejected here, before `hydrateWorkspace` clears any store, so a doc that fails to
  // hydrate never wipes a returning visitor's workspace.
  const stale = doc.namedQueries.find(
    (query) => !(RUNNABLE_PRODUCER_KINDS as ReadonlySet<string>).has(query.producer.kind)
  );
  if (stale) {
    throw new Error(
      `Unsupported query producer "${String(stale.producer.kind)}" in workspace document.`
    );
  }
  parseSequences(doc.sequences);
  if (doc.timelineCollapsed !== undefined && doc.timelineCollapsed !== true) {
    throw new Error("Workspace document is malformed.");
  }
  return doc as WorkspaceDocV1;
};

/** A Dataset a saved Workspace names under a connector this build does not register (#171). */
export interface DatasetWithUnknownConnector {
  sourceId: string;
  sourceName: string;
}

/**
 * The Datasets the last hydrate found under a connector this build does not register. The
 * restore never runs their Queries, and names them once (`takeUnnamedDatasetsWithUnknownConnector`).
 */
let datasetsWithUnknownConnector: readonly DatasetWithUnknownConnector[] = [];
let datasetsWithUnknownConnectorNamed = true;

/** The Datasets the last hydrate found under a connector this build does not register. */
export const hydratedDatasetsWithUnknownConnector = (): readonly DatasetWithUnknownConnector[] =>
  datasetsWithUnknownConnector;

/** The same Datasets, the first time they are asked for after the hydrate; then none. */
export const takeUnnamedDatasetsWithUnknownConnector = (): readonly DatasetWithUnknownConnector[] => {
  if (datasetsWithUnknownConnectorNamed) return [];
  datasetsWithUnknownConnectorNamed = true;
  return datasetsWithUnknownConnector;
};

/**
 * Every source a remote query (or a compound's child) fetches with a connector this build does
 * not register. Such queries stay saved and are never run (#171 Q3, the #111 ruling).
 */
const sourcesWithUnknownConnector = (
  queries: readonly NamedQuery[],
): DatasetWithUnknownConnector[] => {
  const found = new Map<string, string>();
  const visit = (query: NamedQuery) => {
    const producer = query.producer;
    if (producer.kind === "remote" && !connectorRegistry.get(producer.plan.connectorId)) {
      if (!found.has(producer.plan.sourceId)) found.set(producer.plan.sourceId, producer.plan.sourceName);
    }
    if (producer.kind === "compound") producer.children.forEach(visit);
  };
  queries.forEach(visit);
  return Array.from(found, ([sourceId, sourceName]) => ({ sourceId, sourceName }));
};

export const hydrateWorkspace = async (raw: unknown): Promise<void> => {
  const doc = parseWorkspaceDocV1(raw);

  // Reset runtime stores to an empty workspace, then clear transient scene-scoped
  // stores so the prior workspace's selection/labels/path/etc. don't leak in.
  useSceneDataSourceStore.getState().clearAll();
  useNamedQueryStore.getState().clear();
  resetTransientSceneState();

  // Re-attach sources as metadata only; each source's graph materializes lazily on
  // first /scene view ("attached, not loaded").
  const dropped = new Map<string, string>();
  for (const source of doc.sources) {
    if (source.connectorId === WIKIDATA_CONNECTOR_ID) {
      useSceneDataSourceStore
        .getState()
        .attachSource(source.sourceId, wikidataSourceName(source.displayName), WIKIDATA_CONNECTOR_ID);
      continue;
    }

    const sourceId = source.ref.sourceId ?? source.sourceId;
    // #171 Q2: a connector this build does not register (a retired one, a private one this
    // build leaves out) is never guessed at: its binding is dropped and named once.
    if (!connectorRegistry.get(source.connectorId)) {
      dropped.set(sourceId, source.displayName);
      continue;
    }
    useSceneDataSourceStore.getState().attachSource(sourceId, source.displayName, source.connectorId);
  }
  // Its Queries stay saved (#111), so a Dataset only they name is named too.
  for (const { sourceId, sourceName } of sourcesWithUnknownConnector(doc.namedQueries)) {
    if (!dropped.has(sourceId)) dropped.set(sourceId, sourceName);
  }
  datasetsWithUnknownConnector = Array.from(dropped, ([sourceId, sourceName]) => ({ sourceId, sourceName }));
  datasetsWithUnknownConnectorNamed = datasetsWithUnknownConnector.length === 0;

  // Restore user query definitions; no status is restored, counts repopulate on re-run. A scene
  // saved before #124 with territories on gains its outlining Grouping line in this same write
  // (`legacyTerritories.ts`), a path saved before #233 gets Source stops (`legacyPathStops.ts`),
  // and listed Group by lines become the live Group by and the copies their references need
  // (`legacyGroupings.ts`, last: it takes the territory line too), so the migrations are part of
  // the load on every load path.
  useNamedQueryStore
    .getState()
    .setAll(
      migrateGroupingLines(
        migrateLegacyTerritoryQueries(migrateLegacyPathQueries(doc.namedQueries)),
        doc.sequences ?? [],
      ),
    );

  // Sequences reference queries by handle, so they attach after the query set.
  // `setSequences` also drops runtime stats: they belong to the session that
  // observed them, not to the document.
  useSequenceStore.getState().setSequences(doc.sequences ?? [], doc.activeSequenceId);
  // The collapse: its own key, or the older doc's entry in the panel layout's collapsed groups.
  useSequenceStore
    .getState()
    .setTimelineCollapsed(
      doc.timelineCollapsed === true ||
        (doc.panels?.collapsedGroups ?? []).includes(SEQUENCE_TIMELINE_GROUP_ID),
    );

  if (doc.styles) {
    // A doc saved before the look gets the default one, not whatever the last Scene had.
    useGraphVisualStyleStore.getState().hydrate(null, { ...doc.styles, look: doc.styles.look });
  }

  // Go through the action (not a raw setState) so `projectionFrame` stays in sync
  // with the restored `dimensionality`. Camera pose is presentation state, not persisted.
  if (doc.dimensionality) {
    useSimulationConfigStore.getState().setDimensionality(doc.dimensionality);
  }
  useSimulationConfigStore
    .getState()
    .setSemanticExpansionEnabled(doc.semanticExpansionEnabled ?? true);
  useSimulationConfigStore
    .getState()
    .setSemanticExpansionStrength01(doc.semanticExpansionStrength01 ?? 0.38);
  useSimulationConfigStore.getState().setGroupCohesion01(doc.groupCohesion01 ?? DEFAULT_GROUP_COHESION);
  useSimulationConfigStore.getState().setHeightBy(parseHeightBy(doc.heightBy));

  useViewportControlsStore.getState().hydrate(doc.viewportControls);
  // A legacy `panels` key is otherwise ignored (spec R7), as a legacy `camera` key is.
};
