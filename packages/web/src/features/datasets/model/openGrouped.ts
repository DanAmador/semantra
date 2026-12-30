import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine, setLiveGrouping, type GroupingQuery } from "@/entities/query/command/groupingCommands";
import { getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";
import type { GroupingSpec } from "@/entities/query/model/grouping";
import { activeNoteGroups, groupsScene } from "@/entities/query/model/oneGrouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import type { GroupingNodeInput } from "@/features/scene/derivation/groupings/groupingGraphInput";
import { detectPathField } from "@/features/scene/derivation/groupings/groupingVocabulary";
import { hasPlaces } from "@/features/scene/graph/simulation/lib/placedLayout";
import { useSimulationStore } from "@/features/scene/graph/simulation/state/simulationStore";
import { isNoteGroupsRequested, useNoteGroupsRequestStore } from "@/features/scene/query-explorer/noteGroupsRequest";

/** The property the node-link import fills from CAD `part^assembly` names. */
const ASSEMBLY_FIELD = "assembly";

/**
 * The Hierarchy a dataset's data carries, as the Grouping it opens with: `group by folder` when
 * its nodes carry a file path, else by the Blueprint's containment relation (a part group
 * `contains` its parts), else `group by assembly` when the import split CAD `part^assembly`
 * names. Null when the data carries no Hierarchy.
 */
const openingSpecFor = (sourceId: string, nodes: readonly GroupingNodeInput[]): GroupingSpec | null => {
  if (detectPathField(nodes) !== null) return { keys: [{ kind: "folder" }] };
  const dataset = getImportedDataset(sourceId);
  const containment = dataset?.blueprint.relations.find((relation) => relation.character === "containment");
  if (containment) return { keys: [{ kind: "relation", relation: containment.name }] };
  if (dataset?.mapping.assembly) {
    return { keys: [{ kind: "field", field: ASSEMBLY_FIELD }] };
  }
  return null;
};

/** Groups a Dataset opened while "Group by meaning" waited for Similar, if that then ends with nothing grouping the Scene. */
const groupOnceNotRequested = (sourceId: string, brain: GraphologyBrain): void => {
  const stop = useNoteGroupsRequestStore.subscribe(({ request }) => {
    if (request) return;
    stop();
    // The request ends just before its groups, or the grouping picked instead, are written.
    queueMicrotask(() => {
      if (useNamedQueryStore.getState().queries.some(groupsScene)) return;
      if (useSceneDataSourceStore.getState().attachedSources.has(sourceId)) openGrouped(sourceId, brain);
    });
  });
};

/**
 * Open grouped (owner, #122 Q1 and 2026-09-28): a dataset whose data carries a Hierarchy (a
 * Graphify import or any file path, or CAD `part^assembly` names) opens with that Grouping
 * arranging and outlining, through the Grouping engine's create command. The physics follows
 * the data: a dataset that gives its nodes places (a CAD export's part centres) opens in Real
 * places mode, held at them; one with only a Hierarchy opens in Tree mode, laid out by it. A
 * scene that already has a live Group by (a restored scene, or one the user set), or is grouped by
 * meaning, keeps it and its mode: nothing is added or switched. While a "Group by meaning" waits for
 * Similar, this waits with it. Nothing is hidden on open: every node shows.
 *
 * Returns the live line it set, or null.
 */
export const openGrouped = (
  sourceId: string,
  brain: GraphologyBrain = useGraphStore.getState().brain,
): GroupingQuery | null => {
  const { queries } = useNamedQueryStore.getState();
  if (liveGroupingLine(queries) || activeNoteGroups(queries)) return null;
  if (isNoteGroupsRequested()) {
    groupOnceNotRequested(sourceId, brain);
    return null;
  }
  const nodes: GroupingNodeInput[] = [];
  brain.graph.forEachNode((id, attrs) => {
    // Connectors stamp the Dataset on the node's properties; older paths put it on the node.
    const nodeSourceId = (attrs.properties?.sourceId as string | undefined) ?? attrs.sourceId;
    if (nodeSourceId === sourceId) nodes.push({ id, properties: attrs.properties ?? null });
  });
  if (nodes.length === 0) return null;
  const spec = openingSpecFor(sourceId, nodes);
  const line = spec ? setLiveGrouping(spec) : null;
  // Tree mode arranges by the live line just set (`ensureTreeArrangeGrouping` finds it arranging).
  // Said to be the import's switch, not the person's: it leaves a camera they have moved (#206).
  if (hasPlaces(nodes)) useSimulationStore.getState().applyPreset("placed", "import");
  else if (line) useSimulationStore.getState().applyPreset("tree", "import");
  return line;
};
