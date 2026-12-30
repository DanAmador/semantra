import { noMatchRow } from "./noMatchRow";

import {
  type CommandCandidate,
  type QueryTextContext,
} from "@/entities/query/command/text";
import { COMPOSER_REGISTRY } from "@/features/scene/query-explorer/composer/composerRegistry";

/** PG1: goal verbs lead the empty-query list (find and path are the things a first-timer
 * can actually do), then the highlight/traversal templates, then descriptor rows
 * (assembled in `assembleSuggestions.ts`). `template-find` reuses the row shape
 * `noMatchFallback`'s find row uses, generic (no scene context to fill an entity name).
 * #76: no `seed` row. It was `find` under a second name, and read as the same verb. */
export const GRAMMAR_TEMPLATES: CommandCandidate[] = [
  {
    id: "template-find",
    label: "find <entity name>",
    hint: "Search your sources and bring an entity into the Scene",
    group: "Structural",
    confidence: 1.0,
    program: { sourceText: "find ", statements: [] },
    commands: [],
    diagnostics: [],
    chips: [{ kind: "action", label: "find" }],
    disabled: false,
  },
  {
    id: "template-path",
    label: "path <Entity> to <Entity>",
    hint: "Find a path between two entities",
    group: "Structural",
    confidence: 1.0,
    program: { sourceText: "path ", statements: [] },
    commands: [],
    diagnostics: [],
    chips: [{ kind: "action", label: "path" }],
    disabled: false,
  },
  {
    id: "template-highlight-kind",
    label: "highlight kind:<Kind>",
    hint: "Highlight every node of a kind",
    group: "Traversal",
    confidence: 1.0,
    program: { sourceText: "highlight kind:", statements: [] },
    commands: [],
    diagnostics: [],
    chips: [
      { kind: "action", label: "highlight" },
      { kind: "source", label: "kind:" },
    ],
    disabled: false,
  },
  // #76: `select` is not a verb the grammar has (its actions are label, highlight, dim and
  // hide), so the printed form must lead with `highlight`, the verb it actually runs.
  {
    id: "template-select-neighbors",
    label: "highlight <kind or name> +1 neighbor",
    hint: "Highlight a set and its neighbors",
    group: "Traversal",
    confidence: 1.0,
    program: { sourceText: "highlight +1 neighbor", statements: [] },
    commands: [],
    diagnostics: [],
    chips: [
      { kind: "action", label: "highlight" },
      { kind: "effector", label: "+1 neighbor" },
    ],
    disabled: false,
  },
  {
    id: "template-filter-properties",
    label: "highlight <kind or name> [attr = value]",
    hint: "Filter nodes by a property value",
    group: "Traversal",
    confidence: 1.0,
    program: { sourceText: "highlight []", statements: [] },
    commands: [],
    diagnostics: [],
    chips: [
      { kind: "action", label: "highlight" },
      { kind: "effector", label: "[]" },
    ],
    disabled: false,
  },
  {
    id: "template-edge-traversal",
    label: "highlight <kind or name> --> <kind or name>",
    hint: "Follow edges from one set to another",
    group: "Traversal",
    confidence: 1.0,
    program: { sourceText: "highlight -->", statements: [] },
    commands: [],
    diagnostics: [],
    chips: [
      { kind: "action", label: "highlight" },
      { kind: "effector", label: "-->" },
    ],
    disabled: false,
  },
];

/** Each `ComposerDescriptor` surfaces as a top-of-list row that switches the palette into that descriptor's mode; `selectTemplate` intercepts the `template-descriptor-` prefix to enter descriptor mode instead of prefilling text. */
export const DESCRIPTOR_MODE_PREFIX = "template-descriptor-";
export const DESCRIPTOR_TEMPLATES: CommandCandidate[] = COMPOSER_REGISTRY.map((d) => ({
  id: `${DESCRIPTOR_MODE_PREFIX}${d.id}`,
  label: d.label,
  hint: d.hint,
  group: d.group,
  confidence: 1.0,
  program: { sourceText: "", statements: [] },
  commands: [],
  diagnostics: [],
  chips: [{ kind: "action", label: d.group === "Structural" ? "structural" : "effect" }],
  disabled: false,
}));

