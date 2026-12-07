import type {
  CommandCandidate,
  CommandChip,
  CommandSearchDocument,
} from "./queryTextTypes";
import { rankedDocs } from "./resolveSource";
import { structuralCandidate } from "./structuralCandidate";
import {
  ATTACH_VERBS_RE,
  DETACH_VERBS_RE,
  LOAD_VERBS_RE,
} from "./structuralVerbs";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { connectorSupports as connectorSupportsCapability } from "@/entities/query/lib/connectorRuntime";
import type { ConnectorId } from "@/entities/query/lib/connectors";
import { connectorRegistry, type ConnectorCapability } from "@/entities/query/model/connector";
import { normalizeForCompare as normalize, normalizeWhitespace } from "@/shared/lib/formatting";

/** Noise words stripped from a data-source verb query (load adds `graph|all`). */
const SOURCE_NOISE = "project|projects|data\\s*sources?|sources?";

/**
 * Strip a leading data-source verb + noise words from the raw text, leaving the
 * bare source-name query. `extraNoise` extends the noise class (load also eats
 * `graph`/`all`).
 */
const stripVerbQuery = (
  sourceText: string,
  verbRe: RegExp,
  extraNoise = ""
): string =>
  normalizeWhitespace(
    sourceText
      .replace(verbRe, "")
      .replace(new RegExp(`\\b(${SOURCE_NOISE}${extraNoise})\\b`, "gi"), " ")
      .replace(/^["']|["']$/g, "")
  );

/**
 * Whether a source's connector declares a capability. Fails open when the
 * connector id is absent (un-migrated source) but closed for a known connector
 * that lacks it — so `load <wikidata source>` is correctly suppressed.
 */
const connectorSupports = (
  connectorId: string | undefined,
  capability: ConnectorCapability
): boolean => {
  return connectorSupportsCapability(connectorId as ConnectorId | undefined, capability, {
    whenConnectorIdMissing: true,
  });
};

/** Whether this build registers the source's connector (only such a source can be attached). */
const hasRegisteredConnector = (source: CommandSearchDocument): boolean =>
  source.connectorId !== undefined && connectorRegistry.get(source.connectorId as ConnectorId) !== undefined;

interface DataSourceVerbSpec {
  sourceText: string;
  docs: CommandSearchDocument[];
  /** Pre-stripped source-name query (falls back to `sourceText` when empty). */
  query: string;
  /** `attach` | `detach` | `load` — drives variantId, action chip, and label. */
  verb: string;
  /** Hint on a resolved candidate. */
  successHint: string;
  /** Hint on the disabled no-match candidate. */
  missingHint: string;
  /** Diagnostic copy on the disabled no-match candidate. */
  missingMessage: string;
  /** Extra ranked-doc filter (load: only connectors declaring `load`). */
  filter?: (source: CommandSearchDocument) => boolean;
  buildCommand: (source: CommandSearchDocument) => QueryCommand;
  /** Extra trailing chips per resolved source (load: node count). */
  extraChips?: (source: CommandSearchDocument) => CommandChip[];
}

/**
 * The attach/detach/load candidate branch, parametrized: ranks data-source docs, emits one
 * disabled `<verb>:missing-source` candidate when none match, else one per resolved source.
 */
const dataSourceVerbCandidates = ({
  sourceText,
  docs,
  query,
  verb,
  successHint,
  missingHint,
  missingMessage,
  filter,
  buildCommand,
  extraChips,
}: DataSourceVerbSpec): CommandCandidate[] => {
  let sources = rankedDocs(docs, ["dataSource"], query || sourceText, 6);
  if (filter) sources = sources.filter(filter);
  if (sources.length === 0) {
    return [
      structuralCandidate({
        sourceText,
        variantId: `${verb}:missing-source`,
        label: `${verb} project`,
        hint: missingHint,
        commands: [],
        chips: [
          { kind: "action", label: verb },
          { kind: "source", label: "unresolved project" },
        ],
        diagnostics: [{ severity: "error", message: missingMessage }],
        disabled: true,
      }),
    ];
  }
  return sources
    .filter((source) => source.sourceId)
    .map((source) => {
      const name = source.sourceName || source.label;
      return structuralCandidate({
        sourceText,
        variantId: `${verb}:${source.sourceId}`,
        label: `${verb} ${name}`,
        hint: successHint,
        commands: [buildCommand(source)],
        chips: [
          { kind: "action", label: verb },
          { kind: "source", label: name },
          ...(extraChips?.(source) ?? []),
        ],
      });
    });
};

export const structuralCandidatesFor = (
  sourceText: string,
  docs: CommandSearchDocument[]
): CommandCandidate[] => {
  // Path candidates are owned by the Wikidata connector (capability: "path"), merged
  // at the connector seam; the parser no longer hardcodes that shape.
  const normalized = normalize(sourceText);
  if (ATTACH_VERBS_RE.test(normalized)) {
    return dataSourceVerbCandidates({
      sourceText,
      docs,
      query: stripVerbQuery(sourceText, ATTACH_VERBS_RE),
      verb: "attach",
      successHint: "Attach data source (no spawn)",
      missingHint: "No project matched",
      missingMessage: "No project matched. Type a project name or id.",
      filter: hasRegisteredConnector,
      buildCommand: (source) => ({
        family: "structural",
        kind: "attach",
        sourceId: source.sourceId!,
        sourceName: source.sourceName || source.label,
        connectorId: source.connectorId as ConnectorId,
      }),
    });
  }
  if (DETACH_VERBS_RE.test(normalized)) {
    return dataSourceVerbCandidates({
      sourceText,
      docs,
      query: stripVerbQuery(sourceText, DETACH_VERBS_RE),
      verb: "detach",
      successHint: "Detach data source (remove from scene)",
      missingHint: "No project matched",
      missingMessage: "No project matched. Type a project name or id.",
      buildCommand: (source) => ({
        family: "structural",
        kind: "detach",
        sourceId: source.sourceId!,
      }),
    });
  }
  if (LOAD_VERBS_RE.test(normalized)) {
    // `load all` fans out over every attached, loadable source (distinct from the
    // node-Source `all`); one command carries the target, the handler owns fan-out/cancellation.
    const isLoadAll = /^all\b/i.test(normalized.replace(LOAD_VERBS_RE, "").trim());
    if (isLoadAll) {
      const loadable = docs.filter(
        (doc) =>
          doc.group === "dataSource" &&
          doc.sourceId &&
          connectorSupports(doc.connectorId, "load")
      );
      if (loadable.length === 0) return [];
      return [
        structuralCandidate({
          sourceText,
          variantId: "load:all",
          label: `load all (${loadable.length} source${loadable.length === 1 ? "" : "s"})`,
          hint: "Materialize every attached, loadable source",
          commands: [
            {
              family: "structural",
              kind: "load",
              target: { scope: "all" },
            },
          ],
          chips: [
            { kind: "action", label: "load" },
            { kind: "source", label: "all sources" },
          ],
          confidence: 0.97,
        }),
      ];
    }
    // Only sources whose connector declares `load` are loadable (Wikidata is
    // client-fetch/seed-only). Fail open when a source has no declared connector.
    return dataSourceVerbCandidates({
      sourceText,
      docs,
      query: stripVerbQuery(sourceText, LOAD_VERBS_RE, "|graph|all"),
      verb: "load",
      successHint: "Structural load query",
      missingHint: "No attached project matched",
      missingMessage: "Attach a data source or type a more specific project name.",
      filter: (source) => connectorSupports(source.connectorId, "load"),
      buildCommand: (source) => ({
        family: "structural",
        kind: "load",
        target: {
          scope: "source",
          sourceId: source.sourceId!,
          sourceName: source.sourceName || source.label,
        },
      }),
      extraChips: (source) =>
        source.count !== undefined
          ? [{ kind: "query", label: `${source.count} nodes` }]
          : [],
    });
  }

  // Connector-specific candidates are merged in parseCommandText from each connector's
  // `suggestCommands`; attach/load above stay generic.
  return [];
};
