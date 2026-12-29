import type { MappingKindReading } from "../graphFiles";
import type { ReadyMapping } from "../readyMappings";

/** The kinds that are files of the vault, so they sit in a folder. A note of its own `Type:` is one too. */
const FILE_KINDS = new Set(["note", "file", "task", "research", "grilling", "prototype", "canvas"]);

/**
 * What every kind of a vault reads alike: `kind` the node's own, `label` its name. A file keeps its
 * `path` as a property, since folder grouping reads it (a kind this list does not name keeps it
 * anyway); any other node's `path` is its own.
 */
const reading = (kind: string): MappingKindReading => ({
  kind,
  roles: { ...(FILE_KINDS.has(kind) ? {} : { path: "hide" as const }), kind: "hide", label: "name", group: "group" },
});

/**
 * The Obsidian Connector's Ready mapping. `readVault` (`graph/vault/`) turns a vault of markdown
 * into one file: a node per note, per folder and per tag, and a link per resolved ref. A folder
 * contains its notes, so the Dataset has a Hierarchy.
 *
 * Its nodes name their kind `kind` and their group `group`, like a Corpus file's, but the file's
 * own key is `vault` where a corpus's is `corpus`, so neither Ready mapping fits the other's
 * files whatever order they are tried in.
 *
 * Every field a note carries beyond the ones read here becomes a node property on its own
 * (`flattenFields`), so a vault's own `Status:` and `Type:` lines need no entry below.
 *
 * `position` is `null` and there are no position fill-ins, so `fitPlaces` returns the Mapping
 * unchanged: nothing here needs fitting to the file.
 */
export const OBSIDIAN_READY_MAPPING: ReadyMapping = {
  id: "obsidian",
  name: "Obsidian",
  // What one note says of another. A folder two notes share, or a tag, joins them without saying anything.
  importance: {
    chainRelations: ["links_to", "links_to_block", "embeds", "up", "related", "property", "refers_to", "blocked_by", "on_canvas", "canvas_edge"],
  },
  shape: [{ keys: ["vault", "nodes", "links"], fields: { nodes: ["kind", "group"], links: ["relation"] } }],
  mapping: {
    version: 2,
    fileCount: 1,
    kinds: [],
    relations: [],
    containment: [],
    fields: {
      format: "node-link",
      id: "path",
      kind: "kind",
      label: "label",
      assembly: null,
      position: null,
      cluster: "group",
      clusterName: null,
      edgeKind: "relation",
      edgeId: null,
      confidence: null,
      sourceLocation: null,
    },
    readings: {
      // The kinds `readVault` always makes (a folder, a plain note, a tag, a plain file) and the ones a tracker
      // vault names with its `Type:` line. Each reads its `kind` as the node's own and its `label` as
      // its name; a node that is no file also hides its `path` (the id). A kind is only read here by
      // name, so a vault's own `Type:` beyond these keeps `kind` and `path` as properties: harmless,
      // and the Mapping stays a fixed value (a Ready mapping is plain data, it cannot read the kinds
      // off the file).
      // `grilling` and `prototype` are the owner's tracker's other `Type:`s (research, prototype,
      // grilling, task), so they read alike before a vault that has them is ever loaded.
      kinds: [
        "folder",
        "note",
        "tag",
        "file",
        "task",
        "research",
        "grilling",
        "prototype",
        "canvas",
        "canvas_text",
        "canvas_web",
        "canvas_group",
        "bookmark_group",
      ].map(reading),
      // Only a folder or a parent tag contains: `readVault` gives `contains` no other source, and
      // the parent is the link's source (folder -> child, `tag:a` -> `tag:a/b`). Every other relation is said to be a dependency, not
      // left to its shape: a task blocked by a few researches, or notes tagged with one tag,
      // would read as containment by their shape (a tag containing its notes), and give a note
      // two parents.
      relations: [
        { relation: "contains", meaning: "containment" },
        { relation: "links_to", meaning: "dependency" },
        { relation: "links_to_block", meaning: "dependency" },
        { relation: "embeds", meaning: "dependency" },
        { relation: "up", meaning: "dependency" },
        { relation: "related", meaning: "dependency" },
        { relation: "property", meaning: "dependency" },
        { relation: "refers_to", meaning: "dependency" },
        { relation: "blocked_by", meaning: "dependency" },
        { relation: "tagged", meaning: "dependency" },
        { relation: "on_canvas", meaning: "dependency" },
        { relation: "canvas_edge", meaning: "dependency" },
        { relation: "bookmarked", meaning: "dependency" },
      ],
      linkDirection: "meaningful",
      hiddenLinkFields: ["relation"],
    },
  },
  // The Blueprint of the wayfinder vault (`test/fixtures/vault/wayfinder`: a map note, its tickets
  // and their research notes, in two folders) read with the Mapping above, in summary (#193).
  // It names the kinds and relations that vault happens to have: a vault with tags or embeds has
  // more, which its own read finds.
  summary: {
    kinds: [{ name: "folder" }, { name: "note" }, { name: "research" }, { name: "task" }],
    relations: [
      { name: "blocked_by", character: "dependency", pairs: [{ from: "task", to: "research" }] },
      {
        name: "contains",
        character: "containment",
        parentEnd: "source",
        pairs: [
          { from: "folder", to: "folder" },
          { from: "folder", to: "note" },
          { from: "folder", to: "research" },
          { from: "folder", to: "task" },
        ],
      },
      {
        name: "links_to",
        character: "dependency",
        pairs: [
          { from: "note", to: "research" },
          { from: "note", to: "task" },
          { from: "task", to: "research" },
        ],
      },
      {
        name: "refers_to",
        character: "dependency",
        pairs: [
          { from: "note", to: "task" },
          { from: "research", to: "task" },
        ],
      },
    ],
  },
};
