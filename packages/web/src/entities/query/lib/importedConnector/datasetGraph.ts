import {
  findPathSync,
  LEAN_CONTAINS,
  LEAN_PATH_DEFAULTS,
  LEAN_READY_MAPPING,
  LEAN_TOPIC,
  mostUsedDeclarations,
  nodeId as compactGraphNodeId,
  nodeKindOf,
  type Blueprint,
  type BlueprintRelation,
  type CompactGraph,
  type FrontierRow,
  type LinkInput,
  type Mapping,
  type NodeInput,
  type NodeLinkFieldMapping,
  type NodeLinkParseResult,
  type NodeLinkStats,
  type PathEngineOptions,
  type PathOutcome,
} from "@semantra/core";

import { nodeLinkIndex, proofMapIndex, type DatasetIndex , Adjacent } from "./datasetIndex";
import { importedSceneId, parseImportedSceneId, type ImportedDatasetId } from "./identity";
import { NODE_SIZE_SHARE_PROPERTY, nodeSizeShares } from "./nodeSizes";
import { declaredBlueprintOf, type SizedGraphFile } from "./readTasks";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";
import { buildProvenancedNode } from "@/entities/query/lib/connectorSceneAdapter";
import type { LoadWithin } from "@/entities/query/model/remoteQuery";
import { now } from "@/shared/lib/deterministicClock";

export type { Adjacent, DatasetIndex } from "./datasetIndex";

/**
 * The file node an opened file's Dataset hangs under (065): a file of a folder's Dataset (a dropped
 * folder, read as a vault) that Expand read as its own Dataset. The one place two Datasets' nodes are
 * linked: its `load` carries `contains` bridges from that file node to its roots (`openedBridges`).
 */
export interface OpenedFrom {
  /** The folder's (vault) Dataset. */
  datasetId: ImportedDatasetId;
  /** The file's vault-relative path: its node's raw id in that Dataset. */
  path: string;
  /** Files of the folder read with it, by path (a liaison graph's metadata). */
  with?: readonly string[];
}

/**
 * One imported Dataset (one file, or files read together), held in memory for this browser
 * session. `index` answers the connector's operations without touching the scene: the graph held
 * compact, each node and link made when an answer returns it (#268). `payload` is the whole Dataset
 * scene-ready (namespaced ids, provenance stamped), made the first time something asks for all of
 * it (a small Dataset drawn whole). `files` and `fileMapping` let it be read again in place
 * (`features/datasets/model/rereadDataset.ts`). Pure data: no store, no React.
 */
export interface ImportedDataset {
  id: ImportedDatasetId;
  /** The name people see: the file stem (`obsidian-library-linker`), or the name the import gave it (a bundled sample's). */
  name: string;
  /** The files' names, comma-separated. */
  fileName: string;
  /** The files as read, in order, so the Dataset can be read again; each with its size as dropped, when noted (#204). */
  files: SizedGraphFile[];
  /** How they were read: a ready mapping or one inferred at import, then corrected. */
  fileMapping: Mapping;
  /** The ready mapping the files were read with (#141), or `null` when their Mapping was inferred. */
  readWith: { id: string; name: string } | null;
  /**
   * The person asked for the files to be read as the data suggests (Read fresh, #145), though a
   * ready mapping may fit them. Absent when the Mapping was inferred because nothing else could
   * read the files: only then is a Dataset of an unknown shape (#195).
   */
  readFresh?: true;
  /** Human format label (`Graphify import`). */
  kindLabel: string;
  /** Which field filled each role once the files were one graph (also in `fileMapping.fields`). */
  mapping: NodeLinkFieldMapping;
  stats: NodeLinkStats;
  /** The file's own flag. Undirected files store each link one arbitrary way round. */
  directed: boolean;
  /**
   * Kinds, relations, what connects to what, and each relation's character, inferred at
   * import; for an RDF file of classes and properties only, the Blueprint the file declares. Never saved on its own: every import and restore re-parses the file, which
   * recomputes it (a few ms; about 20 ms at 5k nodes and 15k links).
   */
  blueprint: Blueprint;
  /** Set when it is a folder's file opened under its file node; its bridges are in `payload` only. */
  openedFrom?: OpenedFrom;
  /** The whole Dataset, scene-ready: made when first read, so a big one that is never drawn whole never makes it. */
  readonly payload: RawGraphPayload;
  index: DatasetIndex;
  /**
   * How a path between two nodes goes in this Dataset, over the engine's defaults (a Lean proof map:
   * proof uses in one direction, never through the most-used declarations). Absent: the engine's.
   */
  pathOptions?: DatasetPathOptions;
}

type Direction = "in" | "out" | "both";

/** The property this module stamps on every node and edge it builds; `ownsNode` reads it. */
export const IMPORTED_DATASET_PROPERTY = "importedDatasetId";

/** "Graphify import" for files a ready mapping read, else "Graph file import". */
const formatLabel = (readWith: ImportedDataset["readWith"]): string =>
  readWith ? `${readWith.name} import` : "Graph file import";