export interface NoMatchFallbackOptions {
  /** The connector's entity search FAILED rather than returning nothing (outage/throttle).
   * Drops the "No matches for …" note: it asserts a search result, and no search finished.
   * The examples below it are kept — they are still the useful thing to offer, and the
   * error banner directly above them already explains why results are missing. */
  searchFailed?: boolean;
  /** The runnable grammar examples under the note: only with Query syntax on. */
  examples?: boolean;
}

/** No-match teaching rows: a disabled note plus runnable examples built from the scene
 * context. Returned when a non-empty input produces zero candidates, so the palette
 * never dead-ends a new user on a bare "No matches". Example rows carry the
 * `template-` prefix (selectTemplate prefills their `program.sourceText`); the note
 * row deliberately does not, so navigation and click skip it. */
export const noMatchFallback = (
  query: string,
  context: QueryTextContext,
  { searchFailed = false, examples = true }: NoMatchFallbackOptions = {}
): CommandCandidate[] => {
  const entityLabel = context.entities[0]?.label;
  const kind = context.knownKinds[0];
  const note = noMatchRow(query);
  if (!examples) return searchFailed ? [] : [note];
  const rows: CommandCandidate[] = [
    ...(searchFailed ? [] : [{ ...note, hint: "Try one of these" }]),
    {
      id: "template-no-match-find",
      label: entityLabel ? `find ${entityLabel}` : "find <entity name>",
      hint: "Search your sources and bring an entity into the Scene",
      group: "Structural",
      confidence: 1.0,
      program: {
        sourceText: entityLabel ? `find ${entityLabel}` : "find ",
        statements: [],
      },
      commands: [],
      diagnostics: [],
      chips: [{ kind: "action", label: "find" }],
      disabled: false,
    },
  ];
  if (kind) {
    rows.push({
      id: "template-no-match-highlight-kind",
      label: `highlight kind:${kind}`,
      hint: `Highlight every ${kind} node in the Scene`,
      group: "Traversal",
      confidence: 1.0,
      program: { sourceText: `highlight kind:${kind}`, statements: [] },
      commands: [],
      diagnostics: [],
      chips: [
        { kind: "action", label: "highlight" },
        { kind: "source", label: `kind:${kind}` },
      ],
      disabled: false,
    });
  }
  const path = GRAMMAR_TEMPLATES.find((t) => t.id === "template-path");
  if (path) rows.push(path);
  // Offered, never the default: a bare Enter must not write an example over what was typed.
  return rows.map((row) => (row.id.startsWith("template-") ? { ...row, resolution: "fuzzy" } : row));
};

/** The template rows that open a composer of their own, rather than write into the field. */
const MODE_TEMPLATES = new Set(["template-path", "template-path-disambiguate", "template-select-neighbors"]);
/** A template row that writes its text into the field. */
export const isPrefillRow = (row: { id: string }): boolean =>
  row.id.startsWith("template-") && !row.id.startsWith(DESCRIPTOR_MODE_PREFIX) && !MODE_TEMPLATES.has(row.id);

/** Insert-text each non-mode template row prefills into the composer when picked. A row
 * outside this map (the no-match teaching rows) falls back to its own `program.sourceText`
 * in both consumers (`selectTemplate` in CommandPalette.tsx and the Tab branch of
 * `handlePaletteKeyDown.ts`). */
export const TEMPLATE_INSERT_TEXT: Record<string, string> = {
  "template-find": "find ",
  "template-highlight-kind": "highlight kind:",
  "template-select-neighbors": "highlight ",
  "template-filter-properties": "highlight ",
  "template-edge-traversal": "highlight ",
};
