import { buildCommandDocuments } from "./commandIndex";
import { groupCandidates, isExplicitGroupText } from "./groupCandidates";
import { groupingCandidates } from "./groupingCandidates";
import { orderCandidates } from "./orderCandidates";
import { kindVisibilityCandidates } from "./kindVisibility";
import { parseEffectorPipeline } from "./parseGrammar";
import { isPathText, parsePathStatement, type PathStatement } from "./parsePath";
import { readPathVerb } from "./pathVerb";
import { describeStatement, plainDiagnostic } from "./plainWords";
import type {
  CommandCandidate,
  CommandChip,
  CommandSearchDocument,
  QueryTextContext,
  QueryTextDiagnostic,
  QueryTextProgram,
  QueryTextStatement,
} from "./queryTextTypes";
import {
  bestDoc,
  docResolution,
  EFFECT_WORDS,
  findDoc,
  parseSource,
  rankedDocs,
  readRef,
  resolveOperandSource,
  sourceFromDoc,
  sourceQueryFromText,
} from "./resolveSource";
import { actsUnpicked, type SourceResolution, weakestResolution } from "./sourceResolution";
import { structuralCandidatesFor } from "./structuralCandidates";
import {
  EFFECT_VERB_SYNONYMS,
  isGroupingCommandShaped,
  isGroupingText,
  isOrderCommandShaped,
  leadingEffectSynonym,
  LOAD_VERBS_RE,
  SEMANTIC_VERB_RE,
  TRAVERSALISH_RE,
} from "./structuralVerbs";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { connectorRegistry } from "@/entities/query/model/connector";
import {
  all,
  type EditableAction,
  type Effector,
} from "@/entities/query/model/derivedQuery";
import {
  DEFAULT_SINK_THRESHOLD01,
  SINK_FANOUT_LIMIT,
} from "@/entities/query/model/semanticQuery";
import { normalizeForCompare as normalize } from "@/shared/lib/formatting";

const MIN_INPUT_LENGTH = 2;

/** A disabled row's line: "Can't run yet." plus its first error, in plain words. */
const cantRunYet = (diagnostics: readonly QueryTextDiagnostic[]): string => {
  const error = diagnostics.find((d) => d.severity === "error") ?? diagnostics[0];
  return error ? `Can't run yet. ${plainDiagnostic(error.message)}` : "Can't run yet.";
};

const ACTION_COLON_RE = new RegExp(
  `^\\s*(label|highlight|dim|hide|attract|${Object.keys(EFFECT_VERB_SYNONYMS).join("|")})\\s*:\\s*`,
  "i"
);

/** An action word, or a synonym of one (`match` → `highlight`), as the action it names. */
const effectForWord = (word: string): EditableAction | undefined => {
  const lower = word.toLowerCase();
  return EFFECT_VERB_SYNONYMS[lower] ?? (EFFECT_WORDS.includes(lower as EditableAction) ? (lower as EditableAction) : undefined);
};

/**
 * Split a leading `<action>:` prefix (`highlight: …`) into the chosen action and
 * the verbless body. Returns `{ action: undefined, body: text }` when there is no
 * such prefix. The reusable primitive a UI action-control round-trips through.
 */
export const splitActionPrefix = (
  text: string
): { action?: EditableAction; body: string } => {
  const m = text.match(ACTION_COLON_RE);
  if (!m) return { body: text };
  const action = effectForWord(m[1]!);
  return action ? { action, body: text.slice(m[0].length) } : { body: text };
};

const exactEffect = (text: string): EditableAction | null => {
  const first = normalize(text).split(" ")[0];
  if (first && EFFECT_WORDS.includes(first as EditableAction)) return first as EditableAction;
  // A synonym counts only when grammar follows it: `match [x = y]`, never `Match Point`.
  return leadingEffectSynonym(text) ?? null;
};

/**
 * `semantic <text>` → a `SinkProducer` bound by `attract`, source-agnostic:
 * `useSemanticQueryRuntime` fans it out over every attached source whose connector
 * declares the `semantic` capability, so nothing here names a source or connector.
 */
