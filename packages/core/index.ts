export type {
  GraphInputPayload,
  GraphLink,
  GraphNode,
  GraphPayload,
  LinkInput,
  NodeInput,
} from "./src/api/graphSchemas";
export {
  GraphLinkSchema,
  GraphNodeSchema,
  GraphPayloadSchema,
  LinkSchema,
  NodeSchema,
} from "./src/api/graphSchemas";

export interface FileData {
  filename: string;
  mimetype: string;
  value: ArrayBuffer | Uint8Array;
}

// Prefer explicit subpaths such as `@semantra/core/api`,
// `@semantra/core/graph`, and `@semantra/core/types/supabase` for new code.
export * from "./src/api";
export type {
  ErrorDetail,
  ErrorEnvelope,
  OpenApiPaths,
} from "./src/api";

export type { Database, Json } from "./src/types/supabase";

// Project assets (phase 1)
export { DEFAULT_PROJECT_ID } from "./project";
export type { ProjectAssets } from "./project";

// The last segment of a URI, as a short name (shared between web + server)
export { localNameFromUri } from "./src/lib/localNameFromUri";

// Ontology schemas and types (single source of truth)
export {
  LangStringSchema,
  OntologyMetadataSchema,
  OntologySchema,
} from "./src/ontology";
export type {
  LangString,
  OntologyMetadata,
  Ontology,
  OntologyClass,
  OntologyObjectProperty,
  OntologyDatatypeProperty,
  OntologySlice,
  ObjectProperty,
  DatatypeProperty,
} from "./src/ontology";

// Semantic graph types (the legacy class-based SemanticBrain was removed; the
// live brain is the functional facade `createSemanticBrain` from ./src/brain).
export type {
  SemanticNodeAttributes,
  SemanticLinkAttributes,
  SemanticGraphPayload,
  NodeSearchResult,
  ExportGraphOptions,
  SemanticMetadata,
  ExplanationParams,
  ExplanationResult,
  ExplanationPath,
  ExplanationConstraints,
} from "./src/semanticBrain.types";
export {
  createSemanticBrain,
  createBrainCore,
  composeBrain,
} from "./src/brain";
export type { SemanticBrainAPI } from "./src/brain";
export type {
  BrainCore,
  BrainFeature,
  GraphFacade,
  GraphEventHandler,
  BrainMutateAPI,
  BrainBaseAPI,
  GraphEvents,
  AttributeUpdatePayload,
} from "./src/brain";
export type { BrainFeatureDeps } from "./src/brain/featureDeps";
export {
  countsFeature,
  searchFeature,
  purgatoryFeature,
  ingestFeature,
  pathfindingFeature,
  graphAccessFeature,
  exportFeature,
  subgraphFeature,
  metricsFeature,
  communitiesFeature,
} from "./src/brain/features";
export type {
  MetricsFeatureAPI,
  CentralityKind,
  CentralityResult,
  CommunitiesFeatureAPI,
  CommunitiesResult,
} from "./src/brain/features";

// Fuzzy search helper exports (semantic influence computations)
export {
  normalizeSearchQuery,
  resolveNodeLabel,
  buildNodeSearchText,
  computeFuzzyScore,
} from "./src/brain/features/search";

// Graph normalization helpers (shared between server and client)
export {
  normalizeNode,
  normalizeLink,
  normalizeNodeInput,
  normalizeLinkInput,
  normalizeGraphPayload,
} from "./src/graph/normalize";

