export const D3_FORCE_TYPES = {
  LINK: "d3/link",
  CHARGE: "d3/manyBody",
  CENTER: "d3/center",
  COLLIDE: "d3/collide",
  RADIAL: "d3/radial",
  X: "d3/x",
  Y: "d3/y",
  Z: "d3/z",
} as const;

export const FORCE_TYPES = {
  ...D3_FORCE_TYPES,
  ORIGIN_ALIGN: "custom/originAlign",
  GRAVITY_SINKS: "custom/gravitySinks",
  SEMANTIC_SHELL_FIELD: "custom/semanticShellField",
  LOCAL_QUERY_TUGS: "custom/localQueryTugs",
  PLANE_CONSTRAINT: "custom/planeConstraint",
  CLUSTER_META: "meta/cluster",
} as const;
