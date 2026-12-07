import type { AttributeUpdatePayload } from "@semantra/core";

import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
  GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";
import type {
  EachEdgeAttributesUpdatedPayload,
  EachNodeAttributesUpdatedPayload,
} from "@/entities/brain/store/graphEventDispatcher";

const brainAttrVersions = new WeakMap<GraphologyBrain, Map<string, number>>();
const brainListeners = new WeakSet<GraphologyBrain>();

export const getAttrVersion = (brain: GraphologyBrain, attr: string): number => {
  let versions = brainAttrVersions.get(brain);
  if (!versions) {
    versions = new Map<string, number>();
    brainAttrVersions.set(brain, versions);
  }

  if (!brainListeners.has(brain)) {
    brainListeners.add(brain);

    const bump = (key: string) => {
      const v = versions!.get(key) ?? 0;
      versions!.set(key, v + 1);
    };

    brain.on("nodeAttributesUpdated", (payload: AttributeUpdatePayload<BrainNodeAttributes>) => {
      if (payload.type === "set" || payload.type === "remove") {
        if (payload.name) bump(String(payload.name));
      } else if (payload.type === "merge") {
        for (const k of Object.keys(payload.data)) {
          bump(k);
        }
      } else if (payload.attributes) {
        for (const k of Object.keys(payload.attributes)) {
          bump(k);
        }
      }
    });

    brain.on("eachNodeAttributesUpdated", (payload: EachNodeAttributesUpdatedPayload) => {
      const attrs = payload.hints?.attributes;
      if (attrs && Array.isArray(attrs)) {
        for (const k of attrs) {
          bump(String(k));
        }
      } else {
        for (const k of versions!.keys()) {
          bump(k);
        }
      }
    });

    brain.on("edgeAttributesUpdated", (payload: AttributeUpdatePayload<BrainLinkAttributes>) => {
      if (payload.type === "set" || payload.type === "remove") {
        if (payload.name) bump(String(payload.name));
      } else if (payload.type === "merge") {
        for (const k of Object.keys(payload.data)) {
          bump(k);
        }
      } else if (payload.attributes) {
        for (const k of Object.keys(payload.attributes)) {
          bump(k);
        }
      }
    });

    brain.on("eachEdgeAttributesUpdated", (payload: EachEdgeAttributesUpdatedPayload) => {
      const attrs = payload.hints?.attributes;
      if (attrs && Array.isArray(attrs)) {
        for (const k of attrs) {
          bump(String(k));
        }
      } else {
        for (const k of versions!.keys()) {
          bump(k);
        }
      }
    });
  }

  return versions.get(attr) ?? 0;
};
