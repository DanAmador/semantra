import { parseNote } from "../../../src/graph/vault/noteFields";
import { indexVault, noteRefs, resolveRef } from "../../../src/graph/vault/noteLinks";
import type { VaultBundle, VaultFile } from "../../../src/graph/vault/vaultBundle";
import type { IndexedRef, VaultIndexSnapshot } from "../../../src/graph/vault/vaultIndex";

/**
 * A stand-in for Obsidian's index over a fixture. It resolves links with core's own `resolveRef`,
 * so on a vault where Obsidian and `readVault` agree it is what Obsidian would hand over. It proves
 * the producer's composition; the plugin's "Check links against Obsidian" checks real Obsidian (the
 * plugin spec's R20). No frontmatter object: the producer then reads the note's own, as `readVault` does.
 */
export const fakeIndexSnapshot = (name: string, files: readonly VaultFile[]): VaultIndexSnapshot => {
  const notes = files.filter((file) => /\.md$/i.test(file.path));
  const index = indexVault(notes.map((file) => file.path));
  const canvases = files.filter((file) => /\.canvas$/i.test(file.path));
  return {
    name,
    ...(canvases.length > 0
      ? { canvases: canvases.map((file) => ({ path: file.path, text: file.text, modified: file.modified, size: file.size })) }
      : {}),
    notes: notes.map((file) => {
      const parsed = parseNote(file.path, file.text);
      const refs: IndexedRef[] = [];
      // Obsidian's getAllTags gives the frontmatter's tags as well as the body's.
      const tags: string[] = parsed.tags.map((tag) => `#${tag}`);
      // Obsidian's `cache.links` is in document order; `noteRefs` is sorted by kind, so restore the order of the text.
      // Obsidian's `frontmatterLinks`: every wikilink in a property, with the property's key.
      for (const { key, ref } of parsed.frontmatterLinks) {
        const target = resolveRef(ref, file.path, index);
        if (target) refs.push({ kind: "link", target, ...(ref.subpath ? { subpath: ref.subpath } : {}), key });
      }
      const inTextOrder = [...noteRefs(parsed.body)].sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));
      for (const ref of inTextOrder) {
        if (ref.kind === "tag") {
          // Obsidian's getAllTags returns the "#" too, so the fake gives the real shape.
          tags.push(`#${ref.target}`);
          continue;
        }
        if (ref.kind !== "md" && ref.kind !== "mdEmbed" && ref.kind !== "wiki" && ref.kind !== "embed") continue;
        const target = resolveRef(ref, file.path, index);
        const kind = ref.kind === "embed" || ref.kind === "mdEmbed" ? "embed" : "link";
        if (target) refs.push(ref.subpath ? { kind, target, subpath: ref.subpath } : { kind, target });
      }
      return { path: file.path, text: file.text, modified: file.modified, size: file.size, refs, tags };
    }),
  };
};

const sortedBy = <T>(items: readonly T[], key: (item: T) => string): T[] =>
  [...items].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));

/** A bundle with its nodes and links in one fixed order: the Mapping does not read order. */
export const canonical = (bundle: VaultBundle): VaultBundle => ({
  ...bundle,
  nodes: sortedBy(bundle.nodes, (node) => node.path),
  links: sortedBy(bundle.links, (link) => `${link.source}|${link.target}|${link.relation}`),
});
