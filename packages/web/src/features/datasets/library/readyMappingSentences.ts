import type { BlueprintSummary, FileShape, Mapping, MappingFieldRole, ReadyMapping } from "@semantra/core";

import { LIBRARY_SENTENCES } from "./libraryCopy";

import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { fillSentence, joinList, SENTENCES, SLOT_WORDS, type Segment } from "@/features/datasets/mapping/mappingSentences";
import { MEANING_WORDS, VIEW_WORDS } from "@/features/datasets/mapping/mappingView";

/**
 * A Ready mapping as sentences, with nothing loaded (#195): the Connector library reads them out
 * for a Connector that reads files and for each of Your mappings. They say what the Mapping panel's
 * sentences say of a Dataset (where each kind comes from, what it is called and placed by, what it
 * is grouped by, what each relation means), without the counts and file names only a Dataset has.
 * Pure, and read only: a chip here is a value, not a correction.
 */

export interface ReadyMappingSentences {
  /** What each file must have, in the Mapping's order. `label` is empty when it reads one file. */
  files: { label: string; fits: Segment[] }[];
  /** Each kind's lines. One node-link file has one entry for every kind, named as such. */
  kinds: { name: string; lines: Segment[][] }[];
  /** One sentence per relation of its Blueprint summary; none when it keeps no summary. */
  relations: { key: string; sentence: Segment[] }[];
}

const text = (value: string): Segment => ({ type: "text", text: value });
const code = (value: string): Segment => ({ type: "code", text: value });
/** A value the Mapping panel shows as a chip; here it corrects nothing. */
const value = (word: string): Segment => ({ type: "chip", slot: "", text: word, changed: false });
/** A field as a chip reads it: `source_file` as "source file". */
const field = (name: string): Segment => value(name.replace(/_/g, " "));

const fileFits = (shape: FileShape): Segment[] =>
  fillSentence(LIBRARY_SENTENCES.fileFits, {
    parts: joinList(
      shape.keys.map((key) => {
        const fields = shape.fields?.[key] ?? [];
        return fields.length > 0
          ? fillSentence(LIBRARY_SENTENCES.collectionWith, {
              key: code(key),
              fields: joinList(fields.map((name) => [code(name)])),
            })
          : fillSentence(LIBRARY_SENTENCES.collection, { key: code(key) });
      }),
    ),
  });

type Roles = Readonly<Record<string, MappingFieldRole>>;

const fieldsWith = (roles: Roles, role: MappingFieldRole): string[] =>
  Object.keys(roles).filter((name) => roles[name] === role);

const unique = (fields: readonly string[]): string[] => [...new Set(fields)];

/** "Each is called by its name, cut at ^, and sits at its centre": the Mapping panel's own templates. */
const calledLine = (name: string | null, cut: boolean, place: string | null): Segment[] => {
  const template = place
    ? cut
      ? SENTENCES.calledCutPlaced
      : SENTENCES.calledPlaced
    : cut
      ? SENTENCES.calledCut
      : SENTENCES.called;
  return fillSentence(template, {
    name: name ? field(name) : value(SLOT_WORDS.noName),
    cut: value(SLOT_WORDS.cut),
    ...(place ? { place: field(place) } : {}),
  });
};

const groupedLine = (groups: readonly string[], paths: readonly string[]): Segment[] | null => {
  const groupList = joinList(groups.map((name) => [field(name)]));
  const pathList = joinList(paths.map((name) => [field(name)]));
  if (groups.length > 0 && paths.length > 0) {
    return fillSentence(LIBRARY_SENTENCES.groupedByPath, { groups: groupList, path: pathList });
  }
  if (groups.length > 0) return fillSentence(LIBRARY_SENTENCES.groupedBy, { groups: groupList });
  return paths.length > 0 ? fillSentence(LIBRARY_SENTENCES.groupedByPathOnly, { path: pathList }) : null;
};

const present = (lines: readonly (Segment[] | null)[]): Segment[][] =>
  lines.filter((line): line is Segment[] => line !== null);

/** One node-link file: every kind comes from its nodes, told apart by the kind field, if any. */
const nodeLinkKinds = (mapping: Mapping, shape: readonly FileShape[]): ReadyMappingSentences["kinds"] => {
  const { fields, readings } = mapping;
  const nodesKey = shape[0]?.keys[0] ?? "nodes";
  const roles = readings.kinds.map((reading) => reading.roles);
  const named = unique(roles.flatMap((kindRoles) => fieldsWith(kindRoles, "name")));
  const placed = unique(roles.flatMap((kindRoles) => fieldsWith(kindRoles, "place")));
  const groups = unique(roles.flatMap((kindRoles) => fieldsWith(kindRoles, "group")));
  const paths = unique(roles.flatMap((kindRoles) => fieldsWith(kindRoles, "path")));
  const from =
    fields.kind === null
      ? fillSentence(LIBRARY_SENTENCES.nodesFrom, { key: code(nodesKey) })
      : fillSentence(LIBRARY_SENTENCES.nodesFromSplit, { key: code(nodesKey), field: code(fields.kind) });
  return [
    {
      name: LIBRARY_SENTENCES.everyKind,
      lines: present([
        from,
        calledLine(named[0] ?? fields.label, fields.assembly !== null, placed[0] ?? fields.position),
        groupedLine(groups.length > 0 ? groups : fields.cluster ? [fields.cluster] : [], paths),
      ]),
    },
  ];
};

