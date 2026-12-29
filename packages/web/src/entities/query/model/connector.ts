import type { RankGraph, RankRules } from "@semantra/core";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import type {
  CommandCandidate,
  QueryTextContext,
} from "@/entities/query/command/text/queryTextTypes";
import type { ConnectorId } from "@/entities/query/lib/connectors";
import type { OpenedFrom } from "@/entities/query/lib/importedConnector/datasetGraph";
import type { AffinityKind } from "@/entities/query/model/affinityKinds";
import type { Source } from "@/entities/query/model/derivedQuery";
import type {
  LoadWithin,
  MatchTermResolution,
  NumericMatchOp,
  RemoteOperation,
  RemoteQueryPlan,
  RemoteQueryResult,
  ResolvedEntity,
  ResolvedProperty,
  UnresolvedTerm,
} from "@/entities/query/model/remoteQuery";
import type { RuntimeJobSpec } from "@/shared/jobs/jobRuntime";
import { assertNever } from "@/shared/lib/assertNever";

export type { ConnectorId };

// One slot of a verb-less triple (see {@link ConnectorDefinition.resolveTripleTerms}):
// `any` is the `?` wildcard, `type` is a bare-word subject forced when the other slot is
// bound, `literal` is an optional numeric object (e.g. `>1990`).
export type TripleSlot =
  | { kind: "any" }
  | { kind: "type"; entity: ResolvedEntity }
  | { kind: "entity"; entity: ResolvedEntity }
  | { kind: "literal"; value: string; op?: NumericMatchOp };

// Result of splitting verb-less text on a property pivot. `property` undefined means "not a
// triple". `openSlot` names the runnable wildcard slot; undefined means both are open or unusable.
export interface TripleResolution {
  subject?: TripleSlot;
  property?: ResolvedProperty;
  object?: TripleSlot;
  openSlot?: "subject" | "object";
  unresolved: UnresolvedTerm[];
}

export interface SourceTarget {
  sourceId: string;
  connectorId: ConnectorId;
  displayName: string;
  ref: Record<string, unknown>;
}

// `runtimeJobId` is the LocalJob id the shared executor wrapper minted for this run (present iff
// `describeRemoteJob` returned a spec); the connector stamps it as the provenance run id.
export interface RemoteQueryExecOptions {
  signal?: AbortSignal;
  runtimeJobId?: string;
}

// Data-only: `run` receives a plain context and produces side effects through it, no JSX/React.
export interface NodeContextAction {
  id: string;
  label: string;
  /**
   * `"open"` marks an action about the node's own place outside the Scene: opening its document
   * or page (a note, a Canvas, an address) or showing its folder by itself in the host. The Explore
   * menu lists those right under Explore, and the Inspector shows only those, first; every other
   * action is a tool, which only the Explore menu lists.
   */
  role?: "open";
  /** Hover text for the action's row or button. */
  title?: string;
  /** The pointer gesture on the node that does the same ("⌘ Click"), shown in its menu row. */
  hint?: string;
  /** A label that depends on the node ("Open on github.com"); `label` is the fallback. */
  labelFor?: (node: BrainNodeAttributes) => string;
  /**
   * The web address the action opens, for an `"open"` action that opens one. Where it returns a
   * value the Inspector draws a real link (a new tab, middle and right click work); the host's
   * `openExternal`, when it has one, opens it instead of the browser.
   */
  href?: (node: BrainNodeAttributes) => string | null;
  /** Whether the node menu offers it on this node; absent means on every node the connector owns. */
  appliesTo?: (node: BrainNodeAttributes) => boolean;
  run: (ctx: NodeContextActionContext) => void;
}

export interface NodeContextActionContext {
  nodeId: string;
  sourceId: string;
  /** The click on the action, when there is one, so a host reads its modifiers (Cmd or Ctrl: a new tab). */
  event?: MouseEvent | null;
}

