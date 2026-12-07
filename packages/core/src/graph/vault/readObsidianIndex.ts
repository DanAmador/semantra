import { assembleVault, latestByPath, noteNode, type AssembledNote } from "./assembleVault";
import { isBlockerKey, noteBasename, parseNote, propertyLink, snake, type ParsedNote } from "./noteFields";
import { blockerRefs, blockOf, indexVault, noteRefs, resolveRef } from "./noteLinks";
import { readBookmarksInto } from "./readBookmarks";
import { readCanvases } from "./readCanvas";
import type { VaultBundle } from "./vaultBundle";
import type { IndexedNote, IndexedRef, VaultIndexSnapshot } from "./vaultIndex";

/**
 * A frontmatter value as a flat field: text as written, a number or a boolean as its text, a list
 * of scalars joined with ", ". An object or a null has no flat form and is left out (the plugin
 * spec's R19).
 */
const fieldText = (value: unknown): string | undefined => {
  if (value === null || value === undefined) return undefined;
  if (Array.isArray(value)) {
    const items = value
      .filter((item) => item !== null && item !== undefined && typeof item !== "object")
      .map((item) => String(item).trim())
      .filter((item) => item.length > 0);
    return items.length > 0 ? items.join(", ") : undefined;
  }
  if (typeof value === "object") return undefined;
  const text = String(value).trim();
  return text.length > 0 ? text : undefined;
};

/** Obsidian's parsed frontmatter as flat fields, snake_cased like `parseNote`'s. */
const frontmatterFields = (frontmatter: Readonly<Record<string, unknown>>): Record<string, string> => {
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(frontmatter)) {
    // R19: the block's position is not a field.
    if (key === "position") continue;
    const name = snake(key);
    const text = fieldText(value);
    if (name && text !== undefined) fields[name] = text;
  }
  return fields;
};

/** The file name a link names, lower-cased as Obsidian matches it: `a/Note.md` and `Note` are both `note`. */
const linkName = (target: string): string => {
  let decoded = target;
  try {
    decoded = decodeURIComponent(target);
  } catch {
    // A malformed escape stays as written, as `resolveRef` reads it.
  }
  return noteBasename(decoded).toLowerCase();
};

/**
 * Obsidian's index of a vault as one bundle, the same shape `readVault` makes (ticket 009). Links,
 * embeds, tags and frontmatter mean what Obsidian means: they come from `metadataCache`, resolved
 * by Obsidian. Our extras are layered on from the text exactly as `readVault` reads them: header
 * lines (which win over frontmatter on the same key), the label, the kind, the words, `#NNN`
 * references and `Blocked by:` lists. Pure; both producers end in `assembleVault`.
 */
