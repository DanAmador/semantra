import { describe, expect, it } from "vitest";

import {
  buildProjectionFrameSignature,
  buildRuntimeSignature,
  type RuntimeSignatureInput,
} from "@/features/scene/graph/simulation/domain/buildRuntimeSignature";
import { WORLD_XY_FRAME } from "@/shared/store/simulationConfigStore";

const base: RuntimeSignatureInput = {
  generation: 1,
  nodeCount: 10,
  linkCount: 20,
  forceSpecsEpoch: 2,
  forceOverlaysEpoch: 3,
  constraintsEpoch: 4,
  semanticInfluences: ["sinkA", "sinkB"],
  semanticInfluenceSig: "sinkA[a=1.0000]",
  frameSignature: "3d",
  edgeActiveSig: "20:123",
  nodeActiveSig: "all",
};

describe("buildRuntimeSignature", () => {
  it("joins all fields in a stable colon-delimited order", () => {
    expect(buildRuntimeSignature(base)).toBe(
      "1:10:20:2:3:4:sinkA|sinkB:sinkA[a=1.0000]:3d:20:123:all",
    );
  });

  it("is stable for identical inputs", () => {
    expect(buildRuntimeSignature(base)).toBe(buildRuntimeSignature({ ...base }));
  });

  it("changes when any contributing field changes", () => {
    const ref = buildRuntimeSignature(base);
    expect(buildRuntimeSignature({ ...base, generation: 2 })).not.toBe(ref);
    expect(buildRuntimeSignature({ ...base, frameSignature: "0,0,0,1,0,0,0" })).not.toBe(ref);
    expect(buildRuntimeSignature({ ...base, nodeActiveSig: "3:9" })).not.toBe(ref);
    expect(
      buildRuntimeSignature({ ...base, semanticInfluences: ["sinkB", "sinkA"] }),
    ).not.toBe(ref);
    expect(
      buildRuntimeSignature({ ...base, semanticInfluenceSig: "sinkA[a=0.5000]" }),
    ).not.toBe(ref);
  });

  it("changes when the per-node x/y/z targets are rebuilt (a new tree), and not otherwise", () => {
    const ref = buildRuntimeSignature(base);
    // Absent or empty keeps every existing signature as it was.
    expect(buildRuntimeSignature({ ...base, clusterTargetsSig: "" })).toBe(ref);
    const tree = buildRuntimeSignature({ ...base, clusterTargetsSig: "tree:7:3:40:52|14|60" });
    expect(tree).not.toBe(ref);
    expect(buildRuntimeSignature({ ...base, clusterTargetsSig: "tree:8:3:40:53|14|60" })).not.toBe(tree);
  });

  it("handles empty semantic influences", () => {
    expect(
      buildRuntimeSignature({
        ...base,
        semanticInfluences: [],
        semanticInfluenceSig: "",
      }),
    ).toBe(
      "1:10:20:2:3:4:::3d:20:123:all",
    );
  });

  it("still changes the signature on a 2D<->3D toggle, matching the old dimensionality behavior", () => {
    const frame3d = buildProjectionFrameSignature(null);
    const frame2d = buildProjectionFrameSignature(WORLD_XY_FRAME);
    expect(frame3d).not.toBe(frame2d);
    expect(buildRuntimeSignature({ ...base, frameSignature: frame3d })).not.toBe(
      buildRuntimeSignature({ ...base, frameSignature: frame2d }),
    );
  });
});

describe("buildRuntimeSignature: per-link strength (#116)", () => {
  it("leaves the signature as it was without link weights, and changes with them", () => {
    const ref = buildRuntimeSignature(base);
    expect(buildRuntimeSignature({ ...base, linkWeightsSig: "" })).toBe(ref);
    const tree = buildRuntimeSignature({ ...base, linkWeightsSig: "tree:1" });
    expect(tree).not.toBe(ref);
    expect(buildRuntimeSignature({ ...base, linkWeightsSig: "groups:2" })).not.toBe(tree);
  });
});

describe("buildProjectionFrameSignature", () => {
  it("returns '3d' for null (3D, no frame)", () => {
    expect(buildProjectionFrameSignature(null)).toBe("3d");
  });

  it("serializes WORLD_XY_FRAME's quaternion and origin", () => {
    expect(buildProjectionFrameSignature(WORLD_XY_FRAME)).toBe("0,0,0,1,0,0,0");
  });

  it("is stable for structurally identical frames", () => {
    const a = buildProjectionFrameSignature({ quaternion: [0, 0, 0, 1], origin: { x: 1, y: 2, z: 3 } });
    const b = buildProjectionFrameSignature({ quaternion: [0, 0, 0, 1], origin: { x: 1, y: 2, z: 3 } });
    expect(a).toBe(b);
  });

  it("changes when the origin changes", () => {
    const a = buildProjectionFrameSignature({ quaternion: [0, 0, 0, 1], origin: { x: 0, y: 0, z: 0 } });
    const b = buildProjectionFrameSignature({ quaternion: [0, 0, 0, 1], origin: { x: 0, y: 0, z: 1 } });
    expect(a).not.toBe(b);
  });
});
