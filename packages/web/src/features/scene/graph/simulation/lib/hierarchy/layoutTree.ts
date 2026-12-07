import type { Vector3Like } from "three";

import type { Hierarchy } from "./deriveHierarchy";

/**
 * H3-style sphere-budget tree layout in Euclidean space (Munzner, InfoVis 1997; see
 * `.scratch/hierarchy/research/3d-hierarchy-layouts.md` §1.5 and §6B). Pure and deterministic.
 *
 * Every vertex v (node or anchor) sits at a position P(v) near the base of its subtree sphere
 * (centre C(v), radius R(v)), which holds v's own node and its whole subtree.
 * - **Bottom-up**, v's children's spheres are packed on a cap of radius ρ(v) around P(v): the
 *   largest subtree at the cap's pole, then bands of smaller ones further from the pole, each
 *   band spaced so no two sibling spheres overlap (exact chord checks, not an area guess).
 *   ρ(v) is the smallest radius (searched from an area estimate that grows like the square
 *   root of the children's summed sphere areas) at which the packing fits. C(v) is then the
 *   point on the cap's axis that gives the smallest sphere around v's node and those spheres.
 * - **Top-down**, the root's children use the full sphere; any other vertex's children use a
 *   cap facing straight away from the root, and each child's node sits between its sphere's
 *   centre and the root. A child is only placed at a polar angle where its node still ends up
 *   farther from the root than its parent, so the tree radiates outward.
 * - **At the root**, children much smaller than the largest ones pack on a sphere of their own,
 *   close around the root (#207). Every vertex of a subtree is farther from the root than the
 *   subtree's own vertex, so a large child leaves a ball around the root empty, however large its
 *   sphere. On one shared sphere the small children had to clear that whole sphere and sat on the
 *   far side of it: a repository's loose files a full level away from its folders. The split is
 *   taken only where the box around the node targets comes out smaller by a margin one can see
 *   (`NEAR_SHELL_MIN_GAIN`); the root's sphere alone does not say, since it bounds the subtree
 *   spheres and not the nodes.
 *
 * The node targets come out centred on the origin by default, so the scene's origin pull does
 * not fight the tree. Every subtree stays inside its own sphere (`centreOf`, `subtreeRadius`),
 * and sibling spheres never overlap, with one exception: the root's near children sit inside
 * a far child's sphere, in the part of it that the far child's subtree never reaches. So the
 * spheres below the root can be drawn as shells, but not the root's own children's.
 */

export interface TreeLayout {
  /** Target position of every real node in the hierarchy. */
  targets: Map<string, Vector3Like>;
  /** Position of every anchor: the point its children radiate from. */
  anchorPositions: Map<string, Vector3Like>;
  /** Centre of every vertex's (node's or anchor's) subtree sphere. */
  centreOf: Map<string, Vector3Like>;
  /** Radius of every vertex's subtree sphere, around its `centreOf`. */
  subtreeRadius: Map<string, number>;
}

export interface TreeLayoutOptions {
  /** Clear space kept between neighbouring spheres, world units. */
  gap?: number;
  /** Shortest distance from a vertex to its children. */
  minEdge?: number;
  /** Half-angle of the cap a non-root vertex's children sit on, radians (at most π/2). */
  capHalfAngle?: number;
  /** Translate the result so the node targets' centroid is the origin (default true). */
  centre?: boolean;
  /** False keeps all of the root's children on one shared sphere (default true: see "At the root"). */
  rootNearShell?: boolean;
}

/** Clear space kept between neighbouring spheres unless a caller says otherwise, world units. */
export const TREE_LAYOUT_GAP = 12;
const DEFAULT_MIN_EDGE = 50;
const DEFAULT_CAP_HALF_ANGLE = Math.PI / 2;
/** Share of a cap the sibling discs are expected to cover; only the first guess of ρ. */
const PACKING_EFFICIENCY = 0.7;
const RADIUS_GROWTH = 1.25;
/** 1.25^200 is far past any radius a packing can need, so this is never reached. */
const MAX_GROWTH_STEPS = 200;
/** Bisection steps between the last radius that failed and the first that fit (~0.1%). */
const REFINE_STEPS = 8;
const SPHERE_SEARCH_STEPS = 48;
/** The root's children split where one's sphere is at least this many times smaller than the one before it. */
const NEAR_SHELL_MIN_DROP = 2;
/** A split is taken when the box around the node targets is at least this share smaller than on one shared sphere. */
const NEAR_SHELL_MIN_GAIN = 0.03;
/** At most this many splits are tried, the largest children's first: each costs one placement of the tree. */
const NEAR_SHELL_MAX_TRIES = 8;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const TAU = Math.PI * 2;
const EPSILON = 1e-9;
const ROOT_AXIS: Vector3Like = { x: 0, y: 1, z: 0 };

