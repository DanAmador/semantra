import Graph from "graphology";

import type {
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../../semanticBrain.types";

import { PAINT_ATTRIBUTE_KEYS } from "./attributeTaxonomy";
import { createGraphFacade } from "./facade";
import type {
  BrainCore,
  BrainMutateAPI,
  GraphEvent,
  GraphEventHandler,
} from "./types";

export function createBrainCore<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(): BrainCore<N, L> {
  const graph = new Graph<N, L>({
    multi: true,
    type: "directed",
  });

  let version = 0;
  let topologyVersion = 0;
  const cleanupHandlers: Array<() => void> = [];

  const mutate: BrainMutateAPI<N, L> = {
    addNode: (id, attrs) => {
      graph.addNode(id, attrs ? { ...attrs } : undefined);
      version += 1;
      topologyVersion += 1;
    },
    updateNode: (id, partial) => {
      if (!graph.hasNode(id)) return;
      const filteredPartial: Partial<N> = {};
      let hasChanges = false;
      for (const k of Object.keys(partial) as Array<keyof N>) {
        const currentVal = graph.getNodeAttribute(id, k);
        const newVal = partial[k];
        if (!Object.is(currentVal, newVal)) {
          filteredPartial[k] = newVal;
          hasChanges = true;
        }
      }
      if (!hasChanges) return;

      graph.mergeNodeAttributes(id, filteredPartial);
      version += 1;
      let changedTopology = false;
      for (const key of Object.keys(filteredPartial)) {
        if (!PAINT_ATTRIBUTE_KEYS.has(key)) {
          changedTopology = true;
          break;
        }
      }
      if (changedTopology) {
        topologyVersion += 1;
      }
    },
    updateNodeAttribute: (id, key, value) => {
      if (!graph.hasNode(id)) return;
      const currentVal = graph.getNodeAttribute(id, key);
      if (Object.is(currentVal, value)) return;

      graph.setNodeAttribute(id, key as keyof N, value as N[typeof key]);
      version += 1;
      if (!PAINT_ATTRIBUTE_KEYS.has(key as string)) {
        topologyVersion += 1;
      }
    },
    dropNode: (id) => {
      if (!graph.hasNode(id)) return;
      graph.dropNode(id);
      version += 1;
      topologyVersion += 1;
    },
    addEdge: (id, source, target, attrs) => {
      graph.addEdgeWithKey(id, source, target, attrs ? { ...attrs } : undefined);
      version += 1;
      topologyVersion += 1;
    },
    updateEdge: (id, partial) => {
      if (!graph.hasEdge(id)) return;
      const filteredPartial: Partial<L> = {};
      let hasChanges = false;
      for (const k of Object.keys(partial) as Array<keyof L>) {
        const currentVal = graph.getEdgeAttribute(id, k);
        const newVal = partial[k];
        if (!Object.is(currentVal, newVal)) {
          filteredPartial[k] = newVal;
          hasChanges = true;
        }
      }
      if (!hasChanges) return;

      graph.mergeEdgeAttributes(id, filteredPartial);
      version += 1;
      let changedTopology = false;
      for (const key of Object.keys(filteredPartial)) {
        if (!PAINT_ATTRIBUTE_KEYS.has(key)) {
          changedTopology = true;
          break;
        }
      }
      if (changedTopology) {
        topologyVersion += 1;
      }
    },
    updateEdgeAttribute: (id, key, value) => {
      if (!graph.hasEdge(id)) return;
      const currentVal = graph.getEdgeAttribute(id, key);
      if (Object.is(currentVal, value)) return;

      graph.setEdgeAttribute(id, key as keyof L, value as L[typeof key]);
      version += 1;
      if (!PAINT_ATTRIBUTE_KEYS.has(key as string)) {
        topologyVersion += 1;
      }
    },
    dropEdge: (id) => {
      if (!graph.hasEdge(id)) return;
      graph.dropEdge(id);
      version += 1;
      topologyVersion += 1;
    },
    upsertNode: (id, attrs) => {
      if (!graph.hasNode(id)) {
        graph.addNode(id, attrs ? { ...attrs } : undefined);
        version += 1;
        topologyVersion += 1;
        return { created: true };
      }
      // Existing: filtered merge emits `merge` and handles version/topology + Object.is guards; don't double-bump version here.
      mutate.updateNode(id, attrs);
      return { created: false };
    },
    upsertEdge: (id, source, target, attrs) => {
      if (!graph.hasNode(source) || !graph.hasNode(target)) {
        return { error: "missing-endpoint" };
      }
      if (!graph.hasEdge(id)) {
        graph.addEdgeWithKey(id, source, target, attrs ? { ...attrs } : undefined);
        version += 1;
        topologyVersion += 1;
        return { created: true };
      }
      mutate.updateEdge(id, attrs);
      return { created: false };
    },
    updateEachNode: (updater, hints) => {
      graph.updateEachNodeAttributes(
        (id, attrs) => updater(id, attrs as N),
        { attributes: hints.attributes }
      );
      version += 1;
      const bumpsTopology = hints.attributes.some(
        (k) => !PAINT_ATTRIBUTE_KEYS.has(k as string)
      );
      if (bumpsTopology) topologyVersion += 1;
    },
    updateEachEdge: (updater, hints) => {
      graph.updateEachEdgeAttributes(
        (id, attrs) => updater(id, attrs as L),
        { attributes: hints.attributes }
      );
      version += 1;
      const bumpsTopology = hints.attributes.some(
        (k) => !PAINT_ATTRIBUTE_KEYS.has(k as string)
      );
      if (bumpsTopology) topologyVersion += 1;
    },
    clear: () => {
      // graph.clear() drops every node + edge and emits graphology's `cleared`
      // event; feature `cleared` handlers reset their per-scene caches off that.
      graph.clear();
      version += 1;
      topologyVersion += 1;
    },
  };

  const facade = createGraphFacade<N, L>(graph, mutate);

  const on = <T extends GraphEvent<N, L>>(
    event: T,
    handler: GraphEventHandler<N, L, T>
  ) => {
    graph.on(event, handler);
  };

  const off = <T extends GraphEvent<N, L>>(
    event: T,
    handler: GraphEventHandler<N, L, T>
  ) => {
    graph.off(event, handler);
  };

  return {
    get graph() {
      return facade;
    },
    // Core-features-only raw graphology handle; never re-exported from the package
    // barrel, absent from BrainBaseAPI so it never reaches the web brain.
    get algorithmGraph() {
      return graph;
    },
    on,
    off,
    get version() {
      return version;
    },
    get topologyVersion() {
      return topologyVersion;
    },
    mutate,
    registerFeatureCleanup: (cleanup) => {
      cleanupHandlers.push(cleanup);
    },
    destroy: () => {
      cleanupHandlers.splice(0).forEach((cleanup) => cleanup());
    },
  };
}



