import type { Vector3Like } from "three";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { readField } from "@/entities/query/model/orderSteps";
import { graphFactsFor, LINKS_FACT, type GraphFactValue } from "@/features/graph-facts/graphFacts";
import { ROLE_FACT, type Role } from "@/features/graph-facts/role";
import type { ForcePipelineContribution } from "@/features/scene/graph/simulation/domain/forceEngine/contributions";
import { hash01 } from "@/features/scene/graph/simulation/lib/deterministicSeed";
import { groupLinkHolding, type LinkHolding } from "@/features/scene/graph/simulation/lib/linkWeights";
import type { HeightBy } from "@/shared/store";

/**
 * Height by (semantra/obsidian-demo/145): a layout option, not a preset. A strong y pull pins each
 * node to its role's band, or to its value of a number or date field scaled over the whole height;
 * x and z keep the layout's own forces and targets. Pure, and cached per brain topology version.
 */

/** The role bands from the top, with their share of the height (Hub at the top). */
const BANDS: readonly { role: Role; level: number; name: string; share: number }[] = [
  { role: "Hub", level: 5, name: "Hubs", share: 0.1 },
  { role: "Map of maps", level: 4, name: "Maps of maps", share: 0.14 },
  { role: "Map", level: 3, name: "Maps", share: 0.19 },
  { role: "Linked", level: 2, name: "Linked", share: 0.285 },
  { role: "Unlinked", level: 1, name: "Unlinked", share: 0.285 },
];
/** Room left empty at a band's top and bottom, as a share of its height, so bands read apart. */
const BAND_PAD = 0.12;

/** The y pull's strength: well above the presets' own x/y/z pulls (0.25 to 0.3), so height wins. */
export const HEIGHT_BY_STRENGTH = 0.5;

/** Switches the y pull on over any preset: the targets carry the heights. */
export const HEIGHT_BY_CONTRIBUTION: ForcePipelineContribution = {
  patches: [{ id: "y", enabled: true, params: { strength: HEIGHT_BY_STRENGTH } }],
};

/**
 * The whole height in world units, growing with the square root of the node count as the layouts'
 * spread does. ponytail: a fixed curve, not measured from the preset's own spread; retune live.
 */
export const heightSpan = (nodeCount: number): number => Math.min(6000, Math.max(800, 200 * Math.sqrt(nodeCount)));

export interface HeightBand {
  level: number;
  /** "Hubs", "Maps of maps", ... */
  name: string;
  count: number;
  /** World y of its top and bottom. */
  top: number;
  bottom: number;
}

export interface HeightLayout {
  /** Changes whenever any height does. */
  key: string;
  yOf: ReadonlyMap<string, number>;
  /** The role bands, top first; none for a field. */
  bands: readonly HeightBand[];
  /** Each node's band level, by role; empty for a field. */
  bandOf: ReadonlyMap<string, number>;
}

export interface HeightInput {
  ids: readonly string[];
  roleOf: (id: string) => GraphFactValue | undefined;
  linksOf: (id: string) => number;
  valueOf: (id: string, field: string) => unknown;
}

const DATE_LIKE = /^\d{4}-\d{2}-\d{2}/;

/** A field value as a height: a number, a numeric text, or a date (as epoch ms); null for anything else. */
export const heightValue = (raw: unknown): number | null => {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const text = raw.trim();
  const value = DATE_LIKE.test(text) ? Date.parse(text) : Number(text);
  return Number.isFinite(value) ? value : null;
};

const roleHeights = (input: HeightInput, span: number) => {
  const yOf = new Map<string, number>();
  const bandOf = new Map<string, number>();
  const bands: HeightBand[] = [];
  let top = span / 2;
  for (const band of BANDS) {
    const height = band.share * span;
    const bottom = top - height;
    const members = input.ids.filter((id) => input.roleOf(id) === band.role);
    // Inside a band, mostly the node's percentile by links (ties share one), plus a stable jitter.
    const rankOf = new Map<number, number>();
    members
      .map(input.linksOf)
      .sort((a, b) => a - b)
      .forEach((links, rank) => {
        if (!rankOf.has(links)) rankOf.set(links, rank);
      });
    const pad = height * BAND_PAD;
    for (const id of members) {
      const percentile = members.length > 1 ? rankOf.get(input.linksOf(id))! / (members.length - 1) : 0.5;
      yOf.set(id, bottom + pad + (height - 2 * pad) * (0.8 * percentile + 0.2 * hash01(id)));
      bandOf.set(id, band.level);
    }
    bands.push({ level: band.level, name: band.name, count: members.length, top, bottom });
    top = bottom;
  }
  return { yOf, bands, bandOf };
};

