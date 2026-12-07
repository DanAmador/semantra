import { pathStopSources, type Effector, type Source } from "@/entities/query/model/derivedQuery";
import { assertNever } from "@/shared/lib/assertNever";

/**
 * A cache-key array may carry a precomputed key on an optional `__cacheKey`
 * expando (a legacy fast-path some producers stamp). Typed here to avoid
 * `as any` casts while preserving the WeakMap-cache fallback behaviour.
 */
type CacheKeyedArray = readonly unknown[] & { __cacheKey?: string };

const arrayRefMap = new WeakMap<readonly unknown[], string>();
let arrayRefCounter = 0;

export function registerArrayCacheKey(arr: readonly unknown[], key: string): void {
  arrayRefMap.set(arr, key);
}

function getArrayRefKey(arr: readonly unknown[]): string {
  const cached = arrayRefMap.get(arr);
  if (cached) return cached;
  const expando = (arr as CacheKeyedArray).__cacheKey;
  if (expando) {
    arrayRefMap.set(arr, expando);
    return expando;
  }
  if (arr.length === 0) return "[]";
  if (arr.every((x) => typeof x === "string" || typeof x === "number")) {
    if (arr.length < 1000) {
      const key = `[${arr.slice().sort().join(",")}]`;
      arrayRefMap.set(arr, key);
      return key;
    }
  }
  const key = `ref_${arrayRefCounter++}_len_${arr.length}`;
  arrayRefMap.set(arr, key);
  return key;
}

function getSourceKey(source: Source | undefined): string {
  if (!source) return "null";
  switch (source.kind) {
    case "byId":
      return `byId:${getArrayRefKey(source.ids)}`;
    case "byEdgeId":
      return `byEdgeId:${getArrayRefKey(source.keys)}`;
    case "byEdge":
      return `byEdge:${source.edgeType}:${source.direction ?? ""}`;
    case "byQueryResult":
      return `byQueryResult:${source.queryId}:${source.minScore ?? ""}`;
    case "all":
      return "all";
    case "byKind":
      return `byKind:${source.nodeKind}`;
    case "not":
      return `not(${getSourceKey(source.source)})`;
    case "and":
      return `and(${source.sources.map(getSourceKey).join(",")})`;
    case "or":
      return `or(${source.sources.map(getSourceKey).join(",")})`;
    case "edgePattern":
      return `edgePattern(${getSourceKey(source.from)},${getSourceKey(source.to)},${source.direction},${source.edgeType ?? ""})`;
    case "path":
      return `path([${pathStopSources(source).map(getSourceKey).join(";")}],${JSON.stringify(source.avoid ?? [])},${source.maxHops ?? ""},${source.routes ?? "one"})`;
    case "inGroup":
      return `inGroup:${JSON.stringify([source.grouping, source.group])}`;
    case "derive":
      return `derive(${getSourceKey(source.source)},${source.effectors.map(getEffectorKey).join(",")})`;
    default:
      return assertNever(source);
  }
}

function getEffectorKey(effector: Effector): string {
  if (!effector) return "null";
  switch (effector.kind) {
    // The loaded-node overload (`<entity> +N`) reuses this `neighbors` effector
    // unchanged, keyed on depth+direction. The connector-only overload lowers to
    // a `[seed, expand]` generator compound instead, so it never reaches here.
    case "neighbors":
      return `neighbors:${effector.depth}:${effector.direction}`;
    case "filter":
      return `filter:${effector.attr}:${effector.op}:${effector.value}`;
    case "not":
      return `not(${getSourceKey(effector.source)})`;
    case "and":
      return `and(${getSourceKey(effector.source)})`;
    case "or":
      return `or(${getSourceKey(effector.source)})`;
    default:
      return assertNever(effector);
  }
}

export const getCacheKey = (source: Source, effectors: Effector[]): string => {
  return `${getSourceKey(source)}|${effectors.map(getEffectorKey).join(",")}`;
};
