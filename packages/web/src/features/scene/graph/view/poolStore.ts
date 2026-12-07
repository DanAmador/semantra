import type { SpringConfig} from "@react-spring/core";
import { SpringValue } from "@react-spring/core";
import { create } from "zustand";

type PoolFactory<T> = (id: string) => T;

interface Pool<T> {
  active: Map<string, T>;
  available: T[];
  maxSize: number;
  factory: PoolFactory<T>;
}

const DEFAULT_MAX_POOL_SIZE = 20;

interface PoolRegistryEntry<T = unknown> {
  key: string;
  factory: PoolFactory<T>;
  maxSize: number;
}

interface PoolStoreState {
  registry: Map<string, PoolRegistryEntry<unknown>>;
  pools: Map<string, Pool<unknown>>;

  registerPoolType: <T>(
    key: string,
    factory: PoolFactory<T>,
    maxSize?: number
  ) => void;

  getItem: <T>(poolKey: string, itemId: string) => T;

  releaseItem: (poolKey: string, itemId: string) => void;

  getPool: <T>(poolKey: string) => Pool<T> | undefined;
}

/** Duck-typed pooled item; `stop`/`set` are used to reset it (e.g. SpringValue) if present. */
interface PooledItem {
  stop?: () => void;
  set?: (value: number) => void;
}

export const usePoolStore = create<PoolStoreState>((set, get) => {
  return {
    registry: new Map(),
    pools: new Map(),

    registerPoolType: <T>(
      key: string,
      factory: PoolFactory<T>,
      maxSize: number = DEFAULT_MAX_POOL_SIZE
    ) => {
      set((state) => {
        const newRegistry = new Map(state.registry);
        newRegistry.set(key, { key, factory, maxSize } as PoolRegistryEntry<unknown>);

        if (!state.pools.has(key)) {
          const newPools = new Map(state.pools);
          newPools.set(key, {
            active: new Map(),
            available: [],
            maxSize,
            factory,
          } as Pool<unknown>);
          return {
            registry: newRegistry,
            pools: newPools,
          };
        }
        
        return {
          registry: newRegistry,
        };
      });
    },

    getItem: <T>(poolKey: string, itemId: string): T => {
      const state = get();

      if (!state.registry.has(poolKey)) {
        throw new Error(`Pool type "${poolKey}" is not registered`);
      }

      let pool = state.pools.get(poolKey) as Pool<T> | undefined;
      if (!pool) {
        const registryEntry = state.registry.get(poolKey);
        if (!registryEntry) {
          throw new Error(`Pool type "${poolKey}" is not registered`);
        }
        const factory = registryEntry.factory as PoolFactory<T>;
        const maxSize = registryEntry.maxSize;
        pool = {
          active: new Map(),
          available: [],
          maxSize,
          factory,
        };
        set((s) => {
          const newPools = new Map(s.pools);
          newPools.set(poolKey, pool as Pool<unknown>);
          return { pools: newPools };
        });
      }

      if (pool.active.has(itemId)) {
        return pool.active.get(itemId)!;
      }

      let item: T;
      if (pool.available.length > 0) {
        item = pool.available.pop()!;
      } else if (pool.active.size < pool.maxSize) {
        item = pool.factory(itemId);
      } else {
        // At capacity: evict the oldest active item (Map iteration order is
        // insertion order) rather than growing past maxSize.
        const firstEntry = pool.active.entries().next().value;
        if (firstEntry) {
          const [oldId, oldItem] = firstEntry;
          const pooled = oldItem as PooledItem;
          if (pooled && typeof pooled.stop === "function") {
            pooled.stop();
          }
          pool.active.delete(oldId);
          item = oldItem;
        } else {
          item = pool.factory(itemId);
        }
      }

      pool.active.set(itemId, item);

      set((s) => {
        const newPools = new Map(s.pools);
        newPools.set(poolKey, pool as Pool<unknown>);
        return { pools: newPools };
      });
      
      return item;
    },

    releaseItem: (poolKey: string, itemId: string) => {
      const state = get();
      const pool = state.pools.get(poolKey);
      if (!pool) return;

      const item = pool.active.get(itemId);
      if (!item) return;

      const pooled = item as PooledItem;
      if (pooled && typeof pooled.stop === "function") {
        pooled.stop();
        if (typeof pooled.set === "function") {
          pooled.set(0);
        }
      }

      pool.active.delete(itemId);

      if (pool.available.length < pool.maxSize) {
        pool.available.push(item);
      }

      set((s) => {
        const newPools = new Map(s.pools);
        newPools.set(poolKey, pool);
        return { pools: newPools };
      });
    },

    getPool: <T>(poolKey: string): Pool<T> | undefined => {
      return get().pools.get(poolKey) as Pool<T> | undefined;
    },
  };
});

const SPRING_POOL_REGISTRY = {
    key: "spring",
    factory: (_id: string, config?: SpringConfig): SpringValue<number> => {
        return new SpringValue(0, { config: config ?? { tension: 280, friction: 60 } });
      },
    maxSize: 20,
  };
  
usePoolStore.getState().registerPoolType(
  SPRING_POOL_REGISTRY.key,
  SPRING_POOL_REGISTRY.factory,
  SPRING_POOL_REGISTRY.maxSize
);
