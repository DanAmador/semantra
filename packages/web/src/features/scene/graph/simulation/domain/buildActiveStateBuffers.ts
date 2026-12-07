/** Pure builders for the per-node/per-edge "active" state buffers posted to the
 *  physics worker, plus a stable signature to detect frame-to-frame changes. */

/** Builds the edge active-state buffer: every slot defaults to active (1), marked
 *  inactive (0) only when its link has `active === false`. */
export const buildEdgeActiveStates = (
  links: readonly { active?: boolean }[],
  linkCount: number,
): Uint8Array => {
  const buf = new Uint8Array(linkCount).fill(1);
  const n = Math.min(linkCount, links.length);
  for (let i = 0; i < n; i++) {
    buf[i] = links[i].active === false ? 0 : 1;
  }
  return buf;
};

/** Builds the node active-state buffer; only meaningful in "hide" focus mode, returns
 *  `undefined` otherwise so callers can signal "all active". */
export const buildNodeActiveStates = (
  nodeIds: readonly string[],
  isHideMode: boolean,
  focusSet: Set<string>,
): Uint8Array | undefined => {
  if (!isHideMode) return undefined;
  const count = nodeIds.length;
  const buf = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    buf[i] = focusSet.has(nodeIds[i]) ? 1 : 0;
  }
  return buf;
};

/** Compact, order-sensitive signature for an active-state buffer; used to cheaply
 *  detect frame-to-frame changes for both node and edge buffers. */
export const computeActiveStateSignature = (states: Uint8Array): string => {
  let hash = 0;
  for (let i = 0; i < states.length; i++) {
    hash = ((hash * 31) + states[i]) | 0;
  }
  return `${states.length}:${hash >>> 0}`;
};
