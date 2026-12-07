import type {
  Mapping,
  MappingFieldRole,
  MappingKindReading,
  MappingRelationReading,
  RelationCharacter,
} from "@semantra/core";

import { VIEW_WORDS, type MappingView, type ViewField } from "./mappingView";

/**
 * The Mapping panel's corrections (#144): each chip's pick is one edit that returns a new Mapping
 * with its readings changed, and never changes the one it was given. Readings stay corrections
 * only: a kind's or relation's reading left with nothing in it is dropped. An edit that changes
 * nothing returns the Mapping it was given, so the panel can skip the re-read.
 *
 * Kinds and relations are named as the files name them (the view's `key`); fields as the files
 * name them too (the view's `shown`, `center` for the Place the Dataset stores as `position`).
 * A kind's reading keeps its `roles` (core's type requires it) and is dropped once it holds
 * nothing, so a correction undone gives back the Mapping as it was, to the byte.
 */

const without = <T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> => {
  const copy = { ...value };
  delete copy[key];
  return copy;
};

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const kindReadingOf = (mapping: Mapping, kind: string): MappingKindReading | undefined =>
  mapping.readings.kinds.find((reading) => reading.kind === kind);

const relationReadingOf = (mapping: Mapping, relation: string): MappingRelationReading | undefined =>
  mapping.readings.relations.find((reading) => reading.relation === relation);

/** Replace one reading in a list (or add it); a reading left with nothing in it is dropped. */
const replaced = <R>(list: readonly R[], index: number, reading: R, isEmpty: (reading: R) => boolean): R[] => {
  if (isEmpty(reading)) return list.filter((_, at) => at !== index);
  return index < 0 ? [...list, reading] : list.map((entry, at) => (at === index ? reading : entry));
};

const emptyKind = (reading: MappingKindReading): boolean =>
  reading.rename === undefined && reading.cutAtCaret === undefined && Object.keys(reading.roles).length === 0;

const emptyRelation = (reading: MappingRelationReading): boolean =>
  reading.rename === undefined && reading.meaning === undefined && reading.flipped === undefined;

/** The Mapping with one kind's reading changed. */
const withKind = (
  mapping: Mapping,
  kind: string,
  change: (reading: MappingKindReading) => MappingKindReading,
): Mapping => {
  const { kinds } = mapping.readings;
  const index = kinds.findIndex((reading) => reading.kind === kind);
  const before = kinds[index];
  const reading = change(before ?? { kind, roles: {} });
  if (sameJson(reading, before ?? { kind, roles: {} })) return mapping;
  return { ...mapping, readings: { ...mapping.readings, kinds: replaced(kinds, index, reading, emptyKind) } };
};

/** The Mapping with one relation's reading changed. */
const withRelation = (
  mapping: Mapping,
  relation: string,
  change: (reading: MappingRelationReading) => MappingRelationReading,
): Mapping => {
  const { relations } = mapping.readings;
  const index = relations.findIndex((reading) => reading.relation === relation);
  const before = relations[index];
  const reading = change(before ?? { relation });
  if (sameJson(reading, before ?? { relation })) return mapping;
  return {
    ...mapping,
    readings: { ...mapping.readings, relations: replaced(relations, index, reading, emptyRelation) },
  };
};

/** A new name, or none: a blank or the files' own name clears the rename. */
const renameTo = (key: string, name: string): string | undefined => {
  const trimmed = name.trim();
  return trimmed === "" || trimmed === key ? undefined : trimmed;
};

/**
 * Whether a kind or relation would be shown under a name another one already shows. Names are
 * as the Mapping says (a rename, else the files' own name); the view lists them all, since a
 * single file's kinds and link kinds are read from the data, not listed in the Mapping.
 */
const collides = (
  others: readonly { key: string }[],
  key: string,
  shownAs: string,
  shownOf: (key: string) => string,
): boolean => others.some((other) => other.key !== key && shownOf(other.key) === shownAs);

/**
 * Show a kind under a new name; a blank or the files' own name clears the rename. A name another
 * kind is shown under is refused: the Mapping comes back as it was.
 */
export const renameKind = (mapping: Mapping, kind: string, name: string, view: MappingView): Mapping => {
  const rename = renameTo(kind, name);
  const shownOf = (key: string) => kindReadingOf(mapping, key)?.rename ?? (key || VIEW_WORDS.unnamedKind);
  if (collides(view.kinds, kind, rename ?? (kind || VIEW_WORDS.unnamedKind), shownOf)) return mapping;
  return withKind(mapping, kind, (reading) => (rename === undefined ? without(reading, "rename") : { ...reading, rename }));
};

/**
 * Show a relation under a new name; a blank or the files' own name clears the rename. A name
 * another relation is shown under is refused: the Mapping comes back as it was.
 */
export const renameRelation = (mapping: Mapping, relation: string, name: string, view: MappingView): Mapping => {
  const rename = renameTo(relation, name);
  const shownOf = (key: string) =>
    relationReadingOf(mapping, key)?.rename ?? (key || VIEW_WORDS.unnamedRelation);
  if (collides(view.relations, relation, rename ?? (relation || VIEW_WORDS.unnamedRelation), shownOf)) return mapping;
  return withRelation(mapping, relation, (reading) =>
    rename === undefined ? without(reading, "rename") : { ...reading, rename },
  );
};