/** `src/a.ts:L12` from Graphify's `source_file` + `source_location`, when present. */
const locationOf = (properties: Record<string, unknown> | undefined): string | null => {
  const file = properties?.source_file;
  if (typeof file !== "string" || file.length === 0) return null;
  const line = properties?.source_location;
  return typeof line === "string" && line.length > 0 ? `${file}:${line}` : file;
};

/** Every node and link of an index made, in file order: a Dataset's `payload`. */
const wholePayload = ({ compact }: DatasetIndex): RawGraphPayload => {
  const nodes: NodeInput[] = [];
  for (let node = 0; node < compact.nodeCount; node += 1) nodes.push(compact.node(node));
  const links: LinkInput[] = [];
  for (const { link } of compact.allLinks()) links.push(link);
  return { nodes, links };
};

/** A Dataset whose `payload` is made the first time it is read, then kept; `extraLinks` are added to it. */
const withLazyPayload = (
  dataset: Omit<ImportedDataset, "payload">,
  extraLinks?: (dataset: ImportedDataset) => LinkInput[],
): ImportedDataset => {
  let payload: RawGraphPayload | undefined;
  const lazy = dataset as ImportedDataset;
  Object.defineProperty(lazy, "payload", {
    enumerable: true,
    configurable: true,
    get: () => {
      if (!payload) {
        const whole = wholePayload(lazy.index);
        payload = extraLinks ? { nodes: whole.nodes, links: [...whole.links, ...extraLinks(lazy)] } : whole;
      }
      return payload;
    },
  });
  return lazy;
};

/**
 * Build the index for files read with a Mapping (`parsed`). The id is the import's content hash, or
 * the id the Dataset already had when it is read again in place.
 *
 * Every node carries the SAME property keys (missing values are `null`): the brain's
 * ingest merges a new node into an existing same-label node's properties, so a key one
 * `.constructor()` lacks would otherwise be inherited from another one's community.
 */
export const buildImportedDataset = (input: {
  id: ImportedDatasetId;
  name: string;
  fileName: string;
  parsed: NodeLinkParseResult;
  files: readonly SizedGraphFile[];
  fileMapping: Mapping;
  readWith?: ImportedDataset["readWith"];
  readFresh?: boolean;
  openedFrom?: OpenedFrom;
}): ImportedDataset => {
  const { id, parsed } = input;
  const propertyKeys = new Set<string>();
  const communities = new Map<string, { name: string; count: number }>();
  for (const node of parsed.payload.nodes) {
    for (const key of Object.keys(node.properties ?? {})) propertyKeys.add(key);
    const communityName = node.properties?.community_name;
    if (typeof communityName === "string" && communityName.length > 0) {
      const key = communityName.toLowerCase();
      const entry = communities.get(key);
      communities.set(key, { name: entry?.name ?? communityName, count: (entry?.count ?? 0) + 1 });
    }
  }
  const hasLocation = propertyKeys.has("source_file");
  const sizing = input.readWith?.id === LEAN_READY_MAPPING.id ? LEAN_READY_MAPPING.nodeSize : undefined;
  const sizeShares = sizing ? nodeSizeShares(parsed.payload, sizing) : undefined;
  // The match fields every node carries: its label and kind, then each property it is stamped with.
  const fieldNames =
    parsed.payload.nodes.length === 0
      ? []
      : [
          ...new Set([
            "label",
            "kind",
            "sourceId",
            "provenanceRunIds",
            ...propertyKeys,
            IMPORTED_DATASET_PROPERTY,
            "externalId",
            ...(hasLocation ? ["location"] : []),
          ]),
        ];

  const index = nodeLinkIndex(
    id,
    parsed.payload,
    {
      node: (node) => {
        const padded: Record<string, unknown> = {};
        for (const key of propertyKeys) padded[key] = node.properties?.[key] ?? null;
        return buildProvenancedNode({
          id: importedSceneId(id, node.id),
          label: node.label ?? node.id,
          type: node.type,
          sourceId: id,
          runId: id,
          extraProperties: {
            ...padded,
            [IMPORTED_DATASET_PROPERTY]: id,
            externalId: node.id,
            // Only on the nodes drawn by it, and never a match field: it is how big, not what.
            ...(sizeShares?.has(node.id) ? { [NODE_SIZE_SHARE_PROPERTY]: sizeShares.get(node.id) } : {}),
            ...(hasLocation ? { location: locationOf(node.properties) } : {}),
          },
        });
      },
      link: (link) => ({
        id: importedSceneId(id, link.id),
        source: importedSceneId(id, link.source),
        target: importedSceneId(id, link.target),
        type: link.type ?? null,
        properties: {
          ...link.properties,
          [IMPORTED_DATASET_PROPERTY]: id,
          sourceId: id,
          inferred: link.properties?.confidence === "INFERRED",
        },
      }),
      fieldNames,
    },
    communities,
  );

  const dataset: Omit<ImportedDataset, "payload"> = {
    id,
    name: input.name,
    fileName: input.fileName,
    files: [...input.files],
    fileMapping: input.fileMapping,
    readWith: input.readWith ?? null,
    ...(input.readFresh ? { readFresh: true as const } : {}),
    kindLabel: formatLabel(input.readWith ?? null),
    mapping: parsed.mapping,
    stats: parsed.stats,
    directed: parsed.directed,
    // A file of classes and properties declares its Blueprint; there are no nodes to infer one from (161).
    blueprint: declaredBlueprintOf(input.files) ?? parsed.blueprint,
    index,
    ...(input.openedFrom ? { openedFrom: input.openedFrom } : {}),
  };
  const { openedFrom } = input;
  return withLazyPayload(dataset, openedFrom ? (made) => openedBridges(made, openedFrom) : undefined);
};

