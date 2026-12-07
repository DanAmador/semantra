import type {
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../semanticBrain.types";

import type { BrainBaseAPI, BrainCore, BrainFeature } from "./core/types";

type UnionToIntersection<Union> = (
  Union extends unknown ? (arg: Union) => void : never
) extends (arg: infer Intersection) => void
  ? Intersection
  : never;

export function composeBrain<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes,
  Features extends Array<BrainFeature<N, L, object>>
>(
  core: BrainCore<N, L>,
  features: Features
): BrainBaseAPI<N, L> & UnionToIntersection<ReturnType<Features[number]>> {
  const api: Record<string, unknown> = {
    get graph() {
      return core.graph;
    },
    on: core.on,
    off: core.off,
    get version() {
      return core.version;
    },
    get topologyVersion() {
      return core.topologyVersion;
    },
    mutate: core.mutate,
    destroy: core.destroy,
  };

  for (const feature of features) {
    const featureAPI = feature(core, api);
    Object.assign(api, featureAPI);
  }

  return api as BrainBaseAPI<N, L> &
    UnionToIntersection<ReturnType<Features[number]>>;
}
