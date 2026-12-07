import { isPid, isQid } from "./ids";

import type { RemoteOperation } from "@/entities/query/model/remoteQuery";


const qid = (id: string) => {
  if (!isQid(id)) throw new Error(`Invalid Wikidata entity id: ${id}`);
  return id;
};
const pid = (id: string) => {
  if (!isPid(id)) throw new Error(`Invalid Wikidata property id: ${id}`);
  return id;
};
const limit = (value: number) => Math.max(1, Math.min(200, Math.floor(value)));

export const compileWikidataMatch = (operation: Extract<RemoteOperation, { kind: "match" }>): string => {
  const filters = operation.predicates.map((predicate, index) => {
    const property = pid(predicate.property.id);
    if (predicate.kind === "entity") return `?item wdt:${property} wd:${qid(predicate.value.id)} .`;
    const date = `?date${index}`;
    return `?item wdt:${property} ${date} . FILTER(YEAR(${date}) ${predicate.op} ${predicate.value})`;
  }).join("\n  ");
  return `SELECT ?item ?itemLabel WHERE {\n  ?item wdt:P31 wd:${qid(operation.type.id)} .\n  ${filters}\n  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul" . }\n}\nLIMIT ${limit(operation.limit)}`;
};

export const compileWikidataExpand = (operation: Extract<RemoteOperation, { kind: "expand" }>): string => {
  const property = pid(operation.property.id);
  const anchor = qid(operation.anchor.id);
  const pattern =
    operation.direction === "in" ? `?item wdt:${property} wd:${anchor} .` : `wd:${anchor} wdt:${property} ?item .`;
  // T7fix: LIMIT must bound the anchor/property enumeration BEFORE the P31
  // fan-out, not the outer solution set — otherwise an item with N P31 values
  // consumes N of the limit's slots, so `LIMIT 80` returns far fewer than 80
  // distinct entities once multi-P31 items appear. It uses a nested
  // sub-select shape: the enumeration is nested in an inner
  // `SELECT ?item WHERE { ... } LIMIT n`, while the OPTIONAL P31 projection
  // and label SERVICE live only in the OUTER block, after the limited set of
  // items is already fixed. The auto label service still resolves
  // `?itemInstanceLabel` from the bound `?itemInstance` by naming convention,
  // no explicit rdfs:label triple needed. Multi-valued P31 still fans out into
  // multiple rows per item, but now per already-limited item, not pre-limit;
  // buildExpandPayload accumulates them the same way buildPayloadFromRows
  // already does for neighborInstanceLabel.
  return `SELECT ?item ?itemLabel ?itemInstanceLabel WHERE {\n  {\n    SELECT ?item WHERE {\n      ${pattern}\n    }\n    LIMIT ${limit(operation.limit)}\n  }\n  OPTIONAL { ?item wdt:P31 ?itemInstance . }\n  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul" . }\n}`;
};
