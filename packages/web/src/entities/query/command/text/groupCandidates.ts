import type { CommandCandidate, CommandChip, CommandGroup, QueryTextContext } from "./queryTextTypes";
import type { SourceResolution } from "./sourceResolution";
import { structuralCandidate } from "./structuralCandidate";

import { groupHideCommand, groupHighlightCommand } from "@/entities/query/command/groupEffects";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { assertNever } from "@/shared/lib/assertNever";
import { normalizeForCompare as normalize } from "@/shared/lib/formatting";

/**
 * The palette's Group rows (#124): `hide`, `show` and `highlight` name a Group of the active
 * Grouping (`context.groups`) and run the command the Group menu and the legend's eye run for
 * it (`groupEffects.ts`), so a Group gives the same Query from every surface.
 *
 * - `hide group:<name>` names a Group outright, the way `kind:` names a kind: only Group rows
 *   read it, `hide group:` lists the Groups, and a name no Group has is one disabled row that
 *   says so.
 * - A bare `hide <name>` may mean a kind or a scene entity too, so its Group rows ride along
 *   with the others: the whole name acts unpicked, a partial one only once picked (the
 *   resolution-confidence rule, `sourceResolution.ts`).
 * - A row's label is its printed form, so Tab fills in text that reads back as the same row.
 */

export type GroupVerb = "hide" | "show" | "highlight";

const VERB_WORDS: Readonly<Record<string, GroupVerb>> = {
  hide: "hide",
  show: "show",
  unhide: "show",
  reveal: "show",
  highlight: "highlight",
};

const LEAD_RE = /^\s*(hide|show|unhide|reveal|highlight)\b\s*([\s\S]*)$/i;
const GROUP_ATOM_RE = /^group:\s*([\s\S]*)$/i;
/** A label's `(in <parent>)`, read back so a Tab-filled row names the same Group. */
const PARENT_RE = /^(.*\S)\s+\(in (.+)\)$/;

/** The palette shows 8 rows. */
const MAX_ROWS = 8;
/** Partial matches under a bare verb, which kinds and entities answer as well. */
const MAX_BARE_PARTIAL_ROWS = 3;
/** A bare name shorter than this matches too much to be worth a row. */
const MIN_BARE_NAME = 2;

export interface GroupText {
  verb: GroupVerb;
  /** The Group's name as typed, unquoted; "" for `hide group:`. */
  name: string;
  /** The parent a label's `(in …)` names. */
  parent?: string;
  /** `group:` named a Group outright. */
  explicit: boolean;
}

const unquote = (text: string): string => {
  const trimmed = text.trim();
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed.slice(1, -1).trim() : trimmed;
};

/** `hide group:"top level"` → `{ verb: "hide", name: "top level", explicit: true }`; null when no Group verb leads. */
export const readGroupText = (text: string): GroupText | null => {
  const lead = LEAD_RE.exec(text);
  if (!lead) return null;
  const verb = VERB_WORDS[lead[1]!.toLowerCase()]!;
  const rest = lead[2]!.trim();
  const atom = GROUP_ATOM_RE.exec(rest);
  const term = (atom ? atom[1]! : rest).trim();
  const scoped = PARENT_RE.exec(term);
  return {
    verb,
    name: unquote(scoped ? scoped[1]! : term),
    ...(scoped ? { parent: unquote(scoped[2]!) } : {}),
    explicit: atom !== null,
  };
};

/** Whether the text names a Group outright (`hide group:…`), so only the Group rows read it. */
export const isExplicitGroupText = (text: string): boolean => readGroupText(text)?.explicit === true;

const printName = (name: string): string => (name === "" || /[\s"():]/.test(name) ? `"${name}"` : name);

/** The row's printed form: `hide group:services`, `hide group:utils (in lib)` when names repeat. */
export const printGroupText = (verb: GroupVerb, group: CommandGroup, disambiguate: boolean): string =>
  `${verb} group:${printName(group.name)}${disambiguate && group.parentName ? ` (in ${group.parentName})` : ""}`;

/** The command a verb runs on a Group: the one the Group menu and the legend run. */
export const groupVerbCommand = (verb: GroupVerb, group: CommandGroup): QueryCommand => {
  switch (verb) {
    case "hide":
      return groupHideCommand(group, true);
    case "show":
      return groupHideCommand(group, false);
    case "highlight":
      return groupHighlightCommand(group);
    default:
      return assertNever(verb);
  }
};

const nodes = (count: number) => `${count} ${count === 1 ? "node" : "nodes"}`;

const hintFor = (verb: GroupVerb, group: CommandGroup, where: string): string => {
  const count = nodes(group.memberIds.length);
  switch (verb) {
    case "hide":
      return `Hide the ${count} in ${where}`;
    case "show":
      return `Show the ${count} in ${where} again`;
    case "highlight":
      return `Highlight the ${count} in ${where}`;
    default:
      return assertNever(verb);
  }
};

interface GroupIndex {
  /** Each Group's name, normalized. */
  names: string[];
  /** Normalized names more than one Group has. */
  repeated: ReadonlySet<string>;
}

// The groups array is the context's own (stable while the Grouping is), so keystrokes reuse this.
const indexCache = new WeakMap<readonly CommandGroup[], GroupIndex>();

const indexOf = (groups: readonly CommandGroup[]): GroupIndex => {
  const cached = indexCache.get(groups);
  if (cached) return cached;
  const names = groups.map((group) => normalize(group.name));
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) repeated.add(name);
    seen.add(name);
  }
  const index = { names, repeated };
  indexCache.set(groups, index);
  return index;
};

