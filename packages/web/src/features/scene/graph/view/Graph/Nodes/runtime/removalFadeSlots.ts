import type { NodeGpuPool } from "../NodeGpuPool";

import type { RemovalFades } from "@/features/scene/graph/view/Graph/projection/removalFades";

/**
 * Draws this frame's removal fades (#75): every ghost slot a batch still owns shows the opacity its
 * node had when it left, scaled by the batch's fade share. One share per batch, one float per
 * ghost, no allocation; the position texture uploads once when anything faded. A ghost's links
 * read that opacity too (the edge shader fades a link with its ends), so they go with it.
 */
export function writeRemovalFadeOpacities(pool: NodeGpuPool, fades: RemovalFades): void {
  if (pool.getGhostCount() === 0) return;

  const batches = fades.batches;
  for (let batchIndex = 0; batchIndex < batches.length; batchIndex += 1) {
    const batch = batches[batchIndex];
    const share = fades.nodeShare(batch);
    const nodeIds = batch.nodeIds;
    for (let index = 0; index < nodeIds.length; index += 1) {
      const nodeId = nodeIds[index];
      if (fades.ownsNode(batch, nodeId)) pool.fadeGhost(nodeId, share);
    }
  }
  pool.positionTexture.needsUpdate = true;
}