/** What the node menu calls a connector's fetch of a node's neighbours, unless it says otherwise (`nodeExpand.labelFor`). */
export const LOAD_FROM_SOURCE = "Load from source";

/** The label a connector's fetch shows for this node. */
export const nodeExpandLabel = (
  expand: { labelFor?(node: BrainNodeAttributes): string },
  node: BrainNodeAttributes | null,
): string => (node && expand.labelFor?.(node)) || LOAD_FROM_SOURCE;

/**
 * What Collapse on a node folds when its connector says (065, 067): an opened file's whole graph,
 * hidden by one `members` source, which reaches its bridges too. `nodeIds` counts it and tugs it.
 */
export interface NodeFold {
  nodeIds: readonly string[];
  members: Source;
}

/** The label an action shows for this node. */
export const nodeActionLabel = (action: NodeContextAction, node: BrainNodeAttributes | null): string =>
  (node && action.labelFor?.(node)) || action.label;

export interface ConnectorNodeRuntimeContext {
  brain?: GraphologyBrain;
}

// Minimal structural shape a connector's `card.statusLabel` reads off a data source. Declared
// here (not in pages/features) so `entities/` never depends on the UI layer.
export interface ConnectorCardSource {
  stats: { nodeCount: number };
}

// What a connector can do, declared as data. The grammar maps each surface verb to a capability
// set and only consults connectors declaring it; dispatch is the single
// {@link ConnectorDefinition.executeRemoteQuery} switch, never per-capability methods.
export type ConnectorCapability =
  | "load" // materialize a source's data into the scene
  | "seed" // seed a single entity
  | "path" // shortest path between two entities
  | "search" // entity/keyword lookup (surfaced under `find`)
  | "expand" // bring an entity's neighbours into the scene (node menu, `find X depth N`)
  | "semantic"; // embedding similarity search (its own verb)

// What a file importer hands back once it has registered a file as a session source.
// `kindLabel` names the detected format for people ("Graphify import"), never an id.
export interface ImportedSourceDescriptor {
  sourceId: string;
  sourceName: string;
  kindLabel: string;
  nodeCount: number;
  linkCount: number;
  /**
   * Set when the files were dropped to be read with a Ready mapping the person chose
   * (`FileImportOptions.readWith`) and they are a source here already, read another way. The
   * importer has checked that the chosen mapping can read that source's files and changed
   * nothing; the caller reads the source again, in place, with this Ready mapping (its id).
   */
  readAgainWith?: string;
}

// A connector that turns a user-supplied file into a source. Feature code picks the
// importer by asking the registry which connector's `extensions` match a file name,
// never by connector id.
/** How a file import is asked to read, when the person said so. */
export interface FileImportOptions {
  /**
   * Read the files with this Ready mapping, by its id, whatever else would fit them (#195): a
   * drop on a Connector's own entry in the Connector library, or on one of Your mappings. Files
   * it cannot read are not imported. Absent: as a drop anywhere is read, with the first that fits.
   */
  readWith?: string;
  /**
   * The files are a folder's file opened under its file node (065): its own source, tied to that node
   * (`importOpenedFile`). The same file dropped on its own is another source. Files read together are
   * given in the order of `[path, ...with]`; the importer ties them to the graph file among them.
   */
  openedFrom?: OpenedFrom;
}

/** A file handed to an importer: its name and its text, and its size when whoever read it noted one. */
export interface ImportableFile {
  name: string;
  text: string;
  /**
   * Its size as dropped, in bytes (#204): `File.size` at a drop or at the file picker, and for a
   * bundled sample the size of what was fetched. Absent when nothing noted it. The importer keeps
   * it with the source's files, so a Dataset can say how large each one was.
   */
  bytes?: number;
  /**
   * The File itself, when the importer reads it a slice at a time (`ConnectorFileImport.streamed`,
   * a Lean proof map, #268): then `text` is empty and the file is never one string.
   */
  blob?: Blob;
  /**
   * Where to fetch it from, for a file opened from a link rather than dropped (a Lean proof map, #272):
   * then `text` is empty, there is no `blob`, and the importer fetches it only now, as it reads it.
   */
  url?: string;
}