/**
 * Whether a reading equal to a field's first guess can be dropped. Core reads a kind's Name and
 * Place from the Mapping's own label and place fields when no reading sets one, so only those
 * fall back to the guess; a Name or Place first guessed for another field stays written.
 */
const readsAsGuess = (mapping: Mapping, field: string, role: MappingFieldRole): boolean =>
  role === "name"
    ? field === mapping.fields.label
    : role === "place"
      ? field === (mapping.fields.position ?? "position")
      : true;

/**
 * Give one kind's field a role. `field` is the view's `name` or `shown`. A kind has one Name and
 * one Place: setting either moves the kind's previous one back to its first guess, or to Just
 * keep when its first guess is that same role. A Place with fill-ins (`center_world`, then
 * `center`) lists them as Places too; picking one of those makes it the only Place. A reading
 * equal to its field's first guess is dropped, so a role set back to where it started leaves no
 * reading.
 */
export const setFieldRole = (
  mapping: Mapping,
  view: MappingView,
  kind: string,
  field: string,
  role: MappingFieldRole,
): Mapping => {
  const fields = view.kinds.find((entry) => entry.key === kind)?.fields ?? [];
  const target = fields.find((entry) => entry.name === field) ?? fields.find((entry) => entry.shown === field);
  if (!target) return mapping;
  const set = kindReadingOf(mapping, kind)?.roles ?? {};
  // The Mapping's own readings win over the view, should the view be a step behind.
  const roleOf = (entry: ViewField): MappingFieldRole =>
    Object.hasOwn(set, entry.shown) ? set[entry.shown]! : entry.role;
  // A Place read from several fields lists each as a Place (#189): picking one after the first
  // makes it the kind's only Place.
  const alone = (role !== "name" && role !== "place") || fields.find((entry) => roleOf(entry) === role) === target;
  if (roleOf(target) === role && alone) return mapping;
  const guesses = new Map(fields.map((entry) => [entry.shown, entry.guess]));
  /** Where a demoted Name or Place goes: its first guess, unless that is a Name or Place too. */
  const demoted = (shown: string): MappingFieldRole => {
    const guess = guesses.get(shown);
    return guess && guess !== "name" && guess !== "place" ? guess : "keep";
  };
  return withKind(mapping, kind, (reading) => {
    const roles = { ...reading.roles };
    if (role === "name" || role === "place") {
      for (const other of fields) if (other !== target && roleOf(other) === role) roles[other.shown] = demoted(other.shown);
      // Also one the readings name that the view doesn't list.
      for (const other of Object.keys(roles)) if (other !== target.shown && roles[other] === role) roles[other] = "keep";
    }
    roles[target.shown] = role;
    for (const [name, value] of Object.entries(roles)) {
      if (value === guesses.get(name) && readsAsGuess(mapping, name, value)) delete roles[name];
    }
    return { ...reading, roles };
  });
};

/**
 * Cut a kind's `part^assembly` names at `^`, or keep them whole. With the view, a cut equal to
 * what the files suggest (`guessCut`) leaves no reading, so cutting off and on again gives back
 * the Mapping as it was.
 */
export const setCutAtCaret = (mapping: Mapping, kind: string, on: boolean, view?: MappingView): Mapping => {
  const guess = view?.kinds.find((entry) => entry.key === kind)?.guessCut;
  return withKind(mapping, kind, (reading) =>
    guess === on ? without(reading, "cutAtCaret") : { ...reading, cutAtCaret: on },
  );
};

const directed = (meaning: RelationCharacter | undefined): boolean =>
  meaning === "containment" || meaning === "dependency";

/** What a relation means now: its reading's meaning, else what the view shows. */
const meaningOf = (mapping: Mapping, relation: string, view: MappingView | undefined): RelationCharacter | undefined =>
  relationReadingOf(mapping, relation)?.meaning ?? view?.relations.find((entry) => entry.key === relation)?.meaning;

/**
 * Say what a relation means. Only contains and depends on have a direction to flip: leaving them
 * clears a flip. With the view:
 * - the meaning it already has changes nothing (a flip stays);
 * - the meaning the files suggest (`guess`) leaves no meaning and no flip, so a relation set to
 *   is like and back to contains reads as it did, never parent to child where the data read it
 *   child to parent.
 */
export const setMeaning = (
  mapping: Mapping,
  relation: string,
  meaning: RelationCharacter,
  view?: MappingView,
): Mapping => {
  if (meaningOf(mapping, relation, view) === meaning) return mapping;
  const guess = view?.relations.find((entry) => entry.key === relation)?.guess;
  return withRelation(mapping, relation, (reading) => {
    if (guess === meaning) return without(without(reading, "meaning"), "flipped");
    return directed(meaning) ? { ...reading, meaning } : { ...without(reading, "flipped"), meaning };
  });
};

/**
 * Read a contains or depends on relation the other way round; a second flip puts it back, with no
 * reading left. A relation that means links or is like has no direction: a flip on it writes
 * nothing and gives back the Mapping as it was. Its meaning is its reading's, else the view's;
 * without either, the flip is written and core ignores it on any other meaning.
 */
export const flipRelation = (mapping: Mapping, relation: string, view?: MappingView): Mapping => {
  const meaning = meaningOf(mapping, relation, view);
  if (meaning !== undefined && !directed(meaning)) return mapping;
  return withRelation(mapping, relation, (reading) =>
    reading.flipped ? without(reading, "flipped") : { ...reading, flipped: true },
  );
};