interface CapPlacement {
  /** Angle from the cap's axis. */
  polar: number;
  /** Angle around the axis. */
  azimuth: number;
}

interface ChildSphere {
  id: string;
  /** Subtree sphere radius. */
  radius: number;
  /** Distance from the child's own position to its sphere's centre. */
  offset: number;
  /** Largest polar angle, as a function of ρ, at which the child may sit. */
  maxPolar: (rho: number) => number;
}

interface ChildPlan {
  /** Distance from the parent to each child's sphere centre (ρ). */
  radius: number;
  /** Children, largest subtree first. */
  order: ChildSphere[];
  placements: CapPlacement[];
}

/** Central angle whose chord on a circle of `radius` is `chord`; null when it cannot fit. */
const chordAngle = (chord: number, radius: number): number | null => {
  if (radius <= 0) return null;
  const half = chord / (2 * radius);
  return half > 1 ? null : 2 * Math.asin(half);
};

/**
 * Packs spheres (sorted largest first) on a cap of radius `rho`, or returns null when they
 * do not fit. The first sits at the pole; the rest fill rings (bands) at growing polar
 * angles, each within its sphere's own polar limit.
 *
 * Why no two spheres overlap: bands are spaced by the chord their largest members need, and
 * sizes only shrink band to band, so any two bands are at least that far apart in polar angle,
 * which bounds their great-circle distance. Inside a band, neighbours are spaced by their
 * exact chord and the closing gap is sized for the band's two largest members, so a pair's
 * shorter way round the ring always contains one gap sized for a pair at least as large.
 */
const packCap = (children: readonly ChildSphere[], rho: number): CapPlacement[] | null => {
  const placements: CapPlacement[] = [{ polar: 0, azimuth: 0 }];
  let previousPolar = 0;
  let previousLargest = children[0].radius;
  let band = 0;
  let index = 1;
  while (index < children.length) {
    const first = children[index].radius;
    const step = chordAngle(previousLargest + first, rho);
    if (step === null) return null;
    const polar = previousPolar + step;
    if (polar > children[index].maxPolar(rho) + EPSILON) return null;
    band += 1;
    const ring = rho * Math.sin(polar);

    const gaps: number[] = [];
    const close =
      index + 1 < children.length ? chordAngle(first + children[index + 1].radius, ring) : null;
    let end = index + 1;
    if (close !== null) {
      let used = 0;
      while (end < children.length) {
        const gap = chordAngle(children[end - 1].radius + children[end].radius, ring);
        if (gap === null || used + gap + close > TAU + EPSILON) break;
        if (polar > children[end].maxPolar(rho) + EPSILON) return null;
        gaps.push(gap);
        used += gap;
        end += 1;
      }
    }

    const count = end - index;
    // Spread the leftover turn evenly, so a part-full ring is balanced; gaps only grow.
    const share = count > 1 ? (TAU - gaps.reduce((sum, gap) => sum + gap, 0) - close!) / count : 0;
    let azimuth = band * GOLDEN_ANGLE;
    for (let member = 0; member < count; member += 1) {
      placements.push({ polar, azimuth });
      if (member < gaps.length) azimuth += gaps[member] + share;
    }
    previousPolar = polar;
    previousLargest = first;
    index = end;
  }
  return placements;
};