// ---------------------------------------------------------------------------------------------
// Lean proof maps (#268)

/** A dropped file read as a Lean proof map (`tools/lean-proofmap`): NDJSON, indexed a slice at a time. */
export const isProofMapFileName = (fileName: string): boolean => /\.ndjson$/i.test(fileName.trim());

/**
 * The relations a proof map puts a node inside another with: a declaration `in` its module, a module `in`
 * its folder, and a declaration under its topic (`topic`), so the topic tree opens onto its theorems.
 */
const PROOF_MAP_CONTAINMENT: readonly string[] = [LEAN_CONTAINS, LEAN_TOPIC];

const PROOF_MAP_FIELDS: NodeLinkFieldMapping = {
  format: "node-link",
  id: "id",
  kind: "kind",
  label: "label",
  assembly: null,
  position: null,
  cluster: null,
  clusterName: null,
  edgeKind: "kind",
  edgeId: null,
  confidence: null,
  sourceLocation: null,
};

/** How a proof map is read: as the exporter writes it, never corrected (it has no Mapping to correct). */
export const PROOF_MAP_MAPPING: Mapping = {
  version: 2,
  fileCount: 1,
  kinds: [],
  relations: [],
  containment: [...PROOF_MAP_CONTAINMENT],
  fields: PROOF_MAP_FIELDS,
  readings: { kinds: [], relations: [] },
};

/** Whether a Dataset was read from a proof map: its files are not JSON, and it is not read again with a Mapping. */
export const isProofMapDataset = (dataset: { files: readonly { name: string }[] }): boolean =>
  dataset.files.length === 1 && isProofMapFileName(dataset.files[0].name);

/** Counts by name, most first. */
const mostFirst = (counts: Map<string, number>): [string, number][] => [...counts].sort((a, b) => b[1] - a[1]);

/**
 * A proof map's Blueprint and counts, from its compact graph in one pass over the links: its kinds
 * (topic, module, theorem, def, ...), and its relations, `in` a containment whose parent is the
 * target (a declaration in its module, a module in its folder, a topic in its parent), the rest
 * dependencies (`imports`, `topic`, `is about`, `proves with`).
 */
const proofMapBlueprint = (graph: CompactGraph): { blueprint: Blueprint; stats: NodeLinkStats } => {
  const kindCounts = new Map<string, number>();
  for (let node = 0; node < graph.nodeCount; node += 1) {
    const kind = nodeKindOf(graph, node);
    kindCounts.set(kind, (kindCounts.get(kind) ?? 0) + 1);
  }
  const relationCounts = new Map<string, number>();
  const pairCounts = new Map<string, Map<string, number>>();
  const { out } = graph;
  for (let node = 0; node < graph.nodeCount; node += 1) {
    const from = graph.nodeKind[node];
    for (let slot = out.offsets[node]; slot < out.offsets[node + 1]; slot += 1) {
      const relation = graph.linkKinds[out.kinds[slot]];
      relationCounts.set(relation, (relationCounts.get(relation) ?? 0) + 1);
      let pairs = pairCounts.get(relation);
      if (!pairs) pairCounts.set(relation, (pairs = new Map<string, number>()));
      const key = `${from} ${graph.nodeKind[out.targets[slot]]}`;
      pairs.set(key, (pairs.get(key) ?? 0) + 1);
    }
  }
  const relations = mostFirst(relationCounts).map(([name, count]): BlueprintRelation => {
    const pairs = mostFirst(pairCounts.get(name) ?? new Map<string, number>()).map(([key, pairCount]) => {
      const [from, to] = key.split(" ").map(Number);
      return { from: graph.nodeKinds[from], to: graph.nodeKinds[to], count: pairCount };
    });
    return PROOF_MAP_CONTAINMENT.includes(name)
      ? { name, count, pairs, directed: true, character: "containment", parentEnd: "target" }
      : { name, count, pairs, directed: true, character: "dependency" };
  });
  return {
    blueprint: {
      kinds: mostFirst(kindCounts).map(([name, count]) => ({ name, count, fields: [] })),
      relations,
      fields: [],
    },
    stats: {
      nodeCount: graph.nodeCount,
      linkCount: graph.linkCount,
      skippedNodes: 0,
      duplicateLinks: 0,
      danglingLinks: graph.unresolvedLinks,
      clusterCount: 0,
      kindCounts: Object.fromEntries(kindCounts),
      relationCounts: Object.fromEntries(relationCounts),
      confidenceCounts: {},
      hyperedgeCount: 0,
      positionedNodes: 0,
      droppedNodeFields: [],
      droppedLinkFields: [],
    },
  };
};

