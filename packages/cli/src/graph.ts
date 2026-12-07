import type { VaultBundle, VaultRelation } from "@semantra/core";

import { RELATIONS, type Direction } from "./args";

/**
 * The vault's graph, read from the bundle `readVault` builds (the one the Scene shows) and nothing else: no
 * model, no index. `links` lists a note's neighbours by relation, `tag` the notes under a tag. Pure.
 */

export interface Neighbour {
  /** The neighbour's node id: a note's path, or `tag:<name>` for a tag. */
  path: string;
  label: string;
  /** The node's kind: `note`, a ticket's `task`, `folder`, or `tag`. */
  kind: string;
  relation: VaultRelation;
  /** `out`: the note makes the link. `in`: the neighbour makes it to the note. */
  direction: "in" | "out";
}

/** Plain character-code order. `localeCompare` would order the same vault differently per machine. */
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Every node linked to `id` by one of `relations` (all of them when none are given), in the directions
 * asked for. Sorted out before in, then by relation in `RELATIONS` order, then by path. A neighbour
 * reached by two relations is listed twice, once for each.
 */
export const neighboursOf = (
  bundle: VaultBundle,
  id: string,
  options: { relations: readonly VaultRelation[]; direction: Direction },
): Neighbour[] => {
  const nodes = new Map(bundle.nodes.map((node) => [node.path, node]));
  const wanted = options.relations.length > 0 ? new Set(options.relations) : null;
  const found: Neighbour[] = [];
  for (const link of bundle.links) {
    if (wanted && !wanted.has(link.relation)) continue;
    const out = link.source === id;
    const into = link.target === id;
    if (!out && !into) continue;
    // A link from a node to itself never reaches the bundle, so a node is in or out of a link, not both.
    const direction = out ? "out" : "in";
    if (options.direction !== "both" && options.direction !== direction) continue;
    const other = nodes.get(out ? link.target : link.source);
    if (!other) continue;
    found.push({ path: other.path, label: other.label, kind: other.kind, relation: link.relation, direction });
  }
  return found.sort(
    (a, b) =>
      (a.direction === b.direction ? 0 : a.direction === "out" ? -1 : 1) ||
      RELATIONS.indexOf(a.relation) - RELATIONS.indexOf(b.relation) ||
      byCode(a.path, b.path),
  );
};

export interface TaggedNote {
  path: string;
  label: string;
  /** The tags of this note that matched: the one asked for, or a tag nested under it. Names without the `tag:` prefix. */
  tags: string[];
}

export interface TaggedNotes {
  /** The tag asked for, as a name: `x` for `#x`, `x` and `tag:x` alike. */
  tag: string;
  notes: TaggedNote[];
  /** The tags found nested under it, as names, in character-code order. Empty with `exact`. */
  nested: string[];
}

/** `#x`, `x` and `tag:x` are the tag `x`. */
export const tagName = (given: string): string =>
  given
    .trim()
    .replace(/^tag:/i, "")
    .replace(/^#+/, "")
    .replace(/\/+$/, "");

/**
 * The notes tagged with `tag` or, unless `exact`, with any tag nested under it: the tag node, and every
 * tag node reached by walking `contains` down from it. Tags match without regard to case, as Obsidian's tag pane
 * has them. Notes are sorted by path.
 */
export const notesTagged = (bundle: VaultBundle, given: string, options: { exact: boolean }): TaggedNotes => {
  const tag = tagName(given);
  const wanted = tag.toLowerCase();
  const tagIds = bundle.nodes.filter((node) => node.kind === "tag").map((node) => node.path);
  const roots = tagIds.filter((id) => id.slice(4).toLowerCase() === wanted);

  const children = new Map<string, string[]>();
  for (const link of bundle.links) {
    if (link.relation !== "contains" || !link.source.startsWith("tag:")) continue;
    children.set(link.source, [...(children.get(link.source) ?? []), link.target]);
  }
  const reached = new Set(roots);
  if (!options.exact) {
    const queue = [...roots];
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      for (const child of children.get(next) ?? []) {
        if (reached.has(child)) continue;
        reached.add(child);
        queue.push(child);
      }
    }
  }

  const labels = new Map(bundle.nodes.map((node) => [node.path, node.label]));
  const tagsOf = new Map<string, Set<string>>();
  for (const link of bundle.links) {
    if (link.relation !== "tagged" || !reached.has(link.target)) continue;
    tagsOf.set(link.source, (tagsOf.get(link.source) ?? new Set()).add(link.target.slice(4)));
  }
  const notes = [...tagsOf]
    .map(([path, tags]) => ({ path, label: labels.get(path) ?? path, tags: [...tags].sort(byCode) }))
    .sort((a, b) => byCode(a.path, b.path));
  const nested = [...reached].filter((id) => !roots.includes(id)).map((id) => id.slice(4)).sort(byCode);
  return { tag, notes, nested };
};

/** Readable text for a terminal. */
export const formatLinks = (output: { note: string; links: readonly Neighbour[] }): string => {
  if (output.links.length === 0) return `${output.note}\nNo links.\n`;
  const relationWidth = Math.max(...output.links.map((link) => link.relation.length));
  const lines = output.links.map((link) => {
    const label = link.kind !== "tag" && link.label !== link.path ? `   ${link.label}` : "";
    return `  ${link.direction.padEnd(3)} ${link.relation.padEnd(relationWidth)}  ${link.path}${label}`;
  });
  return `${output.note}\n${lines.join("\n")}\n`;
};

/** Readable text for a terminal. */
export const formatTagged = (output: { tag: string; notes: readonly TaggedNote[]; nested: readonly string[] }): string => {
  if (output.notes.length === 0) return `No notes are tagged ${output.tag}.\n`;
  const head = `#${output.tag}: ${output.notes.length} note${output.notes.length === 1 ? "" : "s"}${output.nested.length > 0 ? `, nested: ${output.nested.join(", ")}` : ""}`;
  const lines = output.notes.map((note) => `  ${note.path}   ${note.tags.map((tag) => `#${tag}`).join(" ")}`);
  return `${head}\n${lines.join("\n")}\n`;
};
