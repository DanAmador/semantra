import type { SourceResolution } from "./sourceResolution";

import type { GroupTarget } from "@/entities/query/command/groupEffects";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import type {
  EditableAction,
  Effector,
  PathSource,
  Source,
} from "@/entities/query/model/derivedQuery";
import type { GroupingKeyVocabulary } from "@/entities/query/model/grouping";

export type CommandDocumentGroup =
  | "template"
  | "effect"
  | "effector"
  | "selector"
  | "nodeKind"
  | "edgeType"
  | "entity"
  | "dataSource"
  | "namedQuery";

export interface CommandSearchDocument {
  id: string;
  group: CommandDocumentGroup;
  label: string;
  value: string;
  aliases: string[];
  terms: string;
  source?: Source;
  action?: EditableAction;
  entityId?: string;
  nodeKind?: string;
  edgeType?: string;
  sourceId?: string;
  sourceName?: string;
  connectorId?: string;
  count?: number;
}

export interface CommandEntity {
  id: string;
  label: string;
  type?: string | null;
}

export interface CommandDataSource {
  sourceId: string;
  sourceName: string;
  /** Owning connector id — gates capability-aware verbs (e.g. only `load` a
   *  source whose connector declares the `load` capability). */
  connectorId?: string;
  status?: string;
  nodes?: number;
  /**
   * Whether this source is actually attached to the current scene, vs merely
   * existing in the workspace. `dataSources` lists every known source (so
   * `load`/`attach` can target unattached ones); this flag tells the two apart.
   */
  attached?: boolean;
}

/**
 * A named query the parser can resolve a `@handle` reference against; `resultId`
 * is the registry key its run materializes under, so a `@handle` atom lowers to `byQueryResult(resultId)`.
 */
export interface CommandNamedQuery {
  handle: string;
  id: string;
  resultId: string;
  label?: string;
}

/** A Group of the Scene's active Grouping, as `hide`, `show` and `highlight` name it (#124). */
export interface CommandGroup extends GroupTarget {
  /** Its parent Group's name, to tell apart Groups that share a name ("utils (in lib)"). */
  parentName?: string;
  /**
   * Its names from the outermost Group down, joined by `/` (`src/utils`), as a path stop names it
   * (#238). Absent means its own name is the whole of it.
   */
  namePath?: string;
}

/** A node field some node has a value for, as `order by` can use it. */
export interface OrderFieldEntry {
  field: string;
  /** Distinct values across the nodes that carry it. */
  distinct: number;
}

export interface QueryTextContext {
  knownKinds: string[];
  /** Relationship/edge types, for resolving + suggesting `has:<edgeType>`. */
  knownEdgeTypes?: string[];
  entities: CommandEntity[];
  dataSources?: CommandDataSource[];
  /**
   * The scene's active source. A remote verb prefers it when its connector can serve
   * the operation, falling back to the first capable source; absent means first-capable.
   */
  activeSourceId?: string;
  namedQueries?: readonly CommandNamedQuery[];
  selectedNodeIds: string[];
  selectedEdgeKeys: string[];
  /**
   * Whether a node kind is currently hidden. When provided, `parseCommandText` emits
   * kind-visibility "Hide/Show kind: X" system candidates; absent means none.
   */
  isKindHidden?: (kind: string) => boolean;
  /**
   * The keys a `group by` Grouping can use on the scene's data (#123), read off the graph until
   * the Blueprint (#118) supplies them. Absent means no data at hand (not "no data"): the
   * Grouping grammar then takes key words at face value and leaves checking to the palette.
   */
  groupingKeys?: GroupingKeyVocabulary;
  /**
   * The fields `order by` can use: those some node has a value for, among the nodes of `kind` when
   * one is given. Read only when the text is an `order … by` command. Absent means no data at hand:
   * the grammar then takes the word at face value.
   */
  orderFields?: (kind?: string) => readonly OrderFieldEntry[];
  /**
   * The Groups of the Grouping territories draw (else the one that arranges), so `hide`, `show`
   * and `highlight` can name a Group (#124). Absent means no Grouping is at hand.
   */
  groups?: readonly CommandGroup[];
  /**
   * The Groups of any Grouping line, by the line's query id, so a path stop can name a Group of a
   * line other than the active one (`@by-folder/"src/utils"`, #238). Read when a stop is parsed,
   * against the live membership. Absent means only `groups` is at hand.
   */
  groupsOfLine?: (groupingQueryId: string) => readonly CommandGroup[] | undefined;
  /**
   * Whether the Scene draws a route for this path (#262): one `path` verb tries the Scene first and
   * asks the bound source only when this says no. Read when a plain `path A to B` resolves. Absent
   * means the Scene is trusted (the path stays a Scene path, as before #262).
   */
  sceneRoute?: (path: PathSource) => boolean;
}

export type QueryTextDiagnosticSeverity = "warning" | "error";

export interface QueryTextDiagnostic {
  severity: QueryTextDiagnosticSeverity;
  message: string;
}

export interface CommandChip {
  // "property" is the opt-in triple-grammar addition: a property-phrase pick's
  // chip, distinct from an entity/source chip. Only tripleSlotSuggestions.ts mints it.
  kind: "selector" | "effect" | "effector" | "action" | "query" | "source" | "property";
  label: string;
}

export interface QueryTextStatement {
  sourceText: string;
  sourceLabel: string;
  source?: Source;
  action?: EditableAction;
  effectors: Effector[];
  diagnostics: QueryTextDiagnostic[];
  commands: QueryCommand[];
  chips: CommandChip[];
  disabled: boolean;
  /** How the statement's source (and every set operand) was read off the text; see `sourceResolution.ts`. */
  resolution?: SourceResolution;
}

export interface QueryTextProgram {
  sourceText: string;
  statements: QueryTextStatement[];
}

export interface CommandCandidate {
  id: string;
  label: string;
  hint?: string;
  group: "Structural" | "Traversal";
  confidence: number;
  program: QueryTextProgram;
  commands: QueryCommand[];
  diagnostics: QueryTextDiagnostic[];
  chips: CommandChip[];
  disabled: boolean;
  /**
   * How a parser row's source was resolved: explicit, exact, a confident kind typo, or fuzzy.
   * A `fuzzy` row acts only once the user picks it (`actsUnpicked`). Absent on rows the parser
   * did not resolve from a name (entity search hits, templates, structural rows).
   */
  resolution?: SourceResolution;
}
