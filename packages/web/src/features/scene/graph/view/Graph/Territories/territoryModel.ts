import { buildOutlineTerritories, type OutlineTerritories, type TerritoryTarget } from "./outlineTerritories";
import {
  buildTerritoryCard,
  type TerritoryCardModel,
  type TerritoryMemberInfo,
} from "./territoryCard";
import { bandToneHex } from "./territoryColors";
import { buildGroupAdjacency } from "./territoryGroups";
import type { TerritoryHoverGroup } from "./territoryHoverStore";
import type { TerritoryNameEntry } from "./territoryNames";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { groupingSpecKey } from "@/entities/query/model/grouping";
import type { GroupingResult } from "@/features/scene/derivation/groupings/activeGroupings";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";

/**
 * Everything territories derive from the Outline Grouping (#124) and the graph's topology: the
 * regions and hue families (`outlineTerritories.ts`), which families the graph links (one half
 * of the hue constraint; the other half is spatial, see `territorySpatial.ts`) and the degrees
 * the hover card ranks members by. Rebuilt only when the Outline Grouping's result changes
 * (a topology change or a switch), off the render path, never per frame and never on a paint.
 */
export interface TerritoryModel {
  /** The Outline Grouping result this was built from (compared by identity). */
  outline: GroupingResult;
  /** The line and spec it draws: a change here is a different Grouping, not a new topology. */
  outlineKey: string;
  topologyVersion: number;
  /** Node and edge counts when built: an attribute-only topology bump leaves these unchanged. */
  order: number;
  size: number;
  territories: OutlineTerritories;
  /** Stable key per family (what hues are remembered by). */
  familyKeys: string[];
  /** Region index to its family index. */
  unitOfRegion: Int32Array;
  /** Region index to its rank inside its family (0 wears the family hue). */
  shadeOfRegion: Int32Array;
  /**
   * Per family, the colour its Group was given in its row menu (the line's `groupColors`, #213),
   * else the colour it takes from its key's ramp when it is a Band (#211, `bandToneHex`), else
   * null: a category family takes a palette hue as before.
   */
  fixedColorOfUnit: (string | null)[];
  /** Families linked by at least one edge, per family index. */
  graphAdjacency: number[][];
  degreeByNode: Map<string, number>;
  /** Group ids whose territory is hidden (the line's `hiddenTerritories`). */
  hidden: ReadonlySet<string>;
  /** The hidden ids and the Group colours as one string: a change rebuilds the model at once. */
  hiddenKey: string;
}

/** The hidden ids and the Group colours (`groupColors`) as the model compares them. */
export const hiddenKeyOf = (
  hidden: readonly string[],
  colors: Readonly<Record<string, string>> = {}
): string => {
  const hiddenPart = [...hidden].sort().join("\u0001");
  const given = Object.entries(colors).map(([id, color]) => `${id}=${color}`);
  return given.length === 0 ? hiddenPart : `${hiddenPart}\u0003${given.sort().join("\u0001")}`;
};

/**
 * Which Grouping a result draws: its line and what it sorts by, and for an algorithm key which
 * result (#126), so a result landing from the grouping Worker redraws at once.
 */
export const outlineKeyOf = (
  outline: Pick<GroupingResult, "queryId" | "spec" | "algorithmStamp" | "foldKey">
): string =>
  `${outline.queryId}\u0000${groupingSpecKey(outline.spec)}${
    outline.algorithmStamp === undefined ? "" : `\u0000${outline.algorithmStamp}`
  }${outline.foldKey === undefined ? "" : `\u0000fold:${outline.foldKey}`}`;

/**
 * Read the brain once: regions and families, family adjacency and degrees. `hidden` is the
 * Outline line's `hiddenTerritories`: those Groups draw no territory (`outlineTerritories.ts`).
 * `colors` is its `groupColors`: those Groups draw in the colour given (their nested Groups in its
 * shades), over the palette and a Band's ramp.
 */
