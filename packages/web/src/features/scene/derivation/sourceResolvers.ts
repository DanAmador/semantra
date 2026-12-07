/**
 * Source resolution lives in `pipelineResolvers.ts` alongside `applyEffectors`
 * so the two can mutually recurse (a `derive` Source folds effectors). This
 * module re-exports `resolveSource` and `ResolvedTargets` to keep existing
 * import paths and tests stable.
 */
export { type ResolvedTargets } from "./pipelineResolvers";
