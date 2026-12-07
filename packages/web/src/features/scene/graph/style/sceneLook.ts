import { clamp } from "@/shared/lib/math";
import type { EdgeVisualState } from "@/shared/types/visualState";

/**
 * The Scene's look: the few settings the Filters' row menus offer. Each one scales every state a node,
 * link or territory can be in, so a size or an opacity set here holds while a node is hovered,
 * selected, dimmed or previewed. The states themselves (how much bigger a hovered node draws,
 * how faint a dimmed link is) are the renderer's own constants (`DEFAULT_NODE_STYLES`,
 * `DEFAULT_EDGE_STYLES`), not settings.
 *
 * Two layers: the part's own values (every node, every link) and, on top, one kind's or one
 * relation's, which multiply with them. A node's colour is its kind's: picked here, else the one
 * its Dataset gives it (`typeColors`). A Group's is its Grouping line's
 * (`GroupingProducer.groupColors`); links keep theirs here.
 */
export interface KindLook {
  /**
   * The kind's colour, picked here. It wins over the colour the kind's Dataset gives it
   * (`typeColors`, which a Dataset's palette rewrites), so it holds while kinds come and go.
   */
  color?: string;
  /** Times the nodes' size. */
  size?: number;
  /** Times the nodes' opacity. */
  opacity?: number;
}

export interface RelationLook {
  /** The colour of this relation's links at rest (and dimmed), over the links' own. */
  color?: string;
  /** Times the links' width. */
  width?: number;
  /** Times the links' opacity. */
  opacity?: number;
}

export interface SceneLook {
  node: {
    /** Times every state's size. */
    size: number;
    /** Times every state's opacity. */
    opacity: number;
    /** One kind's own, by kind. */
    kinds: Readonly<Record<string, KindLook>>;
  };
  link: {
    /** The colour of links at rest (and dimmed); `null` is the theme's ink. */
    color: string | null;
    /** Times every state's width. */
    width: number;
    /** Times every state's opacity. */
    opacity: number;
    /** One relation's own, by relation. */
    relations: Readonly<Record<string, RelationLook>>;
  };
  territory: {
    /** Times the theme's territory fill. */
    opacity: number;
  };
}

/** A vault's property links, by relation: `up` gold, `related` purple, any other property muted slate. A person's own colour wins. */
const DEFAULT_RELATION_LOOKS: Readonly<Record<string, RelationLook>> = Object.freeze({
  up: Object.freeze({ color: "#d4a017" }),
  related: Object.freeze({ color: "#9b6bd6" }),
  property: Object.freeze({ color: "#7d8a9c" }),
});

export const DEFAULT_SCENE_LOOK: SceneLook = Object.freeze({
  node: Object.freeze({ size: 1, opacity: 1, kinds: Object.freeze({}) }),
  link: Object.freeze({ color: null, width: 1, opacity: 1, relations: DEFAULT_RELATION_LOOKS }),
  territory: Object.freeze({ opacity: 1 }),
}) as SceneLook;

/** Each setting's range, as the sliders offer it and as a saved look is read. */
export const SCENE_LOOK_LIMITS = {
  nodeSize: { min: 0.25, max: 3, step: 0.05 },
  nodeOpacity: { min: 0.1, max: 1, step: 0.05 },
  linkWidth: { min: 0.25, max: 4, step: 0.05 },
  linkOpacity: { min: 0, max: 1, step: 0.05 },
  territoryOpacity: { min: 0, max: 2, step: 0.05 },
} as const;