/** The smallest cap radius, from `lowerBound` up, at which the spheres pack. */
const planChildren = (order: ChildSphere[], cap: number, lowerBound: number): ChildPlan => {
  if (order.length === 1) {
    return { radius: lowerBound, order, placements: [{ polar: 0, azimuth: 0 }] };
  }
  const capArea = TAU * (1 - Math.cos(cap));
  const discArea = order.reduce((sum, child) => sum + Math.PI * child.radius * child.radius, 0);
  const areaGuess = Math.sqrt(discArea / (PACKING_EFFICIENCY * capArea));
  // The pole and the first band must fit inside the cap.
  const pairGuess = (order[0].radius + order[1].radius) / (2 * Math.sin(Math.min(cap, Math.PI) / 2));

  let low = lowerBound;
  let high = Math.max(lowerBound, Math.min(areaGuess, pairGuess * 4), pairGuess);
  let fit = packCap(order, high);
  for (let step = 0; !fit && step < MAX_GROWTH_STEPS; step += 1) {
    low = high;
    high *= RADIUS_GROWTH;
    fit = packCap(order, high);
  }
  // Unreachable in practice: stack everything on the pole rather than fail the frame.
  if (!fit) return { radius: high, order, placements: order.map(() => ({ polar: 0, azimuth: 0 })) };

  for (let step = 0; step < REFINE_STEPS && high - low > EPSILON; step += 1) {
    const middle = (low + high) / 2;
    const placements = packCap(order, middle);
    if (placements) {
      high = middle;
      fit = placements;
    } else {
      low = middle;
    }
  }
  return { radius: high, order, placements: fit };
};

/**
 * The smallest sphere centred on the cap's axis (at signed distance `offset` from the parent)
 * that holds the parent's own ball and every placed child sphere. Its radius is convex in the
 * offset, so a ternary search finds it. `ownRadius` is whatever the parent holds around itself:
 * its ball, or at the root the ball of its near children.
 */
const enclosingSphere = (ownRadius: number, plan: ChildPlan): { offset: number; radius: number } => {
  const rho = plan.radius;
  const reach = (offset: number) => {
    let radius = ownRadius + Math.abs(offset);
    plan.order.forEach((child, index) => {
      const cosPolar = Math.cos(plan.placements[index].polar);
      const apart = Math.sqrt(Math.max(0, rho * rho + offset * offset - 2 * rho * offset * cosPolar));
      radius = Math.max(radius, apart + child.radius);
    });
    return radius;
  };
  let low = -(rho + plan.order[0].radius);
  let high = rho + plan.order[0].radius;
  for (let step = 0; step < SPHERE_SEARCH_STEPS; step += 1) {
    const left = low + (high - low) / 3;
    const right = high - (high - low) / 3;
    if (reach(left) <= reach(right)) high = right;
    else low = left;
  }
  const offset = (low + high) / 2;
  return { offset, radius: reach(offset) };
};

const normalise = (v: Vector3Like): Vector3Like => {
  const length = Math.hypot(v.x, v.y, v.z);
  return length > EPSILON ? { x: v.x / length, y: v.y / length, z: v.z / length } : ROOT_AXIS;
};

const cross = (a: Vector3Like, b: Vector3Like): Vector3Like => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});

/** A fixed orthonormal pair perpendicular to `axis`. */
const basisAround = (axis: Vector3Like): [Vector3Like, Vector3Like] => {
  const helper = Math.abs(axis.y) < 0.99 ? ROOT_AXIS : { x: 1, y: 0, z: 0 };
  const e1 = normalise(cross(helper, axis));
  return [e1, cross(axis, e1)];
};

const finiteRadius = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);

const translate = (map: Map<string, Vector3Like>, shift: Vector3Like) => {
  for (const [id, position] of map) {
    map.set(id, { x: position.x - shift.x, y: position.y - shift.y, z: position.z - shift.z });
  }
};

/**
 * The same tree, `factor` times as large about the origin. Every length the layout reads scales
 * its result by the same amount, so this is the tree those lengths times `factor` would give.
 */
export const scaleTreeLayout = (layout: TreeLayout, factor: number): void => {
  for (const map of [layout.targets, layout.anchorPositions, layout.centreOf]) {
    for (const [id, position] of map) {
      map.set(id, { x: position.x * factor, y: position.y * factor, z: position.z * factor });
    }
  }
  for (const [id, radius] of layout.subtreeRadius) layout.subtreeRadius.set(id, radius * factor);
};

