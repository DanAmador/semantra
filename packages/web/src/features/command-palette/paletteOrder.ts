import { ACTION_ROW_PREFIX, OTHER_WORD_RANK } from "./actionRows";
import { NO_MATCH_ROW_ID, noMatchRow } from "./noMatchRow";
import { isBrandedEntityRow, lookedUpBy } from "./oneEnterLookup";
import { REMOTE_PROPOSAL_ID } from "./paletteCandidates";
import { isSceneNodeRow, matchRank, sceneNodeIdOf, sceneNodeRow } from "./sceneNodeRows";

import type { CommandCandidate } from "@/entities/query/command/text";
import { hasRemoteVerbPrefix, splitEntityRef } from "@/entities/query/command/text/entityRef";
import { isPathText } from "@/entities/query/command/text/parsePath";
import type { CommandEntity } from "@/entities/query/command/text/queryTextTypes";
import { isCommandShaped, isGroupingCommandShaped } from "@/entities/query/command/text/structuralVerbs";
import { importedSceneId, isImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { askRowCandidate } from "@/features/query-planner/askRow";

/**
 * The palette's last word on order, over the rows the parser and the searches gave. What is the
 * person's own (their notes, the app's actions) stands over anything that would be brought in from
 * outside, and an outside row never runs unless it is picked.
 */

/** The person's own: a node of the Scene, or one of a Dataset they imported (their vault). */
const isOwnRow = (row: CommandCandidate): boolean => {
  if (isSceneNodeRow(row)) return true;
  return isImportedDatasetId(lookedUpBy(row)?.sourceId);
};

/** A command the grammar knows by its first word, or a thing pinned by its id (`human (Q5)`): it runs as typed, whatever a note or an action is called. */
const isGrammar = (text: string): boolean => {
  const trimmed = text.trim();
  return isCommandShaped(trimmed) || hasRemoteVerbPrefix(trimmed) || isPathText(trimmed) || /^path$/i.test(trimmed) || splitEntityRef(trimmed)?.id !== undefined;
};

const QUESTION_RE = /^(?:who|what|why|how|which|when|where)(?:'s|’s)?(?:\s+\S+){3,}/i;

/** Text that reads as a question: it ends with a question mark on a word, or starts with a question word and goes on for three. */
export const readsAsQuestion = (text: string): boolean => {
  const trimmed = text.trim();
  if (isGrammar(trimmed)) return false;
  return QUESTION_RE.test(trimmed) || /\s.*[\p{L}\p{N})"'”’]\?+$/u.test(trimmed);
};

/** `row`, never run by a bare Enter when it would bring something in from outside. A search hit has its own rule (`oneEnterLookup.ts`), and is known by the object it is. */
const heldIfOutside = (row: CommandCandidate): CommandCandidate => {
  const from = lookedUpBy(row);
  return from && !isImportedDatasetId(from.sourceId) && !isBrandedEntityRow(row) ? { ...row, resolution: "fuzzy" } : row;
};

const nameOf = (row: CommandCandidate): string => lookedUpBy(row)?.label ?? row.label;

/** How well the best of the person's own rows is named, never worse than an action's other word: only an action's own name goes over a note. */
const bestRank = (rows: readonly CommandCandidate[], text: string): number =>
  Math.min(OTHER_WORD_RANK, ...rows.map((row) => matchRank(nameOf(row).toLowerCase(), text)).filter((rank) => rank !== -1));

/** A typed command, name or few words: the person's notes, over them the actions whose own name fits better and under them the others, then the rest. */
export const orderTyped = (
  text: string,
  rows: CommandCandidate[],
  actions: readonly { row: CommandCandidate; rank: number }[]
): CommandCandidate[] => {
  const has = (id: string) => rows.some((row) => row.id === id);
  const offered = actions.filter(
    ({ row: { id } }) =>
      !(id === `${ACTION_ROW_PREFIX}path` && has("template-path")) &&
      !(id === `${ACTION_ROW_PREFIX}group-meaning` && isGroupingCommandShaped(text) && rows.length > 0)
  );
  const found = offered.length > 0 ? rows.filter(({ id }) => id !== NO_MATCH_ROW_ID) : rows;
  // A path or a pattern is a command too; a bare name that resolved to one thing is still a name.
  const pattern = found.some((row) => row.id === REMOTE_PROPOSAL_ID && !lookedUpBy(row));
  if (isGrammar(text) || pattern) return [...found, ...offered.map(({ row }) => row)];
  // A note the Scene has is one row, its own: the search of its Dataset finds it again.
  const shown = new Set(found.filter(isSceneNodeRow).map(sceneNodeIdOf));
  const own = found.filter((row) => {
    const from = lookedUpBy(row);
    return isOwnRow(row) && !(isImportedDatasetId(from?.sourceId) && shown.has(importedSceneId(from.sourceId, from.id)));
  });
  const rest = found.filter((row) => !isOwnRow(row)).map(heldIfOutside);
  const ownRank = bestRank(own, text.trim().toLowerCase());
  const over = offered.filter(({ rank }) => rank < ownRank);
  const under = offered.filter(({ rank }) => rank >= ownRank);
  return [...over.map(({ row }) => row), ...own, ...under.map(({ row }) => row), ...rest];
};

/** Words of a question that name nothing. */
const SMALL_WORDS = new Set(
  "the and are was were for with from about into between that this these those have has had does did can could would should will what who why how which when where there their they them you your mine our its not any all some more most than then connected connect related link linked links note notes write wrote written know".split(" ")
);

const NAMED_SHOWN = 5;

/** The nodes a question is about: those named in it whole, then those whose name starts with one of its words. */
const namedIn = (question: string, entities: readonly CommandEntity[], isActive: (id: string) => boolean): CommandEntity[] => {
  const asked = ` ${question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const words = asked.trim().split(" ").filter((word) => word.length > 2 && !SMALL_WORDS.has(word));
  const hits: { entity: CommandEntity; rank: number }[] = [];
  for (const entity of entities) {
    const name = entity.label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (!name) continue;
    const rank = asked.includes(` ${name} `) ? 0 : words.some((word) => ` ${name}`.includes(` ${word}`)) ? 1 : -1;
    if (rank !== -1 && isActive(entity.id)) hits.push({ entity, rank });
  }
  hits.sort((a, b) => a.rank - b.rank || a.entity.label.length - b.entity.label.length);
  return hits.slice(0, NAMED_SHOWN).map(({ entity }) => entity);
};

/**
 * A question's rows. Ask first, where there is Ask; else the answer worked out on this device, where
 * there is one. A node called exactly what was typed ("Where the wild things are") still leads. Then
 * the nodes it is about. Nothing here is asked of an outside source, and no row rewrites the question.
 */
export const orderQuestion = (
  text: string,
  rows: CommandCandidate[],
  {
    ask,
    answer,
    entities,
    isActive,
  }: {
    ask: boolean;
    answer: CommandCandidate | null;
    entities: readonly CommandEntity[];
    isActive: (id: string) => boolean;
  }
): CommandCandidate[] => {
  const own = rows.filter(isOwnRow);
  const term = text.trim().toLowerCase();
  const exact = own.filter((row) => nameOf(row).toLowerCase() === term);
  const seen = new Set(own.map(({ id }) => id));
  const about = namedIn(text, entities, isActive).map(sceneNodeRow).filter(({ id }) => !seen.has(id));
  const found = [
    ...exact,
    ...(ask ? [askRowCandidate(text)] : answer ? [answer] : []),
    ...own.filter((row) => !exact.includes(row)),
    ...about,
  ];
  return found.length > 0 ? found : [noMatchRow(text)];
};
