import { GraphNodeSchema, PAINT_ATTRIBUTE_KEYS } from "@semantra/core";

import type { PredicateOp } from "./derivedQuery";

/**
 * The steps of an ordered field (spec "Ordered timeline"), pure: how a node's field is read
 * ({@link readField}), the thresholds a Timeline's Blocks stand at, the compare its hide queries make
 * ({@link compareValues}), and the step a value falls in. The Timeline
 * (`features/scene/sequence/orderedTimeline.ts`), the hide filter (`pipelineResolver.ts`) and the
 * `order` Grouping key's membership all read them from here, so a node's step Group is always the
 * Block whose hide filter first shows it.
 */

/**
 * More values than this are bucketed by quantile into this many Blocks, and dates step by the
 * coarsest calendar unit that fits (ruling 119(4)). The one cap: the palette's `order by` and the
 * planner's `timeline` step both take it.
 */
export const MAX_ORDER_STEPS = 12;

const asNumber = (value: string): number | null => {
  if (value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

/** Where a value sorts among the kinds: no value first, then numbers, then text. */
const rankOf = (value: string, number: number | null): number => (value.trim() === "" ? 0 : number === null ? 2 : 1);

/**
 * The one order for an ordered field's values: what the Timeline's thresholds sort by, what the
 * hide filter's ordered ops (`>`, `>=`, `<`, `<=`) compare with, and so what a step Group holds. No
 * value sorts first, then numbers (as numbers), then text (`localeCompare`), so a field mixing
 * numbers with text (`1, 2, 10, high`) grows step by step and each value has its own step.
 *
 * One pair of kinds meets on time instead: epoch milliseconds against a {@link writtenCut}, the
 * threshold of a field that mixes both forms of date (a vault's `created`). Any other text, a plain
 * date included, still sorts after every number.
 */
export const compareValues = (a: string, b: string): number => {
  const [x, y] = [asNumber(a), asNumber(b)];
  if (x !== null && y === null && isEpochMs(x) && WRITTEN_CUT.test(b)) return toSecond(x) - Date.parse(b);
  if (y !== null && x === null && isEpochMs(y) && WRITTEN_CUT.test(a)) return Date.parse(a) - toSecond(y);
  const [rankA, rankB] = [rankOf(a, x), rankOf(b, y)];
  if (rankA !== rankB) return rankA - rankB;
  return rankA === 1 ? x! - y! : a.localeCompare(b);
};

export type TimelineUnit = "year" | "month" | "week" | "day";

/**
 * A date as a vault writes one: `2026-03-17`, or with a time (`2026-03-17T09:12`, `... 08:00:00`,
 * a fraction, a `Z` or an offset). Frontmatter reaches the Scene as text (core's `ParsedNote.fields`
 * are strings), so there is no Date object to meet.
 */
const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The written calendar day (no time zone shift: the filter compares the text as written) as a UTC day number. */
const dayNumber = (value: string): number | null => {
  const match = DATE.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? ms / DAY_MS : null;
};

const isoDay = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** The unit holding `day`: a sortable key, its last day, and its label (`withYear` for a week). */
const unitOf = (unit: TimelineUnit, day: number) => {
  const date = new Date(day * DAY_MS);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const dayOfMonth = (d: Date) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  switch (unit) {
    case "year":
      return { key: year, start: day, end: Date.UTC(year, 11, 31) / DAY_MS, label: () => String(year) };
    case "month":
      return { key: year * 12 + month, start: day, end: Date.UTC(year, month + 1, 0) / DAY_MS, label: () => `${MONTHS[month]} ${year}` };
    case "week": {
      // Weeks start on Monday; day 0 (1970-01-01) was a Thursday. The second "% 7" keeps a day before 1970 (negative) in its own week.
      const start = day - (((day + 3) % 7) + 7) % 7;
      const startDate = new Date(start * DAY_MS);
      return {
        key: start,
        start,
        end: start + 6,
        label: (withYear: boolean) => `week of ${dayOfMonth(startDate)}${withYear ? ` ${startDate.getUTCFullYear()}` : ""}`,
      };
    }
    case "day":
      return { key: day, start: day, end: day, label: () => `${dayOfMonth(date)} ${year}` };
  }
};

/**
 * A written date's cut at the end of `day`: `<day>T23:59:59Z`, not `.999Z`. The hide filter's `>`
 * compares the text with `localeCompare`, where "." sorts before "Z", so a stamp written
 * `...23:59:59Z` or `...23:59:59.999Z` is never above it, and the next day's is.
 */
const writtenCut = (day: number): string => `${isoDay(day)}T23:59:59Z`;

/** The form {@link writtenCut} writes. */
const WRITTEN_CUT = /^\d{4}-\d{2}-\d{2}T23:59:59Z$/;

/** A moment without its fraction of a second, so the last millisecond of a day is not past the day's cut. */
const toSecond = (ms: number): number => Math.floor(ms / 1000) * 1000;

/**
 * Thresholds for values that are all dates: the finest of day, week, month and year whose occupied
 * units number at most `max`, each cut at the unit's end (`cut` writes the unit's last day as the
 * threshold the hide filter compares with).
 */
const dateThresholds = (days: number[], max: number, fixedUnit: TimelineUnit | undefined, cut: (day: number) => string) => {
  for (const unit of fixedUnit ? [fixedUnit] : (["day", "week", "month", "year"] as const)) {
    const units = new Map<number, ReturnType<typeof unitOf>>();
    for (const day of days) {
      const found = unitOf(unit, day);
      units.set(found.key, found);
    }
    if (!fixedUnit && units.size > max) continue;
    const ordered = [...units.entries()].sort((a, b) => a[0] - b[0]).map(([, found]) => found);
    // A week is named by its Monday, which can fall in the year before its values: the year shows when the Blocks span more than one.
    const years = new Set(ordered.map((found) => new Date((unit === "week" ? found.key : found.start) * DAY_MS).getUTCFullYear()));
    return {
      unit,
      values: ordered.map((found) => cut(found.end)),
      labels: ordered.map((found) => found.label(years.size > 1)),
    };
  }
  return null;
};

/**
 * Epoch timestamps read as dates. A vault gives `modified` as epoch milliseconds (core's
 * `vaultBundle.ts`), a number, so the date text rule above never meets it. The rule: a field is
 * time when every value is a whole number and every one is a moment from 2000 to 2100, read
 * either all as epoch milliseconds or all as epoch seconds. The range keeps counts, sizes and
 * years out: an integer field is only read as time when each of its values would be a date of
 * this century. The two readings cannot both fit, since the ranges are 1000 times apart.
 */
const EPOCH_FROM_MS = Date.UTC(2000, 0, 1);
const EPOCH_TO_MS = Date.UTC(2100, 0, 1);

const isEpochMs = (number: number): boolean => Number.isInteger(number) && number >= EPOCH_FROM_MS && number < EPOCH_TO_MS;

/** Milliseconds per unit of an epoch field (1 for milliseconds, 1000 for seconds), or null when the values are not one. */
const epochScale = (numbers: readonly (number | null)[]): number | null => {
  if (numbers.length === 0 || !numbers.every((number) => number !== null && Number.isInteger(number))) return null;
  return [1, 1000].find((scale) => numbers.every((number) => isEpochMs(number! * scale))) ?? null;
};

/** The distinct values a step can stand at, as the text the hide filter compares. */
const distinctValues = (raw: Iterable<unknown>): string[] => {
  const distinct = new Set<string>();
  for (const value of raw) {
    if (typeof value === "number" && Number.isFinite(value)) distinct.add(String(value));
    else if (typeof value === "string" && value.trim() !== "") distinct.add(value.trim());
    else if (typeof value === "boolean") distinct.add(String(value));
  }
  return [...distinct];
};

/**
 * The calendar day of each value when every value is a date, and how the end of a day is written as
 * a threshold; null when some value is not a date. A field is dates when its values are all written,
 * all epoch timestamps ({@link epochScale}), or written dates mixed with epoch milliseconds: a vault
 * gives a note's `created` from the file, unless the note writes its own. The mix takes the written
 * cut, which {@link compareValues} compares with both. An epoch's day is its UTC day.
 */
const readAsDates = (values: readonly string[]): { days: number[]; cut: (day: number) => string } | null => {
  if (values.length === 0) return null;
  const numbers = values.map(asNumber);
  const scale = epochScale(numbers);
  if (scale !== null) {
    // Cut at the unit's last millisecond (or second), a number, so the filter compares numbers with numbers.
    return {
      days: numbers.map((number) => Math.floor((number! * scale) / DAY_MS)),
      cut: (day) => String(((day + 1) * DAY_MS) / scale - 1),
    };
  }
  const days: number[] = [];
  for (const [index, value] of values.entries()) {
    const number = numbers[index];
    const day = number === null ? dayNumber(value) : isEpochMs(number) ? Math.floor(number / DAY_MS) : null;
    if (day === null) return null;
    days.push(day);
  }
  return { days, cut: writtenCut };
};

export type OrderFieldKind = "date" | "number" | "other";

/**
 * What kind of values an ordered field holds, by the same rules as {@link timelineThresholds}:
 * `"date"` when every value is a date ({@link readAsDates}), `"number"` when every value is a finite
 * number (or numeric text), else `"other"`.
 */
export const orderFieldKind = (raw: Iterable<unknown>): OrderFieldKind => {
  const values = distinctValues(raw);
  if (values.length === 0) return "other";
  if (readAsDates(values)) return "date";
  return values.every((value) => asNumber(value) !== null) ? "number" : "other";
};

/**
 * The Block thresholds: the distinct values, in the order the hide filter compares them
 * ({@link compareValues}), bucketed to `max` by quantile. When every value is a date
 * ({@link readAsDates}), they are instead the ends of calendar units (see {@link dateThresholds}), with
 * `labels` that read like dates and the `unit` used. A `fixedUnit` is that unit whatever the count.
 */
export const timelineThresholds = (
  raw: Iterable<unknown>,
  max: number = MAX_ORDER_STEPS,
  fixedUnit?: TimelineUnit
): { values: string[]; bucketed: boolean; labels?: string[]; unit?: TimelineUnit } => {
  const values = distinctValues(raw);
  const dates = readAsDates(values);
  const dated = dates && dateThresholds(dates.days, max, fixedUnit, dates.cut);
  if (dated) return { ...dated, bucketed: false };
  values.sort(compareValues);
  if (values.length <= max) return { values, bucketed: false };
  const picked: string[] = [];
  for (let index = 1; index <= max; index++) {
    picked.push(values[Math.ceil((index * values.length) / max) - 1]);
  }
  return { values: [...new Set(picked)], bucketed: true };
};

/** `degree`/`neighbors`/`neighborCount` read the maintained `edgeCount` attribute. */
export const isDegreeAttr = (attr: string): boolean =>
  attr === "degree" || attr === "neighbors" || attr === "neighborCount";

/**
 * Attributes of the brain's own node schema. A predicate on one of these reads the TOP
 * LEVEL ONLY, never `properties`, so (a) a connector property can never stand in for a
 * node's kind, label or source, and (b) the predicate's cached result never depends on
 * property edits (see `getFilterAttrs`). Composed from existing lists, not a new one:
 * the canonical node fields (core `GraphNodeSchema`: id, label, type, tags, properties),
 * core's paint keys (`PAINT_ATTRIBUTE_KEYS`: active, isActive, isDimmed, ...), plus the
 * scene bookkeeping written onto brain nodes (`sourceId` by the graph store's ingest,
 * `isCollapsed` by collapse, `edgeCount` read for degree).
 */
export const BRAIN_SCHEMA_ATTRS: ReadonlySet<string> = new Set([
  ...Object.keys(GraphNodeSchema.shape),
  ...PAINT_ATTRIBUTE_KEYS,
  "sourceId",
  "isCollapsed",
  "edgeCount",
]);

/**
 * Non-scalar values: a nested object has no scalar to compare, so it behaves exactly
 * like a missing value (never `=`/`~`/ordered, always `!=`) instead of matching the
 * text "[object Object]". Arrays keep the comma-joined text `String()` gives them,
 * which is how top-level `tags` has always compared; per-element matching is a
 * deliberate follow-up, not a silent change here.
 */
const comparableValue = (value: unknown): unknown =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? undefined : value;

/**
 * The value a `[attr op value]` predicate compares against.
 *
 * Name-clash rule: a TOP-LEVEL node attribute always wins. Brain-schema attributes
 * (`BRAIN_SCHEMA_ATTRS`) are read from the top level only. Any other name falls back to
 * the node's `properties` bag only when the node has no top-level attribute of that
 * name (it is `undefined`), so connector data such as Graphify's `community_name`,
 * `community` or `source_file`, or Wikidata's `wikidataId`, is queryable without ever
 * changing what an existing predicate (`label`, `type`, `sourceId`, ...) reads.
 */
const predicateValue = (attrs: Readonly<Record<string, unknown>>, attr: string): unknown => {
  const topLevel = attrs[attr];
  if (topLevel !== undefined || BRAIN_SCHEMA_ATTRS.has(attr)) return comparableValue(topLevel);
  const properties = attrs.properties;
  return typeof properties === "object" && properties !== null
    ? comparableValue((properties as Record<string, unknown>)[attr])
    : undefined;
};

/**
 * A node's value for a field, the one way the hide filter (`pipelineResolver.ts`), an ordered
 * Timeline's steps (`orderByField.ts`, the planner's `timeline` step) and the `order` key's Groups
 * read it: `degree` is the maintained `edgeCount`, then the name-clash rule of `predicateValue`. So
 * a vault note's `properties.type` (`Meeting Note`) never orders a step whose filter reads the top
 * level `type` (`meeting_note`).
 */
export const readField = (attrs: Readonly<Record<string, unknown>>, field: string): unknown =>
  predicateValue(attrs, isDegreeAttr(field) ? "edgeCount" : field);

/**
 * The hide filter's compare (`[attr op value]`): `=`, `!=` and `~` on the text, an ordered op by
 * {@link compareValues}.
 */
export const comparePredicate = (raw: unknown, op: PredicateOp, value: string): boolean => {
  const a = String(raw ?? "");
  if (op === "=") return a === value;
  if (op === "!=") return a !== value;
  if (op === "~") return a.toLowerCase().includes(value.toLowerCase());
  const d = compareValues(a, value);
  if (op === ">") return d > 0;
  if (op === ">=") return d >= 0;
  if (op === "<") return d < 0;
  return d <= 0;
};

/**
 * The step whose hide filter (`value > threshold`) first leaves `raw` showing: the first
 * threshold the value does not exceed. -1 when it exceeds them all (no Block shows it).
 */
export const stepIndexOf = (thresholds: readonly string[], raw: unknown): number =>
  thresholds.findIndex((threshold) => !comparePredicate(raw, ">", threshold));

/** What a step reads as: its date label, else "<field> up to <value>" (bucketed) or "<field> <value>". */
export const stepLabel = (
  spec: { orderBy: string; labels?: readonly string[]; bucketed?: boolean },
  value: string,
  index: number
): string => spec.labels?.[index] ?? `${spec.orderBy} ${spec.bucketed ? "up to " : ""}${value}`;
