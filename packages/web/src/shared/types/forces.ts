import type { Vector3Like } from "three";

type GravitySink = Readonly<{
  id: string;
  position?: Vector3Like;
  strength01?: number;
}>;

type GravitySinkMapping = Readonly<{
  coreRadiusMin?: number;
  coreRadiusMax?: number;
  epsilonMin?: number;
  epsilonMax?: number;
  strengthMinExp10?: number;
  strengthMaxExp10?: number;
  falloffMin?: number;
  falloffMax?: number;
  maxAccelMin?: number;
  maxAccelMax?: number;
}>;

export type GravitySinksParams = Readonly<{
  strength01: number;
  repel01: number;
  coreRadius01: number;
  falloff01: number;
  softening01: number;
  maxAccel01: number;
  sinks?: readonly GravitySink[];
  mapping?: GravitySinkMapping;
}>;

type SemanticShell = Readonly<{
  radius01?: number;
}>;

type SemanticSink = Readonly<{
  id: string;
  position: Vector3Like;
  queryText?: string;
  threshold01?: number;
  color?: number;
  shell?: SemanticShell;
  useEmbeddings?: boolean;
}>;

type SemanticShellMapping = Readonly<{
  radiusMin?: number;
  radiusMax?: number;
}>;

export type SemanticShellFieldParams = Readonly<{
  sinks?: readonly SemanticSink[];
  mapping?: SemanticShellMapping;
}>;

export interface GravitySinkDescriptor<Node> {
  id: string;
  position: Vector3Like;
  strength01: number;
  shell?: Partial<{
    innerRadius01: number;
    outerRadius01: number;
    kp01: number;
    kd01: number;
  }>;
  filter?: (node: Node) => boolean;
  weight?: (node: Node) => number;
}

export interface SemanticShellSinkDescriptor<Node> {
  id: string;
  position: Vector3Like;
  /** Stable `@handle` for the query view of this sink; assigned once, editing `queryText` never changes it. */
  handle?: string;
  queryText?: string;
  threshold01?: number;
  color?: number;
  shell?: Partial<{
    radius01: number;
  }>;
  useEmbeddings?: boolean;
  filter?: (node: Node) => boolean;
  weight?: (node: Node) => number;
}
