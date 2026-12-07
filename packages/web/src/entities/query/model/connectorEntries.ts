import {
  CORPUS_READY_MAPPING,
  GITHUB_READY_MAPPING,
  GRAPHIFY_READY_MAPPING,
  LEAN_READY_MAPPING,
  OBSIDIAN_READY_MAPPING,
  type BlueprintSummary,
  type ReadyMapping,
} from "@semantra/core";

import type { ConnectorId } from "@/entities/query/lib/connectors";
import type { ConnectorCapability } from "@/entities/query/model/connector";
import type { RemoteOperation } from "@/entities/query/model/remoteQuery";
import { canUseNow } from "@/shared/auth/entitlements";
import { assertNever } from "@/shared/lib/assertNever";

/**
 * Connector entries (CONTEXT.md: Connector, Private connector, Pro connector; #191): the official
 * Connectors as a person meets them, and the one check that says whether each is available here.
 * The Connector library (#195) draws this list, and a drop is matched only against the Ready
 * mappings of the entries that are available ({@link availableReadyMappings}).
 *
 * An entry is not a code connector (`ConnectorDefinition`, `connectorDefs`). A code connector
 * carries out a Dataset's Capabilities; an entry is the name a person reads and what they give
 * it. Wikidata is an entry over the code connector that fetches. Graphify is an
 * entry over the code connector that reads dropped files, with the Ready mapping it carries, and
 * so is a private Connector that reads files: that code connector is no Connector of its own and
 * has no entry.
 *
 * The official Connectors are written here. A private Connector's entry is not (#192): it comes
 * with its pack (`features/private-connectors`), which a build loads only when it includes that
 * Connector, and the pack registers it ({@link registerPrivateConnector}). A build without it has
 * no trace of it here, not even its name.
 *
 * It lives here, in the web's `entities/query/model`, not in core: an entry names a code
 * connector and its Capabilities, which are the web's, and what a build includes is a setting of
 * the web's build. Core keeps the Ready mappings themselves. Both readers sit above this module:
 * the import path (`lib/importedConnector/savedMappings.ts`) and the Datasets drawer.
 */

/**
 * Official: available everywhere. Private: exists only where it has been made available. Pro:
 * included in Pro, shown without it but not usable.
 */
export type ConnectorEntryKind = "official" | "private" | "pro";

/** What a person gives a Connector to get a Dataset. */
export type ConnectorTakes =
  /** Dropped files of a known shape, in the words a drop hint names them with. */
  | { kind: "files"; files: string }
  /** A search: the person names what to look up, and the Connector fetches it. */
  | { kind: "search" }
  /** A URL: the address of the place the Connector fetches from. */
  | { kind: "url" }
  /** An account the person connects, then picks what to bring in from it (GitHub). */
  | { kind: "connect" };

/**
 * How a Dataset an entry gives enters the Scene (#263). `whole`: always drawn whole, however big (a
 * vault, whose Local view and "Show the whole vault" switch its load; GitHub, whose Timeline does).
 * `topLevel`: always opened on the top of its hierarchy with a search, however small (Lean). Absent:
 * by size, whole up to {@link TOP_LEVEL_ABOVE_NODES} nodes, the top level above.
 */
export type ConnectorSceneEntry = "whole" | "topLevel";

/** Above this many nodes a Dataset no entry rules on opens on its top level instead of drawing whole (#263). */
export const TOP_LEVEL_ABOVE_NODES = 5_000;