/**
 * A Lean proof map's Dataset (#268), over the compact graph the read Worker built from its File.
 * Nothing is made until a query returns it; the File stays local (it is not stored with a Scene).
 */
export const buildProofMapDataset = (input: {
  id: ImportedDatasetId;
  name: string;
  file: SizedGraphFile;
  graph: CompactGraph;
  /** Dropped on the Lean entry (#269): read with its Ready mapping, so it opens on its top level and its paths take the Lean defaults. */
  withLean?: boolean;
}): ImportedDataset => {
  const { id, graph } = input;
  const { blueprint, stats } = proofMapBlueprint(graph);
  const index = proofMapIndex(id, graph, {
    datasetProperty: IMPORTED_DATASET_PROPERTY,
    make: (node) =>
      buildProvenancedNode({
        id: node.id,
        label: node.label,
        type: node.type,
        sourceId: id,
        runId: id,
        extraProperties: { [IMPORTED_DATASET_PROPERTY]: id, externalId: node.rawId, ...node.properties },
      }),
  });
  return withLazyPayload({
    id,
    name: input.name,
    fileName: input.file.name,
    files: [input.file],
    fileMapping: PROOF_MAP_MAPPING,
    readWith: input.withLean ? { id: LEAN_READY_MAPPING.id, name: LEAN_READY_MAPPING.name } : null,
    kindLabel: "Lean proof map import",
    mapping: PROOF_MAP_FIELDS,
    stats,
    directed: true,
    blueprint,
    index,
    ...(input.withLean ? { pathOptions: leanPathOptions(id, graph) } : {}),
  });
};

/**
 * A Lean proof map's path defaults (`LEAN_PATH_DEFAULTS`): along proof uses in one direction, never
 * through the most-used declarations (by scene id, which is what the engine asks about). The hubs are counted once, on the first path asked for.
 */
const leanPathOptions = (datasetId: ImportedDatasetId, graph: CompactGraph): DatasetPathOptions => {
  let skipped: Set<string> | null = null;
  const hubs = (id: string): boolean => {
    skipped ??= new Set(
      mostUsedDeclarations(graph, LEAN_PATH_DEFAULTS.skipMostUsed).map((node) => importedSceneId(datasetId, compactGraphNodeId(graph, node))),
    );
    return skipped.has(id);
  };
  return { direction: LEAN_PATH_DEFAULTS.direction, avoidRelations: LEAN_PATH_DEFAULTS.avoidRelations, hubs };
};

// ---------------------------------------------------------------------------------------------
// Hierarchy

/** Each containment relation of the Blueprint, by name, with the end its parent is at. */
const containmentEnds = (dataset: ImportedDataset): Map<string, "source" | "target"> => {
  const parentEnd = new Map<string, "source" | "target">();
  for (const relation of dataset.blueprint.relations) {
    if (relation.character === "containment") parentEnd.set(relation.name, relation.parentEnd);
  }
  return parentEnd;
};

/** Whether a link of `relation`, seen from a node in `direction`, puts that node inside its neighbour (`up`) or its neighbour inside it. */
const containsWay = (
  parentEnd: ReadonlyMap<string, "source" | "target">,
  relation: string | undefined,
  direction: "in" | "out",
): "up" | "down" | null => {
  const end = relation === undefined ? undefined : parentEnd.get(relation);
  if (end === undefined) return null;
  const parentIsNeighbour = end === "source" ? direction === "in" : direction === "out";
  return parentIsNeighbour ? "up" : "down";
};

/** Children of a node, by number, through the Blueprint's containment relations, in file order. */
const childrenOfNode = (dataset: ImportedDataset): ((node: number) => number[]) => {
  const parentEnd = containmentEnds(dataset);
  const index = dataset.index.compact;
  return (node) => {
    const children: number[] = [];
    if (parentEnd.size === 0) return children;
    index.forEachLink(node, (neighbour, link, direction, kind) => {
      if (containsWay(parentEnd, index.relationOf(link, kind), direction) === "down") children.push(neighbour);
    });
    return children;
  };
};

/** Nodes, by number, no containment link of the Dataset's own Blueprint puts inside another, in file order. */
const rootNodes = (dataset: ImportedDataset): number[] => {
  const parentEnd = containmentEnds(dataset);
  const index = dataset.index.compact;
  const roots: number[] = [];
  for (let node = 0; node < index.nodeCount; node += 1) {
    let hasParent = false;
    if (parentEnd.size > 0) {
      index.forEachLink(node, (_neighbour, link, direction, kind) => {
        if (!hasParent && containsWay(parentEnd, index.relationOf(link, kind), direction) === "up") hasParent = true;
      });
    }
    if (!hasParent) roots.push(node);
  }
  return roots;
};

/** Scene ids of the nodes no containment link of the Dataset's own Blueprint puts inside another, in file order. */
export const containmentRoots = (dataset: ImportedDataset): string[] =>
  rootNodes(dataset).map((node) => dataset.index.compact.sceneId(node));

/**
 * What a node holds directly through the Blueprint's containment relations, as a function of its scene
 * id: the scene ids of its children, in adjacency order. Reads the node's own links only.
 */
