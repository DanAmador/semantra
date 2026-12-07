import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine } from "@/entities/query/command/groupingCommands";
import { normalizeFold, type GroupingFold } from "@/entities/query/model/grouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { foldHierarchyOf } from "@/features/scene/derivation/fold/foldSync";

/**
 * What Undo and Redo call a fold step (ticket semantra/scene-ux/090): read off the two folds the
 * step moved between, so C, X, the stepper, a hub click and a territory or legend click all get
 * their words from the one `setFold` they end in, with no second path. A layer that moved is
 * "collapse a layer" or "expand a layer"; otherwise the Groups whose own state changed are
 * "expand" (opened inside a folded layer, or their own fold lifted) or "collapse" (folded by
 * themselves). The words are the menus' Collapse and Expand, never "shut" (quiet-scene/136).
 */
export const foldStepText = (
  before: GroupingFold | null | undefined,
  after: GroupingFold | null | undefined,
  nameOf: (groupId: string) => string
): string => {
  const from = normalizeFold(before) ?? { layer: 0 };
  const to = normalizeFold(after) ?? { layer: 0 };
  if (to.layer !== from.layer) return to.layer > from.layer ? "collapse a layer" : "expand a layer";
  const had = (fold: GroupingFold, key: "open" | "shut", id: string) => fold[key]?.includes(id) ?? false;
  const ids = new Set([...(from.open ?? []), ...(from.shut ?? []), ...(to.open ?? []), ...(to.shut ?? [])]);
  const opened: string[] = [];
  const shut: string[] = [];
  for (const id of ids) {
    const opens = (had(to, "open", id) && !had(from, "open", id)) || (had(from, "shut", id) && !had(to, "shut", id));
    const shuts = (had(to, "shut", id) && !had(from, "shut", id)) || (had(from, "open", id) && !had(to, "open", id));
    if (opens) opened.push(id);
    else if (shuts) shut.push(id);
  }
  const verb = opened.length >= shut.length ? "expand" : "collapse";
  const picked = verb === "expand" ? opened : shut;
  if (picked.length === 0) return "fold the Groups";
  return picked.length === 1 ? `${verb} ${nameOf(picked[0]!)}` : `${verb} ${picked.length} Groups`;
};

/** A Group's name as the live Grouping line draws it now; "a Group" when the Scene cannot say. */
export const liveGroupName = (groupId: string): string => {
  const queries = useNamedQueryStore.getState().queries;
  const line = liveGroupingLine(queries);
  if (!line) return "a Group";
  const { keys, scope } = line.producer;
  const { hierarchy } = foldHierarchyOf(useGraphStore.getState().brain, { keys, ...(scope ? { scope } : {}) }, queries);
  return hierarchy.labelOf(groupId) ?? "a Group";
};
