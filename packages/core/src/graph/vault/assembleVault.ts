// packages/core/src/graph/vault/assembleVault.ts
import type { ParsedNote } from "./noteFields";
import type { VaultBundle, VaultLink, VaultNode, VaultRelation } from "./vaultBundle";

/**
 * The tail both vault producers end in (`readVault` in the browser, `readObsidianIndex` in the
 * Obsidian plugin): a node per readable note, a node per folder some note lives under, `contains`
 * down the folder tree, a node per tag a note is tagged with and per parent of a nested one, `contains`
 * down the tag tree, and every resolved ref as one link.
 * Sharing it is what makes the two bundles the same shape (the plugin spec's §7).
 */

/** One readable note, ready to assemble: its node, and each ref it resolved, to a node id. */
export interface AssembledNote {
  node: VaultNode;
  links: { target: string; relation: VaultRelation; block?: string; label?: string }[];
}

/** Fields a node reads by: a note's own key may not overwrite them. */
const RESERVED = new Set(["path", "label", "kind", "group", "words", "modified"]);

/**
 * The kinds the producers give the nodes they make for folders and tags. A note's own `Type:` may
 * not claim one: a note of kind "folder" would read as a folder (the Mapping, the Blueprint, the
 * embed pass), so it is a "note", and its `type` field keeps what it says.
 */
const NODE_CLASSES = new Set(["folder", "tag"]);

export const topFolder = (path: string): string => (path.includes("/") ? path.slice(0, path.indexOf("/")) : "");

/** Every folder on a note's path: "a/b/c.md" -> ["a", "a/b"]. */
const foldersOf = (path: string): string[] => {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
};

/** Every folder on any of these paths, each once. */
export const foldersOfPaths = (paths: readonly string[]): Set<string> => new Set(paths.flatMap(foldersOf));

/**
 * Every item `accept` takes, by path. A path given twice is read once, from the LAST item with it,
 * which also takes that path's place in the order: a node id is a path, and two nodes with one id
 * would make a bundle no Mapping can read. The last is the one a caller added latest.
 */
export const latestByPath = <T extends { path: string }>(items: readonly T[], accept: RegExp): Map<string, T> => {
  const byPath = new Map<string, T>();
  for (const item of items) {
    if (!accept.test(item.path)) continue;
    byPath.delete(item.path);
    byPath.set(item.path, item);
  }
  return byPath;
};

/** A note's node: its own fields spread flat (the connector spec's §8), a clash prefixed `note_`. */
export const noteNode = (
  file: { path: string; modified: number; created?: number },
  parsed: Pick<ParsedNote, "label" | "kind" | "words">,
  fields: Readonly<Record<string, string>>,
): VaultNode => {
  const node: VaultNode = {
    path: file.path,
    label: parsed.label,
    kind: NODE_CLASSES.has(parsed.kind) ? "note" : parsed.kind,
    group: topFolder(file.path),
    words: parsed.words,
    modified: file.modified,
    // The file's creation time. A frontmatter `created` below overwrites it (it is not RESERVED).
    ...(file.created !== undefined ? { created: file.created } : {}),
  };
  for (const [key, value] of Object.entries(fields)) {
    node[RESERVED.has(key) ? `note_${key}` : key] = value;
  }
  return node;
};

/**
 * What a producer adds beyond its notes (plugin spec §12): `files` are nodes that sit in a folder
 * like a note but are not notes (a Canvas file: they join the Hierarchy, not the `notes` count);
 * `nodes` are nodes of their own with no folder (a Canvas card); `links` come with their own source.
 */
export interface AssembledMore {
  files?: AssembledNote[];
  nodes?: VaultNode[];
  links?: VaultLink[];
}

export const assembleVault = (
  name: string,
  notes: readonly AssembledNote[],
  skipped: readonly string[],
  more: AssembledMore = {},
): VaultBundle => {
  const nodes: VaultNode[] = [];
  const links: VaultLink[] = [];
  const seen = new Set<string>();
  const tags = new Set<string>();

  const link = (
    source: string,
    target: string,
    relation: VaultRelation,
    extra?: { block?: string; label?: string },
  ) => {
    if (source === target) return;
    const key = `${source}|${target}|${relation}`;
    if (seen.has(key)) return;
    seen.add(key);
    // The first link of a key keeps its fields.
    links.push({
      source,
      target,
      relation,
      ...(extra?.block ? { block: extra.block } : {}),
      ...(extra?.label ? { label: extra.label } : {}),
    });
  };

  for (const { node, links: refs } of notes) {
    nodes.push(node);
    for (const { target, relation, block, label } of refs) {
      if (relation === "tagged") tags.add(target);
      link(node.path, target, relation, { block, label });
    }
  }

  const files = more.files ?? [];
  for (const { node, links: refs } of files) {
    nodes.push(node);
    for (const { target, relation, block, label } of refs) link(node.path, target, relation, { block, label });
  }
  // A canvas can repeat a card id: each node path once, the first kept (F14).
  const placed = new Set(nodes.map((node) => node.path));
  for (const node of more.nodes ?? []) {
    if (placed.has(node.path)) continue;
    placed.add(node.path);
    nodes.push(node);
  }
  for (const { source, target, relation, block, label } of more.links ?? []) link(source, target, relation, { block, label });

  // Folders, then the Hierarchy. A folder is a node only because some note or file lives under it.
  const paths = [...notes, ...files].map(({ node }) => node.path);
  const folders = foldersOfPaths(paths);
  for (const folder of [...folders].sort()) {
    nodes.push({
      path: folder,
      label: folder.slice(folder.lastIndexOf("/") + 1),
      kind: "folder",
      group: topFolder(folder) || folder,
    });
  }
  const parentOf = (path: string): string | null => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : null);
  for (const path of [...folders, ...paths]) {
    const parent = parentOf(path);
    if (parent !== null) link(parent, path, "contains");
  }

  // A nested tag sits under its parent, as in Obsidian's tag pane: `tag:a` contains `tag:a/b`, and
  // `tag:a` is a node even when no note carries it alone.
  const nested: [string, string][] = [];
  for (const tag of [...tags]) {
    const parts = tag.slice(4).split("/");
    for (let depth = 1; depth < parts.length; depth += 1) {
      const parent = `tag:${parts.slice(0, depth).join("/")}`;
      tags.add(parent);
      nested.push([parent, `tag:${parts.slice(0, depth + 1).join("/")}`]);
    }
  }
  for (const tag of [...tags].sort()) {
    nodes.push({ path: tag, label: tag.slice(4), kind: "tag", group: "" });
  }
  for (const [parent, child] of nested.sort(([a, b], [c, d]) => a.localeCompare(c) || b.localeCompare(d))) {
    link(parent, child, "contains");
  }

  return {
    vault: { name, format: "vault", notes: notes.length, ...(skipped.length > 0 ? { skipped: [...skipped] } : {}) },
    nodes,
    links,
  };
};
