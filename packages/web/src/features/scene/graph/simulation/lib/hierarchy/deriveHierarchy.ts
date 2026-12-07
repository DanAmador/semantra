/**
 * Hierarchy: a parent-of relation over the Scene's nodes that places each node at a depth
 * under one root (CONTEXT.md § Structure). Pure, framework-free and connector-agnostic: the
 * caller says which fields and relations carry the hierarchy through a {@link HierarchyConfig}
 * (the Arrange Grouping's keys, or what the Blueprint suggests: `arrangeLayout.ts`); with none,
 * every node falls to rule 4, a plain tree of the links.
 *
 * Nodes are placed by the first rule that applies:
 * 1. containment: `source -[relation]-> target` makes `source` the parent of `target`
 *    (several parents: the smallest parent id wins);
 * 2. path: a node whose label is its path's basename is that path's file node and sits under
 *    the folder anchor of its directory; any other node with that path hangs off the file
 *    node, or, when the file has no node (a README's concepts, say), off a `file:<path>`
 *    anchor that stands in for it under the same folder;
 * 3. category: a Grouping's Group path when one is given (`groupPaths`, #124: the node under its
 *    innermost Group's anchor, each Group's anchor under the one it nests in), else
 *    `category:<value>` under the root;
 * 4. anything else: a BFS spanning tree per connected component, rooted at the component's
 *    highest-degree node (ties by id), under the root.
 * Loops (containment cycles, or a file node contained by one of its own members) are broken
 * deterministically: the smallest id on the loop moves to its file anchor, folder, category or
 * the root.
 *
 * Anchors are virtual, non-node vertices: the root, folders, stand-in files and categories.
 * They are only ever the parent of other vertices, so every chain ends at the root.
 */

export interface HierarchyNodeInput {
  id: string;
  label?: string | null;
  properties?: Readonly<Record<string, unknown>> | null;
}

export interface HierarchyLinkInput {
  source: string;
  target: string;
  /** The edge's relation (Graphify's `relation`). */
  type?: string | null;
}

/** Which fields and relations carry the hierarchy. Every part is optional. */
export interface HierarchyConfig {
  /** Node field holding a `/`-separated file path (read from `properties`, then the node). */
  pathField?: string;
  /** Edge relations that mean "source contains target". */
  containmentRelations?: readonly string[];
  /** Node field whose value groups otherwise unplaced nodes. */
  categoryField?: string;
  /**
   * A Grouping's nesting (#124): node id to its Group ids, outermost first. Each Group is a
   * category anchor under the Group it nests in (the outermost under the root), and a node sits
   * under its innermost Group: a chain of categories. Wins over `categoryField`.
   */
  groupPaths?: ReadonlyMap<string, readonly string[]>;
  /** Display names for the Group ids in `groupPaths`; the id itself otherwise. */
  groupLabels?: ReadonlyMap<string, string>;
}

export type HierarchyAnchorKind = "root" | "folder" | "file" | "category";

export interface HierarchyAnchor {
  id: string;
  kind: HierarchyAnchorKind;
  /** Display name: the folder's last segment, the file's basename, the category value, empty
   *  for the root. */
  label: string;
  /** Full path (folders and files only). */
  path?: string;
}

export interface Hierarchy {
  rootId: string;
  /** Every node and every non-root anchor, to its parent (an anchor or a node). */
  parentOf: Map<string, string>;
  /** Depth of every node and anchor; the root is 0. */
  depthOf: Map<string, number>;
  /** Children of every vertex that has any, sorted by id. */
  childrenOf: Map<string, string[]>;
  /** The virtual vertices, keyed by id (never equal to a node id). */
  anchors: Map<string, HierarchyAnchor>;
}

/**
 * Graphify's `graph.json`: a path per node, file/class containment edges, and communities.
 * Nothing applies it on its own (#119). The key vocabulary (`groupingVocabulary.ts`) reads its
 * names as hints: `source_file` among the path field names it looks for, and `contains`/`method`
 * as containment where no Blueprint says (live sources have none yet) and to rank those first.
 * Tests read the sample with it.
 */
export const GRAPHIFY_HIERARCHY_CONFIG: HierarchyConfig = Object.freeze({
  pathField: "source_file",
  containmentRelations: Object.freeze(["contains", "method"]),
  categoryField: "community",
});

export const ROOT_ANCHOR_ID = "root";
export const folderAnchorId = (path: string) => `folder:${path}`;
/** A file that has no node of its own, standing in as its members' parent. */
export const fileAnchorId = (path: string) => `file:${path}`;
export const categoryAnchorId = (value: string) => `category:${value}`;

/** Code-unit order: locale-independent, so ties break the same way everywhere. */
const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const readField = (node: HierarchyNodeInput, field: string): unknown =>
  node.properties?.[field] ?? (node as unknown as Record<string, unknown>)[field];