export const containmentChildren = (dataset: ImportedDataset): ((nodeId: string) => string[]) => {
  const parentEnd = containmentEnds(dataset);
  return (nodeId) =>
    (dataset.index.adjacency.get(nodeId) ?? [])
      .filter((entry) => containsWay(parentEnd, entry.relation, entry.direction) === "down")
      .map((entry) => entry.neighborId);
};

/** Member counts already worked out, per Dataset: a Dataset never changes in place (a re-read makes a new one). */
const memberCountCache = new WeakMap<ImportedDataset, Map<number, number>>();

const memberCountOf = (dataset: ImportedDataset, node: number): number => {
  let cache = memberCountCache.get(dataset);
  if (!cache) memberCountCache.set(dataset, (cache = new Map<number, number>()));
  const known = cache.get(node);
  if (known !== undefined) return known;
  const childrenOf = childrenOfNode(dataset);
  const seen = new Set<number>([node]);
  const stack = [node];
  while (stack.length > 0) {
    for (const child of childrenOf(stack.pop()!)) {
      if (seen.has(child)) continue;
      seen.add(child);
      stack.push(child);
    }
  }
  cache.set(node, seen.size - 1);
  return seen.size - 1;
};

/**
 * How many nodes a node holds through containment, however deep (each counted once), for the counts
 * a top level shows (#263). 0 for a leaf. Remembered per Dataset.
 */
export const memberCount = (dataset: ImportedDataset, nodeId: string): number => {
  const node = dataset.index.compact.indexOf(nodeId);
  return node < 0 ? 0 : memberCountOf(dataset, node);
};

/** The property a container node carries in a hierarchy answer: how many nodes it holds, however deep (#263). */
export const MEMBER_COUNT_PROPERTY = "members";

/**
 * The most nodes a top level draws (#263). Its roots come with the level below them only while both
 * fit; past this many roots, the largest are drawn and the rest are found by search.
 */
export const TOP_LEVEL_MAX_NODES = 500;

/** Fewer roots than this are umbrellas (one `Mathlib` folder): a top level shows what they hold too (#263). */
export const TOP_LEVEL_UMBRELLA_ROOTS = 8;

/**
 * The top of a Dataset's hierarchy, as a `load within` (#263): its roots that hold something (top
 * folders, top topics; a loose node under no folder is no part of it), by their raw ids. At depth 1
 * when they are umbrellas, fewer than {@link TOP_LEVEL_UMBRELLA_ROOTS}, and they and their children
 * fit {@link TOP_LEVEL_MAX_NODES} (one `Mathlib` root shows its folders); else at depth 0. Null for a Dataset with no hierarchy: it opens empty, with its search.
 */
export const topLevelOf = (dataset: ImportedDataset): LoadWithin | null => {
  const childrenOf = childrenOfNode(dataset);
  let roots = rootNodes(dataset).filter((node) => childrenOf(node).length > 0);
  if (roots.length === 0) return null;
  if (roots.length > TOP_LEVEL_MAX_NODES) {
    roots = roots
      .map((node, order) => ({ node, order, members: memberCountOf(dataset, node) }))
      .sort((a, b) => b.members - a.members || a.order - b.order)
      .slice(0, TOP_LEVEL_MAX_NODES)
      .sort((a, b) => a.order - b.order)
      .map((root) => root.node);
  }
  const shown = new Set(roots);
  for (const root of roots) for (const child of childrenOf(root)) shown.add(child);
  return {
    roots: roots.map((node) => dataset.index.compact.rawId(node)),
    depth: roots.length < TOP_LEVEL_UMBRELLA_ROOTS && shown.size <= TOP_LEVEL_MAX_NODES ? 1 : 0,
  };
};

/**
 * A hierarchy answer as it is drawn (#263): each node that holds something carries how many nodes it
 * holds ({@link MEMBER_COUNT_PROPERTY}), on a copy; links and leaves as they are.
 */
export const withMemberCounts = (dataset: ImportedDataset, payload: RawGraphPayload): RawGraphPayload => {
  const childrenOf = childrenOfNode(dataset);
  return {
    ...payload,
    nodes: payload.nodes.map((node) => {
      const at = dataset.index.compact.indexOf(String(node.id));
      if (at < 0 || childrenOf(at).length === 0) return node;
      return { ...node, properties: { ...node.properties, [MEMBER_COUNT_PROPERTY]: memberCountOf(dataset, at) } };
    }),
  };
};

// ---------------------------------------------------------------------------------------------
// Opened files

/**
 * Above this many roots an opened file's node is bridged to one root per group of them, not to each:
 * a file node with thousands of children strains the layout (a 15k-node Graphify graph has 4,224 roots
 * by its own Blueprint, in 471 communities). Every node stays in the Dataset.
 */
export const MAX_BRIDGED_ROOTS = 2_000;

/** Fields a node's file path is read from, as the Grouping's `group by folder` reads them (`groupingVocabulary.ts`). */
const PATH_FIELDS = ["source_file", "path", "file_path", "filepath", "file", "source_path"];

/**
 * The group a root is bridged for when there are too many: its community, else the top-level folder
 * of its file (the Grouping the Dataset opens with), else none.
 */