// Format adapters: NetworkX node-link JSON (Graphify `graph.json`) -> canonical payload
export {
  detectNodeLinkFields,
  NodeLinkParseError,
  parseNodeLink,
  readNodeLink,
} from "./src/graph/adapters/nodeLink";
export type {
  NodeLinkFieldMapping,
  NodeLinkFormat,
  NodeLinkOptions,
  NodeLinkParseResult,
  NodeLinkStats,
} from "./src/graph/adapters/nodeLink";
// RDF/XML (`.rdf`, `.owl`) -> node-link JSON, read from there like any graph file
export {
  isRdfXmlFileName,
  parseRdfXml,
  RdfParseError,
  rdfTriplesToNodeLink,
  readRdfXml,
} from "./src/graph/adapters/rdfXml";
export type { RdfNodeLinkGraph, RdfTriple } from "./src/graph/adapters/rdfXml";
// Turtle (`.ttl`) -> the same statements, and from there the same node-link JSON
export { isTurtleFileName, parseTurtle, readTurtle } from "./src/graph/adapters/turtle";
// A Blueprint written as RDF: statements, then Turtle or RDF/XML
export { blueprintToRdf, blueprintToRdfXml, blueprintToTurtle } from "./src/graph/adapters/rdfWrite";
export type { RdfWriteOptions } from "./src/graph/adapters/rdfWrite";
// RDF statements read back into a Blueprint (rdfWrite run backwards)
export { rdfDeclaresOnly, rdfToBlueprint } from "./src/graph/adapters/rdfRead";
// Several JSON files (a liaison graph and its metadata) -> one graph of kinds and relations
// A Mapping (CONTEXT.md): how a set of files becomes one Dataset, as plain JSON to save and reuse
export {
  applyMapping,
  canJoinGraphFiles,
  fitPlaces,
  inferMapping,
  parseGraphFiles,
  unfitPlaces,
  upgradeMapping,
} from "./src/graph/adapters/graphFiles";
export type {
  GraphFile,
  Mapping,
  MappingCollection,
  MappingFieldRole,
  MappingKind,
  MappingKindReading,
  MappingReadings,
  MappingRelation,
  MappingRelationReading,
  MappingV1,
} from "./src/graph/adapters/graphFiles";
// Ready mappings: Mappings for files of a known shape, tried before anything is inferred (#141)
export {
  matchReadyMapping,
  READY_MAPPINGS,
  readGraphFiles,
  readGraphFilesWith,
  readyMappingById,
  shapeOf,
} from "./src/graph/adapters/readyMappings";
export type { FileShape, GraphFilesRead, ReadyMapping } from "./src/graph/adapters/readyMappings";
// The Ready mapping an official file-reading Connector carries, by name (#191). A private
// Connector's lives in its own package, outside core (#192).
export { GRAPHIFY_READY_MAPPING } from "./src/graph/adapters/ready/graphify";
export { GITHUB_READY_MAPPING } from "./src/graph/adapters/ready/github";
export { CORPUS_READY_MAPPING } from "./src/graph/adapters/ready/corpus";
export { OBSIDIAN_READY_MAPPING } from "./src/graph/adapters/ready/obsidian";
export type { CorpusEmbedding, CorpusHeader } from "./src/graph/adapters/ready/corpus";
export {
  LEAN_CONTAINS,
  LEAN_DEFAULT_DOCS_ROOT,
  LEAN_DOCS_PROPERTY,
  LEAN_HIDDEN_PROPERTIES,
  LEAN_PATH_DEFAULTS,
  LEAN_READY_MAPPING,
  LEAN_TOPIC,
  LEAN_STATEMENT_DOCS_PROPERTY,
  LEAN_STATEMENT_KINDS_PROPERTY,
  LEAN_STATEMENTS_PROPERTY,
  LEAN_EXPLICIT_PROPERTY,
  LEAN_IS_ABOUT,
  LEAN_PROVES_WITH,
  LEAN_USE_RELATIONS,
  LEAN_WIKIDATA_PROPERTY,
  leanDocsUrl,
  leanStatementsOf,
  leanWikidataUrl,
  mostUsedDeclarations,
} from "./src/graph/adapters/ready/lean";
export type { LeanStatement } from "./src/graph/adapters/ready/lean";
export type {
  GitHubBundle,
  GitHubBundleCommit,
  GitHubBundleIssue,
  GitHubBundleLabel,
  GitHubBundleMilestone,
  GitHubBundlePerson,
  GitHubBundlePull,
  GitHubBundleRelease,
  GitHubBundleRepository,
} from "./src/graph/adapters/ready/github";
// A vault of markdown (Obsidian, or any folder of notes) as one bundle: a node per note, folder and tag
export { readVault } from "./src/graph/vault/readVault";
// The same bundle from Obsidian's own index, which the Obsidian plugin hands the app as a snapshot (plugin spec §7)
export { readObsidianIndex } from "./src/graph/vault/readObsidianIndex";
// Where Obsidian keeps its bookmarks, the one dotfolder file a producer reads (plugin spec §12)
export { BOOKMARKS_NAME, isBookmarksPath } from "./src/graph/vault/readBookmarks";
export type { IndexedCanvas, IndexedNote, IndexedRef, VaultIndexSnapshot } from "./src/graph/vault/vaultIndex";
// One note's fields, label, kind and body: what the vault embedding reads instead of the raw file
export { parseNote } from "./src/graph/vault/noteFields";
export type { ParsedNote } from "./src/graph/vault/noteFields";
// What a vault walk reads and leaves, shared by every reader of a folder (the browser, the CLI)
export { CONFIG_FOLDER_FILES, isNoteFile, MAX_DEPTH, MAX_NOTE_BYTES, SKIPPED_FOLDERS, skipsFolder } from "./src/graph/vault/walkRules";
// The vector index (CONTEXT.md): what a note is embedded as, the one file the plugin and the CLI share, and how a search scores it
export {
  decodeInt8,
  embeddableNotes,
  embeddableText,
  encodeInt8,
  fileDigest,
  fnv1a64,
  meanNormalised,
  noteDigest,
  passagesOf,
  vaultPath,
} from "./src/graph/vault/embedding/passages";
export type { EmbeddableNote } from "./src/graph/vault/embedding/passages";
export { EMBED_MODEL, EMBED_RECIPE, recipeId, sameRecipe } from "./src/graph/vault/embedding/recipe";
export type { EmbedRecipe } from "./src/graph/vault/embedding/recipe";
export {
  checkFreshness,
  emptyVectorIndex,
  ENTRY_MAX_AGE_MS,
  INDEX_DIR,
  INDEX_GITIGNORE,
  markerFileName,
  MARKER_BEAT_MS,
  MARKER_STALE_MS,
  markerIsFresh,
  mergeDelta,
  missingAfterSave,
  parseMarker,
  parseVectorIndex,
  pruneVectorIndex,
  SAVE_EVERY_MS,
  serializeVectorIndex,
  toCorpusEmbedding,
  touchEntries,
  USED_TOUCH_AGE_MS,
  VECTORS_FILE_PATTERN,
  VECTORS_FORMAT,
  vectorsFileName,
} from "./src/graph/vault/embedding/vectorIndex";
export type { EmbeddingSource, Freshness, IndexMarker, ParsedVectorIndex, VectorEntry, VectorIndex } from "./src/graph/vault/embedding/vectorIndex";
export {
  claimMarker,
  currentMarker,
  errorCode,
  indexPaths,
  readIndex,
  saveIndex,
  statFile,
} from "./src/graph/vault/embedding/indexStore";
export type { Claim, FileStat, IndexEnv, IndexFs, IndexPaths, MarkerHandle, ReadOutcome, SaveResult } from "./src/graph/vault/embedding/indexStore";
export { bestPassage, cosine, FULL_SCORE_DEVIATIONS, RRF_K, scoreSearch, scoreVectors } from "./src/graph/vault/embedding/score";
export type { Scored } from "./src/graph/vault/embedding/score";
export { clusterNotes } from "./src/graph/vault/embedding/clusterNotes";
export type { NoteCluster } from "./src/graph/vault/embedding/clusterNotes";
export { bm25, termDoc, termIndex, wordsOf } from "./src/graph/vault/embedding/lexical";
export type { TermDoc, TermIndex } from "./src/graph/vault/embedding/lexical";
export type {
  VaultBundle,
  VaultEntry,
  VaultFile,
  VaultHeader,
  VaultLink,
  VaultNode,
  VaultRelation,
} from "./src/graph/vault/vaultBundle";
// The Mapping panel's field roles: its first guesses, and each kind's roles with corrections
export {
  blueprintRoleOf,
  defaultFieldRole,
  kindPlaces,
  mappedPlaces,
  mappingFieldRoles,
} from "./src/graph/adapters/mappingRoles";