/** A usable scalar value as a trimmed string; null, empty and objects are no value. */
const readValue = (node: HierarchyNodeInput, field: string | undefined): string | null => {
  if (!field) return null;
  const value = readField(node, field);
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : null;
  if (typeof value === "boolean") return String(value);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

interface ParsedPath {
  full: string;
  dir: string;
  base: string;
}

const parsePath = (raw: string | null): ParsedPath | null => {
  if (!raw) return null;
  const segments = raw.split(/[\\/]+/).filter((segment) => segment.length > 0 && segment !== ".");
  if (segments.length === 0) return null;
  return {
    full: segments.join("/"),
    dir: segments.slice(0, -1).join("/"),
    base: segments[segments.length - 1],
  };
};

export const deriveHierarchy = (
  nodes: readonly HierarchyNodeInput[],
  links: readonly HierarchyLinkInput[],
  config: HierarchyConfig = {},
): Hierarchy => {
  const nodeById = new Map<string, HierarchyNodeInput>();
  for (const node of nodes) {
    const id = String(node.id);
    if (!nodeById.has(id)) nodeById.set(id, node);
  }
  const ids = [...nodeById.keys()].sort(byId);

  const anchors = new Map<string, HierarchyAnchor>();
  const parentOf = new Map<string, string>();
  const anchorIdByKey = new Map<string, string>();

  /** A stable anchor id that no node owns; a clash appends `~` until free. */
  const claimAnchorId = (key: string, base: string): { id: string; isNew: boolean } => {
    const known = anchorIdByKey.get(key);
    if (known !== undefined) return { id: known, isNew: false };
    let id = base;
    while (nodeById.has(id) || anchors.has(id)) id = `${id}~`;
    anchorIdByKey.set(key, id);
    return { id, isNew: true };
  };

  const rootId = claimAnchorId("root", ROOT_ANCHOR_ID).id;
  anchors.set(rootId, { id: rootId, kind: "root", label: "" });

  const folderAnchor = (dir: string): string => {
    if (dir.length === 0) return rootId;
    const { id, isNew } = claimAnchorId(`folder\u0000${dir}`, folderAnchorId(dir));
    if (isNew) {
      const slash = dir.lastIndexOf("/");
      anchors.set(id, { id, kind: "folder", label: dir.slice(slash + 1), path: dir });
      parentOf.set(id, folderAnchor(slash < 0 ? "" : dir.slice(0, slash)));
    }
    return id;
  };

  const fileAnchor = (path: ParsedPath): string => {
    const { id, isNew } = claimAnchorId(`file\u0000${path.full}`, fileAnchorId(path.full));
    if (isNew) {
      anchors.set(id, { id, kind: "file", label: path.base, path: path.full });
      parentOf.set(id, folderAnchor(path.dir));
    }
    return id;
  };

  /** The anchor of a Group path's innermost Group, creating the chain of anchors above it. */
  const groupAnchor = (path: readonly string[]): string => {
    let parent = rootId;
    for (const groupId of path) {
      const { id, isNew } = claimAnchorId(`group\u0000${groupId}`, categoryAnchorId(groupId));
      if (isNew) {
        anchors.set(id, { id, kind: "category", label: config.groupLabels?.get(groupId) ?? groupId });
        parentOf.set(id, parent);
      }
      parent = id;
    }
    return parent;
  };
  const groupPathOf = (id: string): readonly string[] | null => {
    const path = config.groupPaths?.get(id);
    return path && path.length > 0 ? path : null;
  };

  const categoryAnchor = (value: string): string => {
    const { id, isNew } = claimAnchorId(`category\u0000${value}`, categoryAnchorId(value));
    if (isNew) {
      anchors.set(id, { id, kind: "category", label: value });
      parentOf.set(id, rootId);
    }
    return id;
  };

  // Rule 1: containment parents, smallest parent id wins.
  const containment = new Set(config.containmentRelations ?? []);
  const containmentParent = new Map<string, string>();
  if (containment.size > 0) {
    for (const link of links) {
      if (typeof link.type !== "string" || !containment.has(link.type)) continue;
      const source = String(link.source);
      const target = String(link.target);
      if (source === target || !nodeById.has(source) || !nodeById.has(target)) continue;
      const current = containmentParent.get(target);
      if (current === undefined || source < current) containmentParent.set(target, source);
    }
  }

  // Rule 2 prep: each node's path, and each path's file node (smallest id on a tie).
  const pathOf = new Map<string, ParsedPath>();
  const fileNodeByPath = new Map<string, string>();
  if (config.pathField) {
    for (const id of ids) {
      const node = nodeById.get(id)!;
      const path = parsePath(readValue(node, config.pathField));
      if (!path) continue;
      pathOf.set(id, path);
      if (node.label === path.base && !fileNodeByPath.has(path.full)) {
        fileNodeByPath.set(path.full, id);
      }
    }
  }

  /** A path's own parent for a node: its file node's folder for the file node itself and for
   *  members whose file node is unusable, else the stand-in file anchor. */
  const pathAnchor = (path: ParsedPath): string =>
    fileNodeByPath.has(path.full) ? folderAnchor(path.dir) : fileAnchor(path);

  /** Where a node goes when its node parent is unusable: its path's anchor, its category,
   *  else the root. */
  const fallbackAnchor = (id: string): string => {
    const path = pathOf.get(id);
    if (path) return pathAnchor(path);
    const groups = groupPathOf(id);
    if (groups) return groupAnchor(groups);
    const category = readValue(nodeById.get(id)!, config.categoryField);
    return category !== null ? categoryAnchor(category) : rootId;
  };

  const unplaced: string[] = [];
  for (const id of ids) {
    const container = containmentParent.get(id);
    if (container !== undefined) {
      parentOf.set(id, container);
      continue;
    }
    const path = pathOf.get(id);
    if (path) {
      const file = fileNodeByPath.get(path.full);
      parentOf.set(id, file !== undefined && file !== id ? file : pathAnchor(path));
      continue;
    }
    const groups = groupPathOf(id);
    if (groups) {
      parentOf.set(id, groupAnchor(groups));
      continue;
    }
    const category = readValue(nodeById.get(id)!, config.categoryField);
    if (category !== null) {
      parentOf.set(id, categoryAnchor(category));
      continue;
    }
    unplaced.push(id);
  }

  // Rule 4: BFS spanning forest over the nodes no rule placed.
  if (unplaced.length > 0) {
    const inForest = new Set(unplaced);
    const neighbours = new Map<string, Set<string>>();
    const degree = new Map<string, number>();
    for (const link of links) {
      const source = String(link.source);
      const target = String(link.target);
      if (source === target || !inForest.has(source) || !inForest.has(target)) continue;
      degree.set(source, (degree.get(source) ?? 0) + 1);
      degree.set(target, (degree.get(target) ?? 0) + 1);
      for (const [from, to] of [
        [source, target],
        [target, source],
      ] as const) {
        const set = neighbours.get(from) ?? new Set<string>();
        set.add(to);
        neighbours.set(from, set);
      }
    }
    const byDegree = [...unplaced].sort(
      (a, b) => (degree.get(b) ?? 0) - (degree.get(a) ?? 0) || byId(a, b),
    );
    const visited = new Set<string>();
    for (const start of byDegree) {
      if (visited.has(start)) continue;
      visited.add(start);
      parentOf.set(start, rootId);
      const queue = [start];
      for (let head = 0; head < queue.length; head += 1) {
        const current = queue[head];
        const next = [...(neighbours.get(current) ?? [])].sort(byId);
        for (const neighbour of next) {
          if (visited.has(neighbour)) continue;
          visited.add(neighbour);
          parentOf.set(neighbour, current);
          queue.push(neighbour);
        }
      }
    }
  }

  // Rule 5: break loops. Parents form a functional graph, so each loop is found once; its
  // smallest id moves to its fallback anchor, whose chain only runs through anchors.
  const state = new Map<string, 1 | 2>();
  for (const id of ids) {
    if (state.has(id)) continue;
    const trail: string[] = [];
    let current: string | undefined = id;
    while (current !== undefined && nodeById.has(current) && !state.has(current)) {
      state.set(current, 1);
      trail.push(current);
      current = parentOf.get(current);
    }
    if (current !== undefined && state.get(current) === 1) {
      const loop = trail.slice(trail.indexOf(current));
      const cut = loop.reduce((min, candidate) => (candidate < min ? candidate : min));
      parentOf.set(cut, fallbackAnchor(cut));
    }
    for (const visited of trail) state.set(visited, 2);
  }

  // Depths (iterative: BFS-fallback chains can be thousands deep) and children lists.
  const depthOf = new Map<string, number>([[rootId, 0]]);
  const resolveDepth = (start: string) => {
    const pending: string[] = [];
    let current = start;
    while (!depthOf.has(current)) {
      pending.push(current);
      current = parentOf.get(current) ?? rootId;
    }
    let depth = depthOf.get(current)!;
    for (let index = pending.length - 1; index >= 0; index -= 1) {
      depth += 1;
      depthOf.set(pending[index], depth);
    }
  };
  const childrenOf = new Map<string, string[]>();
  const vertices = [...[...anchors.keys()].filter((id) => id !== rootId).sort(byId), ...ids];
  for (const id of vertices) {
    resolveDepth(id);
    const parent = parentOf.get(id)!;
    const siblings = childrenOf.get(parent);
    if (siblings) siblings.push(id);
    else childrenOf.set(parent, [id]);
  }
  for (const children of childrenOf.values()) children.sort(byId);

  return { rootId, parentOf, depthOf, childrenOf, anchors };
};