const fieldHeights = (input: HeightInput, field: string, span: number) => {
  const values = new Map<string, number>();
  for (const id of input.ids) {
    const value = heightValue(input.valueOf(id, field));
    if (value !== null) values.set(id, value);
  }
  let min = Infinity;
  let max = -Infinity;
  for (const value of values.values()) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const yOf = new Map<string, number>();
  for (const id of input.ids) {
    const value = values.get(id);
    // A node with no value sits in a loose row under the lowest one.
    yOf.set(
      id,
      value === undefined
        ? -span * (0.6 + 0.08 * hash01(id))
        : max > min
          ? -span / 2 + ((value - min) / (max - min)) * span
          : 0,
    );
  }
  return { yOf, bands: [], bandOf: new Map<string, number>() };
};

/** Each node's height and, by role, the bands. `key` names the input it was worked out from. */
export const heightLayout = (input: HeightInput, heightBy: HeightBy, key: string): HeightLayout => {
  const span = heightSpan(input.ids.length);
  return { key, ...(heightBy.by === "role" ? roleHeights(input, span) : fieldHeights(input, heightBy.field, span)) };
};

const heightByKey = (heightBy: HeightBy): string => (heightBy.by === "role" ? "role" : `field:${heightBy.field}`);

const cache = new WeakMap<GraphologyBrain, HeightLayout>();

/** The brain's height layout, once per topology version (a node, a link or a field changed). */
export const heightLayoutFor = (brain: GraphologyBrain, heightBy: HeightBy): HeightLayout => {
  const key = `${heightByKey(heightBy)}@${brain.topologyVersion}`;
  const held = cache.get(brain);
  if (held?.key === key) return held;
  const ids: string[] = [];
  const attrsOf = new Map<string, Record<string, unknown>>();
  brain.graph.forEachNode((id, attrs) => {
    ids.push(id);
    attrsOf.set(id, attrs as unknown as Record<string, unknown>);
  });
  const facts = graphFactsFor(brain);
  const roles = facts.valuesOf(ROLE_FACT.name);
  const links = facts.valuesOf(LINKS_FACT.name);
  const layout = heightLayout(
    {
      ids,
      roleOf: (id) => roles.get(id),
      linksOf: (id) => Number(links.get(id) ?? 0),
      valueOf: (id, field) => readField(attrsOf.get(id) ?? {}, field),
    },
    heightBy,
    key,
  );
  cache.set(brain, layout);
  return layout;
};

/**
 * By role, a link inside one band holds and a link between bands only leans (#116's cross-link
 * share) at about the height between its ends, so a hub's many links do not drag it out of its
 * band. Null for a field: every link pulls. `minRest`: the link force's own rest length.
 */
export const heightLinkHolding = (height: HeightLayout, minRest: number): LinkHolding | null =>
  height.bandOf.size === 0
    ? null
    : groupLinkHolding({
        key: `height:${height.key}|${minRest}`,
        groupOf: (id) => String(height.bandOf.get(id) ?? ""),
        targets: withHeight(new Map(), height.yOf),
        minRest,
      });

/** The layout's targets with each node's y swapped for its height; x and z stay the layout's. */
export const withHeight = (
  targets: ReadonlyMap<string, Vector3Like>,
  yOf: ReadonlyMap<string, number>,
): Map<string, Vector3Like> => {
  const out = new Map(targets);
  for (const [id, y] of yOf) {
    const target = targets.get(id);
    out.set(id, { x: target?.x ?? 0, y, z: target?.z ?? 0 });
  }
  return out;
};

/** The fields Height by offers: those at least two nodes give a number or a date, the most covered first. */
export const heightFields = (brain: GraphologyBrain): string[] => {
  const counts = new Map<string, number>();
  brain.graph.forEachNode((_id, attrs) => {
    for (const field of Object.keys(attrs.properties ?? {})) {
      if (heightValue(readField(attrs as unknown as Record<string, unknown>, field)) !== null) {
        counts.set(field, (counts.get(field) ?? 0) + 1);
      }
    }
  });
  return [...counts]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([field]) => field);
};