const rootGroup = (dataset: ImportedDataset, node: number): string | null => {
  const properties = dataset.index.compact.node(node).properties;
  const community = dataset.mapping.cluster ? properties?.[dataset.mapping.cluster] : undefined;
  if (community !== undefined && community !== null && community !== "") return `community:${String(community)}`;
  for (const field of PATH_FIELDS) {
    const path = properties?.[field];
    if (typeof path !== "string") continue;
    const folders = path.split(/[\\/]+/).filter((segment) => segment.length > 0 && segment !== ".").slice(0, -1);
    if (folders.length > 0) return `folder:${folders[0]}`;
  }
  return null;
};

/**
 * The roots an opened file's node links to: every one, or past {@link MAX_BRIDGED_ROOTS} the root with
 * the most links in each group (`rootGroup`); a root with no group is bridged on its own.
 */
const bridgedRoots = (dataset: ImportedDataset): number[] => {
  const roots = rootNodes(dataset);
  if (roots.length <= MAX_BRIDGED_ROOTS) return roots;
  const picked = new Map<string, { node: number; degree: number }>();
  for (const node of roots) {
    const group = rootGroup(dataset, node) ?? `root:${node}`;
    const degree = dataset.index.compact.degree(node);
    const best = picked.get(group);
    if (!best || degree > best.degree) picked.set(group, { node, degree });
  }
  return [...picked.values()].map((entry) => entry.node);
};

/**
 * One `contains` link from the file node to each bridged root, stamped with the opened Dataset's id so
 * its Queries and filters reach them. For `payload` only: the index answers the Dataset's own operations.
 */
const openedBridges = (dataset: ImportedDataset, openedFrom: OpenedFrom): LinkInput[] => {
  const fileNodeId = openedFileNodeId(openedFrom);
  const { compact } = dataset.index;
  return bridgedRoots(dataset).map((root) => ({
    id: importedSceneId(dataset.id, `opened:${compact.rawId(root)}`),
    source: fileNodeId,
    target: compact.sceneId(root),
    type: "contains",
    properties: { [IMPORTED_DATASET_PROPERTY]: dataset.id, sourceId: dataset.id, inferred: false },
  }));
};

/** The scene id of the file node an opened file's Dataset hangs under. */
export const openedFileNodeId = (openedFrom: OpenedFrom): string => importedSceneId(openedFrom.datasetId, openedFrom.path);

/** A bridge (065): a link stamped with one Dataset whose source is a node of another, its file node. */
const isBridge = (link: LinkInput): boolean => {
  const stamp = link.properties?.[IMPORTED_DATASET_PROPERTY];
  return typeof stamp === "string" && parseImportedSceneId(String(link.source))?.datasetId !== stamp;
};

/**
 * A payload as it may be spawned: without the bridges whose file node is not in the brain, since ingest
 * would hang a link with a missing end on a node of the same label. Applied where every payload is
 * spawned (`sceneDataSourceStore`), so it holds for a fresh fetch, a cached one and a respawn alike.
 */
export const withoutLooseBridges = (payload: RawGraphPayload, inBrain: (nodeId: string) => boolean): RawGraphPayload => {
  const links = payload.links.filter((link) => !isBridge(link) || inBrain(String(link.source)));
  return links.length === payload.links.length ? payload : { nodes: payload.nodes, links };
};

// ---------------------------------------------------------------------------------------------
// Answers: each makes the nodes it returns, and no others

/** The scene id for a plan's entity reference: a scene id, or the file's own id. */
export const resolveNodeRef = (dataset: ImportedDataset, ref: string): string | null => {
  const { compact } = dataset.index;
  if (compact.indexOf(ref) >= 0) return ref;
  return compact.indexOfRaw(ref) >= 0 ? importedSceneId(dataset.id, ref) : null;
};

const accepts = (entry: Adjacent, direction: Direction): boolean =>
  direction === "both" || entry.direction === direction;

/**
 * Nodes in `nodeIds` plus every dataset link with both ends among them. Reads each kept node's own
 * adjacency, so the cost is the links of the nodes returned, never the Dataset's whole link list.
 * Each link is taken once, from its source end (`out`); links come in the order of the nodes.
 */
export const subgraph = (dataset: ImportedDataset, nodeIds: ReadonlySet<string>): RawGraphPayload => {
  const nodes: NodeInput[] = [];
  const links: LinkInput[] = [];
  for (const nodeId of nodeIds) {
    const node = dataset.index.nodes.get(nodeId);
    if (!node) continue;
    nodes.push(node);
    for (const entry of dataset.index.adjacency.get(nodeId) ?? []) {
      if (entry.direction !== "out" || !nodeIds.has(entry.neighborId)) continue;
      const link = dataset.index.links.get(entry.linkId);
      if (link) links.push(link);
    }
  }
  return { nodes, links };
};

/**
 * The root plus up to `limit` neighbours within `depth` hops (breadth-first), with the
 * links among them. Depth 0 is the root alone.
 */
