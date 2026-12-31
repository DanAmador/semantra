import type { ConnectorId } from "@/entities/query/lib/connectors";
import type {
  EditableAction,
  Effector,
  Source,
} from "@/entities/query/model/derivedQuery";
import type { GroupingFlag, GroupingFold, GroupingSpec } from "@/entities/query/model/grouping";
import type { Producer, NamedQuery } from "@/entities/query/model/namedQuery";
import type { QueryProposal } from "@/entities/query/model/remoteQuery";

/**
 * Shared, typed command vocabulary, produced by both the command palette and the
 * Query Explorer and executed by one `runQueryCommand` dispatcher: `remote` runs a
 * connector plan, `traversal` authors appearance queries, `structural` is source-lifecycle verbs.
 */

export type LoadCommandTarget =
  | { scope: "source"; sourceId: string; sourceName: string }
  | { scope: "all" }
  // Reserved for a future `load <grammar query>`; no parser branch emits this yet.
  | { scope: "query"; producer: Producer };

export type StructuralCommand =
  | {
      family: "structural";
      kind: "load";
      target: LoadCommandTarget;
    }
  // Register a source's graph data in memory (no nodes spawned); exposes the
  // store's existing attach-then-load split through the grammar so a workspace can script it.
  | {
      family: "structural";
      kind: "attach";
      sourceId: string;
      sourceName: string;
      connectorId: ConnectorId;
    }
  // Detach a source through the shared structural command path so query bookkeeping
  // and scene/source mutation stay in one place. `detach` is a removal command, not a
  // persistable producer: there is no `serializeProducer` print arm, and none should be added (same for `attach` above).
  | {
      family: "structural";
      kind: "detach";
      sourceId: string;
    }
  // `order by <field>`: an ordered Timeline over the Scene's nodes, or only those of `nodeKind`.
  | {
      family: "structural";
      kind: "orderBy";
      field: string;
      nodeKind?: string;
    };

export type TraversalCommand =
  // Author a new query (or overwrite one by `id`).
  | {
      family: "traversal";
      kind: "applyEffect";
      source?: Source;
      effectors?: Effector[];
      producer?: Producer;
      action: EditableAction;
      label?: string;
      id?: string;
      parentId?: string;
      params?: NamedQuery["params"];
    }
  // A query line with no appearance action: it holds its result and changes nothing the Scene
  // shows (a Group of the Legend's "+ Group from a condition"). `handle` is minted unique.
  | {
      family: "traversal";
      kind: "addLine";
      source: Source;
      label?: string;
      handle?: string;
    }
  | { family: "traversal"; kind: "hideKind"; nodeKind: string }
  | { family: "traversal"; kind: "showKind"; nodeKind: string }
  // Edit an existing query in place.
  | { family: "traversal"; kind: "setAction"; id: string; action: EditableAction }
  | { family: "traversal"; kind: "rename"; id: string; label: string }
  | { family: "traversal"; kind: "remove"; id: string }
  | { family: "traversal"; kind: "setEnabled"; id: string; enabled: boolean }
  | { family: "traversal"; kind: "editNamed"; query: NamedQuery };

/**
 * Runs one resolved remote plan; `proposal` is the whole instruction, so the handler
 * never rebuilds it or consults a connector, keeping "what will run" identical to
 * what the surface showed before Enter.
 */
export interface RemoteCommand { family: "remote"; proposal: QueryProposal; rerun?: boolean }

/** What a Group's own user query does to its members (`groupEffects.ts`). */
export type GroupMembersEffect = "hide" | "highlight";

/**
 * A Grouping line's writes (#123): `add` mints (or turns back on) a line that arranges and
 * outlines; `setFlag` flips its Arrange or Outline switch. See `groupingCommands.ts`.
 * `setTerritoryHidden` is a category Group's territory on its line; `setMembersEffect` is one
 * Group's hide or highlight (#124) and `setGroupsMembersEffect` many Groups' in one write
 * (each with its own `on`), both built by `groupEffects.ts` whichever surface asks;
 * `setGroupColor` is a Group's colour (#213); `setFold` is how far the line folds its Groups.
 */
export type GroupingCommand =
  | { family: "grouping"; kind: "add"; spec: GroupingSpec }
  /** `group by meaning`: no Grouping line, but the notes sorted into sinks (`noteGroupsDoor.ts`). */
  | { family: "grouping"; kind: "byMeaning" }
  | { family: "grouping"; kind: "setFlag"; id: string; flag: GroupingFlag; on: boolean }
  | { family: "grouping"; kind: "setTerritoryHidden"; id: string; groupId: string; hidden: boolean }
  /** A Group's colour on its Grouping line; `null` gives it back to the palette. */
  | { family: "grouping"; kind: "setGroupColor"; id: string; groupId: string; color: string | null }
  /** Whether nodes take their Group's colour (the Legend's "Colour nodes"). */
  | { family: "grouping"; kind: "setPaintNodes"; id: string; on: boolean }
  /** How far the line folds its Groups into their hubs; `null` unfolds. */
  | { family: "grouping"; kind: "setFold"; id: string; fold: GroupingFold | null }
  | {
      family: "grouping";
      kind: "setMembersEffect";
      /** The Grouping line the Group belongs to. */
      id: string;
      group: { id: string; name: string };
      memberIds: string[];
      effect: GroupMembersEffect;
      on: boolean;
    }
  | {
      family: "grouping";
      kind: "setGroupsMembersEffect";
      /** The Grouping line the Groups belong to. */
      id: string;
      /** Each Group turns the effect on or off itself, so "show only this one" is one write. */
      groups: { id: string; name: string; memberIds: readonly string[]; on: boolean }[];
      effect: GroupMembersEffect;
    };

export type QueryCommand = StructuralCommand | TraversalCommand | RemoteCommand | GroupingCommand;

/** Ambient inputs so commands stay pure data and the dispatcher owns side effects. */
export interface QueryCommandContext {
  sourceId?: string;
  sourceName?: string;
  activeQueryId?: string | null;
  knownKinds?: string[];
  /** Nobody asked for this run (the plugin's last view coming back), so it is no undo step. Read by the remote family. */
  automatic?: boolean;
}
