import { MEANING_WORDS, VIEW_WORDS, type MappingView, type ViewField, type ViewKind, type ViewRelation } from "./mappingView";

/**
 * The Mapping panel's sentences (#144): five fixed templates filled from the view, each chip one
 * correction. Every template is one message with named slots, and list slots are joined the way
 * the language lists things (`Intl.ListFormat`), so a translation replaces messages and may
 * reorder the slots, and the code never glues sentence fragments together.
 *
 * A chip's `slot` names the edit it makes: `rename|<kind>`, `name|<kind>`, `cut|<kind>`,
 * `place|<kind>`, `group|<kind>|<field>`, `addgroup|<kind>`, `renamerel|<relation>`,
 * `meaning|<relation>`; `changed` marks one a correction changed.
 */

export type Segment =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "chip"; slot: string; text: string; changed: boolean };

export interface SentenceTemplates {
  kindFrom: string;
  kindFromMatched: string;
  called: string;
  calledCut: string;
  calledPlaced: string;
  calledCutPlaced: string;
  /** A kind placed before a correction and no longer; `{place}` places it again. */
  calledUnplaced: string;
  calledCutUnplaced: string;
  groupedBy: string;
  groupedByNothing: string;
  relation: string;
  leftOut: string;
  /** One of `{sources}`: a collection and its file. */
  source: string;
  /** One of `{pairs}`: two kinds, what the relation means, and how many links. */
  pair: string;
}

/** The five templates, one message each, with named slots. */
export const SENTENCES: SentenceTemplates = {
  kindFrom: "{count} {kind} come from {sources}.",
  kindFromMatched: "{count} {kind} come from {sources}, matched on their {idField}.",
  called: "Each is called by its {name}.",
  calledCut: "Each is called by its {name}, {cut}.",
  calledPlaced: "Each is called by its {name} and sits at its {place}.",
  calledCutPlaced: "Each is called by its {name}, {cut}, and sits at its {place}.",
  calledUnplaced: "Each is called by its {name} and has no place. {place}",
  calledCutUnplaced: "Each is called by its {name}, {cut}, and has no place. {place}",
  groupedBy: "Group them by {groups} {add}",
  groupedByNothing: "Group them by nothing yet {add}",
  relation: "{relation}: {pairs}. From {via}.",
  leftOut: "Left out: {fields}, lists of lists.",
  source: "{key} in {file}",
  pair: "{from} {meaning} {to} {count}",
};

/** The words the sentences fill slots with: chip texts, and a match on keys. */
export const SLOT_WORDS = {
  cut: "cut at ^",
  whole: "whole",
  /** The Name chip of a kind called by its id. */
  noName: "id",
  /** The Place chip of a kind no longer placed, to place it again. */
  addPlace: "+ place",
  addGroup: "+ field",
  /** `{idField}` when the sources are matched on their keys. */
  keys: "keys",
} as const;

const text = (value: string): Segment => ({ type: "text", text: value });
const code = (value: string): Segment => ({ type: "code", text: value });
const chip = (slot: string, value: string, changed: boolean): Segment => ({ type: "chip", slot, text: value, changed });

/** Neighbouring text joined, empty text dropped. */
const normalized = (segments: Iterable<Segment>): Segment[] => {
  const out: Segment[] = [];
  for (const segment of segments) {
    if (segment.type !== "text") {
      out.push({ ...segment });
      continue;
    }
    if (segment.text === "") continue;
    const last = out.at(-1);
    if (last?.type === "text") out[out.length - 1] = text(last.text + segment.text);
    else out.push(text(segment.text));
  }
  return out;
};

const listFormat = new Intl.ListFormat("en", { type: "conjunction" });

/** Items joined the way English lists them ("a, b, and c"), each item one or more segments. */
export const joinList = (items: readonly (readonly Segment[])[]): Segment[] => {
  const marks = items.map((_, index) => `\u0000${index}\u0000`);
  return normalized(
    listFormat
      .formatToParts(marks)
      .flatMap((part) => (part.type === "element" ? [...(items[marks.indexOf(part.value)] ?? [])] : [text(part.value)])),
  );
};

/** Fill one template: text around the slots, each slot a segment (or several, for a list). */
export const fillSentence = (template: string, slots: Readonly<Record<string, Segment | readonly Segment[]>>): Segment[] => {
  const parts: Segment[] = [];
  let at = 0;
  for (const match of template.matchAll(/\{(\w+)\}/g)) {
    parts.push(text(template.slice(at, match.index)));
    const name = match[1]!;
    const value = Object.hasOwn(slots, name) ? slots[name] : undefined;
    if (value === undefined) parts.push(text(match[0]));
    else if (Array.isArray(value)) parts.push(...(value as readonly Segment[]));
    else parts.push(value as Segment);
    at = match.index + match[0].length;
  }
  parts.push(text(template.slice(at)));
  return normalized(parts);
};

/** A field as a chip reads it: `fastener_predicted_label` as "fastener predicted label". */
const spoken = (field: string): string => field.replace(/_/g, " ");

const formatCount = (count: number): string => count.toLocaleString("en-US");

const withRole = (kind: ViewKind, role: ViewField["role"], initial = false): ViewField | undefined =>
  kind.fields.find((field) => (initial ? field.initialRole : field.role) === role);