export const buildTerritoryModel = (
  brain: GraphologyBrain,
  outline: GroupingResult,
  hidden: readonly string[] = [],
  colors: Readonly<Record<string, string>> = {},
): TerritoryModel => {
  const edges: Array<readonly [string, string]> = [];
  const degreeByNode = new Map<string, number>();
  brain.graph.forEachEdge((_key, _attrs, source, target) => {
    edges.push([source, target]);
    degreeByNode.set(source, (degreeByNode.get(source) ?? 0) + 1);
    degreeByNode.set(target, (degreeByNode.get(target) ?? 0) + 1);
  });

  const hiddenSet = new Set(hidden);
  const territories = buildOutlineTerritories(outline, hiddenSet);
  const unitOfRegion = Int32Array.from(territories.regions, (region) => region.family);
  const shadeOfRegion = Int32Array.from(territories.regions, (region) => region.shade);
  const familyIndexByNode = new Map<string, number>();
  for (const [nodeId, region] of territories.regionIndexByNode) familyIndexByNode.set(nodeId, unitOfRegion[region]!);
  const toneOf = new Map(outline.groups.map((group) => [group.id, group.tone]));
  const fixedColorOfUnit = territories.families.map((family) => {
    const given = colors[family.groupId];
    if (given) return given;
    const tone = toneOf.get(family.groupId);
    return tone ? bandToneHex(tone) : null;
  });

  return {
    outline,
    outlineKey: outlineKeyOf(outline),
    topologyVersion: brain.topologyVersion,
    order: brain.graph.order,
    size: brain.graph.size,
    territories,
    familyKeys: territories.families.map((family) => family.key),
    unitOfRegion,
    shadeOfRegion,
    fixedColorOfUnit,
    graphAdjacency: buildGroupAdjacency(familyIndexByNode, edges, territories.families.length),
    degreeByNode,
    hidden: hiddenSet,
    hiddenKey: hiddenKeyOf(hidden, colors),
  };
};

/** How many inner Groups a family's card names. */
const INSIDE_NAMES = 3;

/**
 * The members among `ids` the card counts and ranks: the visible ones, and those a fold hides
 * behind a hub (`foldedInto`). A folded Group has one visible node, its hub, but it still holds all
 * its members, and its card says so (scene-ux 089). A member another Query hides is not held by the
 * fold, carries no mark, and stays out.
 */
const visibleMembers = (brain: GraphologyBrain, model: TerritoryModel, ids: Iterable<string>): TerritoryMemberInfo[] => {
  const members: TerritoryMemberInfo[] = [];
  for (const id of ids) {
    if (!brain.graph.hasNode(id)) continue;
    const attrs = brain.graph.getNodeAttributes(id);
    if (!attrs || !(isEntityActive(attrs) || attrs.foldedInto)) continue;
    const sourceFile = attrs.properties?.source_file;
    members.push({
      id,
      label: typeof attrs.label === "string" ? attrs.label : "",
      kind: typeof attrs.type === "string" ? attrs.type : undefined,
      sourceFile: typeof sourceFile === "string" ? sourceFile : undefined,
      degree: model.degreeByNode.get(id) ?? 0,
    });
  }
  return members;
};

/**
 * The Group a region or a family stands for, as the Group menu acts on it (#148 M1). None for a
 * Group only a fold made (a nested territory, ticket semantra/supernodes/045): the line does not
 * hold it, so a menu, a click-select or a path built on its id would find no members. Such a
 * territory still has its hover card and its name.
 */
export const territoryGroupFor = (model: TerritoryModel, target: TerritoryTarget): TerritoryHoverGroup | undefined => {
  const { regions, families } = model.territories;
  const subject = target.kind === "region" ? regions[target.index] : families[target.index];
  if (!subject || model.outline.foldGroupIds?.has(subject.groupId)) return undefined;
  const group = model.outline.groups.find((entry) => entry.id === subject.groupId);
  return {
    groupingQueryId: model.outline.queryId,
    groupId: subject.groupId,
    name: subject.name,
    memberIds: subject.memberIds,
    structural: group?.character === "structural",
  };
};

/** The hover card for a region or a family: its visible members only, ranked by degree. */
export const territoryCardFor = (
  brain: GraphologyBrain,
  model: TerritoryModel,
  target: TerritoryTarget,
): TerritoryCardModel | null => {
  const { regions, families } = model.territories;
  const subject = target.kind === "region" ? regions[target.index] : families[target.index];
  if (!subject) return null;
  const card = buildTerritoryCard(subject.name, visibleMembers(brain, model, subject.memberIds));
  if (target.kind === "region") return card;
  const family = families[target.index]!;
  const inner = family.regions
    .map((index) => regions[index]!)
    .filter((region) => region.groupId !== family.groupId);
  if (inner.length === 0) return card;
  return { ...card, inside: { count: inner.length, names: inner.slice(0, INSIDE_NAMES).map((region) => region.name) } };
};

/**
 * The names a model can put on the map (#124). A flat Grouping names each Group. A nested one
 * names each family, and inside it each region (with its count), except the region of the
 * family's own direct members, which the family's name already covers.
 */