export const neighbourhood = (
  dataset: ImportedDataset,
  rootId: string,
  depth: number,
  direction: Direction,
  limit: number,
): RawGraphPayload => {
  const kept = new Set<string>([rootId]);
  let frontier = [rootId];
  for (let hop = 0; hop < depth && frontier.length > 0; hop += 1) {
    const next: string[] = [];
    for (const nodeId of frontier) {
      for (const entry of dataset.index.adjacency.get(nodeId) ?? []) {
        if (!accepts(entry, direction) || kept.has(entry.neighborId)) continue;
        if (kept.size - 1 >= limit) break;
        kept.add(entry.neighborId);
        next.push(entry.neighborId);
      }
    }
    frontier = next;
  }
  return subgraph(dataset, kept);
};

/**
 * The roots, everything each contains through the Blueprint's containment relations (transitively),
 * and, for a root that contains nothing, its neighbours within `hops` hops along any other
 * relation; with the links among them (plugin spec §10, R14). A root the Dataset lacks is skipped.
 * Evaluated against the Dataset as it stands, so a note added inside a root folder joins on re-read.
 */
export const withinPayload = (dataset: ImportedDataset, within: LoadWithin): RawGraphPayload => {
  const parentEnd = containmentEnds(dataset);
  const isContainment = (relation: string | undefined) => relation !== undefined && parentEnd.has(relation);
  const childrenOf = containmentChildren(dataset);

  // Two hops at most, whatever a restored or hand-built plan says (validation is not on the run path).
  const hops = Math.min(within.hops ?? 1, 2);
  const kept = new Set<string>();
  const maxDepth = within.depth === undefined ? undefined : Math.max(0, Math.floor(within.depth));
  const descended = new Map<string, number>();
  for (const raw of within.roots) {
    const rootId = resolveNodeRef(dataset, raw);
    if (!rootId) continue;
    kept.add(rootId);
    // Depth 0 is the root alone, whether or not it holds anything (`LoadWithin.depth`).
    if (maxDepth === 0) continue;
    if (childrenOf(rootId).length > 0) {
      // Level by level, so a node reached by two routes counts at its shallowest level and a
      // depth cuts the same nodes whatever the order of the links.
      let level = [rootId];
      for (let down = 0; level.length > 0 && (maxDepth === undefined || down < maxDepth); down += 1) {
        const next: string[] = [];
        for (const nodeId of level) {
          // A node already expanded to the same or a greater remaining depth adds nothing new.
          const remaining = maxDepth === undefined ? Infinity : maxDepth - down;
          if ((descended.get(nodeId) ?? -1) >= remaining) continue;
          descended.set(nodeId, remaining);
          for (const child of childrenOf(nodeId)) {
            kept.add(child);
            next.push(child);
          }
        }
        level = next;
      }
      continue;
    }
    // Each root walks on its own (its own visited set), so what an earlier root kept is still
    // expanded for this one and the result never depends on the order of the roots.
    const seen = new Set<string>([rootId]);
    let frontier = [rootId];
    for (let hop = 0; hop < hops; hop += 1) {
      const next: string[] = [];
      for (const nodeId of frontier) {
        for (const entry of dataset.index.adjacency.get(nodeId) ?? []) {
          if (isContainment(entry.relation) || seen.has(entry.neighborId)) continue;
          seen.add(entry.neighborId);
          kept.add(entry.neighborId);
          next.push(entry.neighborId);
        }
      }
      frontier = next;
    }
  }
  return subgraph(dataset, kept);
};

/**
 * The anchor and its neighbours along one relation, with only those links. In an
 * undirected file a stored link's direction is arbitrary, so both ways count.
 */
export const expandAlongRelation = (
  dataset: ImportedDataset,
  anchorId: string,
  relation: string,
  direction: "in" | "out",
  limit: number,
): RawGraphPayload => {
  const anchor = dataset.index.nodes.get(anchorId);
  if (!anchor) return { nodes: [], links: [] };
  const nodes: NodeInput[] = [anchor];
  const links: LinkInput[] = [];
  for (const entry of dataset.index.adjacency.get(anchorId) ?? []) {
    if (entry.relation !== relation) continue;
    if (dataset.directed && entry.direction !== direction) continue;
    if (nodes.length - 1 >= limit) break;
    const neighbor = dataset.index.nodes.get(entry.neighborId);
    const link = dataset.index.links.get(entry.linkId);
    if (!neighbor || !link) continue;
    nodes.push(neighbor);
    links.push(link);
  }
  return { nodes, links };
};

/**
 * A file's path limits (#261), the same kinds Wikidata's has, sized for an in-memory graph: a
 * step costs microseconds here, not a network round-trip, so the width is wide and the budget
 * short. They bound a route on a big graph instead of letting it walk every node.
 */
export const DATASET_PATH_LIMITS = {
  maxHops: 12,
  maxFrontier: 5_000,
  timeBudgetMs: 2_000,
  /** A node with this many links or more is never a stop on the way (it can still be an end). */
  hubDegree: 1_000,
} as const;

export interface DatasetPathOptions
  extends Pick<PathEngineOptions, "maxHops" | "maxFrontier" | "timeBudgetMs" | "now" | "avoidRelations" | "direction"> {
  /** Nodes never routed through; default every node with {@link DATASET_PATH_LIMITS}.hubDegree links or more. */
  hubs?: PathEngineOptions["hubs"];
}

