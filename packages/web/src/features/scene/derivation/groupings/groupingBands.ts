import type { BandMethod, GroupTone } from "@/entities/query/model/grouping";

/**
 * Bands (#211, CONTEXT.md "Band"): a number split into 2 to 10 ranges, each a Group with its own
 * colour. Pure: the same values and plan give the same Bands, labels and tones in any order.
 *
 * - Equal width (the default) splits the values' own minimum to maximum into equal parts. A
 *   value on an edge between two Bands
 *   belongs to the upper one; the top of the range belongs to the last Band.
 * - Equal counts cuts where about as many values fall in each Band, for a skewed number. Equal
 *   values always share a Band, so a Band can come out empty (and then makes no Group).
 * - A whole number's Bands (every value whole, a count or a year) are named by the whole values in
 *   them: "0 to 5", "6 to 10" (#216 review; the #210 prototype's question 16).
 * - Any other Band is named by its range, short where it can be, with as many decimals as the
 *   narrowest Band needs so that no two neighbouring Bands share a name.
 */

export interface BandPlan {
  count: number;
  method: BandMethod;
}

export interface Band {
  index: number;
  /** Where the Band starts and ends. */
  lo: number;
  hi: number;
  label: string;
  /** Its place on the key's colour ramp. */
  tone: GroupTone;
}

export interface BandSplit {
  bands: Band[];
  /** The Band a value falls in, by index; -1 when there are no Bands (no values and no fixed range). */
  bandOf: (value: number) => number;
}

/** A value within this much of an edge counts as on it: `0.3 / 0.1` is 2.9999999999999996. */
const EDGE_SLACK = 1e-9;

/**
 * A number as a Band's name reads it: short (four significant digits, at most three decimals), or,
 * given `decimals`, every whole digit and at most that many decimals.
 */
const numberText = (value: number, decimals?: number): string =>
  decimals === undefined
    ? Number(value.toPrecision(4)).toLocaleString("en-US", { maximumFractionDigits: 3 })
    : value.toLocaleString("en-US", { maximumFractionDigits: decimals });

/** The most decimals a name ever takes. */
const MAX_DECIMALS = 20;

/**
 * How many decimals the edges of one split need so that every two neighbouring edges read apart:
 * none given (undefined) when the short form already does, else the fewest that do, from the
 * narrowest Band's width up. Edges are in order; two equal edges (an empty Band) are one value.
 */
const edgeDecimals = (edges: readonly number[]): number | undefined => {
  const apart = (decimals?: number) =>
    edges.every(
      (edge, index) =>
        index === 0 || edge === edges[index - 1] || numberText(edge, decimals) !== numberText(edges[index - 1]!, decimals)
    );
  if (apart()) return undefined;
  const widths = edges.slice(1).map((edge, index) => edge - edges[index]!).filter((width) => width > 0);
  let decimals = Math.max(0, Math.floor(-Math.log10(Math.min(...widths))));
  while (decimals < MAX_DECIMALS && !apart(decimals)) decimals += 1;
  return Math.min(decimals, MAX_DECIMALS);
};

/**
 * "12 to 40", or the one value when a Band has no width. `decimals` is a split's own
 * (`edgeDecimals`); absent, the range reads short.
 */
export const bandRangeLabel = (lo: number, hi: number, decimals?: number): string => {
  const [from, to] = [numberText(lo, decimals), numberText(hi, decimals)];
  return from === to ? from : `${from} to ${to}`;
};

/**
 * Equal-count Bands: each distinct value, lowest first, goes in the Band its rank calls for (how
 * many values lie below it, of all of them), so ties never split and a heavy tie leaves the Bands
 * it would have filled empty. A Band starts at its lowest value (the range's start for the first)
 * and ends where the next one starts (the range's end for the last).
 */
const equalCountSplit = (
  sorted: readonly number[],
  count: number,
  lo: number,
  hi: number,
): { edges: number[]; bandOfValue: Map<number, number> } => {
  const bandOfValue = new Map<number, number>();
  const firstOf: (number | undefined)[] = Array.from({ length: count }, () => undefined);
  for (let at = 0; at < sorted.length; at += 1) {
    const value = sorted[at]!;
    if (bandOfValue.has(value)) continue;
    const band = Math.min(count - 1, Math.floor((at * count) / sorted.length));
    bandOfValue.set(value, band);
    firstOf[band] ??= value;
  }
  // An empty Band starts where the next occupied one does, so it has no width.
  const edges = new Array<number>(count + 1);
  edges[count] = hi;
  for (let band = count - 1; band >= 0; band -= 1) edges[band] = band === 0 ? lo : (firstOf[band] ?? edges[band + 1]!);
  return { edges, bandOfValue };
};