const semanticSinkStatement = (sourceText: string): QueryTextStatement => {
  const queryText = sourceText
    .replace(SEMANTIC_VERB_RE, "")
    .trim()
    .replace(/^["']|["']$/g, "");
  const chips: CommandChip[] = [
    { kind: "effect", label: "attract" },
    { kind: "query", label: queryText },
  ];
  if (queryText.length < MIN_INPUT_LENGTH) {
    return {
      sourceText,
      sourceLabel: queryText,
      action: "attract",
      effectors: [],
      diagnostics: [
        { severity: "error", message: "Semantic search query must be at least 2 characters." },
      ],
      commands: [],
      chips,
      disabled: true,
    };
  }
  return {
    sourceText,
    sourceLabel: queryText,
    action: "attract",
    effectors: [],
    diagnostics: [],
    commands: [
      {
        family: "traversal",
        kind: "applyEffect",
        action: "attract",
        producer: {
          kind: "sink",
          text: queryText,
          threshold01: DEFAULT_SINK_THRESHOLD01,
          limit: SINK_FANOUT_LIMIT,
          scope: "attached-scene",
        },
        label: queryText,
      },
    ],
    chips,
    disabled: false,
    // The verb names the whole thing: free text to score, not a source to guess.
    resolution: "explicit",
  };
};

interface ParsedStatementBase {
  action: EditableAction;
  effectors: Effector[];
  diagnostics: QueryTextDiagnostic[];
  pipelineChips: CommandChip[];
  operandResolutions: SourceResolution[];
}

const parseStatement = (
  sourceText: string,
  docs: CommandSearchDocument[],
  context: QueryTextContext,
  forcedSource?: { doc: CommandSearchDocument; query: string; base?: ParsedStatementBase }
): QueryTextStatement & { _base?: ParsedStatementBase } => {
  const forcedSourceDoc = forcedSource?.doc;
  const diagnostics: QueryTextDiagnostic[] = [];
  // The sink verb is checked first and returns outright: `semantic <text>` scores free
  // text against the scene, so there's no source for the traversal grammar below.
  if (SEMANTIC_VERB_RE.test(sourceText)) {
    return semanticSinkStatement(sourceText);
  }

  let action: EditableAction;
  let effectors: Effector[];
  let pipelineChips: CommandChip[];
  let operandResolutions: SourceResolution[];
  let pipelineStrippedText = sourceText;
  let pipelineNeighborCount = 0;
  let pipelineSetOpCount = 0;

  if (forcedSource?.base) {
    action = forcedSource.base.action;
    effectors = forcedSource.base.effectors;
    diagnostics.push(...forcedSource.base.diagnostics);
    pipelineChips = forcedSource.base.pipelineChips;
    operandResolutions = forcedSource.base.operandResolutions;
  } else {
    // A literal `<action>:` prefix (`highlight: …`) sets the action explicitly and hands the
    // verbless body off to the set + effect parse. With no prefix, `body === sourceText`.
    const { action: colonAction, body } = splitActionPrefix(sourceText);
    operandResolutions = [];
    const pipeline = parseEffectorPipeline(body, (operand) => {
      const resolved = resolveOperandSource(operand, docs, context);
      operandResolutions.push(resolved.resolution);
      return resolved;
    });
    diagnostics.push(...pipeline.diagnostics);
    effectors = pipeline.effectors;
    pipelineChips = pipeline.chips;
    pipelineStrippedText = pipeline.strippedText;
    pipelineNeighborCount = pipeline.neighborCount;
    pipelineSetOpCount = pipeline.setOpCount;

    const explicit = exactEffect(body);
    const actionDoc = explicit
      ? findDoc(docs, "effect", explicit)
      : bestDoc(docs, "effect", body);
    action = colonAction ?? actionDoc?.action ?? (explicit ?? "highlight");
    if (!colonAction && !actionDoc && !explicit) {
      diagnostics.push({
        severity: "warning",
        message: `No effect was explicit; defaulted to "${action}".`,
      });
    }
  }

  let source = forcedSource
    ? {
        ...sourceFromDoc(forcedSource.doc, context),
        resolution: docResolution(forcedSource.doc, forcedSource.query),
      }
    : parseSource(
        pipelineStrippedText,
        docs,
        context,
        pipelineNeighborCount > 0
      );
  if (!source.source && pipelineSetOpCount > 0) {
    const bare = source.label === "" && source.diagnostics.length === 0;
    source = { source: all(), label: "all", diagnostics: [], resolution: bare ? "explicit" : "fuzzy" };
  }
  const resolution = weakestResolution(source.resolution, ...operandResolutions);

  const finalDiagnostics = [...diagnostics, ...source.diagnostics];
  const disabled = finalDiagnostics.some((d) => d.severity === "error");
  const commands: QueryCommand[] =
    disabled || !source.source
      ? []
      : [
          {
            family: "traversal",
            kind: "applyEffect",
            source: source.source,
            effectors,
            action,
            label: sourceText.trim(),
          },
        ];

  const finalChips: CommandChip[] = [
    { kind: "effect", label: action },
    { kind: "selector", label: source.label },
    ...pipelineChips,
  ];
  if (forcedSourceDoc?.group === "nodeKind" && forcedSourceDoc.count !== undefined) {
    finalChips.push({ kind: "selector", label: `${forcedSourceDoc.count} in scene` });
  }
  if (forcedSourceDoc?.group === "entity") {
    finalChips.push({ kind: "selector", label: "scene entity" });
  }

  const base: ParsedStatementBase = {
    action,
    effectors,
    diagnostics,
    pipelineChips,
    operandResolutions,
  };

  return {
    sourceText,
    sourceLabel: source.label,
    source: source.source,
    action,
    effectors,
    diagnostics: finalDiagnostics,
    commands,
    chips: finalChips,
    disabled,
    resolution,
    _base: base,
  };
};

const statementLabel = (statement: QueryTextStatement): string => {
  const action = statement.action ?? "apply";
  const effectors = statement.effectors
    .map((effector) =>
      effector.kind === "neighbors" ? `+${effector.depth} neighbor` : effector.kind
    )
    .join(" ");
  const suffix = effectors ? ` ${effectors}` : "";
  return `${action} ${statement.sourceLabel}${suffix}`;
};

const candidateFromStatements = (
  sourceText: string,
  statements: QueryTextStatement[],
  variantId = "primary"
): CommandCandidate => {
  const program: QueryTextProgram = { sourceText, statements };
  const diagnostics = statements.flatMap((statement) => statement.diagnostics);
  const commands = statements.flatMap((statement) => statement.commands);
  const disabled = statements.some((statement) => statement.disabled);
  const chips = statements.flatMap((statement) => statement.chips);
  const confidence = confidenceFor(program);
  const label = statements.map(statementLabel).join("; ");
  const resolution = weakestResolution(
    "explicit",
    ...statements.map((statement) => statement.resolution ?? "fuzzy")
  );

  return {
    id: `text:${variantId}:${sourceText}`,
    label,
    // Review M1: plain words for what runs, or why it can't ("Traversal command" was jargon,
    // and "Preview only" labelled exactly the rows that do not preview).
    hint: disabled ? cantRunYet(diagnostics) : statements.map(describeStatement).join("; "),
    group: "Traversal",
    confidence,
    program,
    commands,
    diagnostics,
    chips,
    disabled,
    resolution,
  };
};

/** Keep the first candidate per label (system candidates are listed first). */
const dedupeByLabel = (candidates: CommandCandidate[]): CommandCandidate[] => {
  const seen = new Set<string>();
  const out: CommandCandidate[] = [];
  for (const candidate of candidates) {
    if (seen.has(candidate.label)) continue;
    seen.add(candidate.label);
    out.push(candidate);
  }
  return out;
};

const confidenceFor = (program: QueryTextProgram): number => {
  const diagnostics = program.statements.flatMap((s) => s.diagnostics);
  const errors = diagnostics.filter((d) => d.severity === "error").length;
  const warnings = diagnostics.filter((d) => d.severity === "warning").length;
  return Math.max(0, 1 - errors * 0.45 - warnings * 0.15);
};

export const parseCommandText = (
  input: string,
  context: QueryTextContext
): CommandCandidate[] => {
  const sourceText = input.trim();
  if (sourceText.length < MIN_INPUT_LENGTH) return [];

  // `group … by` is the Grouping grammar and nothing else (#123). A bare `group` (or `group b`)
  // may still be a name, so its key completions ride along below everything the text means.
  if (isGroupingCommandShaped(sourceText)) return groupingCandidates(input, context).slice(0, 8);
  // `order … by` makes a Timeline and nothing else: its rows alone.
  if (isOrderCommandShaped(sourceText)) return orderCandidates(input, context).slice(0, 8);
  const groupingCompletions = isGroupingText(sourceText) ? groupingCandidates(input, context) : [];
  // `hide group:<name>` names a Group outright (#124), as `kind:` names a kind: its rows alone.
  if (isExplicitGroupText(sourceText)) return groupCandidates(sourceText, context).slice(0, 8);

  const docs = buildCommandDocuments(context);
  // `path …` is the path verb (#238): its own reading, plus one row per Group an ambiguous Group
  // name may mean. A path that can't run yet still lets the rows below answer the words.
  const pathText = isPathText(sourceText);
  // One path verb (#262): a path the Scene cannot route goes to the bound source, whose answer is
  // the remote proposal row (`parseRemoteQuery`), not a Scene row that would draw nothing.
  const pathReading = pathText ? readPathVerb(sourceText, context, docs) : null;
  const pathCandidates = pathReading?.kind === "scene" ? pathRows(pathReading.path, sourceText, docs, context) : [];
  if (pathCandidates.some((candidate) => !candidate.disabled)) {
    return dedupeByLabel(pathCandidates).sort(byRunnableConfidence).slice(0, 8);
  }
  const systemCandidates = [
    ...kindVisibilityCandidates(sourceText, context),
    ...groupCandidates(sourceText, context),
  ];
  const isStructuralRoute =
    LOAD_VERBS_RE.test(sourceText) || !TRAVERSALISH_RE.test(sourceText);
  const structuralCandidates = isStructuralRoute
    ? structuralCandidatesFor(sourceText, docs)
    : [];
  // Connector verbs aren't hardcoded here;
  // registered connectors contribute them via `suggestCommands`, scoped to connectors with
  // an attached source in the scene so unrelated connectors' verbs don't leak in globally.
  const attachedConnectorIds = new Set(
    (context.dataSources ?? [])
      .filter((source) => source.attached && source.connectorId)
      .map((source) => source.connectorId)
  );
  const connectorCandidates =
    isStructuralRoute && structuralCandidates.length === 0
      ? connectorRegistry
          .all()
          .filter((connector) => attachedConnectorIds.has(connector.id))
          .flatMap((connector) => connector.suggestCommands?.(sourceText, context) ?? [])
      : [];
  const shouldParseTraversal =
    !pathText && TRAVERSALISH_RE.test(sourceText) && !LOAD_VERBS_RE.test(sourceText);
  // One composer = one query: the whole text is a single statement (no `;`
  // chaining — composition happens in the builder tree, not inline).
  const statements = shouldParseTraversal
    ? [parseStatement(sourceText, docs, context)]
    : [];

  if (statements.length === 0) {
    return dedupeByLabel([
      ...pathCandidates,
      ...systemCandidates,
      ...structuralCandidates,
      ...connectorCandidates,
      ...groupingCompletions,
    ])
      .sort(byRunnableConfidence)
      .slice(0, 8);
  }

  const candidates = [
    ...systemCandidates,
    candidateFromStatements(sourceText, statements),
    ...structuralCandidates,
    ...connectorCandidates,
    ...groupingCompletions,
  ];

  // Show the user the scene/ontology fuzzy matches that could fill the selector
  // slot. A `@handle` source resolves to exactly one query, so skip the variants.
  if (!readRef(sourceText)) {
    const sourceQuery = sourceQueryFromText(sourceText);
    const sourceDocs = rankedDocs(
      docs,
      ["nodeKind", "entity", "selector"],
      sourceQuery,
      8,
      context
    );
    const base = statements[0]?._base;
    for (const doc of sourceDocs) {
      const statement = parseStatement(sourceText, docs, context, { doc, query: sourceQuery, base });
      const candidate = candidateFromStatements(sourceText, [statement], doc.id);
      if (!candidates.some((existing) => existing.label === candidate.label)) {
        candidates.push(candidate);
      }
    }
  }

  return dedupeByLabel(candidates).sort(byRunnableConfidence).slice(0, 8);
};

/** The path verb's rows: the text as written, then the text with each Group an ambiguous name may mean. */
const pathRows = (
  { statement, choices }: PathStatement,
  sourceText: string,
  docs: CommandSearchDocument[],
  context: QueryTextContext
): CommandCandidate[] => {
  return [
    candidateFromStatements(sourceText, [statement]),
    ...choices.map((choice, index) =>
      candidateFromStatements(choice, [parsePathStatement(choice, docs, context).statement], `group-choice-${index}`)
    ),
  ];
};

/**
 * Runnable (non-disabled) first, then rows that may act unpicked ahead of fuzzy guesses
 * (`actsUnpicked`, N1 round 3), then by descending confidence.
 */
const byRunnableConfidence = (
  a: CommandCandidate,
  b: CommandCandidate
): number => {
  const disabledDelta = Number(a.disabled) - Number(b.disabled);
  if (disabledDelta !== 0) return disabledDelta;
  const fuzzyDelta = Number(!actsUnpicked(a)) - Number(!actsUnpicked(b));
  if (fuzzyDelta !== 0) return fuzzyDelta;
  return b.confidence - a.confidence;
};

export const lowerCandidate = (candidate: CommandCandidate): QueryCommand[] =>
  candidate.disabled ? [] : candidate.commands;
