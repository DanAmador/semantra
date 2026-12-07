import { readLensArrowId } from "./lensModel";
import { useLensStore, type LensFocus } from "./lensStore";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { lowerCandidate, parseCommandText } from "@/entities/query/command/text/parseCommandText";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";

/**
 * Query it (#159): the Blueprint's one way to change the Scene. It prints the focused kind or relation
 * as a query line in the query grammar's own forms, and runs that line through the same
 * parse-and-run entry the command palette uses (`CommandPaletteContent`:
 * `parseCommandText` → `lowerCandidate` → `runQueryCommand`), so the line lands in Scene Queries
 * as a user Query and lights its result like any other.
 *
 * The forms (the grammar's, as `serializeProducer.ts` prints them):
 * - a kind: `highlight kind:Part`, the kind filter;
 * - a relation: `highlight kind:Part -interference- kind:Part`, the arrow pattern, both ways
 *   (the stored direction of an "is like" or "links" relation means nothing);
 * - a relation whose name the arrow can't hold (`subclass of`): `highlight kind:human and
 *   has:"subclass of"`;
 * - a folded loop: `highlight kind:Part -- kind:Part`, any link between the kind's nodes.
 */

/** The arrow token holds a relation name only in this shape (`EDGE_RE` in `tokenize.ts`). */
const ARROW_WORD = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** A value the grammar reads whole without quotes. */
const BARE_VALUE = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u;

/** `value` as a prefixed atom's value, quoted when it needs to be; null when the grammar can't hold it. */
const atomValue = (value: string): string | null => {
  if (value === "" || value.includes('"')) return null;
  return BARE_VALUE.test(value) ? value : `"${value}"`;
};

const kindAtom = (name: string): string | null => {
  const value = atomValue(name);
  return value === null ? null : `kind:${value}`;
};

/** The query line for a kind or a relation, as the query grammar prints it; null when it can't name it. */
export const lensQueryText = (
  focus: LensFocus,
  names: { kind: (sourceId: string, key: string) => string },
): string | null => {
  if (focus.type === "kind") {
    const kind = kindAtom(names.kind(focus.sourceId, focus.key));
    return kind === null ? null : `highlight ${kind}`;
  }
  const arrow = readLensArrowId(focus.key);
  if (!arrow) return null;
  if (arrow.type === "fold") {
    const kind = kindAtom(names.kind(arrow.kind.sourceId, arrow.kind.key));
    return kind === null ? null : `highlight ${kind} -- ${kind}`;
  }
  const from = kindAtom(names.kind(arrow.from.sourceId, arrow.from.key));
  const to = kindAtom(names.kind(arrow.to.sourceId, arrow.to.key));
  if (from !== null && to !== null && ARROW_WORD.test(arrow.relation)) {
    return `highlight ${from} -${arrow.relation}- ${to}`;
  }
  if (arrow.relation === "" || arrow.relation.includes('"')) return null;
  const has = `has:"${arrow.relation}"`;
  return from === null ? `highlight ${has}` : `highlight ${from} and ${has}`;
};

/**
 * What the lens's lines parse against: no vocabulary at all. The lens names kinds and relations
 * exactly as the Scene's nodes and links carry them, so an explicit `kind:` or relation reads as
 * written, never as a fuzzy guess at a similar name. Module-level, so it stays one reference.
 */
export const LENS_QUERY_CONTEXT: QueryTextContext = {
  knownKinds: [],
  knownEdgeTypes: [],
  entities: [],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
};

/** The lens's keys are the kinds as the Scene carries them, which is what the grammar reads. */
const SCENE_KIND_NAMES = { kind: (_sourceId: string, key: string) => key };

/** The line Query it would add for `focus`, and what running it does; null when the grammar can't name or run it. */
export const lensQueryPlan = (focus: LensFocus): { line: string; commands: QueryCommand[] } | null => {
  const line = lensQueryText(focus, SCENE_KIND_NAMES);
  if (line === null) return null;
  const candidate = parseCommandText(line, LENS_QUERY_CONTEXT).find((row) => !row.disabled && row.commands.length > 0);
  return candidate ? { line, commands: lowerCandidate(candidate) } : null;
};

/** What Query it did: added its line, found no line that runs, or ignored a press while one was still running. */
export type QueryFromLensResult = "added" | "no-line" | "busy";

/** One Query it at a time: a double click adds one line, not two. */
let running = false;

/**
 * Open the command palette with the line in it and close the dock: users can use the type ID,
 * customize the query line, and execute it when ready.
 */
export const queryFromLens = async (focus: LensFocus): Promise<QueryFromLensResult> => {
  if (running) return "busy";
  const plan = lensQueryPlan(focus);
  if (!plan) return "no-line";
  running = true;
  try {
    const palette = useCommandPaletteStore.getState();
    palette.open();
    palette.setQuery(plan.line);
  } finally {
    running = false;
  }
  useLensStore.getState().setFocus(null);
  return "added";
};