export interface ConnectorFileImport {
  /** Lower-case file extensions this importer reads, e.g. `[".json"]`. */
  extensions: readonly string[];
  /** Largest file it accepts, checked on the file's size before its contents are read. */
  maxBytes?: number;
  /**
   * Extensions it also reads, a slice at a time from the File (`ImportableFile.blob`), never as text
   * (a Lean proof map, #268). Not graph files: a file of one is not stacked, nor opened from a folder.
   */
  streamed?: readonly string[];
  /**
   * Parses and registers the file; throws an Error whose message is written for end users.
   * `datasetName` names the source when the file's own name should not (a bundled sample).
   */
  importFile: (file: ImportableFile & { datasetName?: string }, options?: FileImportOptions) => ImportedSourceDescriptor;
  /**
   * Parses files that describe one model (a liaison graph and its metadata) and registers them
   * as one source; `null` when they don't, so the caller imports each on its own. Throws like
   * `importFile`.
   */
  importTogether?: (files: readonly ImportableFile[], options?: FileImportOptions) => ImportedSourceDescriptor | null;
  /** `importFile`, reading off the main thread where it can (a Worker), so a big file never freezes the page. */
  importFileOffThread?: (
    file: ImportableFile & { datasetName?: string },
    options?: FileImportOptions,
  ) => Promise<ImportedSourceDescriptor>;
  /** `importTogether`, reading off the main thread where it can. */
  importTogetherOffThread?: (
    files: readonly ImportableFile[],
    options?: FileImportOptions,
  ) => Promise<ImportedSourceDescriptor | null>;
  /** Sources imported this session, in import order. Same array until something changes. */
  listSources: () => readonly ImportedSourceDescriptor[];
  /** Notifies after an import or removal (for `useSyncExternalStore`). */
  subscribe: (listener: () => void) => () => void;
  /** Drops an imported source's data from this session (detach it first). */
  remove: (sourceId: string) => void;
}

// Full, data-only contract for a data-source connector. No React/JSX enters this module:
// UI-facing fields are keys only, resolved by `features/connectors/connectorUiRegistry.tsx`.
export interface ConnectorDefinition {
  // ---- data fields ----
  id: ConnectorId;
  label: string;
  /**
   * How a source's data gets into the brain: a live client-side fetch (Wikidata), or a
   * file the user imported into this browser session.
   */
  materialization: "client-fetch" | "client-import";
  /** What attaching a source does by default in the scene. */
  defaultSceneEntry: "loadAll" | "seedPrompt" | "none";
  /**
   * How this one source enters the Scene, when its connector's sources differ (#263): a small file
   * draws whole, a big one opens on its top level. Read on a drop (`openImportedSource`) and on a
   * restore with nothing saved. Absent: {@link defaultSceneEntry}, the same for every source.
   */
  sceneEntryFor?: (sourceId: string) => SourceSceneEntry;
  /** Grammar capabilities this connector supports; see {@link ConnectorCapability}. */
  capabilities: ReadonlySet<ConnectorCapability>;
  /** Verb-less-triple property-phrase pivot vocabulary, threaded to the pure `entityTermAtCaret` helper (palette stays connector-blind). */
  propertyPhrases?: readonly string[];
  // Canonical property vocabulary for the triple predicate slot, one entry per phrase in
  // {@link propertyPhrases}. Lets the palette dedup predicate rows by `propertyId` without a
  // connector-specific resolver. Optional: omitting it just disables dedup.
  // `kinds` (PG7): optional affinity tags the palette uses to rank this property above others
  // when the committed subject's kind (or the scene's kinds) names one of them. Additive and
  // presentation-only — omitting it on an entry, or on the whole connector, leaves that
  // entry/connector's row order exactly as before. The tag names AND the kind words that name
  // them live together in `model/affinityKinds.ts`; declaring a tag that isn't registered
  // there is a compile error, and registering a new one there is the only edit needed.
  propertyVocabulary?: readonly {
    phrase: string;
    propertyId: string;
    label: string;
    kinds?: readonly AffinityKind[];
  }[];

