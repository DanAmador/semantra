import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { matchRank } from "@/features/command-palette/sceneNodeRows";
import { getDisplayLabel } from "@/features/scene/panels/modules/NodeDetails/nodeIdDisplay";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";

export interface PathEndSuggestion {
  id: string;
  label: string;
  /** The file it is, or else its kind: tells two notes of one name apart. */
  detail: string;
}

export const PATH_END_LIMIT = 5;

const fileName = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.(md|canvas)$/i, "");

/**
 * The nodes on screen a path from `startId` could end at, by the name the graph shows or the
 * file's name: the exact name first, then a start, a word, any part; notes before other kinds.
 */
export const pathEndSuggestions = (
  brain: GraphologyBrain,
  startId: string,
  typed: string,
  limit = PATH_END_LIMIT
): PathEndSuggestion[] => {
  const term = typed.trim().toLowerCase();
  if (!term) return [];
  const hits: (PathEndSuggestion & { rank: number; other: number })[] = [];
  brain.graph.forEachNode((id, attributes) => {
    if (id === startId) return;
    const attrs = attributes as unknown as Record<string, unknown>;
    const label = getDisplayLabel(attrs, id);
    const { path: filed } = (attrs.properties ?? {}) as { path?: unknown };
    const path = typeof filed === "string" ? filed : "";
    const ranks = [label, fileName(path)]
      .map((name) => (name ? matchRank(name.toLowerCase(), term) : -1))
      .filter((rank) => rank !== -1);
    if (!ranks.length || !isEntityActive(attrs)) return;
    const type = typeof attrs.type === "string" ? attrs.type : "";
    hits.push({ id, label, detail: path || type, rank: Math.min(...ranks), other: type === "note" ? 0 : 1 });
  });
  hits.sort((a, b) => a.rank - b.rank || a.other - b.other || a.label.length - b.label.length);
  return hits.slice(0, limit).map(({ id, label, detail }) => ({ id, label, detail }));
};
