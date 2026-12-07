import type { ProjectionFrame } from "@/shared/types/simulation";

/** Assembles the runtime signature string posted with worker payloads; folds in every
 *  input that should invalidate the cached runtime buffers. */

export interface RuntimeSignatureInput {
  generation: number;
  nodeCount: number;
  linkCount: number;
  forceSpecsEpoch: number;
  forceOverlaysEpoch: number;
  constraintsEpoch: number;
  /** Semantic influence sink ids (joined order-sensitively). */
  semanticInfluences: readonly string[];
  /** Hash/signature of semantic influence values; changes should refresh cached force closures. */
  semanticInfluenceSig?: string;
  /** Signature of the projection frame (see `buildProjectionFrameSignature`); changes on 2D↔3D toggle and any frame change. */
  frameSignature: string;
  edgeActiveSig: string;
  nodeActiveSig: string;
  /** Identifies the per-node x/y/z targets when they can change without a topology rebuild
   *  (Tree mode's tree); the worker's axis forces read targets once, at creation. Empty or
   *  absent leaves the signature as it was. */
  clusterTargetsSig?: string;
  /** Identifies the per-link strength shares and rest lengths (#116): the worker's link force
   *  reads them once, at creation. Empty or absent leaves the signature as it was. */
  linkWeightsSig?: string;
}

/** Serializes a `ProjectionFrame` into a signature component (quaternion + origin
 *  joined, or `"3d"` when null) so the signature changes on any frame change. */
export const buildProjectionFrameSignature = (frame: ProjectionFrame | null): string =>
  frame
    ? [...frame.quaternion, frame.origin.x, frame.origin.y, frame.origin.z].join(",")
    : "3d";

export const buildRuntimeSignature = ({
  generation,
  nodeCount,
  linkCount,
  forceSpecsEpoch,
  forceOverlaysEpoch,
  constraintsEpoch,
  semanticInfluences,
  semanticInfluenceSig = "",
  frameSignature,
  edgeActiveSig,
  nodeActiveSig,
  clusterTargetsSig = "",
  linkWeightsSig = "",
}: RuntimeSignatureInput): string =>
  [
    generation,
    nodeCount,
    linkCount,
    forceSpecsEpoch,
    forceOverlaysEpoch,
    constraintsEpoch,
    semanticInfluences.join("|"),
    semanticInfluenceSig,
    frameSignature,
    edgeActiveSig,
    nodeActiveSig,
    ...(clusterTargetsSig ? [clusterTargetsSig] : []),
    ...(linkWeightsSig ? [`links:${linkWeightsSig}`] : []),
  ].join(":");