  // What a sink fan-out reads to follow meaning that arrives later (a Dataset whose vectors are made
  // after it is read). Absent: a source's meaning never changes under a sink. The generic hook names no
  // connector: it reads this.
  meaningWatch?: ConnectorMeaningWatch;

  // ---- UI capability KEYS ONLY (resolved in features/connectors) ----
  nodeDetailTabKeys?: string[];
  overviewTabKeys?: string[];
  nodeContextActions?: readonly NodeContextAction[];
  card?: {
    iconKey: string;
    typeLabel: string;
    statusLabel?: (source: ConnectorCardSource, attachedCount?: number) => { label: string; badge: string };
  };

  // Defaults for the create-source dialog; adding a connector here is the only edit needed,
  // `CreateSourceDialog` touches nothing per-connector.
  createDefaults?: {
    /** Pre-filled name shown in the name input (user can override). */
    defaultName?: string;
    /** Placeholder text for the name input when empty. */
    namePlaceholder?: string;
    /** Placeholder text for the description textarea. */
    descriptionPlaceholder?: string;
    /** Short copy shown on the type-chooser card. */
    typeDescription?: string;
    /** Initial `connector_config` written to the DB row on create. */
    connectorConfig?: Record<string, unknown>;
  };

  // Optional remote neighbor expansion for client-fetch connectors (Wikidata): `expand` fetches
  // neighbors once, then the menu falls through to the generic collapse/expand toggle, no refetch.
  nodeExpand?: {
    /** Has this node's remote neighborhood already been fetched into the scene? */
    isExpanded(node: BrainNodeAttributes, ctx?: ConnectorNodeRuntimeContext): boolean;
    /** Fetch + materialize the node's neighbors (mints a durable expand query). */
    expand(ctx: NodeContextActionContext): void;
    /** The menu's word for it on this node; {@link LOAD_FROM_SOURCE} when absent. */
    labelFor?(node: BrainNodeAttributes): string;
    /** What Collapse folds on this node, when it is no leaf fold: null when there is nothing in the Scene to fold. */
    foldOf?(node: BrainNodeAttributes): NodeFold | null;
  };

  /** Optional: this connector turns a dropped or picked file into a session source. */
  fileImport?: ConnectorFileImport;

  // Optional, for session-only sources (imported files): does this source's data still
  // exist in this browser session? A restore drops queries bound to a missing source
  // instead of failing on them. Omitted means "always available".
  isSourceAvailable?: (sourceId: string) => boolean;

  // Optional: the sources whose Queries a restore must land before this source's (065): an
  // opened file's folder, whose file node its links hang on. Omitted means none.
  restoresAfter?: (sourceId: string) => readonly string[];

  // Optional hover-time metadata enrichment: lazily resolve a label + description without
  // touching the scene's node/edge set. Deliberately outside the single-lever (Scene Queries)
  // invariant, it must never mint a NamedQuery nor add/remove nodes or edges.
  resolveNodeMetadata?: (
    nodeId: string,
    opts: { signal?: AbortSignal }
  ) => Promise<{ label?: string; description?: string } | undefined>;

  // ---- methods ----
  // The one execution seam: every connector operation arrives here as a typed plan, no
  // second dispatch path and no source-string switch.
  executeRemoteQuery: (
    plan: RemoteQueryPlan,
    options?: RemoteQueryExecOptions
  ) => Promise<RemoteQueryResult>;
  supportsRemoteOperation: (operation: RemoteOperation["kind"]) => boolean;