// Blueprint: a Dataset's kinds, relations, what connects to what, and each relation's character
export { BLUEPRINT_NO_NAME, inferBlueprint } from "./src/graph/blueprint/inferBlueprint";
export type {
  Blueprint,
  BlueprintGraph,
  BlueprintHints,
  BlueprintKind,
  BlueprintLink,
  BlueprintNode,
  BlueprintRelation,
  FieldProfile,
  FieldRole,
  FieldType,
  KindHierarchyLink,
  ParentEnd,
  RelationCharacter,
  RelationPair,
} from "./src/graph/blueprint/inferBlueprint";
// Blueprint summary: the kinds and relations a Ready mapping keeps, to draw with nothing loaded (#193)
export { summarizeBlueprint } from "./src/graph/blueprint/summary";
export type {
  BlueprintSummary,
  BlueprintSummaryKind,
  BlueprintSummaryPair,
  BlueprintSummaryRelation,
} from "./src/graph/blueprint/summary";


// Typed boolean graph-attribute readers (shared between core and web painters)
export {
  isEntityActive,
  isEntityCollapsed,
  isEntityDimmed,
  readBooleanAttr,
} from "./src/lib/graphAttrHelpers";

// Attribute taxonomy
export { PAINT_ATTRIBUTE_KEYS } from "./src/brain/core/attributeTaxonomy";

