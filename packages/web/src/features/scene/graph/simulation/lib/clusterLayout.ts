import { MathUtils, type Vector3Like } from "three";

import type { ClusterMetaParams } from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import { FORCE_TYPES } from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";

const DEFAULT_CLUSTER_META_PARAMS: Required<ClusterMetaParams> = {
  radius: 900,
  spreadRadius: 220,
  shellSpacing: 50,
  jitterStrength: 0.35,
};

export interface ClusterLayout<TNode> {
  centersByKind: Map<string, Vector3Like>;
  offsetsByNodeId: Map<string, Vector3Like>;
  positionsByNodeId: Map<string, Vector3Like>;
  kindsByNodeId: Map<string, string>;
  meta: Required<ClusterMetaParams>;
  getNodeId: (node: TNode) => string;
}

const toKindKey = (kind: string | null | undefined) => kind ?? "null";

const normalizeVector = (vector: Vector3Like): Vector3Like => {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  if (length <= 1e-6) {
    return { x: 1, y: 0, z: 0 };
  }
  return {
    x: vector.x / length,
    y: vector.y / length,
    z: vector.z / length,
  };
};

const scaleVector = (vector: Vector3Like, scalar: number): Vector3Like => ({
  x: vector.x * scalar,
  y: vector.y * scalar,
  z: vector.z * scalar,
});

const addVectors = (left: Vector3Like, right: Vector3Like): Vector3Like => ({
  x: left.x + right.x,
  y: left.y + right.y,
  z: left.z + right.z,
});

const hashString = (input: string) => {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const hash01 = (input: string) => hashString(input) / 0xffffffff;

const createUnitVector = (seed: string): Vector3Like => {
  const u = hash01(`${seed}:u`);
  const v = hash01(`${seed}:v`);
  const theta = 2 * Math.PI * u;
  const z = 2 * v - 1;
  const radial = Math.sqrt(Math.max(0, 1 - z * z));

  return {
    x: Math.cos(theta) * radial,
    y: Math.sin(theta) * radial,
    z,
  };
};

const createClusterCenterPositions = (
  kindKeys: readonly string[],
  radius: number,
) => {
  const centersByKind = new Map<string, Vector3Like>();
  const count = kindKeys.length;

  if (count === 0) {
    return centersByKind;
  }

  kindKeys.forEach((kindKey, index) => {
    const phi = Math.acos(-1 + (2 * index) / count);
    const theta = Math.sqrt(count * Math.PI) * phi;
    centersByKind.set(kindKey, {
      x: radius * Math.cos(theta) * Math.sin(phi),
      y: radius * Math.sin(theta) * Math.sin(phi),
      z: radius * Math.cos(phi),
    });
  });

  return centersByKind;
};

const createClusterOffset = ({
  nodeId,
  kindKey,
  meta,
}: {
  nodeId: string;
  kindKey: string;
  meta: Required<ClusterMetaParams>;
}): Vector3Like => {
  if (meta.spreadRadius <= 0) {
    return { x: 0, y: 0, z: 0 };
  }

  const shellCount = Math.max(
    1,
    Math.floor(meta.spreadRadius / meta.shellSpacing),
  );
  const shellIndex = hashString(`${kindKey}:${nodeId}:shell`) % shellCount;
  const shellRadius = Math.min(
    meta.spreadRadius,
    meta.shellSpacing * (shellIndex + 1),
  );
  const shellScale = 0.55 + hash01(`${kindKey}:${nodeId}:shellScale`) * 0.45;
  const baseRadius = Math.max(
    meta.shellSpacing * 0.35,
    shellRadius * shellScale,
  );

  const baseDirection = createUnitVector(`${kindKey}:${nodeId}:base`);
  const jitterDirection = createUnitVector(`${kindKey}:${nodeId}:jitter`);
  const jitterRadius = meta.jitterStrength * meta.shellSpacing;

  const combined = addVectors(
    scaleVector(baseDirection, baseRadius),
    scaleVector(jitterDirection, jitterRadius),
  );
  const combinedLength = Math.hypot(combined.x, combined.y, combined.z);

  if (combinedLength <= meta.spreadRadius) {
    return combined;
  }

  return scaleVector(normalizeVector(combined), meta.spreadRadius);
};

export const resolveClusterMetaParams = (
  input: Partial<ClusterMetaParams> | null | undefined,
): Required<ClusterMetaParams> => ({
  radius: input?.radius ?? DEFAULT_CLUSTER_META_PARAMS.radius,
  spreadRadius: MathUtils.clamp(
    input?.spreadRadius ?? DEFAULT_CLUSTER_META_PARAMS.spreadRadius,
    0,
    Number.MAX_SAFE_INTEGER,
  ),
  shellSpacing: Math.max(
    1,
    input?.shellSpacing ?? DEFAULT_CLUSTER_META_PARAMS.shellSpacing,
  ),
  jitterStrength: MathUtils.clamp(
    input?.jitterStrength ?? DEFAULT_CLUSTER_META_PARAMS.jitterStrength,
    0,
    1,
  ),
});

export const getClusterMetaParamsFromSpecs = (
  specs: readonly { type: string; params?: unknown }[],
) => {
  const params = specs.find((spec) => spec.type === FORCE_TYPES.CLUSTER_META)
    ?.params as Partial<ClusterMetaParams> | undefined;

  return resolveClusterMetaParams(params);
};

export const buildClusterLayout = <TNode>({
  nodes,
  getNodeId,
  getKind,
  meta,
}: {
  nodes: readonly TNode[];
  getNodeId: (node: TNode) => string;
  getKind: (node: TNode) => string | null | undefined;
  meta: Required<ClusterMetaParams>;
}): ClusterLayout<TNode> => {
  const kindsByNodeId = new Map<string, string>();

  nodes.forEach((node) => {
    kindsByNodeId.set(getNodeId(node), toKindKey(getKind(node)));
  });

  const sortedKindKeys = Array.from(new Set(kindsByNodeId.values())).sort();
  const centersByKind = createClusterCenterPositions(
    sortedKindKeys,
    meta.radius,
  );
  const offsetsByNodeId = new Map<string, Vector3Like>();
  const positionsByNodeId = new Map<string, Vector3Like>();

  nodes.forEach((node) => {
    const nodeId = getNodeId(node);
    const kindKey = kindsByNodeId.get(nodeId) ?? "null";
    const center = centersByKind.get(kindKey) ?? { x: 0, y: 0, z: 0 };
    const offset = createClusterOffset({ nodeId, kindKey, meta });
    offsetsByNodeId.set(nodeId, offset);
    positionsByNodeId.set(nodeId, addVectors(center, offset));
  });

  return {
    centersByKind,
    offsetsByNodeId,
    positionsByNodeId,
    kindsByNodeId,
    meta,
    getNodeId,
  };
};

export const getClusterSeedPosition = <TNode>(
  layout: ClusterLayout<TNode>,
  node: TNode,
) => {
  const nodeId = layout.getNodeId(node);
  return layout.positionsByNodeId.get(nodeId) ?? { x: 0, y: 0, z: 0 };
};
