import type { Vector3Like } from "three";

/**
 * Where Force mode pulls each Group when a Grouping arranges (#124, controller ruling), after
 * the grouping prototype's Arrange (`.scratch/hierarchy/prototypes/grouping-ui`, `packAnchors`):
 * every Group is a circle sized by its members, the inner Groups of a nested Grouping packed
 * inside their top-level Group's circle, the top-level circles packed around the origin, all on
 * the z = 0 plane. A node's anchor is its innermost Group's centre.
 *
 * Circles are packed with the front-chain method (Wang et al. 2006, as d3's `packSiblings`):
 * each circle goes tangent to two on the chain, next to the pair closest to the centre, so the
 * pack stays tight and costs about linear time. Pure and deterministic.
 */

export interface GroupCircle {
  id: string;
  /** The top-level Group it is packed inside; null for a top-level Group. */
  parentId: string | null;
  x: number;
  y: number;
  radius: number;
  members: number;
}

export interface GroupAnchors {
  circles: GroupCircle[];
  /** Node id to its innermost Group's centre. Nodes in no Group are absent. */
  anchorOfNode: Map<string, Vector3Like>;
}

/** A Group of `members` nodes gets this radius, in spacings (the prototype's 4·√n + 3 at spacing 12). */
const groupRadius = (members: number): number => Math.sqrt(members) / 3 + 0.25;
/** Clear space between inner Groups, and between top-level Groups, in spacings. */
const INNER_GAP = 0.3;
const OUTER_GAP = 0.6;
const EPSILON = 1e-6;

interface Circle {
  x: number;
  y: number;
  r: number;
}

interface ChainNode {
  circle: Circle;
  next: ChainNode;
  previous: ChainNode;
}

/** Put `c` tangent to both `a` and `b`, on the left of a -> b. */
const place = (b: Circle, a: Circle, c: Circle): void => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d2 = dx * dx + dy * dy;
  if (d2 > 0) {
    const a2 = (a.r + c.r) ** 2;
    const b2 = (b.r + c.r) ** 2;
    if (a2 > b2) {
      const x = (d2 + b2 - a2) / (2 * d2);
      const y = Math.sqrt(Math.max(0, b2 / d2 - x * x));
      c.x = b.x - x * dx - y * dy;
      c.y = b.y - x * dy + y * dx;
    } else {
      const x = (d2 + a2 - b2) / (2 * d2);
      const y = Math.sqrt(Math.max(0, a2 / d2 - x * x));
      c.x = a.x + x * dx - y * dy;
      c.y = a.y + x * dy + y * dx;
    }
  } else {
    c.x = a.x + c.r;
    c.y = a.y;
  }
};

const intersects = (a: Circle, b: Circle): boolean => {
  const dr = a.r + b.r - EPSILON;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return dr > 0 && dr * dr > dx * dx + dy * dy;
};

/** How far the tangent point of a chain pair sits from the origin (squared). */
const score = (node: ChainNode): number => {
  const a = node.circle;
  const b = node.next.circle;
  const ab = a.r + b.r;
  const dx = (a.x * b.r + b.x * a.r) / ab;
  const dy = (a.y * b.r + b.y * a.r) / ab;
  return dx * dx + dy * dy;
};

const chainNode = (circle: Circle): ChainNode => {
  const node = { circle } as ChainNode;
  node.next = node;
  node.previous = node;
  return node;
};

/**
 * Packs the circles (in the order given) without overlaps, then moves the pack so its
 * area-weighted centre is the origin. Returns the radius of a circle around the origin that
 * holds them all.
 */