// Environment-safe UUID v4 (crypto.randomUUID with a Math.random fallback)
export { generateUUID } from "./src/uuid";

// One path engine for every source (#261): bounded bidirectional search over an injected frontier
export {
  DEFAULT_MAX_FRONTIER,
  DEFAULT_MAX_HOPS,
  findPath,
  findPathSync,
} from "./src/graph/path/pathEngine";
export type {
  FoundPath,
  FrontierExpansion,
  FrontierRow,
  PathEngineOptions,
  PathFrontier,
  PathOutcome,
  PathScorer,
  PathSide,
  PathStep,
} from "./src/graph/path/pathEngine";

// A compact graph index (#264): typed arrays, links in CSR both ways, built from node-link arrays or
// the Lean proof map's NDJSON in chunks, transferable from a Worker
export {
  CompactGraphBuilder,
  NdjsonLines,
  NdjsonParseError,
  compactGraphBuffers,
  compactGraphBytes,
  compactGraphFromNodeLink,
  compactGraphFromProofMap,
  createProofMapBuilder,
  findNode,
  forEachNeighbour,
  inDegree,
  inNeighbours,
  isExplicitLink,
  moduleNodeId,
  nodeId,
  nodeKindOf,
  nodeLabel,
  nodeLine,
  outDegree,
  outNeighbours,
  searchLabels,
  stringAt,
} from "./src/graph/index/compactGraph";
// The most important nodes of a graph, by a number said in plain words, and the chains that join them
export { countDependents, findRoutes, joinNodes, MAX_CHAIN_LINKS, rankNodes } from "./src/graph/index/rankNodes";
export type {
  ChainLink,
  ImportanceRule,
  JoinedNodes,
  RankGraph,
  RankInput,
  RankMeasure,
  Route,
  RankRules,
  RankWords,
  RankedNode,
  Ranking,
} from "./src/graph/index/rankNodes";
export type {
  Adjacency,
  CompactGraph,
  Neighbour,
  NodeLinkInput,
  StringTable,
} from "./src/graph/index/compactGraph";
