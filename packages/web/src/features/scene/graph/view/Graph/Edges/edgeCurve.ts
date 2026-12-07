import { GROUP_TABLE_ROWS, GROUP_TABLE_WIDTH } from "./edgeGroups";

/** How tightly links between Groups bundle through the Groups' centres: 0 straight, 1 fully. */
export const LINK_BUNDLING = 0.75;

/**
 * The line a link is drawn along, shared by the visible and the picking shaders so a link is hit
 * where it is drawn. A cubic from one end to the other whose two inner control points start on the
 * line (a third of the way along, bent off it as the old quadratic `curvature` was), and, for a
 * link between two Groups, are pulled toward the Groups' centres by `strength`: links leaving one
 * Group for another share a trunk through the centres, as in hierarchical edge bundling.
 * Only the end that has a Group is pulled, a link inside a Group stays straight, and a Group with
 * no centre (no member drawn) pulls nothing.
 *
 * `linkControlPoints` and `cubicPoint` are written twice, in GLSL below and in TypeScript, the
 * twin the tests check; keep them in step.
 */
export const EDGE_CURVE_GLSL = /* glsl */ `
  uniform sampler2D groupTable;

  const float EDGE_CURVE_TABLE_WIDTH = ${GROUP_TABLE_WIDTH}.0;
  const float EDGE_CURVE_TABLE_ROWS = ${GROUP_TABLE_ROWS}.0;

  // The centre of a Group (xyz, w 1), w 0 for none: the table's third row.
  vec4 groupCentroid(float group) {
    if (group < 0.5) return vec4(0.0);
    return texture2D(groupTable, vec2((group - 0.5) / EDGE_CURVE_TABLE_WIDTH, 2.5 / EDGE_CURVE_TABLE_ROWS));
  }

  vec3 cubicPoint(vec3 p0, vec3 p1, vec3 p2, vec3 p3, float t) {
    float u = 1.0 - t;
    return u * u * u * p0 + 3.0 * u * u * t * p1 + 3.0 * u * t * t * p2 + t * t * t * p3;
  }

  vec3 cubicTangent(vec3 p0, vec3 p1, vec3 p2, vec3 p3, float t) {
    float u = 1.0 - t;
    return 3.0 * u * u * (p1 - p0) + 6.0 * u * t * (p2 - p1) + 3.0 * t * t * (p3 - p2);
  }

  void linkControlPoints(vec3 s, vec3 e, float curvature, float sg, float dg, float k, out vec3 c1, out vec3 c2) {
    vec3 dir = normalize(e - s);
    vec3 up = vec3(0.0, 1.0, 0.0);
    if (abs(dot(dir, up)) > 0.99) up = vec3(1.0, 0.0, 0.0);
    vec3 side = normalize(cross(dir, up));
    vec3 mid = mix(s, e, 0.5);
    // The quadratic the link used to bend along, as a cubic's two inner control points.
    vec3 control = mid + side * (distance(s, e) * curvature);
    c1 = s + (control - s) * (2.0 / 3.0);
    c2 = e + (control - e) * (2.0 / 3.0);
    if (k <= 0.0 || abs(sg - dg) < 0.5) return;
    vec4 a = groupCentroid(sg);
    vec4 b = groupCentroid(dg);
    if (a.w > 0.5) c1 = mix(c1, a.xyz, k);
    if (b.w > 0.5) c2 = mix(c2, b.xyz, k);
  }
`;

type Vec3 = readonly [number, number, number] | readonly number[];

const mix = (a: Vec3, b: Vec3, t: number): number[] => [
  a[0]! + (b[0]! - a[0]!) * t,
  a[1]! + (b[1]! - a[1]!) * t,
  a[2]! + (b[2]! - a[2]!) * t,
];

const normalize = (v: Vec3): number[] => {
  const length = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
  return [v[0]! / length, v[1]! / length, v[2]! / length];
};

const cross = (a: Vec3, b: Vec3): number[] => [
  a[1]! * b[2]! - a[2]! * b[1]!,
  a[2]! * b[0]! - a[0]! * b[2]!,
  a[0]! * b[1]! - a[1]! * b[0]!,
];

/** The two inner control points of a link; `centroidOf` gives a Group's centre, or null for none. */
export const linkControlPoints = (
  s: Vec3,
  e: Vec3,
  curvature: number,
  sourceGroup: number,
  targetGroup: number,
  strength: number,
  centroidOf: (group: number) => Vec3 | null,
): [number[], number[]] => {
  const dir = normalize([e[0]! - s[0]!, e[1]! - s[1]!, e[2]! - s[2]!]);
  const upIsY = Math.abs(dir[1]!) > 0.99;
  const side = normalize(cross(dir, upIsY ? [1, 0, 0] : [0, 1, 0]));
  const mid = mix(s, e, 0.5);
  const distance = Math.hypot(e[0]! - s[0]!, e[1]! - s[1]!, e[2]! - s[2]!);
  const control = [0, 1, 2].map((axis) => mid[axis]! + side[axis]! * distance * curvature);
  let c1 = [0, 1, 2].map((axis) => s[axis]! + (control[axis]! - s[axis]!) * (2 / 3));
  let c2 = [0, 1, 2].map((axis) => e[axis]! + (control[axis]! - e[axis]!) * (2 / 3));
  if (strength <= 0 || Math.abs(sourceGroup - targetGroup) < 0.5) return [c1, c2];
  const a = centroidOf(sourceGroup);
  const b = centroidOf(targetGroup);
  if (a) c1 = mix(c1, a, strength);
  if (b) c2 = mix(c2, b, strength);
  return [c1, c2];
};

export const cubicPoint = (p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): number[] => {
  const u = 1 - t;
  return [0, 1, 2].map(
    (axis) =>
      u * u * u * p0[axis]! + 3 * u * u * t * p1[axis]! + 3 * u * t * t * p2[axis]! + t * t * t * p3[axis]!,
  );
};
