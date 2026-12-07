/**
 * The effector fold lives in `pipelineResolvers.ts` alongside `resolveSource`
 * so the two can mutually recurse (a set-op effector resolves a Source operand,
 * and a `derive` Source folds effectors). This module re-exports `applyEffectors`
 * to keep existing import paths and tests stable.
 */
export { applyEffectors, type ResolvedTargets } from "./pipelineResolvers";
