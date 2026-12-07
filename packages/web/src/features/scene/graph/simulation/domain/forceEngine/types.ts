// Types moved to shared, re-exported here for scene-internal backwards compat.
export type {
  ForceId,
  ForceType,
  ForceParamValue,
  ForceParams,
  ForceSink,
  ForceSpec,
} from "@/shared/types/simulation";

import type { Vector3Like } from "three";

import { type LinkObject, type NodeObject } from "@/shared/types/graphData";
import type { ForceId, ForceParams, ForceSink, ForceType } from "@/shared/types/simulation";

export type D3Force<Node = never, Link = never> = ((alpha: number) => void) & {
  initialize?: (nodes: Node[], links?: Link[]) => void;
  /** Optional post-integration projection hook for hard geometric constraints. */
  constrain?: () => void;
};

export type ForceRuntimeContext = Readonly<{
  dimensionality: 2 | 3;
  /** Active projection frame (unit plane `normal` + `origin`); null/absent means 3D.
   *  Frame-aware forces keep targets in-plane, but the plane-projection constraint
   *  stays the sole flattener. */
  frame?: { normal: Vector3Like; origin: Vector3Like } | null;
  links?: readonly LinkObject[];
  getNodeId?: (node: NodeObject) => string;
  getNodeScale?: (node: NodeObject) => number;
  getClusterTarget?: (axis: "x" | "y" | "z", node: NodeObject) => number;
  /** The share of the link force's strength one link pulls with (#116); every link pulls alike when absent. */
  getLinkStrengthShare?: (link: LinkObject) => number;
  /** One link's own rest length (#116), or null for the link force's distance; absent means none has one. */
  getLinkDistance?: (link: LinkObject) => number | null;
  gravity?: Readonly<{
    sinks?: readonly ForceSink[];
    getNodeInfluence01?: (nodeId: string, sinkId: string) => number;
  }>;
  semantic?: Readonly<{
    // Signed influence in [-1, 1]: positive = captured, negative = scored-rejected.
    sinks?: readonly ForceSink[];
    getNodeInfluenceSigned?: (nodeId: string, sinkId: string) => number;
    getNodesInfluencedBySink?: (sinkId: string) => readonly string[] | undefined;
  }>;
}>;

export type ForceGizmoProps<TParams = ForceParams> = Readonly<{
  id: ForceId;
  type: ForceType;
  params: TParams;
}>;

export type ForceDefinition<TParams = ForceParams> = Readonly<{
  createForce(params: TParams, ctx: ForceRuntimeContext): D3Force | null;
}>;

export type ForceRegistry = ReadonlyMap<ForceType, ForceDefinition>;