interface GroupMatch {
  group: CommandGroup;
  /** 0 the whole name, 1 its start, 2 anywhere in it. */
  rank: number;
  repeated: boolean;
}

const matchGroups = (groups: readonly CommandGroup[], name: string, parent: string | undefined): GroupMatch[] => {
  const { names, repeated } = indexOf(groups);
  const needle = normalize(name);
  const parentNeedle = parent === undefined ? null : normalize(parent);
  const matches: GroupMatch[] = [];
  groups.forEach((group, index) => {
    if (parentNeedle !== null && normalize(group.parentName ?? "") !== parentNeedle) return;
    const hay = names[index]!;
    const rank = hay === needle ? 0 : hay.startsWith(needle) ? 1 : hay.includes(needle) ? 2 : -1;
    if (rank >= 0) matches.push({ group, rank, repeated: repeated.has(hay) });
  });
  // Stable: a tie keeps the Grouping's own order (parents first, larger first).
  return matches.sort((a, b) => a.rank - b.rank || b.group.memberIds.length - a.group.memberIds.length);
};

const groupRow = (
  sourceText: string,
  verb: GroupVerb,
  match: GroupMatch,
  resolution: SourceResolution
): CommandCandidate => {
  const { group } = match;
  const label = printGroupText(verb, group, match.repeated);
  const where = match.repeated && group.parentName ? `${group.name} (in ${group.parentName})` : group.name;
  const command = groupVerbCommand(verb, group);
  const chips: CommandChip[] = [
    { kind: "action", label: verb },
    { kind: "selector", label: group.name },
  ];
  return {
    id: `group-${verb}:${group.groupingQueryId}:${group.groupId}`,
    label,
    hint: hintFor(verb, group, where),
    group: "Traversal",
    confidence: match.rank === 0 ? 0.99 : 0.92 - match.rank * 0.02,
    program: {
      sourceText,
      statements: [
        { sourceText, sourceLabel: label, effectors: [], diagnostics: [], commands: [command], chips, disabled: false },
      ],
    },
    commands: [command],
    diagnostics: [],
    chips,
    disabled: false,
    resolution,
  };
};

const blockedRow = (sourceText: string, verb: GroupVerb, message: string): CommandCandidate =>
  structuralCandidate({
    sourceText,
    id: `group-${verb}:blocked:${sourceText}`,
    variantId: "group-blocked",
    label: sourceText,
    hint: `Can't run yet. ${message}`,
    commands: [],
    chips: [{ kind: "action", label: verb }],
    diagnostics: [{ severity: "error", message }],
    disabled: true,
  });

/** The Group rows for `hide`, `show` or `highlight` text; none when no Group verb leads it. */
export const groupCandidates = (rawText: string, context: QueryTextContext): CommandCandidate[] => {
  const sourceText = rawText.trim();
  const text = readGroupText(sourceText);
  if (!text) return [];
  const groups = context.groups ?? [];

  if (!text.explicit) {
    if (groups.length === 0 || text.name.length < MIN_BARE_NAME) return [];
    const matches = matchGroups(groups, text.name, text.parent);
    const whole = matches.filter((match) => match.rank === 0);
    const partial = matches.filter((match) => match.rank > 0).slice(0, MAX_BARE_PARTIAL_ROWS);
    // One Group with the whole name acts unpicked; several with it wait for a pick.
    return [
      ...whole.map((match) => groupRow(sourceText, text.verb, match, whole.length === 1 ? "exact" : "fuzzy")),
      ...partial.map((match) => groupRow(sourceText, text.verb, match, "fuzzy")),
    ];
  }

  if (groups.length === 0) {
    return [blockedRow(sourceText, text.verb, `Nothing is grouped yet, so there is no Group to ${text.verb}. Try group by folder.`)];
  }
  const matches = matchGroups(groups, text.name, text.parent);
  if (matches.length === 0) {
    return [blockedRow(sourceText, text.verb, `No Group is named "${text.name}". Type ${text.verb} group: to see the Groups.`)];
  }
  const whole = matches.filter((match) => match.rank === 0);
  return matches
    .slice(0, MAX_ROWS)
    .map((match) =>
      groupRow(sourceText, text.verb, match, match.rank === 0 && whole.length === 1 ? "explicit" : "fuzzy")
    );
};
