import type { Sphere, Vector3 } from "three";

interface SimulationNodeState {
  x?: number;
  y?: number;
  z?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  fx?: number;
  fy?: number;
  fz?: number;
  index?: number;
}

export type NodeObject<T extends { id: string | number } = { id: string | number }> = T & SimulationNodeState;

export type LinkObject<
  NodeType extends { id: string | number } = NodeObject,
  LinkType extends { source: string | number | NodeType; target: string | number | NodeType } = {
    source: string | number | NodeType;
    target: string | number | NodeType;
  }
> = LinkType & {
  source: string | number | NodeType;
  target: string | number | NodeType;
  index?: number;
};

export interface GraphProjection<
  NodeType extends { id: string | number } = NodeObject,
  LinkType = LinkObject<NodeType>
> {
  /** Render-facing node membership. Structural updates replace the array reference; attribute-only updates mutate in place. */
  nodes: NodeType[];
  /** Render-facing link membership after projection-level reconciliation; same replace-vs-mutate rule as `nodes`. */
  links: LinkType[];
  /** Bumps on node/link membership changes: add/drop/clear and active-state transitions. */
  structureVersion: number;
  /** Bumps on simulation-relevant topology changes, not style-only attribute changes. */
  topologyVersion: number;
}

export interface NodeStats {
  /** Center of mass (average of all nodes) */
  centroid: Vector3;
  /** True geometric center (center of bounding box) */
  center: Vector3;
  /** Bounding sphere (centered at 'center') */
  bounds: Sphere;
}

export interface NodeStatsLimits {
  maxRadius: number;
}