export const territoryNameEntries = (model: TerritoryModel): TerritoryNameEntry[] => {
  const { regions, families, nested } = model.territories;
  if (!nested) {
    return regions.map((region) => ({
      key: region.key,
      text: region.name,
      tier: "region",
      count: region.memberIds.length,
      target: { kind: "region", index: region.index },
      other: region.other,
    }));
  }
  const entries: TerritoryNameEntry[] = [];
  for (const family of families) {
    entries.push({
      key: family.key,
      text: family.name,
      tier: "family",
      count: family.memberIds.length,
      target: { kind: "family", index: family.index },
      other: family.other,
    });
    for (const index of family.regions) {
      const region = regions[index]!;
      if (region.groupId === family.groupId) continue;
      entries.push({
        key: region.key,
        text: region.name,
        tier: "inner",
        count: region.memberIds.length,
        target: { kind: "region", index },
        other: region.other,
      });
    }
  }
  return entries;
};

/**
 * The keys of the names that name a Group the fold has folded into a hub. The hub's own label
 * already says that name and the count ("top level · 63"), so the territory's name is not drawn
 * while the Group is folded: the two sat on one another (scene-ux 091). `withSubGroups` also drops
 * the names of the Groups inside a folded one, which its hub alone would still seed.
 */
export const foldedNameKeys = (
  model: TerritoryModel,
  entries: readonly TerritoryNameEntry[],
  foldedGroupIds: ReadonlySet<string>,
  withSubGroups = false,
): Set<string> => {
  const keys = new Set<string>();
  if (foldedGroupIds.size === 0) return keys;
  const { regions, families } = model.territories;
  const parentOf = new Map(withSubGroups ? model.outline.groups.map((group) => [group.id, group.parentId]) : []);
  const isFolded = (groupId: string | null | undefined): boolean =>
    groupId != null && (foldedGroupIds.has(groupId) || isFolded(parentOf.get(groupId)));
  for (const entry of entries) {
    const { kind, index } = entry.target;
    if (isFolded(kind === "family" ? families[index]?.groupId : regions[index]?.groupId)) keys.add(entry.key);
  }
  return keys;
};

/**
 * The regions a Group covers (#129: a legend row pointing at the map): every region whose
 * members' path passes through `groupId`, so a region, a family, or a folder above several
 * families all light up. Empty for a Group with no territory drawn.
 */
export const pointedRegions = (model: TerritoryModel, groupId: string): Set<number> => {
  const regions = new Set<number>();
  for (const region of model.territories.regions) {
    const first = region.memberIds[0];
    const path = first === undefined ? undefined : model.outline.membership.get(first);
    if (path?.includes(groupId)) regions.add(region.index);
  }
  return regions;
};

/**
 * The hover card for any Group of the Outline Grouping (a legend row can name a folder that is
 * neither a region nor a family): its visible members, and the drawn Groups inside it.
 */
export const territoryCardForGroup = (
  brain: GraphologyBrain,
  model: TerritoryModel,
  groupId: string,
): TerritoryCardModel | null => {
  const group = model.outline.groups.find((candidate) => candidate.id === groupId);
  if (!group) return null;
  const ids: string[] = [];
  for (const [nodeId, path] of model.outline.membership) if (path.includes(groupId)) ids.push(nodeId);
  const card = buildTerritoryCard(group.label, visibleMembers(brain, model, ids));
  const inner = [...pointedRegions(model, groupId)]
    .sort((a, b) => a - b)
    .map((index) => model.territories.regions[index]!)
    .filter((region) => region.groupId !== groupId);
  if (inner.length === 0) return card;
  return { ...card, inside: { count: inner.length, names: inner.slice(0, INSIDE_NAMES).map((region) => region.name) } };
};

/**
 * The colours the legend shows (#129), by Group id, from the colour table on the GPU (one sRGB
 * hex per region): each family in its hue, first and largest first, as the legend stacks them;
 * then every region, and every folder between a region and its family, in the colour of its
 * largest region. A Group above the families (a trunk such as `src`) spans several hues and gets
 * none. A hidden Group keeps the colour it had (`previous`), so its legend row keeps its swatch.
 */
export const territoryGroupColors = (
  model: TerritoryModel,
  groups: ReadonlyArray<{ id: string; parentId: string | null }>,
  colors: readonly string[],
  previous?: ReadonlyMap<string, string>,
): Map<string, string> => {
  const map = new Map<string, string>();
  const { regions, families } = model.territories;
  for (const family of families) {
    const color = colors[family.regions[0] ?? -1];
    if (color) map.set(family.groupId, color);
  }
  const parentOf = new Map(groups.map((group) => [group.id, group.parentId]));
  for (const region of regions) {
    const color = colors[region.index];
    if (!color) continue;
    const stop = families[region.family]?.groupId;
    let current: string | null | undefined = region.groupId;
    while (current && current !== stop) {
      if (!map.has(current)) map.set(current, color);
      current = parentOf.get(current);
    }
  }
  if (previous) {
    for (const id of model.hidden) {
      const color = previous.get(id);
      if (color && !map.has(id)) map.set(id, color);
    }
  }
  return map;
};