interface Limit {
  min: number;
  max: number;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const numberIn = (value: unknown, limit: Limit, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? clamp(value, limit.min, limit.max) : fallback;

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

const hexOrNull = (value: unknown): string | null =>
  typeof value === "string" && HEX_COLOR.test(value) ? value.toLowerCase() : null;

/** An entry's number, when it has a usable one. */
const entryNumber = (value: unknown, limit: Limit): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? clamp(value, limit.min, limit.max) : undefined;

const readKindLook = (raw: unknown): KindLook | null => {
  const entry = record(raw);
  const color = hexOrNull(entry.color);
  const size = entryNumber(entry.size, SCENE_LOOK_LIMITS.nodeSize);
  const opacity = entryNumber(entry.opacity, SCENE_LOOK_LIMITS.nodeOpacity);
  const look: KindLook = {
    ...(color !== null ? { color } : {}),
    ...(size !== undefined && size !== 1 ? { size } : {}),
    ...(opacity !== undefined && opacity !== 1 ? { opacity } : {}),
  };
  return Object.keys(look).length > 0 ? look : null;
};

const readRelationLook = (raw: unknown): RelationLook | null => {
  const entry = record(raw);
  const color = hexOrNull(entry.color);
  const width = entryNumber(entry.width, SCENE_LOOK_LIMITS.linkWidth);
  const opacity = entryNumber(entry.opacity, SCENE_LOOK_LIMITS.linkOpacity);
  const look: RelationLook = {
    ...(color !== null ? { color } : {}),
    ...(width !== undefined && width !== 1 ? { width } : {}),
    ...(opacity !== undefined && opacity !== 1 ? { opacity } : {}),
  };
  return Object.keys(look).length > 0 ? look : null;
};

/** The entries that say something, each read; an entry left at the defaults is dropped. */
const readEntries = <T>(raw: unknown, read: (entry: unknown) => T | null): Record<string, T> => {
  const entries: Record<string, T> = {};
  for (const [key, value] of Object.entries(record(raw))) {
    if (!key) continue;
    const entry = read(value);
    if (entry) entries[key] = entry;
  }
  return entries;
};

/** A saved look as this build reads it: unknown or out-of-range values fall back to the default. */
export const readSceneLook = (raw: unknown): SceneLook => {
  const look = record(raw);
  const node = record(look.node);
  const link = record(look.link);
  const territory = record(look.territory);
  const defaults = DEFAULT_SCENE_LOOK;
  return {
    node: {
      size: numberIn(node.size, SCENE_LOOK_LIMITS.nodeSize, defaults.node.size),
      opacity: numberIn(node.opacity, SCENE_LOOK_LIMITS.nodeOpacity, defaults.node.opacity),
      kinds: readEntries(node.kinds, readKindLook),
    },
    link: {
      color: hexOrNull(link.color),
      width: numberIn(link.width, SCENE_LOOK_LIMITS.linkWidth, defaults.link.width),
      opacity: numberIn(link.opacity, SCENE_LOOK_LIMITS.linkOpacity, defaults.link.opacity),
      relations: { ...defaults.link.relations, ...readEntries(link.relations, readRelationLook) },
    },
    territory: {
      opacity: numberIn(territory.opacity, SCENE_LOOK_LIMITS.territoryOpacity, defaults.territory.opacity),
    },
  };
};

/** A node state's opacity and size with the look applied: every node's, then its kind's. */
export const lookedNodeStyle = (
  style: { opacity: number; sizeMultiplier: number },
  look: SceneLook,
  kind?: string | null
): { opacity: number; sizeMultiplier: number } => {
  const own = kind ? look.node.kinds[kind] : undefined;
  return {
    opacity: clamp(style.opacity * look.node.opacity * (own?.opacity ?? 1), 0, 1),
    sizeMultiplier: style.sizeMultiplier * look.node.size * (own?.size ?? 1),
  };
};

/** The states the links' colour paints: at rest and dimmed. Hover, selection and a path keep their signal. */
export const LINK_REST_STATES: ReadonlySet<EdgeVisualState> = new Set<EdgeVisualState>(["default", "dimmed"]);

/**
 * The link states the look leaves alone: a route draws the same in every visual style (#236), so
 * a thin, faint style never buries the path a person asked for.
 */
export const LINK_LOOK_EXEMPT_STATES: ReadonlySet<EdgeVisualState> = new Set<EdgeVisualState>(["path"]);

/** A link state's (already themed) style with every link's look applied; a relation's comes on top, in the shader. */
export const lookedEdgeStyle = <T extends { color: string; width: number; opacity: number }>(
  state: EdgeVisualState,
  style: T,
  look: SceneLook
): T => {
  if (LINK_LOOK_EXEMPT_STATES.has(state)) return style;
  return {
    ...style,
    color: look.link.color !== null && LINK_REST_STATES.has(state) ? look.link.color : style.color,
    width: style.width * look.link.width,
    opacity: clamp(style.opacity * look.link.opacity, 0, 1),
  };
};

/**
 * How many relations the link shader can give their own look at once (slot 0 is "none", the last
 * is the fold links'). The relations a person set are few; past this many, the rest draw as every
 * link does.
 */
export const RELATION_SLOTS = 32;

/**
 * What a fold link carries as its `type` (`foldPlan`'s `FoldLinkPlan.type`; ticket
 * semantra/supernodes/045): one link standing for several, with a look of its own. It has the last
 * slot whatever relations a person set, so it never moves and never costs one of theirs. Its width
 * comes from the connections it stands for (`foldLinkLook.ts`); this look makes it firmer than a
 * link at rest, which is faint on purpose (`SCENE_EDGE_REST_OPACITY`) and would let an aggregate
 * read as one stray line. A look a person sets for "folded" wins over it.
 */
export const FOLDED_RELATION = "folded";
export const FOLDED_SLOT = RELATION_SLOTS - 1;
export const FOLDED_RELATION_LOOK: RelationLook = Object.freeze({ opacity: 2.25 });

/** A relation's own look: the person's, or for the fold links' the built-in one. */
export const relationLookOf = (look: SceneLook, relation: string): RelationLook | undefined =>
  look.link.relations[relation] ?? (relation === FOLDED_RELATION ? FOLDED_RELATION_LOOK : undefined);

/**
 * Each relation with a look of its own, to its slot in the link shader's tables (1 up), by name;
 * the fold links' relation is always in it, at the last slot.
 * Two looks with the same relations give the same slots, so changing a value never restamps links.
 */
export const relationSlotsOf = (look: SceneLook): ReadonlyMap<string, number> =>
  new Map<string, number>([
    ...Object.keys(look.link.relations)
      .filter((relation) => relation !== FOLDED_RELATION)
      .sort()
      .slice(0, FOLDED_SLOT - 1)
      .map((relation, index): [string, number] => [relation, index + 1]),
    [FOLDED_RELATION, FOLDED_SLOT],
  ]);

/** The slots as one string: equal strings, equal slots. */
export const relationSlotsKey = (slots: ReadonlyMap<string, number>): string => [...slots.keys()].join("\u0001");