/** How an entry works underneath: through which code connector, and with what. */
export type ConnectorWorking =
  /**
   * The code connector fetches from an outside place. With a Ready mapping, what it fetched is
   * kept as a file that mapping reads (GitHub): the Dataset has files like a drop's, and a
   * saved Workspace keeps them, but nobody drops them. With `storesMeaning`, what it fetched
   * carries a vector per node (an Obsidian vault's), and a Dataset whose file does offers Similar.
   */
  | {
      by: "fetching";
      connectorId: ConnectorId;
      readyMapping?: ReadyMapping;
      storesMeaning?: true;
      sceneEntry?: ConnectorSceneEntry;
    }
  /**
   * The code connector reads dropped files with the Ready mapping this Connector carries. With
   * `storesMeaning`, its files may carry a vector per node (a Corpus's), and a Dataset whose file
   * does offers Similar.
   */
  | {
      by: "reading";
      connectorId: ConnectorId;
      readyMapping: ReadyMapping;
      storesMeaning?: true;
      sceneEntry?: ConnectorSceneEntry;
    };

/** A Tool a Connector adds of its own (CONTEXT.md: Tool), as the Connector library names it. */
export interface ConnectorTool {
  name: string;
  /** What it does, in a sentence. */
  says: string;
}

/**
 * What the Connector library (#195) says of an entry beyond its name. It is written with the entry,
 * so the library learns everything about a Connector from its entry alone: a private Connector's
 * words come with its pack, and generic code holds none of them.
 */
export interface ConnectorLibraryWords {
  /** What it takes, in a line, on its closed row: "Reads a graph.json". */
  takes: string;
  /** The same in a sentence or two, in its pane. */
  about: string;
  /** Why it lacks the Capabilities it lacks, in a sentence. Absent: the library's own words. */
  notOffered?: string;
  /** The Tools it adds of its own. */
  tools?: readonly ConnectorTool[];
  /** For a Connector that takes a search: something to look up, as its search field suggests it. */
  searchExample?: string;
  /**
   * A Connector that fetches has no fixed Blueprint: a small one written by hand to draw in its
   * place, tagged "Sample", and what to say under it. One that reads files draws its Ready
   * mapping's own summary and has none.
   */
  sample?: { summary: BlueprintSummary; says: string };
}

export interface ConnectorEntry {
  /**
   * The entry's own id, which the build setting lists for a private Connector. Not a code
   * connector's id, and not its Ready mapping's, which may differ.
   */
  id: string;
  /** The name a person reads: "Read with: Graphify". */
  name: string;
  kind: ConnectorEntryKind;
  takes: ConnectorTakes;
  working: ConnectorWorking;
  /** What the Connector library says of it. Absent: the library says what `takes` lets it say. */
  library?: ConnectorLibraryWords;
  /**
   * An entry that reads files may also open one from a link (#272): the person gives an address, or
   * keeps the one configured, and only then is it fetched (gzip unpacked as it arrives). `url`: the
   * configured address, empty when none is, so nothing is ever fetched on its own.
   */
  fromLink?: { url: string };
}

/**
 * Where all of Mathlib's proof map is fetched from when the person asks (#272): the build setting
 * `VITE_LEAN_MATHLIB_URL` (a link to `mathlib-proofmap.ndjson.gz`, in Supabase Storage say), empty
 * when unset.
 */
export const leanMathlibUrl = (): string => import.meta.env.VITE_LEAN_MATHLIB_URL?.trim() ?? "";

/**
 * Wikidata's sample Blueprint: a few of its many thousands of kinds and properties, by their
 * Wikidata labels. In a summary's own order, by name.
 */
const WIKIDATA_SAMPLE: BlueprintSummary = {
  kinds: [{ name: "human" }, { name: "organization" }, { name: "place" }, { name: "work" }],
  relations: [
    { name: "author", character: "dependency", pairs: [{ from: "work", to: "human" }] },
    { name: "educated at", character: "unknown", pairs: [{ from: "human", to: "organization" }] },
    { name: "influenced by", character: "dependency", pairs: [{ from: "human", to: "human" }] },
    { name: "located in", character: "containment", parentEnd: "target", pairs: [{ from: "organization", to: "place" }] },
    { name: "place of birth", character: "unknown", pairs: [{ from: "human", to: "place" }] },
  ],
};

/**
 * TrustGraph's sample Blueprint: what its default extraction makes of documents. It names the
 * relations from what the documents say, so a real collection has its own.
 */