export const splitIntoBands = (values: readonly number[], plan: BandPlan): BandSplit => {
  const finite = values.filter((value) => Number.isFinite(value));
  const sorted = [...finite].sort((a, b) => a - b);
  if (sorted.length === 0) return { bands: [], bandOf: () => -1 };
  const lo = sorted[0]!;
  const hi = sorted[sorted.length - 1]!;
  const span = hi - lo;
  const toneAt = (from: number, to: number): GroupTone => ({
    ramp: "one-hue",
    at: span > 0 ? Math.min(1, Math.max(0, ((from + to) / 2 - lo) / span)) : 0.5,
  });

  // Every value the same: one Band, named by the value.
  if (!(span > 0)) {
    return {
      bands: [{ index: 0, lo, hi, label: bandRangeLabel(lo, hi), tone: toneAt(lo, hi) }],
      bandOf: () => 0,
    };
  }

  const count = Math.max(1, Math.floor(plan.count));
  const byCounts = plan.method === "equal-counts" ? equalCountSplit(sorted, count, lo, hi) : null;
  const edges =
    byCounts?.edges ??
    Array.from({ length: count + 1 }, (_, index) => (index === count ? hi : lo + (span * index) / count));
  const width = span / count;
  const bandOf = byCounts
    ? // A value that is none of the split's own lies in the last Band starting at or below it.
      (value: number) => {
        const own = byCounts.bandOfValue.get(value);
        if (own !== undefined) return own;
        let index = 0;
        while (index + 1 < count && edges[index + 1]! <= value) index += 1;
        return index;
      }
    : (value: number) => Math.min(count - 1, Math.max(0, Math.floor((value - lo) / width + EDGE_SLACK)));

  // A whole number (a count, a year) names each Band by the whole values in it ("6 to 10"), never
  // by fractional edges no value can have. Anything else, by its range, with one precision for
  // the whole split, enough that neighbouring Bands never share a name.
  const whole = isWholeSplit(sorted, lo, hi);
  const decimals = whole ? undefined : edgeDecimals(edges);
  const bands: Band[] = Array.from({ length: count }, (_, index) => {
    const from = edges[index]!;
    const to = edges[index + 1]!;
    const inBand = whole ? wholeValuesIn(index, from, to, lo, hi, bandOf) : null;
    const label = inBand ? wholeRangeLabel(inBand) : bandRangeLabel(from, to, decimals);
    return { index, lo: from, hi: to, label, tone: toneAt(from, to) };
  });
  return { bands, bandOf };
};

/** Whether a split's Bands are named by whole values: every value and both ends whole. */
const isWholeSplit = (sorted: readonly number[], lo: number, hi: number): boolean =>
  sorted.length > 0 &&
  Number.isInteger(lo) &&
  Number.isInteger(hi) &&
  sorted.every((value) => Number.isInteger(value));

/**
 * The first and last whole value of the range that fall in Band `index`, or null for a Band that
 * holds none (an empty Band of equal counts). `bandOf` never goes down as a value goes up, so each
 * end is found a step or two from the Band's edge.
 */
const wholeValuesIn = (
  index: number,
  from: number,
  to: number,
  lo: number,
  hi: number,
  bandOf: (value: number) => number,
): [number, number] | null => {
  let first = Math.min(hi, Math.max(lo, Math.ceil(from)));
  while (first > lo && bandOf(first - 1) >= index) first -= 1;
  while (first < hi && bandOf(first) < index) first += 1;
  let last = Math.max(lo, Math.min(hi, Math.floor(to)));
  while (last < hi && bandOf(last + 1) <= index) last += 1;
  while (last > lo && bandOf(last) > index) last -= 1;
  return first <= last && bandOf(first) === index && bandOf(last) === index ? [first, last] : null;
};

/** "6 to 10", or "7" for a Band of one whole value; thousands grouped. */
const wholeRangeLabel = ([first, last]: [number, number]): string =>
  first === last ? numberText(first, 0) : `${numberText(first, 0)} to ${numberText(last, 0)}`;