const packCircles = (circles: Circle[]): number => {
  const n = circles.length;
  if (n === 0) return 0;
  const first = circles[0]!;
  first.x = 0;
  first.y = 0;
  if (n > 1) {
    const second = circles[1]!;
    first.x = -second.r;
    second.x = first.r;
    second.y = 0;
  }
  if (n > 2) {
    place(circles[1]!, circles[0]!, circles[2]!);
    let a = chainNode(circles[0]!);
    let b = chainNode(circles[1]!);
    const c0 = chainNode(circles[2]!);
    a.next = c0.previous = b;
    b.next = a.previous = c0;
    c0.next = b.previous = a;

    pack: for (let i = 3; i < n; i += 1) {
      const circle = circles[i]!;
      place(a.circle, b.circle, circle);
      let c = chainNode(circle);
      // The closest circle on the chain that the new one hits, by distance along the chain.
      let j = b.next;
      let k = a.previous;
      let sj = b.circle.r;
      let sk = a.circle.r;
      do {
        if (sj <= sk) {
          if (intersects(j.circle, c.circle)) {
            b = j;
            a.next = b;
            b.previous = a;
            i -= 1;
            continue pack;
          }
          sj += j.circle.r;
          j = j.next;
        } else {
          if (intersects(k.circle, c.circle)) {
            a = k;
            a.next = b;
            b.previous = a;
            i -= 1;
            continue pack;
          }
          sk += k.circle.r;
          k = k.previous;
        }
      } while (j !== k.next);
      // It fits between a and b.
      c.previous = a;
      c.next = b;
      a.next = b.previous = b = c;
      // The next circle goes next to the chain pair closest to the centre.
      let best = score(a);
      while ((c = c.next) !== b) {
        const candidate = score(c);
        if (candidate < best) {
          a = c;
          best = candidate;
        }
      }
      b = a.next;
    }
  }

  let cx = 0;
  let cy = 0;
  let weight = 0;
  for (const circle of circles) {
    const w = circle.r * circle.r;
    cx += circle.x * w;
    cy += circle.y * w;
    weight += w;
  }
  cx /= weight;
  cy /= weight;
  let radius = 0;
  for (const circle of circles) {
    circle.x -= cx;
    circle.y -= cy;
    radius = Math.max(radius, Math.hypot(circle.x, circle.y) + circle.r);
  }
  return radius;
};

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** At most this many top-level circles side by side in an ordered pack's row (R125-5). */
export const ORDERED_ROW_MAX = 6;

/**
 * Packs the circles (in the order given) in rows of at most {@link ORDERED_ROW_MAX}, read left to
 * right and top to bottom, each touching the next, rows balanced in length, every row centred on
 * x = 0 and the stack centred on y = 0.
 */
const packRows = (circles: Circle[]): void => {
  const rowCount = Math.ceil(circles.length / ORDERED_ROW_MAX);
  const perRow = Math.ceil(circles.length / rowCount);
  let top = 0;
  for (let start = 0; start < circles.length; start += perRow) {
    const row = circles.slice(start, start + perRow);
    const height = Math.max(...row.map((circle) => circle.r));
    let x = 0;
    for (const circle of row) {
      circle.x = x + circle.r;
      circle.y = top - height;
      x += 2 * circle.r;
    }
    for (const circle of row) circle.x -= x / 2;
    top -= 2 * height;
  }
  for (const circle of circles) circle.y -= top / 2;
};

/**
 * The anchors for a Grouping's membership (node id to its Group ids, outermost first):
 * top-level Groups and their innermost Groups, `spacing` world units per unit of the
 * prototype's scale (the link rest length).
 *
 * `order` (top-level Group ids, an ordered Timeline's steps, ticket 128) packs the top-level
 * circles in that order in rows instead of around the origin; top-level Groups it does not name
 * come after, largest first.
 */