const TRUSTGRAPH_SAMPLE: BlueprintSummary = {
  kinds: [{ name: "Document" }, { name: "Entity" }],
  relations: [
    { name: "builds on", character: "dependency", pairs: [{ from: "Entity", to: "Entity" }] },
    { name: "is part of", character: "containment", parentEnd: "target", pairs: [{ from: "Entity", to: "Entity" }] },
    { name: "represents", character: "unknown", pairs: [{ from: "Entity", to: "Entity" }] },
  ],
};

/** Every official Connector. The ones that read files are in the order a drop tries them. */
const OFFICIAL_CONNECTORS: readonly ConnectorEntry[] = [
  {
    id: "wikidata",
    name: "Wikidata",
    kind: "official",
    takes: { kind: "search" },
    working: { by: "fetching", connectorId: "wikidata" },
    library: {
      takes: "Fetches. Search to start",
      about:
        "No files to drop. It fetches from Wikidata's public knowledge base, and only the parts a Query asks for.",
      notOffered: "Load needs a whole Dataset to bring in. Wikidata is fetched a Query at a time.",
      searchExample: "Marie Curie",
      sample: {
        summary: WIKIDATA_SAMPLE,
        says: "A sample. Wikidata has many thousands of kinds, so its Blueprint fills in as you fetch.",
      },
    },
  },
  {
    id: "graphify",
    name: "Graphify",
    kind: "official",
    takes: { kind: "files", files: "Graphify’s graph.json" },
    working: { by: "reading", connectorId: "imported", readyMapping: GRAPHIFY_READY_MAPPING },
    library: {
      takes: "Reads a graph.json",
      about: "One file: the graph.json that Graphify writes for a codebase or a folder of documents.",
      notOffered: "Similar needs a Dataset that stores meaning. A graph.json does not.",
    },
  },
  {
    id: "corpus",
    name: "Corpus",
    kind: "official",
    takes: { kind: "files", files: "a corpus file made from CQPweb’s .vrt files" },
    working: { by: "reading", connectorId: "imported", readyMapping: CORPUS_READY_MAPPING, storesMeaning: true },
    library: {
      takes: "Reads a corpus file",
      about:
        "One file, made from a CQPweb corpus’s .vrt files by vrt_to_corpus.py: its texts, its annotated terms, who spoke or wrote each text, their parties and the sources. Run embed_corpus.py on it and it stores meaning, so Similar finds texts, terms and people by what they are about.",
      notOffered: "Similar needs the file’s meaning: run embed_corpus.py on it before you drop it.",
    },
  },
  {
    id: "lean",
    name: "Lean",
    kind: "official",
    takes: { kind: "files", files: "a Lean proof map (.ndjson) from tools/lean-proofmap" },
    working: { by: "reading", connectorId: "imported", readyMapping: LEAN_READY_MAPPING, sceneEntry: "topLevel" },
    library: {
      takes: "Reads a Lean proof map",
      about:
        "One file: the proof map the Lean export writes for Mathlib. It opens on the topic areas of math (General algebra, Analysis and so on); theorems hang under their topics, each opens its Mathlib docs page, famous ones carry their Wikidata id, and a path follows the proofs' uses, never through the 100 most-used basics.",
      notOffered: "Similar needs a Dataset that stores meaning. A proof map does not.",
    },
    fromLink: { url: leanMathlibUrl() },
  },
  {
    id: "obsidian",
    name: "Obsidian",
    kind: "official",
    takes: { kind: "connect" },
    working: {
      by: "fetching",
      connectorId: "imported",
      readyMapping: OBSIDIAN_READY_MAPPING,
      storesMeaning: true,
      sceneEntry: "whole",
    },
    library: {
      takes: "Reads a vault on this computer",
      about:
        "Pick your Obsidian vault. It reads the notes, the links between them and the folders as a Hierarchy, and works out what each note is about, so Similar finds notes by meaning rather than by what they link to. Refresh reads the vault again in place.",
      tools: [{ name: "Refresh", says: "Reads the vault again. Only the notes that changed are read for meaning." }],
    },
  },
  {
    id: "github",
    name: "GitHub",
    kind: "official",
    takes: { kind: "connect" },
    working: { by: "fetching", connectorId: "imported", readyMapping: GITHUB_READY_MAPPING, sceneEntry: "whole" },
    library: {
      takes: "Fetches. Connect GitHub to start",
      about:
        "Connect GitHub and pick a repository. It fetches the releases, the pull requests merged into each and who opened them, and builds a Timeline of the releases.",
      notOffered: "Similar needs a Dataset that stores meaning. What GitHub sends does not.",
      tools: [
        { name: "Load commits", says: "Fetches a pull request's commits and who wrote them." },
        { name: "Refresh", says: "Fetches the releases published since, and what was merged into them." },
      ],
    },
  },
  {
    id: "trustgraph",
    name: "TrustGraph",
    kind: "official",
    takes: { kind: "connect" },
    working: { by: "fetching", connectorId: "trustgraph" },
    library: {
      takes: "Extracts from documents. Runs on this computer",
      about:
        "Put PDFs, text or Markdown in a collection of the TrustGraph running on this computer. It reads them with Gemini and extracts what they talk about and how it relates. The collection is a Dataset that asks TrustGraph again every time it loads.",
      notOffered: "Paths and matches are not offered yet.",
      sample: {
        summary: TRUSTGRAPH_SAMPLE,
        says: "A sample. TrustGraph names the relations from what the documents say.",
      },
    },
  },
];