export const layoutTree = (
  hierarchy: Hierarchy,
  getNodeRadius: (nodeId: string) => number,
  options: TreeLayoutOptions = {},
): TreeLayout => {
  const gap = Math.max(0, options.gap ?? TREE_LAYOUT_GAP);
  const minEdge = Math.max(EPSILON, options.minEdge ?? DEFAULT_MIN_EDGE);
  const cap = Math.min(Math.PI / 2, Math.max(0.1, options.capHalfAngle ?? DEFAULT_CAP_HALF_ANGLE));
  const { rootId, childrenOf, anchors } = hierarchy;

  const nodeRadius = (id: string) => (anchors.has(id) ? 0 : finiteRadius(getNodeRadius(id)));
  const ownRadius = (id: string) => nodeRadius(id) + gap / 2;

  // Top-down order (BFS from the root); reversed, it is a valid bottom-up order.
  const order = [rootId];
  for (let head = 0; head < order.length; head += 1) {
    for (const child of childrenOf.get(order[head]) ?? []) order.push(child);
  }

  const subtreeRadius = new Map<string, number>();
  const sphereOffset = new Map<string, number>();
  const plans = new Map<string, ChildPlan>();
  /** Ways to split the root's children into a far and a near sphere, each with the root's sphere. */
  const rootSplits: { far: ChildPlan; near: ChildPlan; sphere: { offset: number; radius: number } }[] = [];
  let largestBall = 0;
  for (const id of order) largestBall = Math.max(largestBall, ownRadius(id));
  for (let index = order.length - 1; index >= 0; index -= 1) {
    const id = order[index];
    const children = childrenOf.get(id);
    if (!children || children.length === 0) {
      subtreeRadius.set(id, ownRadius(id));
      sphereOffset.set(id, 0);
      continue;
    }
    const isRoot = id === rootId;
    // A child whose node sits `offset` behind its sphere centre must keep ρ·cos(polar) above
    // that offset (plus a margin), or its node would not be farther from the root than this
    // vertex. The root's own children only need ρ above the offset (the lower bound).
    const margin = Math.max(gap / 2, 1e-6);
    const spheres: ChildSphere[] = children
      .map((child) => {
        const offset = sphereOffset.get(child)!;
        return {
          id: child,
          radius: subtreeRadius.get(child)!,
          offset,
          maxPolar: isRoot
            ? () => Math.PI
            : (rho: number) => Math.min(cap, Math.acos(Math.min(1, Math.max(-1, (offset + margin) / rho)))),
        };
      })
      .sort((a, b) => b.radius - a.radius || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    // Each child's node keeps at least `minEdge` (and clear of this node) from this vertex.
    // At the pole that alone keeps the child's node farther from the root than this one.
    const edgeFloor = (child: ChildSphere) =>
      Math.max(0, child.offset) + Math.max(minEdge, nodeRadius(id) + nodeRadius(child.id) + gap);
    const lowerBound = Math.max(...spheres.map(edgeFloor));
    const plan = planChildren(spheres, isRoot ? Math.PI : cap, lowerBound);
    const sphere = enclosingSphere(ownRadius(id), plan);
    if (isRoot && options.rootNearShell !== false) {
      // Each size drop is one way to split the children into far and near. The radii at least
      // halve from one drop to the next, so there are only a few; children of no size at all
      // (possible only with no gap) make no drop among themselves.
      for (let start = 1; start < spheres.length && rootSplits.length < NEAR_SHELL_MAX_TRIES; start += 1) {
        const before = spheres[start - 1].radius;
        if (!(before > 0) || before < NEAR_SHELL_MIN_DROP * spheres[start].radius) continue;
        const near = spheres.slice(start);
        const nearPlan = planChildren(near, Math.PI, Math.max(...near.map(edgeFloor)));
        const nearReach = nearPlan.radius + near[0].radius;
        // A far child's node, and so its whole subtree, stays outside the near children's ball.
        const far = spheres.slice(0, start);
        const clearOfNear = (child: ChildSphere) => Math.max(0, child.offset) + nearReach + largestBall;
        const farPlan = planChildren(
          far,
          Math.PI,
          Math.max(...far.map((child) => Math.max(edgeFloor(child), clearOfNear(child)))),
        );
        const split = enclosingSphere(Math.max(ownRadius(id), nearReach), farPlan);
        // A split whose sphere is larger is not tried: the root's sphere never grows.
        if (split.radius <= sphere.radius) rootSplits.push({ far: farPlan, near: nearPlan, sphere: split });
      }
    }
    plans.set(id, plan);
    subtreeRadius.set(id, sphere.radius);
    sphereOffset.set(id, sphere.offset);
  }

  /** Every vertex's position and sphere centre, with the root's children placed as given. */
  const place = (rootPlan: ChildPlan | undefined, rootNearPlan: ChildPlan | null, rootOffset: number) => {
    const positions = new Map<string, Vector3Like>([[rootId, { x: 0, y: 0, z: 0 }]]);
    const axes = new Map<string, Vector3Like>([[rootId, ROOT_AXIS]]);
    const centres = new Map<string, Vector3Like>();
    const rootPosition = positions.get(rootId)!;
    for (const id of order) {
      const origin = positions.get(id)!;
      const axis = axes.get(id)!;
      const offset = id === rootId ? rootOffset : sphereOffset.get(id)!;
      centres.set(id, {
        x: origin.x + axis.x * offset,
        y: origin.y + axis.y * offset,
        z: origin.z + axis.z * offset,
      });
      const plan = id === rootId ? rootPlan : plans.get(id);
      if (!plan) continue;
      const placeChildren = (children: ChildPlan, poleAxis: Vector3Like) => {
        const [e1, e2] = basisAround(poleAxis);
        children.order.forEach((child, index) => {
          const { polar, azimuth } = children.placements[index];
          const along = Math.cos(polar);
          const across = Math.sin(polar);
          const cosA = Math.cos(azimuth);
          const sinA = Math.sin(azimuth);
          const centre = {
            x: origin.x + children.radius * (poleAxis.x * along + (e1.x * cosA + e2.x * sinA) * across),
            y: origin.y + children.radius * (poleAxis.y * along + (e1.y * cosA + e2.y * sinA) * across),
            z: origin.z + children.radius * (poleAxis.z * along + (e1.z * cosA + e2.z * sinA) * across),
          };
          // The child's subtree turns to face straight away from the root; its node sits between
          // its sphere's centre and the root.
          const childAxis = normalise({
            x: centre.x - rootPosition.x,
            y: centre.y - rootPosition.y,
            z: centre.z - rootPosition.z,
          });
          positions.set(child.id, {
            x: centre.x - childAxis.x * child.offset,
            y: centre.y - childAxis.y * child.offset,
            z: centre.z - childAxis.z * child.offset,
          });
          axes.set(child.id, childAxis);
        });
      };
      placeChildren(plan, axis);
      // The root's near children start on the side away from its largest child.
      if (id === rootId && rootNearPlan) placeChildren(rootNearPlan, { x: -axis.x, y: -axis.y, z: -axis.z });
    }
    return { positions, centres };
  };

  /** The longest side of the box around the nodes (anchors draw nothing, so they do not count). */
  const nodeSpan = (placed: Map<string, Vector3Like>): number => {
    const low = { x: Infinity, y: Infinity, z: Infinity };
    const high = { x: -Infinity, y: -Infinity, z: -Infinity };
    for (const [id, position] of placed) {
      if (anchors.has(id)) continue;
      low.x = Math.min(low.x, position.x);
      low.y = Math.min(low.y, position.y);
      low.z = Math.min(low.z, position.z);
      high.x = Math.max(high.x, position.x);
      high.y = Math.max(high.y, position.y);
      high.z = Math.max(high.z, position.z);
    }
    return Math.max(0, high.x - low.x, high.y - low.y, high.z - low.z);
  };

  let placed = place(plans.get(rootId), null, sphereOffset.get(rootId)!);
  if (rootSplits.length > 0) {
    // The split that leaves the smallest box around the nodes wins, if it beats one shared sphere
    // by the margin; one shared sphere wins anything closer.
    let smallest = nodeSpan(placed.positions) * (1 - NEAR_SHELL_MIN_GAIN);
    for (const split of rootSplits) {
      const candidate = place(split.far, split.near, split.sphere.offset);
      const span = nodeSpan(candidate.positions);
      if (span < smallest) {
        smallest = span;
        placed = candidate;
        subtreeRadius.set(rootId, split.sphere.radius);
      }
    }
  }
  const { positions, centres } = placed;

  const targets = new Map<string, Vector3Like>();
  const anchorPositions = new Map<string, Vector3Like>();
  const centreOf = new Map<string, Vector3Like>();
  for (const id of order) {
    (anchors.has(id) ? anchorPositions : targets).set(id, positions.get(id)!);
    centreOf.set(id, centres.get(id)!);
  }

  if (options.centre !== false && targets.size > 0) {
    const shift = { x: 0, y: 0, z: 0 };
    for (const target of targets.values()) {
      shift.x += target.x / targets.size;
      shift.y += target.y / targets.size;
      shift.z += target.z / targets.size;
    }
    translate(targets, shift);
    translate(anchorPositions, shift);
    translate(centreOf, shift);
  }

  return { targets, anchorPositions, centreOf, subtreeRadius };
};
