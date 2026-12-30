import { MIN_SEARCH_CHARS } from "./entitySearchTerm";

import { useGraphStore } from "@/entities/brain/store";
import type { CommandCandidate } from "@/entities/query/command/text";
import type { CommandEntity } from "@/entities/query/command/text/queryTextTypes";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { selectNode } from "@/features/interaction/state/selectionActions";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";

/**
 * Rows for the nodes the Scene already holds whose label matches what was typed (#80). A bare name
 * used to reach only the attached source's own search (Wikidata), so a person who had just loaded
 * a file typed one of its nodes and was offered other people's entities. These rows lead the list,
 * in a section of their own, and Enter selects and frames the node the way a click and a double
 * click do (`selectNode`, the `cameraFocus` intent), the same two calls "Show in the Scene" makes.
 */

export const SCENE_NODE_ROW_PREFIX = "scene-node:";
export const SCENE_NODE_LIMIT = 5;
/** Heading over the section. */
export const SCENE_NODE_HEADING = "In this Scene";

export const isSceneNodeRow = (row: CommandCandidate): boolean =>
  row.id.startsWith(SCENE_NODE_ROW_PREFIX);

/** The node id a scene-node row stands for. */
export const sceneNodeIdOf = (row: CommandCandidate): string =>
  row.id.slice(SCENE_NODE_ROW_PREFIX.length);

/** 0 is the label itself, then a label that starts with the text, a word that does, any substring; -1 is no match. */
export const matchRank = (label: string, term: string): number => {
  if (label === term) return 0;
  if (label.startsWith(term)) return 1;
  const at = label.indexOf(term);
  if (at === -1) return -1;
  return /[^\p{L}\p{N}]/u.test(label[at - 1] ?? " ") ? 2 : 3;
};

/**
 * Up to `limit` nodes whose label contains `query`, case-insensitive, best first (label, prefix,
 * word start, substring; shorter labels first). Reads the entities the palette already holds, no
 * index of its own. `isActive` leaves out a node the Scene is not showing, which selecting could
 * not bring into view. Under the search floor only the start of a word counts.
 */
export const sceneNodeRows = (
  query: string,
  entities: readonly CommandEntity[],
  isActive: (id: string) => boolean = () => true,
  limit = SCENE_NODE_LIMIT
): CommandCandidate[] => {
  const term = query.trim().toLowerCase();
  if (!term) return [];
  const hits: { entity: CommandEntity; rank: number }[] = [];
  for (const entity of entities) {
    const rank = matchRank(entity.label.toLowerCase(), term);
    if (rank !== -1 && (rank < 3 || term.length >= MIN_SEARCH_CHARS) && isActive(entity.id)) hits.push({ entity, rank });
  }
  hits.sort((a, b) => a.rank - b.rank || a.entity.label.length - b.entity.label.length);
  return hits.slice(0, limit).map(({ entity }) => sceneNodeRow(entity));
};

export const sceneNodeRow = (entity: CommandEntity): CommandCandidate => ({
  id: `${SCENE_NODE_ROW_PREFIX}${entity.id}`,
  label: entity.label,
  ...(entity.type ? { hint: entity.type } : {}),
  group: "Traversal",
  confidence: 1,
  program: { sourceText: entity.label, statements: [] },
  commands: [],
  diagnostics: [],
  chips: [],
  disabled: false,
});

/** Whether the Scene shows the node right now (a hidden one cannot be brought into view by selecting it). */
export const isSceneNodeShown = (id: string): boolean => {
  const { graph } = useGraphStore.getState().brain;
  return graph.hasNode(id) && isEntityActive(graph.getNodeAttributes(id));
};

/** Select the node and frame it, as the Scene's own gestures do. */
export const selectAndFocusNode = (id: string): void => {
  selectNode(id, "replace");
  useInteractionHubStore
    .getState()
    .dispatchIntent({ type: "cameraFocus", mode: "manual", target: { type: "node", id } });
};