/**
 * What a code connector declares it offers: its grammar capabilities and the operations it carries
 * out (`ConnectorDefinition.capabilities`, `supportsRemoteOperation`), as data.
 */
export interface CodeConnectorOffering {
  capabilities: ReadonlySet<ConnectorCapability>;
  operations: ReadonlySet<RemoteOperation["kind"]>;
}

/**
 * What each code connector offers, declared here for a page that draws the Connectors with no
 * Scene (#201, the Connectors page): registering the code connectors (`lib/connectors`) loads the
 * Scene's stores, and three.js with them, so such a page reads this instead. The library reads a
 * Capability from it the way it reads a registered one (`declaredCapabilities`). Pinned to the
 * registered code connectors by `connectorEntries.test.ts`, so the two cannot drift.
 */
export const CODE_CONNECTOR_OFFERINGS: Readonly<Record<ConnectorId, CodeConnectorOffering>> = {
  wikidata: {
    capabilities: new Set(["seed", "path", "search", "semantic"]),
    operations: new Set(["lookup", "path", "match", "expand"]),
  },
  imported: {
    capabilities: new Set(["load", "search", "expand", "path", "semantic"]),
    operations: new Set(["load", "lookup", "expand", "path", "match"]),
  },
  trustgraph: {
    capabilities: new Set(["load", "search", "expand", "semantic"]),
    operations: new Set(["load", "lookup", "semantic"]),
  },
};

/** The private Connectors made available here, in the order their packs registered them. */
const privateConnectors: ConnectorEntry[] = [];

/**
 * Make a private Connector available here. Its pack does, when it loads, and a pack loads only
 * where the build's check says so (`loadPrivateConnectorPacks`, #192): registered is what
 * "available" means for a private Connector, until an Account can grant one. It joins the entries
 * after the official ones, so a drop tries its Ready mapping after theirs. Returns how to take it
 * back, which only a test needs.
 */
export const registerPrivateConnector = (entry: ConnectorEntry): (() => void) => {
  if (entry.kind !== "private") {
    throw new Error(`Connector "${entry.id}" is not private: an official or Pro connector is written in connectorEntries.ts.`);
  }
  const at = privateConnectors.findIndex((known) => known.id === entry.id);
  if (at === -1) privateConnectors.push(entry);
  else privateConnectors[at] = entry;
  return () => {
    const index = privateConnectors.indexOf(entry);
    if (index !== -1) privateConnectors.splice(index, 1);
  };
};