  // Describe the runtime job this plan mints, or null/undefined for none. The shared
  // `executeRemoteQuery` wrapper calls this before dispatching to mint/finish one LocalJob;
  // it's the only seam connectors use to opt into one-job-per-run.
  describeRemoteJob?: (plan: RemoteQueryPlan) => RuntimeJobSpec | null;

  /** Single-owner: exactly one connector owns a given node. */
  ownsNode: (node: BrainNodeAttributes) => boolean;

  /** Stamp provenance after a result is materialized. */
  onMaterialize?: (result: RemoteQueryResult) => void;
  /** Undo a materialized run. */
  revert?: (runId: string) => void;

  // Parse-time command candidates contributed to the shared candidate engine; `parseCommandText`
  // merges these so connector verbs live in the connector, not the parser. Synchronous; for
  // async live search use {@link ConnectorDefinition.searchEntities}.
  suggestCommands?: (input: string, ctx: QueryTextContext) => CommandCandidate[];

  // Live, abortable entity search for the palette; client-fetch connectors implement this to
  // contribute candidates that mint remote lookup plans. `source` is the host binding the
  // palette resolved; omitted means return no candidates rather than rows that fail on Enter.
  searchEntities?: (input: {
    query: string;
    signal: AbortSignal;
    source?: { sourceId: string; sourceName: string };
  }) => Promise<CommandCandidate[]>;

  // Deterministically resolve one human term to connector references, so `parseRemoteQuery`
  // never imports a connector directly. Returns best-first; distinct from {@link searchEntities},
  // which returns palette candidates rather than plan vocabulary.
  resolveEntities?: (input: {
    query: string;
    signal?: AbortSignal;
    /** The bound source to search in (#262); a connector holding many (files) searches only it. */
    sourceId?: string;
  }) => Promise<ResolvedEntity[]>;

  // Resolve a `find <type> where <filter>` phrase into typed predicates; the property dictionary
  // is connector-private, so this is a connector method, not parser logic.
  /**
   * One of its Datasets as a graph to rank (Ask's "most important"), or null when it is not held
   * here. The whole Dataset, drawn or not; the connector says what "important" means in it.
   */
  rankSource?: (sourceId: string) => RankSource | null;

  resolveMatchTerms?: (input: {
    type: string;
    filters: ReadonlyArray<{ field: string; value: string; op?: NumericMatchOp }>;
    signal?: AbortSignal;
  }) => Promise<MatchTermResolution>;

  // Resolve a verb-less triple by pivoting on the connector's bounded property vocabulary:
  // pivot on the longest known phrase; the other slot's state decides how a bare-word subject
  // reads (entity when object is open, type when bound).
  resolveTripleTerms?: (input: { text: string; signal?: AbortSignal }) => Promise<TripleResolution>;

  // Score this source's in-scene nodes against query text (embedding similarity), gated by the
  // "semantic" capability. Distinct from executeRemoteQuery: returns per-node scores over
  // existing scene nodes, not a materialized subgraph. Each connector owns its own embedding backend.
  semanticSearch?: (input: {
    target: SourceTarget;
    queryText: string;
    limit: number;
    /** Candidate scope: the source's in-scene node ids (omit = connector decides). */
    nodeIds?: string[];
    /** Optional entity anchor for local semantic layout decisions. */
    anchorNodeId?: string;
    signal?: AbortSignal;
  }) => Promise<{ matches: { nodeId: string; score: number }[] }>;

  // Whether one of its Datasets stores meaning, for a connector whose Datasets differ: the one
  // that reads files has the "semantic" capability, and only a file that carries vectors (a
  // Corpus's) offers it. Absent: every Dataset of a connector with the capability does.
  storesMeaning?: (sourceId: string) => boolean;
}