export const packGroupAnchors = (
  membership: ReadonlyMap<string, readonly string[]>,
  spacing: number,
  order?: readonly string[],
): GroupAnchors => {
  // Top-level Group -> innermost Group -> members.
  const tree = new Map<string, Map<string, string[]>>();
  for (const [nodeId, path] of membership) {
    const top = path[0];
    const leaf = path[path.length - 1];
    if (top === undefined || leaf === undefined) continue;
    let leaves = tree.get(top);
    if (!leaves) {
      leaves = new Map();
      tree.set(top, leaves);
    }
    const members = leaves.get(leaf);
    if (members) members.push(nodeId);
    else leaves.set(leaf, [nodeId]);
  }

  interface Top extends Circle {
    id: string;
    members: number;
    inner: Array<Circle & { id: string; nodes: string[] }>;
  }
  const bySize = <T extends { r: number; id: string }>(a: T, b: T) => b.r - a.r || byCode(a.id, b.id);

  const tops: Top[] = [];
  for (const [id, leaves] of tree) {
    const inner = [...leaves].map(([leafId, nodes]) => ({
      id: leafId,
      nodes: [...nodes].sort(byCode),
      x: 0,
      y: 0,
      r: groupRadius(nodes.length) + INNER_GAP / 2,
    }));
    inner.sort(bySize);
    const members = inner.reduce((sum, leaf) => sum + leaf.nodes.length, 0);
    // One Group, no inner ones: its own circle. Else a circle around its packed inner Groups.
    const alone = inner.length === 1 && inner[0]!.id === id;
    const r = alone ? groupRadius(members) : packCircles(inner) + INNER_GAP;
    tops.push({ id, members, inner, x: 0, y: 0, r: r + OUTER_GAP / 2 });
  }
  if (order) {
    const at = new Map(order.map((id, index) => [id, index]));
    const rankOf = (top: Top) => at.get(top.id) ?? order.length;
    tops.sort((a, b) => rankOf(a) - rankOf(b) || bySize(a, b));
    packRows(tops);
  } else {
    tops.sort(bySize);
    packCircles(tops);
  }

  const circles: GroupCircle[] = [];
  const anchorOfNode = new Map<string, Vector3Like>();
  for (const top of tops) {
    circles.push({
      id: top.id,
      parentId: null,
      x: top.x * spacing,
      y: top.y * spacing,
      radius: (top.r - OUTER_GAP / 2) * spacing,
      members: top.members,
    });
    for (const leaf of top.inner) {
      const x = (top.x + leaf.x) * spacing;
      const y = (top.y + leaf.y) * spacing;
      if (leaf.id !== top.id || top.inner.length > 1) {
        circles.push({
          id: leaf.id,
          parentId: top.id,
          x,
          y,
          radius: (leaf.r - INNER_GAP / 2) * spacing,
          members: leaf.nodes.length,
        });
      }
      const anchor = { x, y, z: 0 };
      for (const nodeId of leaf.nodes) anchorOfNode.set(nodeId, anchor);
    }
  }
  return { circles, anchorOfNode };
};

/** The Group that holds the nodes in no Group, when Cluster targets pack them (never a Group id). */
export const UNGROUPED_GROUP_ID = "\u0000ungrouped";
/** Share of its circle a Group's members fill, so a gap stays between neighbouring Groups. */
const DISC_FILL = 0.9;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * The Cluster preset's targets for a Grouping (#116): the Groups packed exactly as
 * `packGroupAnchors` packs them, and every member given its own spot inside its innermost
 * Group's circle, spread evenly over it (a sunflower spiral, members in id order), all on the
 * z = 0 plane. Each Group fills its own disc and no two discs overlap, so each territory stays
 * one compact region and the gaps keep neighbouring territories apart.
 *
 * `ungroupedIds`: nodes in no Group. They are packed as one more Group rather than left at the
 * origin, where they would pile into the middle Group (last in the rows, with an `order`).
 */
export const packGroupDiscTargets = (
  membership: ReadonlyMap<string, readonly string[]>,
  spacing: number,
  ungroupedIds: readonly string[] = [],
  order?: readonly string[],
): Map<string, Vector3Like> => {
  let packed: ReadonlyMap<string, readonly string[]> = membership;
  if (ungroupedIds.length > 0) {
    const withUngrouped = new Map(membership);
    const path = [UNGROUPED_GROUP_ID];
    for (const nodeId of ungroupedIds) if (!withUngrouped.has(nodeId)) withUngrouped.set(nodeId, path);
    packed = withUngrouped;
  }
  const { circles } = packGroupAnchors(packed, spacing, order);
  // A leaf's own circle; a top-level Group with no inner ones is its own leaf. A leaf that shares
  // its id with its top-level Group (nodes that sit directly in it) is listed after it, so wins.
  const circleOf = new Map<string, GroupCircle>();
  for (const circle of circles) {
    if (circle.parentId !== null || !circleOf.has(circle.id)) circleOf.set(circle.id, circle);
  }
  const membersOf = new Map<string, string[]>();
  for (const [nodeId, path] of packed) {
    const leaf = path[path.length - 1];
    if (leaf === undefined) continue;
    const members = membersOf.get(leaf);
    if (members) members.push(nodeId);
    else membersOf.set(leaf, [nodeId]);
  }

  const targets = new Map<string, Vector3Like>();
  for (const [leaf, members] of membersOf) {
    const circle = circleOf.get(leaf);
    if (!circle) continue;
    members.sort(byCode);
    const count = members.length;
    const reach = circle.radius * DISC_FILL;
    for (let k = 0; k < count; k += 1) {
      const radius = reach * Math.sqrt((k + 0.5) / count);
      const angle = k * GOLDEN_ANGLE;
      targets.set(members[k]!, {
        x: circle.x + radius * Math.cos(angle),
        y: circle.y + radius * Math.sin(angle),
        z: 0,
      });
    }
  }
  return targets;
};