/** Every Connector this build has: the official ones, then the private ones registered here. */
export const connectorEntries = (): readonly ConnectorEntry[] => [...OFFICIAL_CONNECTORS, ...privateConnectors];

/**
 * Available: it can be used. Locked: a Pro connector without Pro, shown but not usable. Absent: a
 * private Connector this build does not include, which is not shown at all.
 */
export type ConnectorAvailability = "available" | "locked" | "absent";

/** Where the check is made. Every field defaults to this build and this visitor. */
export interface ConnectorAvailabilityInput {
  /** Whether the Account has Pro. Default: the entitlement gate's answer (`canUseNow`, #183). */
  hasPro?: boolean;
  /** A development run, where every Connector is available. Default: this build's. */
  development?: boolean;
  /** The ids of the private Connectors made available here. Default: the ones registered. */
  privateConnectors?: readonly string[];
}

/**
 * The one availability check: is this Connector available here? Every Connector is available in
 * development. Otherwise an official one is, a private one only when it has been made available
 * (the build includes it, so its pack registered it), and a Pro connector only with Pro.
 *
 * For a private Connector the same check is made once more, earlier, where the bundler can read
 * it: `loadPrivateConnectorPacks` imports its pack behind a constant of the build, so a build that
 * does not include it has none of its code to ask this about. That earlier check is the one that
 * decides today: an entry is listed only once registered, and registered is available, so
 * `absent` is answered here only when the input says so (a test does). It becomes a live answer
 * when an Account can grant a private Connector the build carries.
 */
export const connectorAvailability = (
  entry: ConnectorEntry,
  input: ConnectorAvailabilityInput = {},
): ConnectorAvailability => {
  if (input.development ?? import.meta.env.DEV) return "available";
  switch (entry.kind) {
    case "official":
      return "available";
    case "private":
      return (input.privateConnectors ?? privateConnectors.map((known) => known.id)).includes(entry.id)
        ? "available"
        : "absent";
    case "pro":
      return (input.hasPro ?? canUseNow("proConnectors")) ? "available" : "locked";
    default:
      return assertNever(entry.kind);
  }
};

/** Whether the Connector can be used here: neither absent nor locked. */
export const isConnectorAvailable = (entry: ConnectorEntry, input?: ConnectorAvailabilityInput): boolean =>
  connectorAvailability(entry, input) === "available";

/** The Connectors that can be used here, in the entries' order. */
export const availableConnectorEntries = (input?: ConnectorAvailabilityInput): ConnectorEntry[] =>
  connectorEntries().filter((entry) => isConnectorAvailable(entry, input));

/**
 * The Ready mappings of the available Connectors, in the order a drop tries them. A drop that
 * fits the Ready mapping of a Connector that is not available finds nothing here, so it is read
 * as any unknown file is, by inference.
 */
export const availableReadyMappings = (input?: ConnectorAvailabilityInput): ReadyMapping[] =>
  availableConnectorEntries(input).flatMap((entry) =>
    entry.working.readyMapping ? [entry.working.readyMapping] : [],
  );

/** The files the available Connectors read, in the words a drop hint names them with. */
export const availableConnectorFiles = (input?: ConnectorAvailabilityInput): string[] =>
  availableConnectorEntries(input).flatMap((entry) => (entry.takes.kind === "files" ? [entry.takes.files] : []));

/**
 * How a Dataset read with this Ready mapping enters the Scene, as the entry that carries the mapping
 * rules (#263); undefined when no entry rules on it (one of Your mappings, an inferred read), so its
 * size decides. Every entry is asked, available or not: a Dataset already read keeps its entry's rule.
 */
export const sceneEntryForReadyMapping = (readyMappingId: string | undefined): ConnectorSceneEntry | undefined =>
  readyMappingId === undefined
    ? undefined
    : connectorEntries().find((entry) => entry.working.readyMapping?.id === readyMappingId)?.working.sceneEntry;