/** A graph to rank, what "important" means in it, and the kinds of node it has. */
export interface RankSource {
  graph: RankGraph;
  /** Its nodes whose own text best matches the words, best first, by node number; absent when it holds no text. */
  search?: (words: string, limit: number) => number[];
  /** Whether this session has read the text of any of its nodes, so words can find what a node is about and not only its name. */
  readsText?: () => boolean;
  rules: RankRules;
  kinds: readonly string[];
}

export interface ConnectorMeaningWatch {
  /** Changes whenever the vectors this source scores against change (arrive, or are made whole). */
  revision: (sourceId: string) => number;
  /** Whether vectors are on the way for a source that stores none yet: a sink then waits, not "scored 0". */
  pending: (sourceId: string) => boolean;
  /** Called after `revision` or `pending` of any source may have changed. Returns how to stop. */
  subscribe: (listener: () => void) => () => void;
}

/**
 * How one source enters the Scene (#263). `loadAll`: everything is drawn (a `load`). `topLevel`: only
 * the top of its hierarchy is drawn (a `load` within `within`), and the rest comes by search, expand
 * or a path; `within` is null for a source with no hierarchy, which opens empty with its search.
 * `seedPrompt` and `none`: nothing is drawn until asked (Wikidata).
 */
export type SourceSceneEntry =
  | { kind: "loadAll" }
  | { kind: "topLevel"; within: LoadWithin | null }
  | { kind: "seedPrompt" }
  | { kind: "none" };

/** How `sourceId` of `connector` enters the Scene: its own answer, else the connector's default. */
export const sceneEntryOf = (connector: ConnectorDefinition, sourceId: string): SourceSceneEntry =>
  connector.sceneEntryFor?.(sourceId) ?? { kind: connector.defaultSceneEntry };

class ConnectorRegistry {
  private connectors = new Map<ConnectorId, ConnectorDefinition>();

  register(def: ConnectorDefinition) {
    this.connectors.set(def.id, def);
  }

  /** Safe lookup: returns `undefined` for an unregistered id, never throws. */
  get(connectorId: ConnectorId): ConnectorDefinition | undefined {
    return this.connectors.get(connectorId);
  }

  /** All registered connectors, in registration order (for candidate merges). */
  all(): ConnectorDefinition[] {
    return Array.from(this.connectors.values());
  }

  // Strict lookup for call sites that require a connector. Throws if the id is unregistered,
  // a programming error since `ConnectorId` is a closed union derived from the static registry.
  forId(connectorId: ConnectorId): ConnectorDefinition {
    const connector = this.connectors.get(connectorId);
    if (!connector) {
      throw new Error(`No connector registered for ID: ${connectorId}`);
    }
    return connector;
  }

  // Single-owner resolution: the first connector whose `ownsNode` claims the node wins. A node
  // no connector claims (a Group a Grouping makes, say) has no owner.
  forConnector(node: BrainNodeAttributes): ConnectorDefinition | undefined {
    for (const def of this.connectors.values()) {
      if (def.ownsNode(node)) return def;
    }
    return undefined;
  }
}

export const connectorRegistry = new ConnectorRegistry();

/**
 * How a connector's nodes can explain where they came from, derived from its
 * `materialization` by an exhaustive switch: a new materialization arm is a compile
 * error here instead of silently falling through.
 * - `client-runs`: stamped client-side by the connector's own fetch runs (Wikidata);
 * - `session`: a file imported into this browser session; nothing lives on a server.
 */
export type ConnectorProvenanceKind = "client-runs" | "session";

export const connectorProvenanceKind = (
  def: Pick<ConnectorDefinition, "materialization">,
): ConnectorProvenanceKind => {
  switch (def.materialization) {
    case "client-fetch":
      return "client-runs";
    case "client-import":
      return "session";
    default:
      return assertNever(def.materialization);
  }
};

// Register a batch of connector definitions at app boot; replaces per-module side-effect registration.
export const registerConnectors = (defs: ReadonlyArray<ConnectorDefinition>) => {
  for (const def of defs) connectorRegistry.register(def);
};
