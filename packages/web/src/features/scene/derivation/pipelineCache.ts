import type { ResolvedTargets } from "./pipelineResolvers";

class BoundedMap<K, V> {
  private map = new Map<K, V>();
  constructor(private maxKeys = 256) {}

  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const val = this.map.get(key)!;
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key: K, val: V): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxKeys) {
      const firstKey = this.map.keys().next().value;
      if (firstKey !== undefined) {
        this.map.delete(firstKey);
      }
    }
    this.map.set(key, val);
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}

export interface CacheEntry {
  result: ResolvedTargets;
  brainVersion: number;
  queryResultsVersion: number;
  hasResultDeps: boolean;
  attrVersions: Record<string, number>;
  /**
   * The membership each Grouping line an `inGroup` Source reads came from, by line id (null for
   * a line that is gone). A membership computed again (its keys, the graph or an algorithm's
   * result changed) is a new object, so the entry is stale (#233).
   */
  groupings?: ReadonlyMap<string, unknown>;
}

export const pipelineCache = new BoundedMap<string, CacheEntry>(256);

export const clearPipelineCache = () => {
  pipelineCache.clear();
};