export const readObsidianIndex = (snapshot: VaultIndexSnapshot): VaultBundle => {
  const byPath = latestByPath(snapshot.notes, /\.md$/i);
  // Parse first, index second, as `readVault` does: a note that cannot be read is not a target.
  const notes: { note: IndexedNote; parsed: ParsedNote }[] = [];
  const skipped: string[] = [];
  for (const note of byPath.values()) {
    try {
      notes.push({ note, parsed: parseNote(note.path, note.text) });
    } catch {
      skipped.push(note.path);
    }
  }

  const index = indexVault(notes.map(({ note }) => note.path));
  const assembled: AssembledNote[] = notes.map(({ note, parsed }) => {
    const fields = note.frontmatter
      ? { ...frontmatterFields(note.frontmatter), ...parsed.headerFields }
      : parsed.fields;
    const label = parsed.heading || fields.title || noteBasename(note.path);
    const kind = snake(fields.type ?? "") || "note";
    const links: AssembledNote["links"] = [];
    // Obsidian lists a header line's links among the body's, keyless, in document order and ahead of the body's. Walk the
    // head's links in that order, each claiming the first keyless ref of its kind that names its file name: a blocker line's
    // go (they are `blocked_by` below) and their targets are Obsidian's own. ponytail: an unresolved header link has no ref
    // and may claim a later one of the same file name; the ceiling is two notes sharing a name with one link left dangling.
    const claimed = new Set<IndexedRef>();
    const headerBlockers = new Set<IndexedRef>();
    for (const { key, ref: link } of parsed.headerLinks) {
      const refKind = link.kind === "embed" || link.kind === "mdEmbed" ? "embed" : "link";
      const name = linkName(link.target);
      const hit = note.refs.find((ref) => ref.key === undefined && ref.kind === refKind && !claimed.has(ref) && linkName(ref.target) === name);
      if (!hit) continue;
      claimed.add(hit);
      if (isBlockerKey(key)) headerBlockers.add(hit);
    }
    // The blocker list is the header line's when the note has one (header fields win), else the property's, whose refs are keyed `blocked_by.N`.
    const headerWins = parsed.headerFields.blocked_by !== undefined;
    const obsidianBlockers = note.refs
      .filter((ref) => index.byPath.has(ref.target) && (headerWins ? headerBlockers.has(ref) : ref.key !== undefined && isBlockerKey(ref.key)))
      .map((ref) => ref.target);
    for (const ref of note.refs) {
      // Dangling refs are dropped, as `readVault` drops them: only a readable note of this vault is a target.
      if (!index.byPath.has(ref.target)) continue;
      if (headerBlockers.has(ref)) continue;
      // A link in the blocker list is a `blocked_by` link, made below from the field; left in, it would be a `links_to` as well.
      if (ref.key !== undefined && isBlockerKey(ref.key)) continue;
      // A block reference is a link to the note that keeps the block id (R22); an embed of a block is an embed.
      // Obsidian lists refs in document order, so the first block id kept is the first in the text.
      const block = ref.kind === "link" ? blockOf(ref.subpath) : undefined;
      // A link in a property is typed by its key; the body's stay plain. A target in both gets both links.
      if (ref.key !== undefined && !block) {
        const { relation, label } = propertyLink(ref.key, { up: snapshot.upKeys, related: snapshot.relatedKeys });
        links.push({ target: ref.target, relation, ...(label ? { label } : {}) });
        continue;
      }
      links.push(
        block
          ? { target: ref.target, relation: "links_to_block", block }
          : { target: ref.target, relation: ref.kind === "embed" ? "embeds" : "links_to" },
      );
    }
    // Obsidian's tags carry their "#"; a bare name is accepted too, and the two collapse to one node.
    for (const tag of note.tags) {
      const name = tag.replace(/^#/, "");
      if (name) links.push({ target: `tag:${name}`, relation: "tagged" });
    }
    // Our extras, read from the text as `readVault` reads them.
    for (const ref of noteRefs(parsed.body)) {
      if (ref.kind !== "number" && ref.kind !== "blocker") continue;
      const target = resolveRef(ref, note.path, index);
      if (target) links.push({ target, relation: ref.kind === "number" ? "refers_to" : "blocked_by" });
    }
    for (const ref of blockerRefs(fields.blocked_by ?? "")) {
      // A wikilink blocker is the note Obsidian resolved (the first of its list with that file name); `resolveRef` answers a number, or a link the snapshot has no ref for.
      const listed = ref.kind === "number" || ref.kind === "blocker" ? -1 : obsidianBlockers.findIndex((path) => linkName(path) === linkName(ref.target));
      const target = listed === -1 ? resolveRef(ref, note.path, index) : obsidianBlockers.splice(listed, 1)[0];
      if (target) links.push({ target, relation: "blocked_by" });
    }
    return { node: noteNode(note, { label, kind, words: parsed.words }, fields), links };
  });
  const canvases = readCanvases(
    [...latestByPath(snapshot.canvases ?? [], /\.canvas$/i).values()],
    new Set(notes.map(({ note }) => note.path)),
    skipped,
  );
  const held = [...notes.map(({ note }) => note.path), ...(canvases.files ?? []).map(({ node }) => node.path)];
  return assembleVault(snapshot.name, assembled, skipped, readBookmarksInto(snapshot.bookmarks, held, skipped, canvases));
};