/** The sentences for one kind, in order: where it comes from, what it's called, what it's grouped by. */
export const kindSentences = (
  _view: MappingView,
  kind: ViewKind,
  templates: SentenceTemplates = SENTENCES,
): Segment[][] => {
  const { key } = kind;
  const sources = joinList(
    kind.sources.map((source) => fillSentence(templates.source, { key: code(source.key), file: text(source.file) })),
  );
  const count = text(formatCount(kind.count));
  const kindChip = chip(`rename|${key}`, kind.name, kind.renamed);
  const from =
    kind.sources.length > 1
      ? fillSentence(templates.kindFromMatched, {
          count,
          kind: kindChip,
          sources,
          idField: kind.matchedOn === null ? text(SLOT_WORDS.keys) : code(kind.matchedOn),
        })
      : fillSentence(templates.kindFrom, { count, kind: kindChip, sources });

  const name = withRole(kind, "name");
  const place = withRole(kind, "place");
  const placedBefore = withRole(kind, "place", true);
  const nameChip = chip(
    `name|${key}`,
    name ? spoken(name.shown) : SLOT_WORDS.noName,
    name?.shown !== withRole(kind, "name", true)?.shown,
  );
  // A cut chip that came with a new Name is that Name's change, marked on the Name chip.
  const cutChip =
    kind.cut === null
      ? null
      : chip(
          `cut|${key}`,
          kind.cut ? SLOT_WORDS.cut : SLOT_WORDS.whole,
          kind.initialCut !== null && kind.cut !== kind.initialCut,
        );
  const placeChip = place
    ? chip(`place|${key}`, spoken(place.shown), place.shown !== placedBefore?.shown)
    : // A kind placed before a correction keeps a Place chip, to place it again.
      placedBefore
      ? chip(`place|${key}`, SLOT_WORDS.addPlace, true)
      : null;
  const [withCut, withoutCut] = !placeChip
    ? [templates.calledCut, templates.called]
    : place
      ? [templates.calledCutPlaced, templates.calledPlaced]
      : [templates.calledCutUnplaced, templates.calledUnplaced];
  const called = fillSentence(cutChip ? withCut : withoutCut, {
    name: nameChip,
    ...(cutChip ? { cut: cutChip } : {}),
    ...(placeChip ? { place: placeChip } : {}),
  });

  const groups = kind.fields
    .filter((field) => field.role === "group")
    .map((field) => [chip(`group|${key}|${field.name}`, spoken(field.shown), field.initialRole !== "group")]);
  const add = chip(`addgroup|${key}`, SLOT_WORDS.addGroup, false);
  const grouped =
    groups.length > 0
      ? fillSentence(templates.groupedBy, { groups: joinList(groups), add })
      : fillSentence(templates.groupedByNothing, { add });

  return [from, called, grouped];
};

/** One relation: its name, its first two kind pairs with what it means, and where it was read from. */
export const relationSentence = (
  view: MappingView,
  relation: ViewRelation,
  templates: SentenceTemplates = SENTENCES,
): Segment[] => {
  const kindName = (key: string) => view.kinds.find((kind) => kind.key === key)?.name ?? (key || VIEW_WORDS.unnamedKind);
  const changed = relation.meaning !== relation.initialMeaning || relation.flipped !== relation.initialFlipped;
  const pairs = joinList(
    relation.pairs.slice(0, 2).map((pair) =>
      fillSentence(templates.pair, {
        from: text(kindName(pair.from)),
        meaning: chip(`meaning|${relation.key}`, MEANING_WORDS[relation.meaning], changed),
        to: text(kindName(pair.to)),
        count: text(formatCount(pair.count)),
      }),
    ),
  );
  return fillSentence(templates.relation, {
    relation: chip(`renamerel|${relation.key}`, relation.name, relation.renamed),
    pairs,
    via: text(relation.via),
  });
};

/** The fields left out because they hold lists of lists; `null` when none were. */
export const leftOutSentence = (view: MappingView, templates: SentenceTemplates = SENTENCES): Segment[] | null =>
  view.leftOut.length === 0
    ? null
    : fillSentence(templates.leftOut, { fields: joinList(view.leftOut.map((field) => [code(field)])) });

/** What a chip's slot edits, found in the view. */
export type SlotTarget =
  | { edit: "rename" | "name" | "cut" | "place" | "addgroup"; kind: ViewKind }
  | { edit: "group"; kind: ViewKind; field: ViewField }
  | { edit: "renamerel" | "meaning"; relation: ViewRelation };

/**
 * The kind, field or relation a chip's slot names. The slot is matched against the ids the
 * sentences build, never taken apart, so a kind or field with `|` in its name still resolves.
 * Null when the view no longer has it.
 */
export const readSlot = (view: MappingView, slot: string): SlotTarget | null => {
  for (const kind of view.kinds) {
    for (const edit of ["rename", "name", "cut", "place", "addgroup"] as const) {
      if (slot === `${edit}|${kind.key}`) return { edit, kind };
    }
    for (const field of kind.fields) {
      if (slot === `group|${kind.key}|${field.name}`) return { edit: "group", kind, field };
    }
  }
  for (const relation of view.relations) {
    for (const edit of ["renamerel", "meaning"] as const) {
      if (slot === `${edit}|${relation.key}`) return { edit, relation };
    }
  }
  return null;
};