/**
 * Kinds read from collections: where each comes from, and what its own readings say of it. What
 * every kind is called, placed and grouped by when no reading says (the Mapping's fields, which
 * hold for the whole graph) is said once, after them.
 */
const collectionKinds = (mapping: Mapping): ReadyMappingSentences["kinds"] => {
  const { fields } = mapping;
  const kinds = mapping.kinds.map((kind) => {
    const reading = mapping.readings.kinds.find((candidate) => candidate.kind === kind.name);
    const roles = reading?.roles ?? {};
    const sources = joinList(
      kind.collections.map((collection) =>
        mapping.fileCount > 1
          ? fillSentence(LIBRARY_SENTENCES.sourceInFile, { key: code(collection.key), file: text(String(collection.file + 1)) })
          : fillSentence(LIBRARY_SENTENCES.source, { key: code(collection.key) }),
      ),
    );
    const matchedOn = kind.collections.flatMap((collection) => (collection.id.from === "field" ? [collection.id.field] : []))[0];
    const from =
      kind.collections.length > 1
        ? fillSentence(LIBRARY_SENTENCES.kindFromMatched, {
            sources,
            idField: matchedOn ? code(matchedOn) : text(SLOT_WORDS.keys),
          })
        : fillSentence(LIBRARY_SENTENCES.kindFrom, { sources });
    const name = fieldsWith(roles, "name")[0];
    const place = fieldsWith(roles, "place")[0];
    const own = name !== undefined || place !== undefined || reading?.cutAtCaret !== undefined;
    return {
      name: reading?.rename ?? (kind.name || VIEW_WORDS.unnamedKind),
      lines: present([
        from,
        own
          ? calledLine(name ?? fields.label, reading?.cutAtCaret ?? fields.assembly !== null, place ?? fields.position)
          : null,
        groupedLine(fieldsWith(roles, "group"), fieldsWith(roles, "path")),
      ]),
    };
  });
  return [
    ...kinds,
    {
      name: LIBRARY_SENTENCES.everyKind,
      lines: present([
        calledLine(fields.label, fields.assembly !== null, fields.position),
        groupedLine(fields.cluster ? [fields.cluster] : [], []),
      ]),
    },
  ];
};

/** How many kind pairs a relation's sentence names before it says how many more there are. */
const PAIRS_SAID = 2;

const relationSentences = (summary: BlueprintSummary | undefined): ReadyMappingSentences["relations"] =>
  (summary?.relations ?? []).map((relation) => {
    const kindName = (name: string) => name || VIEW_WORDS.unnamedKind;
    const pairs = joinList(
      relation.pairs.slice(0, PAIRS_SAID).map((pair) => {
        // "Contains" is said of the parent: when the links run from child to parent, the ends swap.
        const [from, to] =
          relation.character === "containment" && relation.parentEnd === "target" ? [pair.to, pair.from] : [pair.from, pair.to];
        return fillSentence(LIBRARY_SENTENCES.pair, {
          from: text(kindName(from)),
          meaning: value(MEANING_WORDS[relation.character]),
          to: text(kindName(to)),
        });
      }),
    );
    const more = relation.pairs.length - PAIRS_SAID;
    const name = value(relation.name || VIEW_WORDS.unnamedRelation);
    return {
      key: relation.name,
      sentence:
        more > 0
          ? fillSentence(LIBRARY_SENTENCES.relationMore, { relation: name, pairs, count: text(more.toLocaleString("en-US")) })
          : fillSentence(LIBRARY_SENTENCES.relation, { relation: name, pairs }),
    };
  });

export const readyMappingSentences = (ready: ReadyMapping): ReadyMappingSentences => ({
  files: ready.shape.map((shape, index) => ({
    label:
      ready.shape.length > 1
        ? fillMessage(LIBRARY_SENTENCES.fileOf, { index: index + 1, count: ready.shape.length })
        : "",
    fits: fileFits(shape),
  })),
  kinds: ready.mapping.kinds.length === 0 ? nodeLinkKinds(ready.mapping, ready.shape) : collectionKinds(ready.mapping),
  relations: relationSentences(ready.summary),
});
