import { assembleVault, latestByPath, noteNode, topFolder, type AssembledNote } from "./assembleVault";
import { isBlockerKey, parseNote, propertyLink, type PropertyLinkKeys, type ParsedNote } from "./noteFields";
import { blockerRefs, blockOf, indexVault, noteRefs, resolveRef, type NoteRef } from "./noteLinks";
import { BOOKMARKS_FILE, readBookmarksInto } from "./readBookmarks";
import { readCanvases } from "./readCanvas";
import type { VaultBundle, VaultEntry, VaultFile, VaultRelation } from "./vaultBundle";

const RELATION: Record<NoteRef["kind"], VaultRelation> = {
  md: "links_to",
  mdEmbed: "embeds",
  wiki: "links_to",
  embed: "embeds",
  number: "refers_to",
  tag: "tagged",
  blocker: "blocked_by",
};

/**
 * A node per entry, none for a path a note or Canvas file already holds (the note wins, as a node id is
 * a path), and a path given twice once, from the LAST entry with it. No links: the folder gives each its
 * `contains`.
 */
const fileNodes = (entries: readonly VaultEntry[], held: ReadonlySet<string>): AssembledNote[] =>
  [...latestByPath(entries, /./).values()]
    .filter(({ path }) => !held.has(path))
    .map(({ path, size, modified }) => {
      const name = path.slice(path.lastIndexOf("/") + 1);
      const dot = name.lastIndexOf(".");
      return {
        node: {
          path,
          label: name,
          kind: "file",
          group: topFolder(path),
          // After the last dot, so "notes.md.bak" is a "bak"; none for "README" or a dotfile's bare name.
          extension: dot > 0 ? name.slice(dot + 1).toLowerCase() : "",
          size,
          modified,
        },
        links: [],
      };
    });

/**
 * A vault of markdown as one bundle: a node per note, per folder and per tag, per Canvas file and per
 * Canvas card, per file that is not a note (the `entries`), per bookmark group (`.obsidian/bookmarks.json`), and a link per resolved ref. Pure, so the web's folder walk feeds it; the Obsidian plugin feeds
 * `readObsidianIndex` instead, which ends in the same `assembleVault`. Dangling refs are dropped,
 * never minted as nodes. A path given twice is read once, from the LAST file with it.
 */
export const readVault = (name: string, files: readonly VaultFile[], entries: readonly VaultEntry[] = [], keys: PropertyLinkKeys = {}): VaultBundle => {
  const byPath = latestByPath(files, /\.md$/i);
  // Parse first, index second: a note that cannot be read must not be in the index, or a ref
  // would resolve to a node this bundle never makes. It is named in `skipped` instead.
  const notes: { file: VaultFile; parsed: ParsedNote }[] = [];
  const skipped: string[] = [];
  for (const file of byPath.values()) {
    try {
      notes.push({ file, parsed: parseNote(file.path, file.text) });
    } catch {
      skipped.push(file.path);
    }
  }

  const index = indexVault(notes.map(({ file }) => file.path));
  const assembled: AssembledNote[] = notes.map(({ file, parsed }) => {
    const links: AssembledNote["links"] = [];
    const blocks: { target: string; block: string; offset: number }[] = [];
    // A wikilink in a property is a link, as Obsidian's `frontmatterLinks` has it, except the blocker
    // list: that is read below as `blocked_by` links, and `readObsidianIndex` leaves it out the same way.
    const frontmatterRefs = parsed.frontmatterLinks.filter(({ key }) => !isBlockerKey(key));
    // A header line's link is the body's, as Obsidian lists it, except under a blocker key (read below).
    const headerRefs = parsed.headerLinks.filter(({ key }) => !isBlockerKey(key)).map(({ ref }) => ({ ref, key: undefined }));
    const bodyRefs = noteRefs(parsed.body).map((ref) => ({ ref, key: undefined }));
    for (const { ref, key } of [...frontmatterRefs, ...headerRefs, ...bodyRefs]) {
      const target = resolveRef(ref, file.path, index);
      if (!target) continue;
      // A block reference is a link to the note that keeps the block id (R22); an embed of a block is an embed.
      const block = ref.kind === "md" || ref.kind === "wiki" ? blockOf(ref.subpath) : undefined;
      if (block) blocks.push({ target, block, offset: ref.offset ?? 0 });
      else if (key !== undefined) {
        const { relation, label } = propertyLink(key, keys);
        links.push({ target, relation, ...(label ? { label } : {}) });
      } else links.push({ target, relation: RELATION[ref.kind] });
    }
    // `noteRefs` is sorted by kind; the first block id kept per note is the first in the text (R22).
    blocks.sort((a, b) => a.offset - b.offset);
    for (const { target, block } of blocks) links.push({ target, relation: "links_to_block", block });
    // Frontmatter tags are tags as inline ones are, which is what Obsidian's `getAllTags` gives the plugin.
    for (const tag of parsed.tags) links.push({ target: `tag:${tag}`, relation: "tagged" });
    // `parseNote` lifts `Blocked by:` header lines out of the body into the note's fields, and a
    // frontmatter `blocked_by:` list too (wikilinks to the tickets): the list is read from the field.
    for (const ref of blockerRefs(parsed.fields.blocked_by ?? "")) {
      const target = resolveRef(ref, file.path, index);
      if (target) links.push({ target, relation: "blocked_by" });
    }
    return { node: noteNode(file, parsed, parsed.fields), links };
  });
  const canvases = readCanvases(
    [...latestByPath(files, /\.canvas$/i).values()],
    new Set(notes.map(({ file }) => file.path)),
    skipped,
  );
  const bookmarks = latestByPath(files, /^\.obsidian\/bookmarks\.json$/).get(BOOKMARKS_FILE);
  const held = [...notes.map(({ file }) => file.path), ...(canvases.files ?? []).map(({ node }) => node.path)];
  const plain = fileNodes(entries, new Set(held));
  const more = readBookmarksInto(bookmarks?.text, held, skipped, canvases);
  const bundle = assembleVault(name, assembled, skipped, plain.length > 0 ? { ...more, files: [...(more.files ?? []), ...plain] } : more);
  if (plain.length > 0) bundle.vault.files = plain.length;
  return bundle;
};
