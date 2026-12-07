/**
 * Mint a fresh unique handle (e.g. `@q1`, `@q2` or `@selection-1`) that doesn't collide
 * with the set of already taken handles.
 */
export const nextHandle = (
  taken: ReadonlySet<string> | Set<string>,
  prefix = "q"
): string => {
  let n = 1;
  const separator = prefix === "q" ? "" : "-";
  while (taken.has(`${prefix}${separator}${n}`)) n += 1;
  return `${prefix}${separator}${n}`;
};
