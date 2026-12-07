declare module "d3-force-3d" {
  export interface SimulationNodeDatum {
    index?: number;
    x?: number;
    y?: number;
    z?: number;
    vx?: number;
    vy?: number;
    vz?: number;
    fx?: number | null;
    fy?: number | null;
    fz?: number | null;
  }

  export interface SimulationLinkDatum<NodeDatum extends SimulationNodeDatum = SimulationNodeDatum> {
    index?: number;
    source: NodeDatum | string | number;
    target: NodeDatum | string | number;
  }

  export interface Force<NodeDatum extends SimulationNodeDatum, LinkDatum extends SimulationLinkDatum<NodeDatum>> {
    (alpha: number): void;
    initialize?: (nodes: NodeDatum[], links?: LinkDatum[]) => void;
  }

  export interface Simulation<NodeDatum extends SimulationNodeDatum, LinkDatum extends SimulationLinkDatum<NodeDatum>> {
    nodes(): NodeDatum[];
    nodes(nodes: NodeDatum[]): this;
    force(name: string, force?: Force<NodeDatum, LinkDatum> | null): this;
    force<F>(name: string): F | undefined;
    stop(): this;
    restart(): this;
    tick(iterations?: number): this;
    alpha(): number;
    alpha(alpha: number): this;
    alphaMin(): number;
    alphaMin(min: number): this;
    alphaDecay(): number;
    alphaDecay(decay: number): this;
    alphaTarget(): number;
    alphaTarget(target: number): this;
    velocityDecay(): number;
    velocityDecay(decay: number): this;
    on(
      typenames: string,
      listener: (this: Simulation<NodeDatum, LinkDatum>) => void
    ): this;
    find(
      x: number,
      y: number,
      z?: number,
      radius?: number
    ): NodeDatum | undefined;
  }

  export function forceSimulation<
    NodeDatum extends SimulationNodeDatum = SimulationNodeDatum,
    LinkDatum extends SimulationLinkDatum<NodeDatum> = SimulationLinkDatum<NodeDatum>
  >(nodes?: NodeDatum[], numDimensions?: number): Simulation<NodeDatum, LinkDatum>;

  export interface ForceLink<NodeDatum extends SimulationNodeDatum, LinkDatum extends SimulationLinkDatum<NodeDatum>>
    extends Force<NodeDatum, LinkDatum> {
    id(id: (d: NodeDatum, i: number, nodes: NodeDatum[]) => string): this;
    links(): LinkDatum[];
    links(links: LinkDatum[]): this;
    strength(strength: number | ((d: LinkDatum) => number)): this;
    distance(distance: number | ((d: LinkDatum) => number)): this;
    iterations(iterations: number): this;
  }

  export function forceLink<
    NodeDatum extends SimulationNodeDatum = SimulationNodeDatum,
    LinkDatum extends SimulationLinkDatum<NodeDatum> = SimulationLinkDatum<NodeDatum>
  >(links?: LinkDatum[]): ForceLink<NodeDatum, LinkDatum>;

  export interface ForceManyBody<NodeDatum extends SimulationNodeDatum>
    extends Force<NodeDatum, SimulationLinkDatum<NodeDatum>> {
    strength(strength: number | ((d: NodeDatum) => number)): this;
    distanceMin(distance: number): this;
    distanceMax(distance: number): this;
    theta(theta: number): this;
  }

  export function forceManyBody<NodeDatum extends SimulationNodeDatum = SimulationNodeDatum>(): ForceManyBody<NodeDatum>;

  export interface ForceCenter<NodeDatum extends SimulationNodeDatum>
    extends Force<NodeDatum, SimulationLinkDatum<NodeDatum>> {
    x(x: number): this;
    y(y: number): this;
    z(z: number): this;
    strength(strength: number): this;
  }

  export function forceCenter<NodeDatum extends SimulationNodeDatum = SimulationNodeDatum>(
    x?: number,
    y?: number,
    z?: number
  ): ForceCenter<NodeDatum>;

  export interface ForceCollide<NodeDatum extends SimulationNodeDatum>
    extends Force<NodeDatum, SimulationLinkDatum<NodeDatum>> {
    radius(radius: number | ((d: NodeDatum) => number)): this;
    strength(strength: number): this;
    iterations(iterations: number): this;
  }

  export function forceCollide<NodeDatum extends SimulationNodeDatum = SimulationNodeDatum>(): ForceCollide<NodeDatum>;

  export interface ForceRadial<NodeDatum extends SimulationNodeDatum>
    extends Force<NodeDatum, SimulationLinkDatum<NodeDatum>> {
    strength(strength: number | ((d: NodeDatum) => number)): this;
    radius(radius: number | ((d: NodeDatum) => number)): this;
    x(x: number): this;
    y(y: number): this;
    z(z: number): this;
  }

  export function forceRadial<NodeDatum extends SimulationNodeDatum = SimulationNodeDatum>(
    radius: number,
    x?: number,
    y?: number,
    z?: number
  ): ForceRadial<NodeDatum>;

  export interface ForceX<NodeDatum extends SimulationNodeDatum>
    extends Force<NodeDatum, SimulationLinkDatum<NodeDatum>> {
    strength(strength: number | ((d: NodeDatum) => number)): this;
    x(x: number | ((d: NodeDatum) => number)): this;
  }

  export function forceX<NodeDatum extends SimulationNodeDatum = SimulationNodeDatum>(
    x?: number | ((d: NodeDatum) => number)
  ): ForceX<NodeDatum>;

  export interface ForceY<NodeDatum extends SimulationNodeDatum>
    extends Force<NodeDatum, SimulationLinkDatum<NodeDatum>> {
    strength(strength: number | ((d: NodeDatum) => number)): this;
    y(y: number | ((d: NodeDatum) => number)): this;
  }

  export function forceY<NodeDatum extends SimulationNodeDatum = SimulationNodeDatum>(
    y?: number | ((d: NodeDatum) => number)
  ): ForceY<NodeDatum>;

  export interface ForceZ<NodeDatum extends SimulationNodeDatum>
    extends Force<NodeDatum, SimulationLinkDatum<NodeDatum>> {
    strength(strength: number | ((d: NodeDatum) => number)): this;
    z(z: number | ((d: NodeDatum) => number)): this;
  }

  export function forceZ<NodeDatum extends SimulationNodeDatum = SimulationNodeDatum>(
    z?: number | ((d: NodeDatum) => number)
  ): ForceZ<NodeDatum>;
}