/** Path search over a Dataset's adjacency on the shared engine; the ending says whether a limit stopped it. */
export const findDatasetPath = (
  dataset: ImportedDataset,
  sourceIds: readonly string[],
  targetIds: readonly string[],
  options: DatasetPathOptions = {},
): PathOutcome => {
  const { adjacency, compact } = dataset.index;
  const frontier = (ids: readonly string[]) => {
    const rows: FrontierRow[] = [];
    for (const from of ids) {
      for (const entry of adjacency.get(from) ?? []) {
        rows.push({
          from,
          neighbor: entry.neighborId,
          relation: entry.relation ?? "",
          direction: entry.direction,
          linkId: entry.linkId,
        });
      }
    }
    return { rows, truncated: false };
  };
  // A node's link count from the compact graph: a hub is never listed to be counted.
  const degreeOf = (id: string) => {
    const node = compact.indexOf(id);
    return node < 0 ? 0 : compact.degree(node);
  };
  return findPathSync(sourceIds, targetIds, frontier, {
    maxHops: options.maxHops ?? DATASET_PATH_LIMITS.maxHops,
    maxFrontier: options.maxFrontier ?? DATASET_PATH_LIMITS.maxFrontier,
    timeBudgetMs: options.timeBudgetMs ?? DATASET_PATH_LIMITS.timeBudgetMs,
    now: options.now ?? now,
    hubs: options.hubs ?? ((id) => degreeOf(id) >= DATASET_PATH_LIMITS.hubDegree),
    ...(options.avoidRelations ? { avoidRelations: options.avoidRelations } : {}),
    ...(options.direction ? { direction: options.direction } : {}),
  });
};

/**
 * Shortest path (fewest hops, links followed either way) from any source to any target, as the
 * nodes and the exact links on it, within {@link DATASET_PATH_LIMITS}. Empty when no connection
 * exists or a limit stopped the search first.
 */
export const shortestPath = (
  dataset: ImportedDataset,
  sourceIds: readonly string[],
  targetIds: readonly string[],
  options: DatasetPathOptions = {},
): RawGraphPayload => {
  const result = findDatasetPath(dataset, sourceIds, targetIds, options);
  if (result.outcome !== "found") return { nodes: [], links: [] };
  const nodes: NodeInput[] = [];
  for (const id of result.path.nodes) {
    const node = dataset.index.nodes.get(id);
    if (node) nodes.push(node);
  }
  const links: LinkInput[] = [];
  for (const step of result.path.steps) {
    const link = step.linkId === undefined ? undefined : dataset.index.links.get(step.linkId);
    if (link) links.push(link);
  }
  return { nodes, links };
};

/**
 * Case-insensitive label search: exact, then prefix, then substring (also on the file's
 * id); within a tier the shorter label is the closer match. Reads labels and ids from the compact
 * graph; only the nodes returned are made.
 */
export const searchNodes = (dataset: ImportedDataset, query: string, limit: number): NodeInput[] => {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const index = dataset.index.compact;
  const ranked: Array<{ node: number; rank: number; length: number }> = [];
  for (let node = 0; node < index.nodeCount; node += 1) {
    const shown = index.label(node);
    const label = shown.toLowerCase();
    const externalId = index.rawId(node).toLowerCase();
    const rank =
      label === needle || externalId === needle
        ? 0
        : label.startsWith(needle)
          ? 1
          : label.includes(needle) || externalId.includes(needle)
            ? 2
            : -1;
    if (rank >= 0) ranked.push({ node, rank, length: shown.length });
  }
  ranked.sort((a, b) => a.rank - b.rank || a.length - b.length);
  return ranked.slice(0, limit).map((entry) => index.node(entry.node));
};

/**
 * Up to `limit` distinct lower-case labels starting with `prefix`, shortest first
 * (so the exact name, when present, leads). Binary search: cheap enough per keystroke.
 */
export const labelsWithPrefix = (dataset: ImportedDataset, prefix: string, limit: number): string[] => {
  const index = dataset.index.compact;
  const order = index.graph.byLabel;
  const hits: string[] = [];
  // Scan a bounded window so a very common prefix never walks the whole index.
  for (let at = index.labelBound(prefix); at < order.length && hits.length < limit * 4; at += 1) {
    const label = index.label(order[at]).toLowerCase();
    if (!label.startsWith(prefix)) break;
    if (hits[hits.length - 1] !== label) hits.push(label);
  }
  return hits.sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).slice(0, limit);
};

/** Neighbour scene ids of one node, either direction. */
export const neighbourIds = (dataset: ImportedDataset, nodeId: string): string[] =>
  (dataset.index.adjacency.get(nodeId) ?? []).map((entry) => entry.neighborId);

/** How many links a node has, either direction, without naming its neighbours. */
export const linkCountOf = (dataset: ImportedDataset, nodeId: string): number => {
  const node = dataset.index.compact.indexOf(nodeId);
  return node < 0 ? 0 : dataset.index.compact.degree(node);
};
